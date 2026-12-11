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
    if (constraint.includes('memberships_group_number')) {
      res.status(409).json({ error: 'That slot number is already assigned in this chit group.' });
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

/**
 * Strips non-digit characters and returns the trailing 10 digits for
 * consistent phone matching across country-code formats (+91, 0, spaces, hyphens).
 */
export function normalizePhoneDigits(phone?: string | null): string {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits.length >= 7 ? digits : '';
}

const HONORIFICS = new Set([
  'mr',
  'mrs',
  'ms',
  'miss',
  'dr',
  'sri',
  'shri',
  'smt',
  'thiru',
  'bro',
  'brother',
  'sis',
  'sister',
  'anna',
  'akka',
  'sir',
  'madam',
  'ji',
  'garu',
]);

function normalizeNameTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[._\-/(),:+~]/g, ' ')
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((token) => token.length > 0 && !HONORIFICS.has(token));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function tokenSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if ((a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))) {
    return 0.78;
  }
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) {
    const ratio = Math.min(a.length, b.length) / Math.max(a.length, b.length);
    return Math.max(0.84, ratio);
  }
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) {
    return 0.8;
  }
  const dist = levenshtein(a, b);
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - dist / maxLen);
}

export interface MatchableSlotCandidate {
  membershipId: string;
  slotNumber: number;
  alreadyWon: boolean;
  isJoint: boolean;
  customers: Array<{
    customerId: string;
    fullName: string;
    phone: string;
  }>;
}

export interface FuzzySlotMatch {
  matchedMembershipId: string | null;
  matchedSlotNumber: number | null;
  matchedMemberName: string | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  score: number;
  alreadyWon: boolean;
  isJoint: boolean;
}

export function fuzzyMatchParticipantName(
  rawName: string,
  candidates: MatchableSlotCandidate[],
  suggestedSlotNumber?: number | null,
): FuzzySlotMatch {
  const trimmed = (rawName || '').trim();
  const rawDigits = trimmed.replace(/\D/g, '');
  const queryTokens = normalizeNameTokens(trimmed);
  const queryCompact = queryTokens.join('');

  // Check if rawName explicitly cites a slot like "Slot 4" or "#4"
  const explicitSlotMatch = trimmed.match(/(?:slot|s|no\.?|#)\s*0*(\d{1,3})\b/i);
  const explicitSlotNum = explicitSlotMatch ? Number(explicitSlotMatch[1]) : null;

  let best: FuzzySlotMatch = {
    matchedMembershipId: null,
    matchedSlotNumber: null,
    matchedMemberName: null,
    confidence: 'none',
    score: 0,
    alreadyWon: false,
    isJoint: false,
  };

  for (const slot of candidates) {
    const slotLabel = slot.customers.map((c) => c.fullName).join(' / ') || `Slot #${slot.slotNumber}`;
    let slotBestScore = 0;

    if (explicitSlotNum && slot.slotNumber === explicitSlotNum) {
      slotBestScore = Math.max(slotBestScore, 0.96);
    }

    for (const member of slot.customers) {
      const memberDigits = member.phone.replace(/\D/g, '');
      if (rawDigits.length >= 7 && memberDigits.length >= 7) {
        const qTail = rawDigits.slice(-10);
        const mTail = memberDigits.slice(-10);
        if (qTail === mTail || mTail.endsWith(rawDigits) || rawDigits.endsWith(mTail)) {
          slotBestScore = Math.max(slotBestScore, 0.99);
          continue;
        }
      } else if (rawDigits.length >= 4 && memberDigits.endsWith(rawDigits)) {
        slotBestScore = Math.max(slotBestScore, 0.85);
      }

      const memberTokens = normalizeNameTokens(member.fullName);
      const memberCompact = memberTokens.join('');
      if (!queryCompact || !memberCompact) continue;

      if (queryCompact === memberCompact) {
        slotBestScore = Math.max(slotBestScore, 1);
        continue;
      }

      // Acronym / initials match (e.g., "SK" <-> "Senthil Kumar")
      const memberInitials = memberTokens.map((t) => t[0]).join('');
      const queryInitials = queryTokens.map((t) => t[0]).join('');
      if (
        (queryCompact.length >= 2 && queryCompact === memberInitials) ||
        (memberCompact.length >= 2 && memberCompact === queryInitials)
      ) {
        slotBestScore = Math.max(slotBestScore, 0.72);
      }

      // Token-level greedy best alignment
      const [shorter, longer] =
        queryTokens.length <= memberTokens.length
          ? [queryTokens, memberTokens]
          : [memberTokens, queryTokens];

      let weightedSum = 0;
      let totalWeight = 0;
      const usedLonger = new Set<number>();

      for (const sTok of shorter) {
        let bestIdx = -1;
        let bestSim = 0;
        for (let idx = 0; idx < longer.length; idx++) {
          if (usedLonger.has(idx)) continue;
          const sim = tokenSimilarity(sTok, longer[idx]);
          if (sim > bestSim) {
            bestSim = sim;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) usedLonger.add(bestIdx);
        const weight = sTok.length === 1 ? 0.45 : 1;
        weightedSum += bestSim * weight;
        totalWeight += weight;
      }

      const alignedScore = totalWeight > 0 ? weightedSum / totalWeight : 0;
      // Mild bonus when all longer tokens are covered too
      const coverageRatio = shorter.length / Math.max(1, longer.length);
      const combinedTokenScore = alignedScore * (0.86 + 0.14 * coverageRatio);

      // Compact Levenshtein similarity handles missing spaces ("ramkumar" vs "ram kumar")
      const compactSim =
        1 - levenshtein(queryCompact, memberCompact) / Math.max(queryCompact.length, memberCompact.length);

      let score = Math.max(combinedTokenScore, compactSim);
      if (memberCompact.includes(queryCompact) && queryCompact.length >= 4) {
        score = Math.max(score, 0.86);
      } else if (queryCompact.includes(memberCompact) && memberCompact.length >= 4) {
        score = Math.max(score, 0.84);
      }

      if (score > slotBestScore) {
        slotBestScore = score;
      }
    }

    // Small preference boost if Gemini also pointed at this slot via context
    if (suggestedSlotNumber && slot.slotNumber === suggestedSlotNumber) {
      slotBestScore = Math.min(0.98, Math.max(slotBestScore + 0.12, slotBestScore >= 0.35 ? 0.72 : 0.62));
    }

    // Slight tie-breaker favoring eligible (not yet won) slots
    const tieAdjusted = slotBestScore + (slot.alreadyWon ? -0.02 : 0.01);
    const bestTieAdjusted = best.score + (best.alreadyWon ? -0.02 : 0.01);

    if (tieAdjusted > bestTieAdjusted && slotBestScore >= 0.5) {
      const confidence: FuzzySlotMatch['confidence'] =
        slotBestScore >= 0.82 ? 'high' : slotBestScore >= 0.66 ? 'medium' : 'low';
      best = {
        matchedMembershipId: slot.membershipId,
        matchedSlotNumber: slot.slotNumber,
        matchedMemberName: slotLabel,
        confidence,
        score: Number(slotBestScore.toFixed(2)),
        alreadyWon: slot.alreadyWon,
        isJoint: slot.isJoint,
      };
    }
  }

  return best;
}

