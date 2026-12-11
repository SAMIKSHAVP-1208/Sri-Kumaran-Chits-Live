import { asc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  businessSettings,
  customers,
  membershipCustomers,
  memberships,
} from '../db/schema.ts';
import type { ProfileRecord } from '../middleware/auth.ts';
import { DEFAULT_LOGO_PATH } from '../utils/formatters.ts';

export async function getOrCreateBusinessSettings() {
  const existing = await db.select().from(businessSettings).limit(1);
  if (existing[0]) {
    const s = existing[0];
    return {
      ...s,
      logoUrl: s.logoFileId ? `/api/files/${s.logoFileId}` : DEFAULT_LOGO_PATH,
    };
  }
  const inserted = await db
    .insert(businessSettings)
    .values({
      businessName: 'Sri Kumaran Chits',
      tagline: 'Trust Today. Wealth Tomorrow.',
      currency: 'INR',
      interestRate: '1.40',
      defaultOwnerCommission: '2000.00',
    })
    .returning();
  const s = inserted[0];
  return {
    ...s,
    logoUrl: s.logoFileId ? `/api/files/${s.logoFileId}` : DEFAULT_LOGO_PATH,
  };
}

export async function recordAuditLog(params: {
  actor?: ProfileRecord | null;
  actorNameFallback?: string;
  action: string;
  entityType: string;
  entityId?: string;
  summary: string;
  details?: Record<string, unknown>;
}) {
  try {
    await db.insert(auditLogs).values({
      actorProfileId: params.actor?.id ?? null,
      actorName:
        params.actor?.fullName ||
        params.actor?.email ||
        params.actorNameFallback ||
        'System',
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId ?? '',
      summary: params.summary,
      detailsJson: JSON.stringify(params.details ?? {}),
    });
  } catch (error) {
    console.error('Failed to write audit log:', error);
  }
}

export interface HydratedMemberLink {
  linkId: string;
  membershipId: string;
  customerId: string;
  fullName: string;
  phone: string;
  email: string | null;
  slotPosition: number;
  isPrimary: boolean;
  isActive: boolean;
}

export async function getMembershipCustomersMap(
  membershipIds: string[],
): Promise<Map<string, HydratedMemberLink[]>> {
  const map = new Map<string, HydratedMemberLink[]>();
  if (membershipIds.length === 0) return map;

  const rows = await db
    .select({
      linkId: membershipCustomers.id,
      membershipId: membershipCustomers.membershipId,
      customerId: customers.id,
      fullName: customers.fullName,
      phone: customers.phone,
      email: customers.email,
      slotPosition: membershipCustomers.slotPosition,
      isPrimary: membershipCustomers.isPrimary,
      isActive: customers.isActive,
    })
    .from(membershipCustomers)
    .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
    .where(inArray(membershipCustomers.membershipId, membershipIds))
    .orderBy(asc(membershipCustomers.slotPosition));

  for (const row of rows) {
    const list = map.get(row.membershipId) ?? [];
    list.push(row);
    map.set(row.membershipId, list);
  }
  return map;
}

export async function getCustomerMembershipIds(customerId: string): Promise<string[]> {
  const rows = await db
    .select({ membershipId: memberships.id })
    .from(membershipCustomers)
    .innerJoin(memberships, eq(membershipCustomers.membershipId, memberships.id))
    .where(eq(membershipCustomers.customerId, customerId));
  return rows.map((r) => r.membershipId);
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function handleDbError(res: { status: (code: number) => { json: (body: unknown) => void } }, error: unknown, fallbackMessage: string) {
  console.error(fallbackMessage, error);
  const pgErr = error as { code?: string; cause?: { code?: string; constraint?: string }; constraint?: string };
  const code = pgErr?.code ?? pgErr?.cause?.code;
  const constraint = pgErr?.constraint ?? pgErr?.cause?.constraint ?? '';

  if (code === '23505') {
    if (constraint.includes('chit_groups_name')) {
      res.status(409).json({ error: 'A chit group with this name already exists.' });
      return;
    }
    if (constraint.includes('mc_membership_customer')) {
      res.status(409).json({ error: 'This customer is already assigned to that membership slot.' });
      return;
    }
    if (constraint.includes('mc_membership_slot_position')) {
      res.status(409).json({ error: 'This membership slot already has the maximum of two customers.' });
      return;
    }
    if (constraint.includes('admin_invitations_email')) {
      res.status(409).json({ error: 'An invitation for this email address already exists.' });
      return;
    }
    res.status(409).json({ error: 'A record with these unique details already exists.' });
    return;
  }

  if (code === '23514') {
    if (constraint.includes('mc_slot_position_max_two')) {
      res.status(400).json({ error: 'A single membership slot can have a maximum of two customers.' });
      return;
    }
    res.status(400).json({ error: 'Submitted values do not meet validation rules.' });
    return;
  }

  if (code === '23503') {
    res.status(409).json({ error: 'This record is linked to existing entries and cannot be deleted.' });
    return;
  }

  res.status(500).json({ error: fallbackMessage });
}
