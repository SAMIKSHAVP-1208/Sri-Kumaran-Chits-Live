import { Router } from 'express';
import multer from 'multer';
import Decimal from 'decimal.js';
import { Type } from '@google/genai';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  adminInvitations,
  auctions,
  auditLogs,
  businessSettings,
  chitGroups,
  customers,
  membershipCustomers,
  memberships,
  paymentRecords,
  payoutRecords,
  profiles,
  uploadedFiles,
} from '../db/schema.ts';
import { requireAdmin, requireAuth, requireOwner, type AuthRequest } from '../middleware/auth.ts';
import {
  calculateAuction,
  calculateMemberShare,
  calculatePaymentSummary,
  calculatePayoutSummary,
  generateMonthlySchedule,
  GLOBAL_INTEREST_RATE_STR,
  MAX_CUSTOMERS_PER_SLOT,
  sumMoney,
} from '../utils/chitCalculations.ts';
import { todayISO } from '../utils/formatters.ts';
import { GEMINI_AUCTION_MODEL, getGeminiClient } from '../lib/gemini.ts';
import type { AiImportDocType, AiImportedRow, ExtractedBidItem } from '../types/index.ts';
import {
  fuzzyMatchParticipantName,
  getMembershipCustomersMap,
  getOrCreateBusinessSettings,
  handleDbError,
  isValidUuid,
  normalizePhoneDigits,
  recordAuditLog,
  type MatchableSlotCandidate,
} from './helpers.ts';

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only JPG, PNG, WebP images and PDF documents up to 5 MB are allowed.'));
    }
  },
});

const proofUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mime = (file.mimetype || '').toLowerCase();
    const ext = file.originalname.toLowerCase().split('.').pop() ?? '';
    const isImage = mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif'].includes(ext);
    const isPdf = mime === 'application/pdf' || ext === 'pdf';
    const isText = mime.startsWith('text/') || ext === 'txt';
    if (isImage || isPdf || isText) {
      cb(null, true);
    } else {
      cb(new Error('Upload a WhatsApp screenshot image, PDF document, or .txt chat export (up to 10 MB).'));
    }
  },
});

function parseExtractedBidsJson(raw: string | null | undefined): ExtractedBidItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ExtractedBidItem[]) : [];
  } catch {
    return [];
  }
}

async function autoLinkPendingProfilesToCustomer(
  customer: { id: string; fullName: string; phone: string; email: string | null; isActive: boolean },
  actor: AuthRequest['profile'],
): Promise<number> {
  if (!customer.isActive) return 0;
  const cleanEmail = (customer.email ?? '').trim().toLowerCase();
  const normPhone = normalizePhoneDigits(customer.phone);
  if (!cleanEmail && !normPhone) return 0;

  const pendingRows = await db
    .select()
    .from(profiles)
    .where(
      and(
        eq(profiles.role, 'customer'),
        eq(profiles.status, 'pending'),
        isNull(profiles.customerId),
      ),
    );

  const matching = pendingRows.filter((p) => {
    const pEmail = (p.email ?? '').trim().toLowerCase();
    const pPhone = normalizePhoneDigits(p.phone);
    return (cleanEmail && pEmail === cleanEmail) || (normPhone && pPhone === normPhone);
  });

  for (const p of matching) {
    await db
      .update(profiles)
      .set({
        customerId: customer.id,
        status: 'active',
        role: 'customer',
        fullName: customer.fullName || p.fullName,
        phone: customer.phone || p.phone,
        updatedAt: new Date(),
      })
      .where(eq(profiles.id, p.id));

    await recordAuditLog({
      actor,
      action: 'AUTO_LINK_CUSTOMER',
      entityType: 'profile',
      entityId: p.id,
      summary: `Automatically linked pending login ${p.email} to member "${customer.fullName}".`,
    });
  }

  return matching.length;
}

const router = Router();
router.use(requireAuth, requireAdmin);

type AuctionRecipientSummary = {
  slotNumber: number;
  membershipId: string | null;
  names: string | null;
  isJoint: boolean;
  isWithdrawn: boolean;
  isReassigned: boolean;
};

type SlotRecipientLookup = {
  id: string;
  membershipNumber: number;
  status: string;
  isJoint: boolean;
  customers: Array<{ fullName: string }>;
};

function buildAuctionRecipientSummary(
  a: typeof auctions.$inferSelect,
  byId: Map<string, SlotRecipientLookup>,
  byNumber: Map<number, SlotRecipientLookup>,
): AuctionRecipientSummary {
  if (a.winningMembershipId) {
    const target = byId.get(a.winningMembershipId);
    if (target) {
      const liveNames = target.customers.map((c) => c.fullName).join(' & ') || null;
      return {
        slotNumber: target.membershipNumber,
        membershipId: target.id,
        names: liveNames || a.winningCustomersSnapshot || null,
        isJoint: target.isJoint,
        isWithdrawn: target.status === 'Withdrawn',
        isReassigned: target.membershipNumber !== a.monthNumber,
      };
    }
    return {
      slotNumber: a.monthNumber,
      membershipId: a.winningMembershipId,
      names: a.winningCustomersSnapshot ?? null,
      isJoint: false,
      isWithdrawn: false,
      isReassigned: false,
    };
  }

  const autoSlot = byNumber.get(a.monthNumber);
  if (autoSlot && autoSlot.status !== 'Withdrawn' && autoSlot.customers.length > 0) {
    return {
      slotNumber: autoSlot.membershipNumber,
      membershipId: autoSlot.id,
      names: autoSlot.customers.map((c) => c.fullName).join(' & '),
      isJoint: autoSlot.isJoint,
      isWithdrawn: false,
      isReassigned: false,
    };
  }

  return {
    slotNumber: a.monthNumber,
    membershipId: null,
    names: null,
    isJoint: false,
    isWithdrawn: Boolean(autoSlot && autoSlot.status === 'Withdrawn'),
    isReassigned: false,
  };
}

async function syncAuctionWinnerSnapshotsForMembership(
  executor: Pick<typeof db, 'select' | 'update'>,
  membershipId: string,
) {
  const links = await executor
    .select({ fullName: customers.fullName })
    .from(membershipCustomers)
    .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
    .where(eq(membershipCustomers.membershipId, membershipId))
    .orderBy(asc(membershipCustomers.slotPosition));

  if (links.length === 0) return;

  const snapshot = links.map((l) => l.fullName).join(' & ');
  await executor
    .update(auctions)
    .set({
      winningCustomersSnapshot: snapshot,
      updatedAt: new Date(),
    })
    .where(eq(auctions.winningMembershipId, membershipId));
}

function formatAuctionWithGroup(
  a: typeof auctions.$inferSelect,
  g: typeof chitGroups.$inferSelect,
  winningMembershipNumber: number | null,
  recipientSummary?: AuctionRecipientSummary,
) {
  const chitType = g.chitType === 'fixed' ? 'fixed' : 'auction';
  const slotsCount = a.status === 'Finalized' && a.totalSlotsSnapshot ? a.totalSlotsSnapshot : g.totalSlots;
  const preview =
    a.status === 'Finalized' && a.monthlyPayPerSlot !== null && a.cashInHand !== null
      ? {
          interestAmount: a.interestAmount ?? '0.00',
          discountMultiplier:
            a.isSpecialMonth || a.winningBidAmount !== null
              ? 0
              : slotsCount - a.monthNumber + 1,
          discountAmount: a.discountAmount ?? '0.00',
          dividendPerSlot:
            slotsCount > 0
              ? new Decimal(a.discountAmount ?? '0')
                  .div(slotsCount)
                  .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
                  .toFixed(2)
              : '0.00',
          afterDiscountAmount: a.afterDiscountAmount ?? a.chitAmountSnapshot ?? g.chitAmount,
          monthlyPayPerSlot: a.monthlyPayPerSlot,
          ownerCommission: a.ownerCommission ?? '0.00',
          cashInHand: a.cashInHand,
          isSpecialMonth: a.isSpecialMonth,
          specialMonthReason: !a.isSpecialMonth
            ? null
            : a.monthNumber === 2 && (a.durationMonthsSnapshot ?? g.durationMonths) === 2
              ? 'Second & Final Month (Special Rule)'
              : a.monthNumber === 2
                ? 'Second Month (Special Rule)'
                : 'Final Month (Special Rule)',
        }
      : calculateAuction({
          chitAmount: g.chitAmount,
          totalSlots: g.totalSlots,
          durationMonths: g.durationMonths,
          monthNumber: a.monthNumber,
          ownerCommission: g.ownerCommission,
          chitType,
        });

  return {
    id: a.id,
    chitGroupId: a.chitGroupId,
    chitGroupName: g.name,
    chitType,
    chitAmount: a.status === 'Finalized' && a.chitAmountSnapshot ? a.chitAmountSnapshot : g.chitAmount,
    totalSlots: slotsCount,
    durationMonths:
      a.status === 'Finalized' && a.durationMonthsSnapshot
        ? a.durationMonthsSnapshot
        : g.durationMonths,
    configuredCommission:
      a.status === 'Finalized' && a.ownerCommission !== null
        ? a.ownerCommission
        : g.ownerCommission,
    monthNumber: a.monthNumber,
    scheduledDate: a.scheduledDate,
    dueDate: a.dueDate,
    actualAuctionDate: a.actualAuctionDate,
    status: a.status,
    winningMembershipId: a.winningMembershipId,
    winningMembershipNumber,
    winningCustomersSnapshot: a.winningCustomersSnapshot,
    recipientSummary,
    isSpecialMonth: a.status === 'Finalized' ? a.isSpecialMonth : preview.isSpecialMonth,
    chitAmountSnapshot: a.chitAmountSnapshot,
    totalSlotsSnapshot: a.totalSlotsSnapshot,
    durationMonthsSnapshot: a.durationMonthsSnapshot,
    interestRateSnapshot: a.interestRateSnapshot,
    interestAmount: a.interestAmount,
    discountAmount: a.discountAmount,
    afterDiscountAmount: a.afterDiscountAmount,
    monthlyPayPerSlot: a.monthlyPayPerSlot,
    ownerCommission: a.ownerCommission,
    cashInHand: a.cashInHand,
    winningBidAmount: a.winningBidAmount,
    extractedBids: parseExtractedBidsJson(a.extractedBidsJson),
    remarks: a.remarks,
    finalizedAt: a.finalizedAt ? a.finalizedAt.toISOString() : null,
    preview,
  };
}

// ---------- DASHBOARD ----------
router.get('/dashboard', async (_req: AuthRequest, res) => {
  try {
    const today = todayISO();
    const [allGroups, allCustomers, allMemberships, allMc, allAuctions, allPayments, pendingProfiles] =
      await Promise.all([
        db.select().from(chitGroups).orderBy(desc(chitGroups.createdAt)),
        db.select().from(customers).orderBy(desc(customers.createdAt)),
        db.select().from(memberships),
        db.select().from(membershipCustomers),
        db.select().from(auctions).orderBy(asc(auctions.scheduledDate), asc(auctions.monthNumber)),
        db.select().from(paymentRecords).orderBy(desc(paymentRecords.paymentDate), desc(paymentRecords.createdAt)),
        db
          .select({ id: profiles.id })
          .from(profiles)
          .where(and(eq(profiles.role, 'customer'), eq(profiles.status, 'pending'))),
      ]);

    const visibleGroups = allGroups.filter((g) => !g.isArchived);
    const activeChits = visibleGroups.filter((g) => g.status === 'Active').length;
    const upcomingChits = visibleGroups.filter(
      (g) => g.status === 'Upcoming' || g.status === 'Registration Open',
    ).length;
    const totalMembers = allCustomers.filter((c) => c.isActive).length;
    const totalActiveSlots = allMemberships.filter((m) => m.status === 'Active').length;

    const todaysCollections = sumMoney(
      allPayments.filter((p) => p.paymentDate === today).map((p) => p.amount),
    );

    const groupMap = new Map(allGroups.map((g) => [g.id, g]));
    const customerMap = new Map(allCustomers.map((c) => [c.id, c]));
    const membershipMap = new Map(allMemberships.map((m) => [m.id, m]));

    // Compute pending collections across finalized auctions for non-withdrawn memberships
    let pendingDec = new Decimal(0);
    const finalizedAuctions = allAuctions.filter((a) => a.status === 'Finalized');

    const paymentsByAuctionMembership = new Map<string, string[]>();
    for (const p of allPayments) {
      const key = `${p.auctionId}:${p.membershipId}`;
      const list = paymentsByAuctionMembership.get(key) ?? [];
      list.push(p.amount);
      paymentsByAuctionMembership.set(key, list);
    }

    const expectedByGroup = new Map<string, Decimal>();
    const collectedByGroup = new Map<string, Decimal>();
    for (const p of allPayments) {
      const prev = collectedByGroup.get(p.chitGroupId) ?? new Decimal(0);
      collectedByGroup.set(p.chitGroupId, prev.plus(p.amount));
    }

    for (const a of finalizedAuctions) {
      const expectedPerSlot = new Decimal(a.monthlyPayPerSlot ?? '0');
      const groupMemberships = allMemberships.filter(
        (m) => m.chitGroupId === a.chitGroupId && m.status !== 'Withdrawn',
      );
      const prevExpected = expectedByGroup.get(a.chitGroupId) ?? new Decimal(0);
      expectedByGroup.set(
        a.chitGroupId,
        prevExpected.plus(expectedPerSlot.times(groupMemberships.length)),
      );

      for (const m of groupMemberships) {
        const paidList = paymentsByAuctionMembership.get(`${a.id}:${m.id}`) ?? [];
        const summary = calculatePaymentSummary(expectedPerSlot, paidList, a.dueDate, today);
        pendingDec = pendingDec.plus(summary.remainingBalance);
      }
    }

    const upcomingAuctionsList = allAuctions
      .filter((a) => {
        const g = groupMap.get(a.chitGroupId);
        return (
          a.status === 'Scheduled' &&
          g &&
          !g.isArchived &&
          g.status !== 'Closed' &&
          g.status !== 'Completed'
        );
      })
      .slice(0, 6)
      .map((a) => {
        const g = groupMap.get(a.chitGroupId)!;
        const chitType = g.chitType === 'fixed' ? 'fixed' : 'auction';
        const preview = calculateAuction({
          chitAmount: g.chitAmount,
          totalSlots: g.totalSlots,
          durationMonths: g.durationMonths,
          monthNumber: a.monthNumber,
          ownerCommission: g.ownerCommission,
          chitType,
        });
        return {
          id: a.id,
          chitGroupId: g.id,
          chitGroupName: g.name,
          chitType,
          monthNumber: a.monthNumber,
          durationMonths: g.durationMonths,
          scheduledDate: a.scheduledDate,
          isSpecialMonth: preview.isSpecialMonth,
          monthlyPayPerSlot: preview.monthlyPayPerSlot,
          cashInHand: preview.cashInHand,
        };
      });

    const totalUpcomingAuctions = allAuctions.filter((a) => {
      const g = groupMap.get(a.chitGroupId);
      return (
        a.status === 'Scheduled' &&
        g &&
        !g.isArchived &&
        g.status !== 'Closed' &&
        g.status !== 'Completed'
      );
    }).length;

    const recentPayments = allPayments.slice(0, 8).map((p) => ({
      id: p.id,
      chitGroupName: groupMap.get(p.chitGroupId)?.name ?? 'Unknown Chit',
      monthNumber: p.monthNumber,
      membershipNumber: membershipMap.get(p.membershipId)?.membershipNumber ?? 0,
      paidByCustomerName: customerMap.get(p.paidByCustomerId)?.fullName ?? 'Member',
      amount: p.amount,
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod,
      referenceNumber: p.referenceNumber,
    }));

    const recentMembers = allCustomers.slice(0, 6).map((c) => ({
      id: c.id,
      fullName: c.fullName,
      phone: c.phone,
      isActive: c.isActive,
      membershipCount: allMc.filter((link) => link.customerId === c.id).length,
      createdAt: c.createdAt.toISOString(),
    }));

    const chitSummaries = visibleGroups.slice(0, 6).map((g) => {
      const groupMemberships = allMemberships.filter(
        (m) => m.chitGroupId === g.id && m.status !== 'Withdrawn',
      );
      const groupMemberIds = new Set(groupMemberships.map((m) => m.id));
      const uniqueCustomers = new Set(
        allMc.filter((l) => groupMemberIds.has(l.membershipId)).map((l) => l.customerId),
      );
      const finalizedCount = finalizedAuctions.filter((a) => a.chitGroupId === g.id).length;
      return {
        id: g.id,
        name: g.name,
        chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
        chitAmount: g.chitAmount,
        durationMonths: g.durationMonths,
        totalSlots: g.totalSlots,
        filledSlots: groupMemberships.length,
        individualCustomerCount: uniqueCustomers.size,
        finalizedAuctions: finalizedCount,
        status: g.status,
        totalExpected: (expectedByGroup.get(g.id) ?? new Decimal(0)).toFixed(2),
        totalCollected: (collectedByGroup.get(g.id) ?? new Decimal(0)).toFixed(2),
      };
    });

    // Monthly collection overview for the last 6 months
    const now = new Date();
    const monthlyCollections: Array<{ monthKey: string; label: string; amount: string }> = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-IN', {
        month: 'short',
        year: '2-digit',
        timeZone: 'UTC',
      });
      const total = sumMoney(
        allPayments.filter((p) => p.paymentDate.startsWith(key)).map((p) => p.amount),
      );
      monthlyCollections.push({ monthKey: key, label, amount: total });
    }

    res.json({
      summary: {
        activeChits,
        upcomingChits,
        totalMembers,
        totalActiveSlots,
        todaysCollections,
        pendingCollections: pendingDec.toFixed(2),
        upcomingAuctions: totalUpcomingAuctions,
        pendingApprovals: pendingProfiles.length,
      },
      recentPayments,
      upcomingAuctions: upcomingAuctionsList,
      recentMembers,
      chitSummaries,
      monthlyCollections,
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load dashboard summary.');
  }
});

// ---------- CHIT GROUPS ----------
router.get('/chit-groups', async (req: AuthRequest, res) => {
  try {
    const includeArchived = req.query['includeArchived'] === 'true';
    const [groups, allMemberships, allMc, allAuctions, allPayments] = await Promise.all([
      db.select().from(chitGroups).orderBy(desc(chitGroups.createdAt)),
      db.select().from(memberships),
      db.select().from(membershipCustomers),
      db.select().from(auctions),
      db.select().from(paymentRecords),
    ]);

    const filtered = includeArchived ? groups : groups.filter((g) => !g.isArchived);

    const items = filtered.map((g) => {
      const gMemberships = allMemberships.filter(
        (m) => m.chitGroupId === g.id && m.status !== 'Withdrawn',
      );
      const mIds = new Set(gMemberships.map((m) => m.id));
      const individualCount = new Set(
        allMc.filter((l) => mIds.has(l.membershipId)).map((l) => l.customerId),
      ).size;
      const gFinalized = allAuctions.filter(
        (a) => a.chitGroupId === g.id && a.status === 'Finalized',
      );
      const totalExpected = sumMoney(
        gFinalized.map((a) => new Decimal(a.monthlyPayPerSlot ?? '0').times(gMemberships.length)),
      );
      const totalCollected = sumMoney(
        allPayments.filter((p) => p.chitGroupId === g.id).map((p) => p.amount),
      );

      return {
        id: g.id,
        name: g.name,
        chitAmount: g.chitAmount,
        durationMonths: g.durationMonths,
        totalSlots: g.totalSlots,
        startDate: g.startDate,
        monthlyDueDay: g.monthlyDueDay,
        auctionDay: g.auctionDay,
        ownerCommission: g.ownerCommission,
        interestRate: g.interestRate,
        chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
        status: g.status,
        isArchived: g.isArchived,
        notes: g.notes,
        filledSlots: gMemberships.length,
        individualCustomerCount: individualCount,
        finalizedAuctions: gFinalized.length,
        totalExpected,
        totalCollected,
        createdAt: g.createdAt.toISOString(),
      };
    });

    res.json({ chitGroups: items });
  } catch (error) {
    handleDbError(res, error, 'Unable to load chit groups.');
  }
});

router.post('/chit-groups', async (req: AuthRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const name = String(body.name ?? '').trim();
    const chitAmountRaw = String(body.chitAmount ?? '').trim();
    const durationMonths = Number(body.durationMonths);
    const totalSlots = Number(body.totalSlots);
    const startDate = String(body.startDate ?? '').trim();
    const monthlyDueDay = Number(body.monthlyDueDay);
    const auctionDay = Number(body.auctionDay);
    const chitType = body.chitType === 'fixed' ? 'fixed' : 'auction';
    const ownerCommissionRaw =
      body.ownerCommission !== undefined && body.ownerCommission !== ''
        ? String(body.ownerCommission).trim()
        : '2000';
    const status = String(body.status ?? 'Upcoming');
    const notes = String(body.notes ?? '').trim();

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Please provide a unique chit name.' });
      return;
    }

    let chitAmountDec: Decimal;
    let commissionDec: Decimal;
    try {
      chitAmountDec = new Decimal(chitAmountRaw);
      commissionDec = new Decimal(ownerCommissionRaw);
    } catch {
      res.status(400).json({ error: 'Please enter valid numeric amounts.' });
      return;
    }

    if (chitAmountDec.lte(0)) {
      res.status(400).json({ error: 'Chit amount must be greater than zero.' });
      return;
    }
    if (commissionDec.lt(0)) {
      res.status(400).json({ error: 'Owner commission cannot be negative.' });
      return;
    }
    if (!Number.isInteger(durationMonths) || durationMonths < 1 || durationMonths > 120) {
      res.status(400).json({ error: 'Duration must be between 1 and 120 months.' });
      return;
    }
    if (!Number.isInteger(totalSlots) || totalSlots < 1 || totalSlots > 500) {
      res.status(400).json({ error: 'Total membership slots must be between 1 and 500.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      res.status(400).json({ error: 'Start date must be in YYYY-MM-DD format.' });
      return;
    }
    if (!Number.isInteger(monthlyDueDay) || monthlyDueDay < 1 || monthlyDueDay > 28) {
      res.status(400).json({ error: 'Monthly due day must be between 1 and 28.' });
      return;
    }
    if (!Number.isInteger(auctionDay) || auctionDay < 1 || auctionDay > 28) {
      res.status(400).json({ error: 'Auction day must be between 1 and 28.' });
      return;
    }

    const allowedStatuses = new Set([
      'Upcoming',
      'Registration Open',
      'Active',
      'Completed',
      'Closed',
    ]);
    if (!allowedStatuses.has(status)) {
      res.status(400).json({ error: 'Invalid chit group status.' });
      return;
    }

    const scheduleRows = generateMonthlySchedule(
      startDate,
      durationMonths,
      auctionDay,
      monthlyDueDay,
      chitType,
    );

    const created = await db.transaction(async (tx) => {
      const [group] = await tx
        .insert(chitGroups)
        .values({
          name,
          chitAmount: chitAmountDec.toFixed(2),
          durationMonths,
          totalSlots,
          startDate,
          monthlyDueDay,
          auctionDay,
          ownerCommission: commissionDec.toFixed(2),
          interestRate: GLOBAL_INTEREST_RATE_STR,
          chitType,
          status,
          notes,
          createdBy: req.profile!.id,
        })
        .returning();

      await tx.insert(auctions).values(
        scheduleRows.map((row) => ({
          chitGroupId: group.id,
          monthNumber: row.monthNumber,
          scheduledDate: row.scheduledDate,
          dueDate: row.dueDate,
          isSpecialMonth: row.isSpecialMonth,
          status: 'Scheduled',
        })),
      );

      return group;
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'CREATE_CHIT_GROUP',
      entityType: 'chit_group',
      entityId: created.id,
      summary: `Created ${chitType === 'fixed' ? 'fixed payment' : 'auction-based'} chit group "${created.name}" with ${durationMonths} monthly slots.`,
      details: {
        name: created.name,
        chitType,
        chitAmount: created.chitAmount,
        durationMonths,
        totalSlots,
        ownerCommission: created.ownerCommission,
      },
    });

    res.status(201).json({ chitGroup: created });
  } catch (error) {
    handleDbError(res, error, 'Unable to create chit group.');
  }
});

router.get('/chit-groups/:id', async (req: AuthRequest, res) => {
  try {
    const groupId = String(req.params['id'] ?? '');
    if (!isValidUuid(groupId)) {
      res.status(400).json({ error: 'Invalid chit group reference.' });
      return;
    }

    const [group] = await db.select().from(chitGroups).where(eq(chitGroups.id, groupId)).limit(1);
    if (!group) {
      res.status(404).json({ error: 'Chit group not found.' });
      return;
    }

    const [groupMemberships, groupAuctions, groupPayments, groupPayouts] = await Promise.all([
      db
        .select()
        .from(memberships)
        .where(eq(memberships.chitGroupId, groupId))
        .orderBy(asc(memberships.membershipNumber)),
      db
        .select()
        .from(auctions)
        .where(eq(auctions.chitGroupId, groupId))
        .orderBy(asc(auctions.monthNumber)),
      db
        .select()
        .from(paymentRecords)
        .where(eq(paymentRecords.chitGroupId, groupId))
        .orderBy(desc(paymentRecords.paymentDate), desc(paymentRecords.createdAt)),
      db
        .select()
        .from(payoutRecords)
        .where(eq(payoutRecords.chitGroupId, groupId))
        .orderBy(desc(payoutRecords.payoutDate), desc(payoutRecords.createdAt)),
    ]);

    const membershipIds = groupMemberships.map((m) => m.id);
    const mcMap = await getMembershipCustomersMap(membershipIds);

    const wonByMembership = new Map<string, number>();
    for (const a of groupAuctions) {
      if (a.status === 'Finalized' && a.winningMembershipId) {
        wonByMembership.set(a.winningMembershipId, a.monthNumber);
      }
    }

    const membershipNumberMap = new Map(groupMemberships.map((m) => [m.id, m.membershipNumber]));

    const hydratedMemberships = groupMemberships.map((m) => {
      const linked = mcMap.get(m.id) ?? [];
      return {
        id: m.id,
        chitGroupId: m.chitGroupId,
        membershipNumber: m.membershipNumber,
        joiningDate: m.joiningDate,
        status: m.status,
        notes: m.notes,
        isJoint: linked.length === 2,
        hasWon: wonByMembership.has(m.id),
        wonMonthNumber: wonByMembership.get(m.id) ?? null,
        customers: linked,
      };
    });

    const membershipByIdMap = new Map(hydratedMemberships.map((m) => [m.id, m]));
    const membershipByNumberMap = new Map(
      hydratedMemberships.map((m) => [m.membershipNumber, m]),
    );

    const hydratedAuctions = groupAuctions.map((a) =>
      formatAuctionWithGroup(
        a,
        group,
        a.winningMembershipId ? (membershipNumberMap.get(a.winningMembershipId) ?? null) : null,
        buildAuctionRecipientSummary(a, membershipByIdMap, membershipByNumberMap),
      ),
    );

    // Fetch names for customer payers/payees, recorders, and uploaded files
    const customerIds = new Set<string>();
    const profileIds = new Set<string>();
    const fileIds = new Set<string>();
    for (const p of groupPayments) {
      customerIds.add(p.paidByCustomerId);
      if (p.recordedBy) profileIds.add(p.recordedBy);
      if (p.receiptFileId) fileIds.add(p.receiptFileId);
    }
    for (const po of groupPayouts) {
      if (po.paidToCustomerId) customerIds.add(po.paidToCustomerId);
      if (po.recordedBy) profileIds.add(po.recordedBy);
      if (po.proofFileId) fileIds.add(po.proofFileId);
    }

    const [custRows, profRows, fileRows] = await Promise.all([
      customerIds.size
        ? db
            .select({ id: customers.id, fullName: customers.fullName })
            .from(customers)
            .where(inArray(customers.id, [...customerIds]))
        : [],
      profileIds.size
        ? db
            .select({ id: profiles.id, fullName: profiles.fullName, email: profiles.email })
            .from(profiles)
            .where(inArray(profiles.id, [...profileIds]))
        : [],
      fileIds.size
        ? db
            .select({ id: uploadedFiles.id, fileName: uploadedFiles.fileName })
            .from(uploadedFiles)
            .where(inArray(uploadedFiles.id, [...fileIds]))
        : [],
    ]);

    const custNameMap = new Map(custRows.map((c) => [c.id, c.fullName]));
    const profNameMap = new Map(profRows.map((p) => [p.id, p.fullName || p.email]));
    const fileNameMap = new Map(fileRows.map((f) => [f.id, f.fileName]));

    const activeMemberships = hydratedMemberships.filter((m) => m.status !== 'Withdrawn');
    const uniqueCustomerIds = new Set(
      activeMemberships.flatMap((m) => m.customers.map((c) => c.customerId)),
    );

    const finalizedAuctions = hydratedAuctions.filter((a) => a.status === 'Finalized');
    const totalExpected = sumMoney(
      finalizedAuctions.map((a) =>
        new Decimal(a.monthlyPayPerSlot ?? '0').times(activeMemberships.length),
      ),
    );
    const totalCollected = sumMoney(groupPayments.map((p) => p.amount));

    // Winner payout summaries for finalized auctions
    const winnerPayouts = finalizedAuctions
      .filter((a) => a.winningMembershipId)
      .map((a) => {
        const linkedCustomers = (mcMap.get(a.winningMembershipId!) ?? []).map((c) => ({
          customerId: c.customerId,
          fullName: c.fullName,
          phone: c.phone,
        }));
        const entries = groupPayouts
          .filter((po) => po.auctionId === a.id)
          .map((po) => ({
            id: po.id,
            chitGroupId: po.chitGroupId,
            chitGroupName: group.name,
            auctionId: po.auctionId,
            monthNumber: a.monthNumber,
            membershipId: po.membershipId,
            membershipNumber: membershipNumberMap.get(po.membershipId) ?? 0,
            paidToCustomerId: po.paidToCustomerId,
            paidToCustomerName: po.paidToCustomerId
              ? (custNameMap.get(po.paidToCustomerId) ?? null)
              : null,
            amount: po.amount,
            payoutDate: po.payoutDate,
            paymentMethod: po.paymentMethod,
            referenceNumber: po.referenceNumber,
            remarks: po.remarks,
            proofFileId: po.proofFileId,
            proofFileName: po.proofFileId ? (fileNameMap.get(po.proofFileId) ?? null) : null,
            recordedByName: po.recordedBy ? (profNameMap.get(po.recordedBy) ?? null) : null,
            createdAt: po.createdAt.toISOString(),
          }));

        const summary = calculatePayoutSummary(
          a.cashInHand ?? '0',
          entries.map((e) => e.amount),
        );

        return {
          auctionId: a.id,
          chitGroupId: group.id,
          chitGroupName: group.name,
          monthNumber: a.monthNumber,
          auctionDate: a.actualAuctionDate ?? a.scheduledDate,
          membershipId: a.winningMembershipId!,
          membershipNumber: a.winningMembershipNumber ?? 0,
          winnerNames:
            a.winningCustomersSnapshot ||
            linkedCustomers.map((c) => c.fullName).join(' & ') ||
            'Winner',
          winnerCustomers: linkedCustomers,
          isJoint: linkedCustomers.length === 2,
          cashInHand: summary.cashInHand,
          perMemberCashInHand: calculateMemberShare(summary.cashInHand, linkedCustomers.length === 2),
          totalPaid: summary.totalPaid,
          remainingBalance: summary.remainingBalance,
          excessAmount: summary.excessAmount,
          status: summary.status,
          payouts: entries,
        };
      });

    res.json({
      chitGroup: {
        id: group.id,
        name: group.name,
        chitAmount: group.chitAmount,
        durationMonths: group.durationMonths,
        totalSlots: group.totalSlots,
        startDate: group.startDate,
        monthlyDueDay: group.monthlyDueDay,
        auctionDay: group.auctionDay,
        ownerCommission: group.ownerCommission,
        interestRate: group.interestRate,
        chitType: group.chitType === 'fixed' ? 'fixed' : 'auction',
        status: group.status,
        isArchived: group.isArchived,
        notes: group.notes,
        filledSlots: activeMemberships.length,
        individualCustomerCount: uniqueCustomerIds.size,
        finalizedAuctions: finalizedAuctions.length,
        totalExpected,
        totalCollected,
        createdAt: group.createdAt.toISOString(),
      },
      memberships: hydratedMemberships,
      auctions: hydratedAuctions,
      winnerPayouts,
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load chit group details.');
  }
});

router.put('/chit-groups/:id', async (req: AuthRequest, res) => {
  try {
    const groupId = String(req.params['id'] ?? '');
    if (!isValidUuid(groupId)) {
      res.status(400).json({ error: 'Invalid chit group reference.' });
      return;
    }

    const [existing] = await db.select().from(chitGroups).where(eq(chitGroups.id, groupId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Chit group not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const name = body.name !== undefined ? String(body.name).trim() : existing.name;
    const status = body.status !== undefined ? String(body.status) : existing.status;
    const notes = body.notes !== undefined ? String(body.notes).trim() : existing.notes;
    const monthlyDueDay =
      body.monthlyDueDay !== undefined ? Number(body.monthlyDueDay) : existing.monthlyDueDay;
    const auctionDay =
      body.auctionDay !== undefined ? Number(body.auctionDay) : existing.auctionDay;
    const ownerCommission =
      body.ownerCommission !== undefined
        ? new Decimal(String(body.ownerCommission)).toFixed(2)
        : existing.ownerCommission;

    const [finalizedRow, membershipCountRow] = await Promise.all([
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(auctions)
        .where(and(eq(auctions.chitGroupId, groupId), eq(auctions.status, 'Finalized'))),
      db
        .select({
          count: sql<number>`count(*)::int`,
          maxSlot: sql<number>`coalesce(max(${memberships.membershipNumber}), 0)::int`,
        })
        .from(memberships)
        .where(and(eq(memberships.chitGroupId, groupId), sql`${memberships.status} != 'Withdrawn'`)),
    ]);

    const hasFinalized = (finalizedRow[0]?.count ?? 0) > 0;
    const filledSlots = membershipCountRow[0]?.count ?? 0;
    const maxAssignedSlot = membershipCountRow[0]?.maxSlot ?? 0;
    const minRequiredSlots = Math.max(filledSlots, maxAssignedSlot, 1);

    let totalSlots = existing.totalSlots;
    if (body.totalSlots !== undefined && Number(body.totalSlots) !== existing.totalSlots) {
      const requested = Number(body.totalSlots);
      if (hasFinalized) {
        res.status(409).json({
          error: 'Total membership slots cannot be changed after an auction has been finalized.',
        });
        return;
      }
      if (!Number.isInteger(requested) || requested < minRequiredSlots) {
        res.status(400).json({
          error:
            maxAssignedSlot > filledSlots
              ? `Total slots cannot be less than the highest assigned slot number (Slot #${maxAssignedSlot}).`
              : `Total slots must be at least the ${filledSlots} currently enrolled slot(s).`,
        });
        return;
      }
      totalSlots = requested;
    }

    let chitAmount = existing.chitAmount;
    if (body.chitAmount !== undefined && !new Decimal(String(body.chitAmount)).eq(existing.chitAmount)) {
      if (hasFinalized) {
        res.status(409).json({
          error: 'Chit amount cannot be changed after an auction has been finalized.',
        });
        return;
      }
      const amtDec = new Decimal(String(body.chitAmount));
      if (amtDec.lte(0)) {
        res.status(400).json({ error: 'Chit amount must be greater than zero.' });
        return;
      }
      chitAmount = amtDec.toFixed(2);
    }

    const existingType: 'auction' | 'fixed' = existing.chitType === 'fixed' ? 'fixed' : 'auction';
    let chitType: 'auction' | 'fixed' = existingType;
    if (body.chitType === 'auction' || body.chitType === 'fixed') {
      if (body.chitType !== existingType && hasFinalized) {
        res.status(409).json({
          error: 'Chit type cannot be changed after a month has been finalized.',
        });
        return;
      }
      chitType = body.chitType;
    }

    const effectiveCommission = ownerCommission;
    const effectiveInterestRate = GLOBAL_INTEREST_RATE_STR;

    if (!name || name.length < 2) {
      res.status(400).json({ error: 'Chit name is required.' });
      return;
    }
    if (new Decimal(effectiveCommission).lt(0)) {
      res.status(400).json({ error: 'Owner commission cannot be negative.' });
      return;
    }
    if (!Number.isInteger(monthlyDueDay) || monthlyDueDay < 1 || monthlyDueDay > 28) {
      res.status(400).json({ error: 'Monthly due day must be between 1 and 28.' });
      return;
    }
    if (!Number.isInteger(auctionDay) || auctionDay < 1 || auctionDay > 28) {
      res.status(400).json({ error: 'Auction / payout day must be between 1 and 28.' });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(chitGroups)
        .set({
          name,
          chitAmount,
          totalSlots,
          monthlyDueDay,
          auctionDay,
          chitType,
          ownerCommission: effectiveCommission,
          interestRate: effectiveInterestRate,
          status,
          notes,
          updatedAt: new Date(),
        })
        .where(eq(chitGroups.id, groupId))
        .returning();

      // Keep isSpecialMonth accurate (Month 2 and Final Month N) on unfinalized scheduled rows
      const scheduledRows = await tx
        .select({
          id: auctions.id,
          monthNumber: auctions.monthNumber,
          isSpecialMonth: auctions.isSpecialMonth,
        })
        .from(auctions)
        .where(and(eq(auctions.chitGroupId, groupId), eq(auctions.status, 'Scheduled')));
      for (const sRow of scheduledRows) {
        const isSpecial = sRow.monthNumber === 2 || sRow.monthNumber === existing.durationMonths;
        if (sRow.isSpecialMonth !== isSpecial) {
          await tx
            .update(auctions)
            .set({ isSpecialMonth: isSpecial, updatedAt: new Date() })
            .where(eq(auctions.id, sRow.id));
        }
      }

      return row;
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_CHIT_GROUP',
      entityType: 'chit_group',
      entityId: updated.id,
      summary: `Updated chit group "${updated.name}" (status: ${updated.status}, commission: ₹${updated.ownerCommission}).`,
      details: {
        previousCommission: existing.ownerCommission,
        newCommission: updated.ownerCommission,
        previousStatus: existing.status,
        newStatus: updated.status,
      },
    });

    res.json({ chitGroup: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update chit group.');
  }
});

router.post('/chit-groups/:id/archive', async (req: AuthRequest, res) => {
  try {
    const groupId = String(req.params['id'] ?? '');
    if (!isValidUuid(groupId)) {
      res.status(400).json({ error: 'Invalid chit group reference.' });
      return;
    }
    const isArchived = Boolean((req.body as { isArchived?: boolean }).isArchived ?? true);
    const [updated] = await db
      .update(chitGroups)
      .set({ isArchived, updatedAt: new Date() })
      .where(eq(chitGroups.id, groupId))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Chit group not found.' });
      return;
    }
    await recordAuditLog({
      actor: req.profile,
      action: isArchived ? 'ARCHIVE_CHIT_GROUP' : 'UNARCHIVE_CHIT_GROUP',
      entityType: 'chit_group',
      entityId: updated.id,
      summary: `${isArchived ? 'Archived' : 'Restored'} chit group "${updated.name}".`,
    });
    res.json({ chitGroup: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to archive chit group.');
  }
});

router.delete('/chit-groups/:id', async (req: AuthRequest, res) => {
  try {
    const groupId = String(req.params['id'] ?? '');
    if (!isValidUuid(groupId)) {
      res.status(400).json({ error: 'Invalid chit group reference.' });
      return;
    }
    const [group] = await db.select().from(chitGroups).where(eq(chitGroups.id, groupId)).limit(1);
    if (!group) {
      res.status(404).json({ error: 'Chit group not found.' });
      return;
    }
    const [mCount, pCount, poCount, aCount] = await Promise.all([
      db.select({ count: sql<number>`count(*)::int` }).from(memberships).where(eq(memberships.chitGroupId, groupId)),
      db.select({ count: sql<number>`count(*)::int` }).from(paymentRecords).where(eq(paymentRecords.chitGroupId, groupId)),
      db.select({ count: sql<number>`count(*)::int` }).from(payoutRecords).where(eq(payoutRecords.chitGroupId, groupId)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(auctions)
        .where(and(eq(auctions.chitGroupId, groupId), eq(auctions.status, 'Finalized'))),
    ]);

    if (
      (mCount[0]?.count ?? 0) > 0 ||
      (pCount[0]?.count ?? 0) > 0 ||
      (poCount[0]?.count ?? 0) > 0 ||
      (aCount[0]?.count ?? 0) > 0
    ) {
      res.status(409).json({
        error:
          'This chit group has existing memberships or financial records and cannot be permanently deleted. Close or archive it instead.',
      });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.delete(auctions).where(eq(auctions.chitGroupId, groupId));
      await tx.delete(chitGroups).where(eq(chitGroups.id, groupId));
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'DELETE_CHIT_GROUP',
      entityType: 'chit_group',
      entityId: groupId,
      summary: `Deleted unused chit group "${group.name}".`,
    });
    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Unable to delete chit group.');
  }
});

// ---------- CUSTOMERS ----------
router.get('/customers', async (req: AuthRequest, res) => {
  try {
    const search = String(req.query['search'] ?? '').trim().toLowerCase();
    const statusFilter = String(req.query['status'] ?? 'all');

    const [allCustomers, allLinks, linkedProfiles] = await Promise.all([
      db.select().from(customers).orderBy(asc(customers.fullName)),
      db.select().from(membershipCustomers),
      db
        .select({ customerId: profiles.customerId })
        .from(profiles)
        .where(eq(profiles.status, 'active')),
    ]);

    const linkedCustomerSet = new Set(
      linkedProfiles.map((p) => p.customerId).filter((id): id is string => Boolean(id)),
    );

    const list = allCustomers
      .filter((c) => {
        if (statusFilter === 'active' && !c.isActive) return false;
        if (statusFilter === 'inactive' && c.isActive) return false;
        if (search) {
          const hay = `${c.fullName} ${c.phone} ${c.email ?? ''} ${c.address}`.toLowerCase();
          return hay.includes(search);
        }
        return true;
      })
      .map((c) => ({
        id: c.id,
        fullName: c.fullName,
        phone: c.phone,
        email: c.email,
        address: c.address,
        nomineeName: c.nomineeName,
        nomineeContact: c.nomineeContact,
        occupation: c.occupation,
        notes: c.notes,
        isActive: c.isActive,
        membershipCount: allLinks.filter((l) => l.customerId === c.id).length,
        hasLinkedLogin: linkedCustomerSet.has(c.id),
        createdAt: c.createdAt.toISOString(),
      }));

    res.json({ customers: list });
  } catch (error) {
    handleDbError(res, error, 'Unable to load customers.');
  }
});

router.post('/customers', async (req: AuthRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const fullName = String(body.fullName ?? '').trim();
    const phone = String(body.phone ?? '').trim();
    const emailRaw = String(body.email ?? '').trim().toLowerCase();
    const email = emailRaw || null;
    const address = String(body.address ?? '').trim();
    const nomineeName = String(body.nomineeName ?? '').trim();
    const nomineeContact = String(body.nomineeContact ?? '').trim();
    const occupation = String(body.occupation ?? '').trim();
    const notes = String(body.notes ?? '').trim();
    const confirmDuplicate = Boolean(body.confirmDuplicate);

    if (!fullName || fullName.length < 2) {
      res.status(400).json({ error: 'Customer full name is required.' });
      return;
    }
    if (!phone || phone.length < 7) {
      res.status(400).json({ error: 'A valid phone number is required.' });
      return;
    }

    if (!confirmDuplicate) {
      const existing = await db
        .select({ id: customers.id, fullName: customers.fullName })
        .from(customers)
        .where(eq(customers.phone, phone))
        .limit(1);
      if (existing[0]) {
        res.status(409).json({
          code: 'DUPLICATE_CUSTOMER_PHONE',
          error: `A customer named "${existing[0].fullName}" already uses phone number ${phone}. Select their existing profile instead, or confirm to add separately.`,
          existingCustomerId: existing[0].id,
        });
        return;
      }
    }

    const [created] = await db
      .insert(customers)
      .values({
        fullName,
        phone,
        email,
        address,
        nomineeName,
        nomineeContact,
        occupation,
        notes,
      })
      .returning();

    const autoLinkedCount = await autoLinkPendingProfilesToCustomer(created, req.profile);

    await recordAuditLog({
      actor: req.profile,
      action: 'CREATE_CUSTOMER',
      entityType: 'customer',
      entityId: created.id,
      summary: `Added customer "${created.fullName}" (${created.phone}).`,
    });

    res.status(201).json({ customer: created, autoLinkedCount });
  } catch (error) {
    handleDbError(res, error, 'Unable to create customer.');
  }
});

router.get('/customers/:id', async (req: AuthRequest, res) => {
  try {
    const customerId = String(req.params['id'] ?? '');
    if (!isValidUuid(customerId)) {
      res.status(400).json({ error: 'Invalid customer reference.' });
      return;
    }
    const [customer] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
    if (!customer) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const links = await db
      .select({ membershipId: membershipCustomers.membershipId })
      .from(membershipCustomers)
      .where(eq(membershipCustomers.customerId, customerId));
    const mIds = links.map((l) => l.membershipId);

    const [mRows, mcMap, linkedAccounts, recentPayments] = await Promise.all([
      mIds.length
        ? db
            .select({
              id: memberships.id,
              chitGroupId: memberships.chitGroupId,
              chitGroupName: chitGroups.name,
              chitAmount: chitGroups.chitAmount,
              durationMonths: chitGroups.durationMonths,
              chitStatus: chitGroups.status,
              membershipNumber: memberships.membershipNumber,
              joiningDate: memberships.joiningDate,
              status: memberships.status,
              notes: memberships.notes,
            })
            .from(memberships)
            .innerJoin(chitGroups, eq(memberships.chitGroupId, chitGroups.id))
            .where(inArray(memberships.id, mIds))
            .orderBy(asc(chitGroups.name))
        : [],
      getMembershipCustomersMap(mIds),
      db
        .select({
          id: profiles.id,
          email: profiles.email,
          status: profiles.status,
          createdAt: profiles.createdAt,
        })
        .from(profiles)
        .where(eq(profiles.customerId, customerId)),
      db
        .select({
          id: paymentRecords.id,
          chitGroupName: chitGroups.name,
          monthNumber: paymentRecords.monthNumber,
          membershipNumber: memberships.membershipNumber,
          amount: paymentRecords.amount,
          paymentDate: paymentRecords.paymentDate,
          paymentMethod: paymentRecords.paymentMethod,
          referenceNumber: paymentRecords.referenceNumber,
        })
        .from(paymentRecords)
        .innerJoin(chitGroups, eq(paymentRecords.chitGroupId, chitGroups.id))
        .innerJoin(memberships, eq(paymentRecords.membershipId, memberships.id))
        .where(eq(paymentRecords.paidByCustomerId, customerId))
        .orderBy(desc(paymentRecords.paymentDate))
        .limit(20),
    ]);

    const customerMemberships = mRows.map((m) => {
      const members = mcMap.get(m.id) ?? [];
      return {
        ...m,
        isJoint: members.length === 2,
        customers: members,
      };
    });

    res.json({
      customer,
      memberships: customerMemberships,
      linkedAccounts,
      paymentsMade: recentPayments,
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load customer profile.');
  }
});

router.put('/customers/:id', async (req: AuthRequest, res) => {
  try {
    const customerId = String(req.params['id'] ?? '');
    if (!isValidUuid(customerId)) {
      res.status(400).json({ error: 'Invalid customer reference.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const fullName = String(body.fullName ?? '').trim();
    const phone = String(body.phone ?? '').trim();
    const emailRaw = String(body.email ?? '').trim().toLowerCase();

    if (!fullName || !phone) {
      res.status(400).json({ error: 'Full name and phone number are required.' });
      return;
    }

    const [updated] = await db
      .update(customers)
      .set({
        fullName,
        phone,
        email: emailRaw || null,
        address: String(body.address ?? '').trim(),
        nomineeName: String(body.nomineeName ?? '').trim(),
        nomineeContact: String(body.nomineeContact ?? '').trim(),
        occupation: String(body.occupation ?? '').trim(),
        notes: String(body.notes ?? '').trim(),
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customerId))
      .returning();

    if (!updated) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }

    const linkedMemberships = await db
      .select({ membershipId: membershipCustomers.membershipId })
      .from(membershipCustomers)
      .where(eq(membershipCustomers.customerId, updated.id));
    for (const lm of linkedMemberships) {
      await syncAuctionWinnerSnapshotsForMembership(db, lm.membershipId);
    }

    const autoLinkedCount = await autoLinkPendingProfilesToCustomer(updated, req.profile);

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_CUSTOMER',
      entityType: 'customer',
      entityId: updated.id,
      summary: `Updated customer details for "${updated.fullName}".`,
    });

    res.json({ customer: updated, autoLinkedCount });
  } catch (error) {
    handleDbError(res, error, 'Unable to update customer.');
  }
});

router.post('/customers/:id/toggle-active', async (req: AuthRequest, res) => {
  try {
    const customerId = String(req.params['id'] ?? '');
    if (!isValidUuid(customerId)) {
      res.status(400).json({ error: 'Invalid customer reference.' });
      return;
    }
    const [existing] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const nextActive = !existing.isActive;
    const [updated] = await db
      .update(customers)
      .set({ isActive: nextActive, updatedAt: new Date() })
      .where(eq(customers.id, customerId))
      .returning();

    // Note: Deactivating one joint customer does NOT remove the membership or affect the other joint customer's access.
    await recordAuditLog({
      actor: req.profile,
      action: nextActive ? 'REACTIVATE_CUSTOMER' : 'DEACTIVATE_CUSTOMER',
      entityType: 'customer',
      entityId: updated.id,
      summary: `${nextActive ? 'Reactivated' : 'Deactivated'} customer "${updated.fullName}".`,
    });

    res.json({ customer: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update customer status.');
  }
});

export async function handleDeleteCustomer(req: AuthRequest, res: import('express').Response) {
  try {
    const customerId = String(req.params['id'] ?? '');
    if (!isValidUuid(customerId)) {
      res.status(400).json({ error: 'Invalid member reference.' });
      return;
    }

    const deletedInfo = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: customers.id,
          fullName: customers.fullName,
          phone: customers.phone,
        })
        .from(customers)
        .where(eq(customers.id, customerId))
        .for('update')
        .limit(1);

      if (!existing) {
        throw new Error('NOT_FOUND:Member not found.');
      }

      // Check all chit group enrollments (active or historical)
      const enrolledRows = await tx
        .select({
          membershipId: memberships.id,
          membershipNumber: memberships.membershipNumber,
          membershipStatus: memberships.status,
          chitGroupName: chitGroups.name,
        })
        .from(membershipCustomers)
        .innerJoin(memberships, eq(membershipCustomers.membershipId, memberships.id))
        .innerJoin(chitGroups, eq(memberships.chitGroupId, chitGroups.id))
        .where(eq(membershipCustomers.customerId, customerId));

      if (enrolledRows.length > 0) {
        const groupList = [...new Set(enrolledRows.map((r) => `"${r.chitGroupName}"`))].join(', ');
        throw new Error(
          `CONFLICT:Cannot permanently delete "${existing.fullName}" because they are enrolled in ${groupList}. Please remove them from the chit group${enrolledRows.length > 1 ? 's' : ''} first.`,
        );
      }

      // Check recorded payments made by this customer
      const [paymentRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(paymentRecords)
        .where(eq(paymentRecords.paidByCustomerId, customerId));

      const paymentCount = Number(paymentRow?.count ?? 0);
      if (paymentCount > 0) {
        throw new Error(
          `CONFLICT:Cannot permanently delete "${existing.fullName}" because they have ${paymentCount} recorded payment${paymentCount === 1 ? '' : 's'}. Deactivate this member instead to preserve financial records.`,
        );
      }

      // Check recorded payouts paid to this customer
      const [payoutRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(payoutRecords)
        .where(eq(payoutRecords.paidToCustomerId, customerId));

      const payoutCount = Number(payoutRow?.count ?? 0);
      if (payoutCount > 0) {
        throw new Error(
          `CONFLICT:Cannot permanently delete "${existing.fullName}" because they have ${payoutCount} recorded payout${payoutCount === 1 ? '' : 's'}. Deactivate this member instead to preserve financial records.`,
        );
      }

      // Unlink any customer portal accounts (reset customer role to pending; preserve admin/owner roles if linked)
      await tx
        .update(profiles)
        .set({ customerId: null, status: 'pending', updatedAt: new Date() })
        .where(and(eq(profiles.customerId, customerId), eq(profiles.role, 'customer')));

      await tx
        .update(profiles)
        .set({ customerId: null, updatedAt: new Date() })
        .where(eq(profiles.customerId, customerId));

      await tx.delete(customers).where(eq(customers.id, customerId));

      return existing;
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'DELETE_CUSTOMER',
      entityType: 'customer',
      entityId: deletedInfo.id,
      summary: `Permanently deleted member "${deletedInfo.fullName}" (${deletedInfo.phone}).`,
    });

    res.json({ ok: true, deletedId: deletedInfo.id });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to permanently delete member.');
  }
}

router.delete('/customers/:id', handleDeleteCustomer);
router.delete('/members/:id', handleDeleteCustomer);

// ---------- PENDING CUSTOMER LOGINS ----------
router.get('/pending-logins', async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        id: profiles.id,
        email: profiles.email,
        fullName: profiles.fullName,
        phone: profiles.phone,
        requestedChitGroupId: profiles.requestedChitGroupId,
        requestedSlotType: profiles.requestedSlotType,
        registrationNote: profiles.registrationNote,
        status: profiles.status,
        createdAt: profiles.createdAt,
      })
      .from(profiles)
      .where(and(eq(profiles.role, 'customer'), inArray(profiles.status, ['pending', 'suspended'])))
      .orderBy(desc(profiles.createdAt));

    const groupIds = [
      ...new Set(rows.map((r) => r.requestedChitGroupId).filter((id): id is string => Boolean(id))),
    ];
    const groupRows = groupIds.length
      ? await db
          .select({
            id: chitGroups.id,
            name: chitGroups.name,
            chitType: chitGroups.chitType,
          })
          .from(chitGroups)
          .where(inArray(chitGroups.id, groupIds))
      : [];
    const groupMap = new Map(groupRows.map((g) => [g.id, g]));

    res.json({
      pendingLogins: rows.map((r) => {
        const g = r.requestedChitGroupId ? groupMap.get(r.requestedChitGroupId) : undefined;
        return {
          id: r.id,
          email: r.email,
          fullName: r.fullName,
          phone: r.phone,
          requestedChitGroupId: r.requestedChitGroupId ?? null,
          requestedChitGroupName: g?.name ?? null,
          requestedChitGroupType: g ? (g.chitType === 'fixed' ? 'fixed' : 'auction') : null,
          requestedSlotType:
            r.requestedSlotType === 'full' || r.requestedSlotType === 'joint'
              ? r.requestedSlotType
              : null,
          registrationNote: r.registrationNote,
          status: r.status,
          createdAt: r.createdAt.toISOString(),
        };
      }),
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load pending customer logins.');
  }
});

router.post('/pending-logins/:profileId/approve', async (req: AuthRequest, res) => {
  try {
    const profileId = String(req.params['profileId'] ?? '');
    if (!isValidUuid(profileId)) {
      res.status(400).json({ error: 'Invalid account reference.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const createNew = Boolean(body.createNewCustomer);
    let customerId = body.customerId ? String(body.customerId) : null;

    const enrollGroupId =
      typeof body.enrollChitGroupId === 'string' && body.enrollChitGroupId.trim()
        ? body.enrollChitGroupId.trim()
        : null;
    if (enrollGroupId && !isValidUuid(enrollGroupId)) {
      res.status(400).json({ error: 'Selected chit group for enrollment is invalid.' });
      return;
    }
    const enrollIsJoint = Boolean(body.enrollIsJoint);
    const rawEnrollSlot = body.enrollSlotNumber;
    const hasExplicitEnrollSlot =
      rawEnrollSlot !== undefined && rawEnrollSlot !== null && String(rawEnrollSlot).trim() !== '';
    const requestedEnrollSlot = hasExplicitEnrollSlot ? Number(rawEnrollSlot) : null;
    if (
      enrollGroupId &&
      hasExplicitEnrollSlot &&
      (!Number.isInteger(requestedEnrollSlot) || (requestedEnrollSlot ?? 0) < 1)
    ) {
      res.status(400).json({ error: 'Please select a valid slot number for enrollment.' });
      return;
    }

    const [targetProfile] = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.id, profileId), eq(profiles.role, 'customer')))
      .limit(1);
    if (!targetProfile) {
      res.status(404).json({ error: 'Customer login request not found.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      let linkedName = '';
      if (createNew) {
        const fullName = String(body.fullName ?? targetProfile.fullName).trim();
        const phone = String(body.phone ?? targetProfile.phone).trim();
        if (!fullName || !phone) {
          throw new Error('VALIDATION:Full name and phone number are required to create a customer profile.');
        }
        const [newCust] = await tx
          .insert(customers)
          .values({
            fullName,
            phone,
            email: targetProfile.email,
            address: String(body.address ?? '').trim(),
            nomineeName: String(body.nomineeName ?? '').trim(),
            nomineeContact: String(body.nomineeContact ?? '').trim(),
          })
          .returning();
        customerId = newCust.id;
        linkedName = newCust.fullName;
      } else {
        if (!customerId || !isValidUuid(customerId)) {
          throw new Error('VALIDATION:Select an existing customer profile to link this login.');
        }
        const [cust] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, customerId))
          .limit(1);
        if (!cust) {
          throw new Error('VALIDATION:Selected customer profile was not found.');
        }
        if (!cust.isActive) {
          throw new Error(`VALIDATION:"${cust.fullName}" is inactive. Reactivate their profile before approving.`);
        }
        linkedName = cust.fullName;
      }

      let enrolledSummary: {
        groupName: string;
        slotNumber: number;
        membershipId: string;
        joinedExisting: boolean;
      } | null = null;

      if (enrollGroupId && customerId) {
        const groupRows = await tx.execute(
          sql`SELECT id, name, total_slots FROM chit_groups WHERE id = ${enrollGroupId} FOR UPDATE`,
        );
        const groupRow = groupRows.rows[0] as
          | { id: string; name: string; total_slots: number }
          | undefined;
        if (!groupRow) {
          throw new Error('VALIDATION:Selected chit group was not found.');
        }
        if (requestedEnrollSlot !== null && requestedEnrollSlot > groupRow.total_slots) {
          throw new Error(
            `VALIDATION:Slot number must be between 1 and ${groupRow.total_slots} for "${groupRow.name}".`,
          );
        }

        const existingMemberships = await tx
          .select({
            id: memberships.id,
            membershipNumber: memberships.membershipNumber,
            status: memberships.status,
          })
          .from(memberships)
          .where(eq(memberships.chitGroupId, enrollGroupId));

        const bySlotNumber = new Map(existingMemberships.map((m) => [m.membershipNumber, m]));

        let chosenSlotNumber = requestedEnrollSlot;
        if (chosenSlotNumber === null) {
          if (enrollIsJoint) {
            // Prefer joining an existing half-filled slot first, then fall back to an open slot
            for (const m of existingMemberships) {
              if (m.status === 'Withdrawn') continue;
              const links = await tx
                .select({ id: membershipCustomers.id, customerId: membershipCustomers.customerId })
                .from(membershipCustomers)
                .where(eq(membershipCustomers.membershipId, m.id));
              if (links.length === 1 && links[0].customerId !== customerId) {
                chosenSlotNumber = m.membershipNumber;
                break;
              }
            }
          }
          if (chosenSlotNumber === null) {
            for (let n = 1; n <= groupRow.total_slots; n++) {
              if (!bySlotNumber.has(n)) {
                chosenSlotNumber = n;
                break;
              }
            }
          }
          if (chosenSlotNumber === null) {
            throw new Error(
              `CONFLICT:All ${groupRow.total_slots} membership slots in "${groupRow.name}" are already filled.`,
            );
          }
        }

        const existingSlot = bySlotNumber.get(chosenSlotNumber);
        if (existingSlot) {
          if (existingSlot.status === 'Withdrawn') {
            throw new Error(
              `CONFLICT:Slot #${chosenSlotNumber} belongs to a withdrawn membership. Choose another slot number.`,
            );
          }
          const existingLinks = await tx
            .select()
            .from(membershipCustomers)
            .where(eq(membershipCustomers.membershipId, existingSlot.id));
          if (existingLinks.length >= MAX_CUSTOMERS_PER_SLOT) {
            throw new Error(
              `CONFLICT:Slot #${chosenSlotNumber} in "${groupRow.name}" already has 2 joint members.`,
            );
          }
          if (!enrollIsJoint) {
            throw new Error(
              `CONFLICT:Slot #${chosenSlotNumber} in "${groupRow.name}" is already occupied. Choose Joint (50/50) or pick an open slot.`,
            );
          }
          if (existingLinks.some((l) => l.customerId === customerId)) {
            throw new Error(
              `CONFLICT:"${linkedName}" is already assigned to Slot #${chosenSlotNumber} in "${groupRow.name}".`,
            );
          }
          const takenPositions = new Set(existingLinks.map((l) => l.slotPosition));
          const nextPosition = takenPositions.has(1) ? 2 : 1;
          await tx.insert(membershipCustomers).values({
            membershipId: existingSlot.id,
            customerId,
            slotPosition: nextPosition,
            isPrimary: existingLinks.length === 0,
          });
          await syncAuctionWinnerSnapshotsForMembership(tx, existingSlot.id);
          enrolledSummary = {
            groupName: groupRow.name,
            slotNumber: chosenSlotNumber,
            membershipId: existingSlot.id,
            joinedExisting: true,
          };
        } else {
          const occupiedSlots = existingMemberships.filter((m) => m.status !== 'Withdrawn').length;
          if (occupiedSlots >= groupRow.total_slots) {
            throw new Error(
              `CONFLICT:All ${groupRow.total_slots} membership slots in "${groupRow.name}" are already filled.`,
            );
          }
          const [membership] = await tx
            .insert(memberships)
            .values({
              chitGroupId: enrollGroupId,
              membershipNumber: chosenSlotNumber,
              joiningDate: todayISO(),
              status: 'Active',
              notes: enrollIsJoint ? 'Joint (50/50) slot created during portal approval' : '',
            })
            .returning();

          await tx.insert(membershipCustomers).values({
            membershipId: membership.id,
            customerId,
            slotPosition: 1,
            isPrimary: true,
          });

          enrolledSummary = {
            groupName: groupRow.name,
            slotNumber: chosenSlotNumber,
            membershipId: membership.id,
            joinedExisting: false,
          };
        }
      }

      const [updated] = await tx
        .update(profiles)
        .set({
          customerId,
          status: 'active',
          role: 'customer', // Never escalate customer login during approval
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, profileId))
        .returning();

      return { updated, linkedName, enrolledSummary };
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'APPROVE_CUSTOMER_LOGIN',
      entityType: 'profile',
      entityId: result.updated.id,
      summary: result.enrolledSummary
        ? `Approved customer login ${targetProfile.email}, linked to "${result.linkedName}", and enrolled into "${result.enrolledSummary.groupName}" Slot #${result.enrolledSummary.slotNumber}.`
        : `Approved customer login ${targetProfile.email} and linked to "${result.linkedName}".`,
    });

    res.json({ profile: result.updated, enrolled: result.enrolledSummary });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: error.message.slice('VALIDATION:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to approve customer login.');
  }
});

router.post('/pending-logins/:profileId/suspend', async (req: AuthRequest, res) => {
  try {
    const profileId = String(req.params['profileId'] ?? '');
    if (!isValidUuid(profileId)) {
      res.status(400).json({ error: 'Invalid account reference.' });
      return;
    }
    const [updated] = await db
      .update(profiles)
      .set({ status: 'suspended', updatedAt: new Date() })
      .where(and(eq(profiles.id, profileId), eq(profiles.role, 'customer')))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Customer login request not found.' });
      return;
    }
    await recordAuditLog({
      actor: req.profile,
      action: 'SUSPEND_CUSTOMER_LOGIN',
      entityType: 'profile',
      entityId: updated.id,
      summary: `Suspended customer login ${updated.email}.`,
    });
    res.json({ profile: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update login status.');
  }
});

// ---------- MEMBERSHIPS (INDIVIDUAL & JOINT — MAX 2 CUSTOMERS PER SLOT) ----------
router.post('/chit-groups/:groupId/memberships', async (req: AuthRequest, res) => {
  try {
    const groupId = String(req.params['groupId'] ?? '');
    if (!isValidUuid(groupId)) {
      res.status(400).json({ error: 'Invalid chit group reference.' });
      return;
    }

    const body = req.body as {
      customerIds?: string[];
      slotNumber?: number | string;
      membershipNumber?: number | string;
      membershipType?: 'individual' | 'joint';
      joiningDate?: string;
      status?: string;
      notes?: string;
    };

    const rawIds = Array.isArray(body.customerIds) ? body.customerIds.filter(Boolean) : [];
    if (rawIds.length < 1) {
      res.status(400).json({ error: 'Select at least one customer for this membership slot.' });
      return;
    }
    if (rawIds.length > MAX_CUSTOMERS_PER_SLOT) {
      res.status(400).json({
        error: 'A single chit membership slot can have a maximum of two joint customers.',
      });
      return;
    }
    if (new Set(rawIds).size !== rawIds.length) {
      res.status(400).json({
        error: 'The same customer cannot be added twice to the same membership slot.',
      });
      return;
    }
    for (const cid of rawIds) {
      if (!isValidUuid(cid)) {
        res.status(400).json({ error: 'Invalid customer selection.' });
        return;
      }
    }

    const membershipType: 'individual' | 'joint' =
      body.membershipType === 'joint' || rawIds.length === 2 ? 'joint' : 'individual';

    if (body.membershipType === 'individual' && rawIds.length > 1) {
      res.status(400).json({
        error: 'An Individual membership slot can only have one customer.',
      });
      return;
    }

    const rawSlot = body.slotNumber ?? body.membershipNumber;
    const hasExplicitSlot = rawSlot !== undefined && rawSlot !== null && String(rawSlot).trim() !== '';
    const requestedSlot = hasExplicitSlot ? Number(rawSlot) : null;
    if (hasExplicitSlot && (!Number.isInteger(requestedSlot) || (requestedSlot ?? 0) < 1)) {
      res.status(400).json({ error: 'Please select a valid slot number.' });
      return;
    }

    const joiningDate =
      body.joiningDate && /^\d{4}-\d{2}-\d{2}$/.test(body.joiningDate)
        ? body.joiningDate
        : todayISO();
    // New enrollments activate immediately with no pending approval step
    const status = body.status === 'Completed' || body.status === 'Withdrawn' ? body.status : 'Active';
    const notes = String(body.notes ?? '').trim();

    const created = await db.transaction(async (tx) => {
      const groupRows = await tx.execute(
        sql`SELECT id, name, total_slots FROM chit_groups WHERE id = ${groupId} FOR UPDATE`,
      );
      const groupRow = groupRows.rows[0] as
        | { id: string; name: string; total_slots: number }
        | undefined;
      if (!groupRow) {
        throw new Error('NOT_FOUND:Chit group not found.');
      }

      if (requestedSlot !== null && requestedSlot > groupRow.total_slots) {
        throw new Error(
          `VALIDATION:Slot number must be between 1 and ${groupRow.total_slots} for "${groupRow.name}".`,
        );
      }

      const existingMemberships = await tx
        .select({
          id: memberships.id,
          chitGroupId: memberships.chitGroupId,
          membershipNumber: memberships.membershipNumber,
          joiningDate: memberships.joiningDate,
          status: memberships.status,
          notes: memberships.notes,
        })
        .from(memberships)
        .where(eq(memberships.chitGroupId, groupId));

      const bySlotNumber = new Map(existingMemberships.map((m) => [m.membershipNumber, m]));

      let chosenSlotNumber = requestedSlot;
      if (chosenSlotNumber === null) {
        for (let n = 1; n <= groupRow.total_slots; n++) {
          if (!bySlotNumber.has(n)) {
            chosenSlotNumber = n;
            break;
          }
        }
        if (chosenSlotNumber === null) {
          throw new Error(
            `CONFLICT:All ${groupRow.total_slots} membership slots in "${groupRow.name}" are already filled.`,
          );
        }
      }

      const custRows = await tx
        .select({ id: customers.id, fullName: customers.fullName, isActive: customers.isActive })
        .from(customers)
        .where(inArray(customers.id, rawIds));
      if (custRows.length !== rawIds.length) {
        throw new Error('VALIDATION:One or more selected customers could not be found.');
      }
      const inactive = custRows.find((c) => !c.isActive);
      if (inactive) {
        throw new Error(
          `VALIDATION:"${inactive.fullName}" is inactive. Reactivate their profile before enrolling.`,
        );
      }

      const orderedNames = rawIds
        .map((id) => custRows.find((c) => c.id === id)?.fullName ?? '')
        .filter(Boolean);

      const existingSlot = bySlotNumber.get(chosenSlotNumber);
      if (existingSlot) {
        if (existingSlot.status === 'Withdrawn') {
          throw new Error(
            `CONFLICT:Slot #${chosenSlotNumber} belongs to a withdrawn membership. Reactivate that slot or choose another slot number.`,
          );
        }

        const existingLinks = await tx
          .select()
          .from(membershipCustomers)
          .where(eq(membershipCustomers.membershipId, existingSlot.id));

        if (existingLinks.length >= MAX_CUSTOMERS_PER_SLOT) {
          throw new Error(
            `CONFLICT:Slot #${chosenSlotNumber} already has the maximum of 2 joint members.`,
          );
        }
        if (membershipType !== 'joint') {
          throw new Error(
            `CONFLICT:Slot #${chosenSlotNumber} is already assigned. Choose "Joint / Shared (50-50)" to add a second co-member to this slot.`,
          );
        }
        if (rawIds.length !== 1) {
          throw new Error(
            `VALIDATION:Slot #${chosenSlotNumber} already has 1 member. Select 1 additional co-member to share this slot.`,
          );
        }
        if (existingLinks.some((l) => l.customerId === rawIds[0])) {
          throw new Error(
            `CONFLICT:"${orderedNames[0]}" is already assigned to Slot #${chosenSlotNumber}.`,
          );
        }

        const takenPositions = new Set(existingLinks.map((l) => l.slotPosition));
        const nextPosition = takenPositions.has(1) ? 2 : 1;

        await tx.insert(membershipCustomers).values({
          membershipId: existingSlot.id,
          customerId: rawIds[0],
          slotPosition: nextPosition,
          isPrimary: existingLinks.length === 0,
        });

        await syncAuctionWinnerSnapshotsForMembership(tx, existingSlot.id);

        return {
          membership: existingSlot,
          groupName: groupRow.name,
          orderedNames,
          joinedExisting: true,
        };
      }

      const occupiedSlots = existingMemberships.filter((m) => m.status !== 'Withdrawn').length;
      if (occupiedSlots >= groupRow.total_slots) {
        throw new Error(
          `CONFLICT:All ${groupRow.total_slots} membership slots in "${groupRow.name}" are already filled.`,
        );
      }

      const [membership] = await tx
        .insert(memberships)
        .values({
          chitGroupId: groupId,
          membershipNumber: chosenSlotNumber,
          joiningDate,
          status,
          notes,
        })
        .returning();

      await tx.insert(membershipCustomers).values(
        rawIds.map((customerId, idx) => ({
          membershipId: membership.id,
          customerId,
          slotPosition: idx + 1, // Strictly 1 or 2
          isPrimary: idx === 0,
        })),
      );

      return {
        membership,
        groupName: groupRow.name,
        orderedNames,
        joinedExisting: false,
      };
    });

    await recordAuditLog({
      actor: req.profile,
      action: created.joinedExisting ? 'ADD_JOINT_CUSTOMER' : 'CREATE_MEMBERSHIP',
      entityType: 'membership',
      entityId: created.membership.id,
      summary: created.joinedExisting
        ? `Added joint co-member "${created.orderedNames[0]}" to "${created.groupName}" Slot #${created.membership.membershipNumber} (50/50 split).`
        : `Enrolled ${created.orderedNames.join(' & ')} (${rawIds.length === 2 ? 'Joint 50/50' : 'Individual'}) into "${created.groupName}" at Slot #${created.membership.membershipNumber}.`,
    });

    res.status(201).json({
      membership: created.membership,
      joinedExisting: created.joinedExisting,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
      if (error.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: error.message.slice('VALIDATION:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to enroll membership slot.');
  }
});

router.post('/memberships/:id/customers', async (req: AuthRequest, res) => {
  try {
    const membershipId = String(req.params['id'] ?? '');
    const customerId = String((req.body as { customerId?: string }).customerId ?? '');
    if (!isValidUuid(membershipId) || !isValidUuid(customerId)) {
      res.status(400).json({ error: 'Invalid membership or customer selection.' });
      return;
    }

    const info = await db.transaction(async (tx) => {
      const mRows = await tx.execute(
        sql`SELECT m.id, m.membership_number, g.name AS group_name FROM memberships m JOIN chit_groups g ON g.id = m.chit_group_id WHERE m.id = ${membershipId} FOR UPDATE`,
      );
      const mRow = mRows.rows[0] as
        | { id: string; membership_number: number; group_name: string }
        | undefined;
      if (!mRow) throw new Error('NOT_FOUND:Membership slot not found.');

      const existingLinks = await tx
        .select()
        .from(membershipCustomers)
        .where(eq(membershipCustomers.membershipId, membershipId));

      if (existingLinks.some((l) => l.customerId === customerId)) {
        throw new Error('CONFLICT:This customer is already part of this membership slot.');
      }
      if (existingLinks.length >= MAX_CUSTOMERS_PER_SLOT) {
        throw new Error(
          'CONFLICT:This membership slot already has two joint customers. Maximum two customers are allowed per slot.',
        );
      }

      const [cust] = await tx
        .select()
        .from(customers)
        .where(eq(customers.id, customerId))
        .limit(1);
      if (!cust) throw new Error('NOT_FOUND:Customer not found.');
      if (!cust.isActive) {
        throw new Error('VALIDATION:Reactivate this customer before adding them to a slot.');
      }

      const takenPositions = new Set(existingLinks.map((l) => l.slotPosition));
      const nextPosition = takenPositions.has(1) ? 2 : 1;

      await tx.insert(membershipCustomers).values({
        membershipId,
        customerId,
        slotPosition: nextPosition,
        isPrimary: existingLinks.length === 0,
      });

      await syncAuctionWinnerSnapshotsForMembership(tx, membershipId);

      return {
        customerName: cust.fullName,
        membershipNumber: mRow.membership_number,
        groupName: mRow.group_name,
      };
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'ADD_JOINT_CUSTOMER',
      entityType: 'membership',
      entityId: membershipId,
      summary: `Added joint customer "${info.customerName}" to "${info.groupName}" Member #${info.membershipNumber}.`,
    });

    res.status(201).json({ ok: true });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
      if (error.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: error.message.slice('VALIDATION:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to add joint customer to slot.');
  }
});

router.delete('/memberships/:id/customers/:customerId', async (req: AuthRequest, res) => {
  try {
    const membershipId = String(req.params['id'] ?? '');
    const customerId = String(req.params['customerId'] ?? '');
    if (!isValidUuid(membershipId) || !isValidUuid(customerId)) {
      res.status(400).json({ error: 'Invalid membership or customer reference.' });
      return;
    }

    const info = await db.transaction(async (tx) => {
      const mRows = await tx.execute(
        sql`SELECT m.id, m.membership_number, g.name AS group_name FROM memberships m JOIN chit_groups g ON g.id = m.chit_group_id WHERE m.id = ${membershipId} FOR UPDATE`,
      );
      const mRow = mRows.rows[0] as
        | { id: string; membership_number: number; group_name: string }
        | undefined;
      if (!mRow) throw new Error('NOT_FOUND:Membership slot not found.');

      const existingLinks = await tx
        .select()
        .from(membershipCustomers)
        .where(eq(membershipCustomers.membershipId, membershipId))
        .orderBy(asc(membershipCustomers.slotPosition));

      const [cust] = await tx
        .select({ fullName: customers.fullName })
        .from(customers)
        .where(eq(customers.id, customerId))
        .limit(1);

      const isAssigned = existingLinks.some((l) => l.customerId === customerId);
      if (!isAssigned) {
        throw new Error('NOT_FOUND:Customer is not assigned to this membership slot.');
      }

      if (existingLinks.length <= 1) {
        const [payRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(paymentRecords)
          .where(eq(paymentRecords.membershipId, membershipId));
        const [payoutRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(payoutRecords)
          .where(eq(payoutRecords.membershipId, membershipId));
        const [winRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(auctions)
          .where(
            and(
              eq(auctions.winningMembershipId, membershipId),
              eq(auctions.status, 'Finalized'),
            ),
          );

        if (
          Number(payRow?.count ?? 0) > 0 ||
          Number(payoutRow?.count ?? 0) > 0 ||
          Number(winRow?.count ?? 0) > 0
        ) {
          throw new Error(
            'CONFLICT:Cannot remove the only member from a slot that has recorded payments, payouts, or an auction win. Mark the membership as Withdrawn instead.',
          );
        }

        // Clear any scheduled recipient override referencing this slot before deleting it
        await tx
          .update(auctions)
          .set({
            winningMembershipId: null,
            winningCustomersSnapshot: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(auctions.winningMembershipId, membershipId),
              eq(auctions.status, 'Scheduled'),
            ),
          );

        await tx.delete(memberships).where(eq(memberships.id, membershipId));

        return {
          customerName: cust?.fullName ?? 'Member',
          membershipNumber: mRow.membership_number,
          groupName: mRow.group_name,
          slotDeleted: true,
        };
      }

      await tx
        .delete(membershipCustomers)
        .where(
          and(
            eq(membershipCustomers.membershipId, membershipId),
            eq(membershipCustomers.customerId, customerId),
          ),
        );

      // Ensure the remaining member stays primary without disturbing slot ownership
      const remaining = existingLinks.find((l) => l.customerId !== customerId);
      if (remaining) {
        await tx
          .update(membershipCustomers)
          .set({ isPrimary: true, slotPosition: 1 })
          .where(eq(membershipCustomers.id, remaining.id));
      }

      await syncAuctionWinnerSnapshotsForMembership(tx, membershipId);

      return {
        customerName: cust?.fullName ?? 'Member',
        membershipNumber: mRow.membership_number,
        groupName: mRow.group_name,
        slotDeleted: false,
      };
    });

    await recordAuditLog({
      actor: req.profile,
      action: info.slotDeleted ? 'REMOVE_MEMBERSHIP_SLOT' : 'REMOVE_JOINT_CUSTOMER',
      entityType: 'membership',
      entityId: membershipId,
      summary: info.slotDeleted
        ? `Removed "${info.customerName}" and freed Slot #${info.membershipNumber} in "${info.groupName}".`
        : `Removed "${info.customerName}" from "${info.groupName}" Slot #${info.membershipNumber}. Remaining co-member retains the slot.`,
    });

    res.json({ ok: true, slotDeleted: info.slotDeleted });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to remove customer from joint membership.');
  }
});

router.put('/memberships/:id', async (req: AuthRequest, res) => {
  try {
    const membershipId = String(req.params['id'] ?? '');
    if (!isValidUuid(membershipId)) {
      res.status(400).json({ error: 'Invalid membership reference.' });
      return;
    }
    const body = req.body as {
      status?: string;
      joiningDate?: string;
      notes?: string;
      slotNumber?: number | string;
      membershipNumber?: number | string;
    };
    const [existing] = await db
      .select()
      .from(memberships)
      .where(eq(memberships.id, membershipId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Membership not found.' });
      return;
    }

    const nextStatus = body.status ?? existing.status;
    if (!['Active', 'Pending', 'Completed', 'Withdrawn'].includes(nextStatus)) {
      res.status(400).json({ error: 'Invalid membership status.' });
      return;
    }

    let nextSlotNumber = existing.membershipNumber;
    const rawSlot = body.slotNumber ?? body.membershipNumber;
    if (rawSlot !== undefined && rawSlot !== null && String(rawSlot).trim() !== '') {
      const parsed = Number(rawSlot);
      const [group] = await db
        .select({ totalSlots: chitGroups.totalSlots })
        .from(chitGroups)
        .where(eq(chitGroups.id, existing.chitGroupId))
        .limit(1);
      if (!Number.isInteger(parsed) || parsed < 1 || (group && parsed > group.totalSlots)) {
        res.status(400).json({
          error: `Slot number must be between 1 and ${group?.totalSlots ?? 1}.`,
        });
        return;
      }
      nextSlotNumber = parsed;
    }

    const [updated] = await db
      .update(memberships)
      .set({
        membershipNumber: nextSlotNumber,
        status: nextStatus,
        joiningDate: body.joiningDate ?? existing.joiningDate,
        notes: body.notes !== undefined ? body.notes.trim() : existing.notes,
        updatedAt: new Date(),
      })
      .where(eq(memberships.id, membershipId))
      .returning();

    if (updated.status === 'Withdrawn') {
      await db
        .update(auctions)
        .set({
          winningMembershipId: null,
          winningCustomersSnapshot: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(auctions.winningMembershipId, updated.id),
            eq(auctions.status, 'Scheduled'),
          ),
        );
    }

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_MEMBERSHIP',
      entityType: 'membership',
      entityId: updated.id,
      summary: `Updated Slot #${updated.membershipNumber} status to ${updated.status}.`,
    });

    res.json({ membership: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update membership.');
  }
});

export async function handleReassignSlot(req: AuthRequest, res: import('express').Response) {
  try {
    const membershipId = String(req.params['enrollmentId'] ?? req.params['id'] ?? '');
    const paramGroupId = req.params['groupId'] ? String(req.params['groupId']) : null;

    if (!isValidUuid(membershipId) || (paramGroupId && !isValidUuid(paramGroupId))) {
      res.status(400).json({ error: 'Invalid slot or chit group reference.' });
      return;
    }

    const body = req.body as {
      slotNumber?: number | string;
      membershipNumber?: number | string;
      membershipType?: string;
      customerId?: string;
    };

    const rawSlot = body.slotNumber ?? body.membershipNumber;
    const targetSlotNumber = Number(rawSlot);
    if (!Number.isInteger(targetSlotNumber) || targetSlotNumber < 1) {
      res.status(400).json({ error: 'Please choose a valid whole slot number.' });
      return;
    }

    const rawType = (body.membershipType ?? '').trim().toLowerCase();
    if (rawType !== 'individual' && rawType !== 'joint') {
      res.status(400).json({ error: 'Membership type must be Individual or Joint.' });
      return;
    }
    const targetType = rawType as 'individual' | 'joint';

    const requestedCustomerId = body.customerId ? String(body.customerId).trim() : null;
    if (requestedCustomerId && !isValidUuid(requestedCustomerId)) {
      res.status(400).json({ error: 'Invalid customer reference.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [sourceMembership] = await tx
        .select()
        .from(memberships)
        .where(eq(memberships.id, membershipId))
        .limit(1);

      if (!sourceMembership) {
        throw new Error('NOT_FOUND:Membership slot not found.');
      }
      if (paramGroupId && sourceMembership.chitGroupId !== paramGroupId) {
        throw new Error('NOT_FOUND:Membership slot does not belong to this chit group.');
      }

      // Serialize slot edits within this chit group
      const [group] = await tx
        .select()
        .from(chitGroups)
        .where(eq(chitGroups.id, sourceMembership.chitGroupId))
        .for('update')
        .limit(1);

      if (!group) {
        throw new Error('NOT_FOUND:Chit group not found.');
      }
      if (targetSlotNumber > group.totalSlots) {
        throw new Error(`BAD_REQUEST:Slot number must be between 1 and ${group.totalSlots}.`);
      }

      const sourceLinks = await tx
        .select()
        .from(membershipCustomers)
        .where(eq(membershipCustomers.membershipId, sourceMembership.id))
        .orderBy(asc(membershipCustomers.slotPosition));

      if (sourceLinks.length === 0) {
        throw new Error('CONFLICT:This membership slot has no assigned members.');
      }

      const movingLink = requestedCustomerId
        ? sourceLinks.find((l) => l.customerId === requestedCustomerId)
        : sourceLinks.length === 1
          ? sourceLinks[0]
          : null;

      if (requestedCustomerId && !movingLink) {
        throw new Error('NOT_FOUND:Selected member is not assigned to this slot.');
      }

      const movingCustomerName = movingLink
        ? ((
            await tx
              .select({ fullName: customers.fullName })
              .from(customers)
              .where(eq(customers.id, movingLink.customerId))
              .limit(1)
          )[0]?.fullName ?? 'Member')
        : null;

      const fromSlotNumber = sourceMembership.membershipNumber;

      // Case 1: Staying on the same slot number
      if (targetSlotNumber === fromSlotNumber) {
        if (targetType === 'individual' && sourceLinks.length > 1) {
          throw new Error(
            `CONFLICT:Slot #${fromSlotNumber} currently has 2 joint co-members. Reassign or remove the other co-member first before switching to Individual.`,
          );
        }

        await tx
          .update(memberships)
          .set({ updatedAt: new Date() })
          .where(eq(memberships.id, sourceMembership.id));

        const message =
          targetType === 'joint' && sourceLinks.length === 1
            ? `Slot #${fromSlotNumber} is open for sharing — you can now assign a second co-member to Slot #${fromSlotNumber} for a 50/50 split.`
            : `Slot #${fromSlotNumber} saved as ${targetType === 'joint' ? 'Joint / Shared (50-50)' : 'Individual'}.`;

        return {
          membershipId: sourceMembership.id,
          slotNumber: fromSlotNumber,
          groupName: group.name,
          isJoint: sourceLinks.length === 2,
          message,
          auditSummary: `Confirmed ${movingCustomerName ?? `Slot #${fromSlotNumber}`} on Slot #${fromSlotNumber} (${targetType}) in "${group.name}".`,
        };
      }

      // Look up target slot
      const [targetMembership] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.chitGroupId, group.id),
            eq(memberships.membershipNumber, targetSlotNumber),
          ),
        )
        .limit(1);

      const targetLinks = targetMembership
        ? await tx
            .select()
            .from(membershipCustomers)
            .where(eq(membershipCustomers.membershipId, targetMembership.id))
            .orderBy(asc(membershipCustomers.slotPosition))
        : [];

      // Case 2: Target slot is empty
      if (!targetMembership) {
        // Moving the whole slot (either individual member, or 2-person joint slot when no specific customerId was passed)
        if (sourceLinks.length === 1 || !movingLink) {
          if (sourceLinks.length > 1 && targetType === 'individual') {
            throw new Error(
              'CONFLICT:Select a specific co-member to move as Individual into an empty slot.',
            );
          }

          await tx
            .update(memberships)
            .set({ membershipNumber: targetSlotNumber, updatedAt: new Date() })
            .where(eq(memberships.id, sourceMembership.id));

          const message =
            targetType === 'joint' && sourceLinks.length === 1
              ? `Moved ${movingCustomerName} from Slot #${fromSlotNumber} to Slot #${targetSlotNumber}. You can now add a second co-member to share Slot #${targetSlotNumber} (50/50).`
              : `Moved ${movingCustomerName ?? `Slot #${fromSlotNumber}`} from Slot #${fromSlotNumber} to Slot #${targetSlotNumber}.`;

          return {
            membershipId: sourceMembership.id,
            slotNumber: targetSlotNumber,
            groupName: group.name,
            isJoint: sourceLinks.length === 2,
            message,
            auditSummary: `Reassigned ${movingCustomerName ?? 'joint slot'} from Slot #${fromSlotNumber} to Slot #${targetSlotNumber} in "${group.name}".`,
          };
        }

        // Splitting 1 co-member out of a 2-person joint slot into an empty slot
        const [winRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(auctions)
          .where(
            and(
              eq(auctions.winningMembershipId, sourceMembership.id),
              eq(auctions.status, 'Finalized'),
            ),
          );
        if (Number(winRow?.count ?? 0) > 0) {
          throw new Error(
            `CONFLICT:Cannot move ${movingCustomerName} out of Slot #${fromSlotNumber} because this joint slot has already won an auction.`,
          );
        }

        const [payRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(paymentRecords)
          .where(
            and(
              eq(paymentRecords.membershipId, sourceMembership.id),
              eq(paymentRecords.paidByCustomerId, movingLink.customerId),
            ),
          );
        const [payoutRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(payoutRecords)
          .where(
            and(
              eq(payoutRecords.membershipId, sourceMembership.id),
              eq(payoutRecords.paidToCustomerId, movingLink.customerId),
            ),
          );

        if (Number(payRow?.count ?? 0) > 0 || Number(payoutRow?.count ?? 0) > 0) {
          throw new Error(
            `CONFLICT:Cannot move ${movingCustomerName} out of Slot #${fromSlotNumber} because they already have recorded payments or payouts on that slot.`,
          );
        }

        const [createdSlot] = await tx
          .insert(memberships)
          .values({
            chitGroupId: group.id,
            membershipNumber: targetSlotNumber,
            joiningDate: sourceMembership.joiningDate,
            status: sourceMembership.status,
            notes: '',
          })
          .returning();

        await tx
          .update(membershipCustomers)
          .set({ membershipId: createdSlot.id, slotPosition: 1, isPrimary: true })
          .where(eq(membershipCustomers.id, movingLink.id));

        const remaining = sourceLinks.find((l) => l.id !== movingLink.id);
        if (remaining) {
          await tx
            .update(membershipCustomers)
            .set({ slotPosition: 1, isPrimary: true })
            .where(eq(membershipCustomers.id, remaining.id));
        }

        await syncAuctionWinnerSnapshotsForMembership(tx, sourceMembership.id);

        return {
          membershipId: createdSlot.id,
          slotNumber: targetSlotNumber,
          groupName: group.name,
          isJoint: false,
          message:
            targetType === 'joint'
              ? `Moved ${movingCustomerName} from Slot #${fromSlotNumber} to Slot #${targetSlotNumber} (open for a second joint co-member).`
              : `Moved ${movingCustomerName} from Slot #${fromSlotNumber} to Slot #${targetSlotNumber} as an Individual member.`,
          auditSummary: `Split ${movingCustomerName} from joint Slot #${fromSlotNumber} into Slot #${targetSlotNumber} (${targetType}) in "${group.name}".`,
        };
      }

      // Case 3: Target slot is already occupied
      if (targetMembership.status === 'Withdrawn') {
        throw new Error(
          `CONFLICT:Slot #${targetSlotNumber} is marked Withdrawn. Choose another slot number.`,
        );
      }

      if (targetLinks.length >= MAX_CUSTOMERS_PER_SLOT) {
        throw new Error(
          `CONFLICT:Slot #${targetSlotNumber} already has ${MAX_CUSTOMERS_PER_SLOT} joint co-members (maximum reached). Choose another slot.`,
        );
      }

      if (targetType === 'individual') {
        throw new Error(
          `CONFLICT:Slot #${targetSlotNumber} is already occupied. Choose an empty slot for an Individual membership, or select Joint / Shared (50-50) to share Slot #${targetSlotNumber}.`,
        );
      }

      if (!movingLink) {
        throw new Error(
          `CONFLICT:Select a specific co-member to merge into Slot #${targetSlotNumber} (maximum ${MAX_CUSTOMERS_PER_SLOT} co-members per shared slot).`,
        );
      }

      if (targetLinks.some((l) => l.customerId === movingLink.customerId)) {
        throw new Error(
          `CONFLICT:${movingCustomerName} is already assigned to Slot #${targetSlotNumber}.`,
        );
      }

      // Guard against orphaning auctions, payments, or payouts on the old slot
      const [winRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(auctions)
        .where(
          and(
            eq(auctions.winningMembershipId, sourceMembership.id),
            eq(auctions.status, 'Finalized'),
          ),
        );
      if (Number(winRow?.count ?? 0) > 0) {
        throw new Error(
          `CONFLICT:Cannot move ${movingCustomerName} out of Slot #${fromSlotNumber} because Slot #${fromSlotNumber} has already won an auction.`,
        );
      }

      if (sourceLinks.length === 1) {
        const [payRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(paymentRecords)
          .where(eq(paymentRecords.membershipId, sourceMembership.id));
        const [payoutRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(payoutRecords)
          .where(eq(payoutRecords.membershipId, sourceMembership.id));
        if (Number(payRow?.count ?? 0) > 0 || Number(payoutRow?.count ?? 0) > 0) {
          throw new Error(
            `CONFLICT:Cannot merge Slot #${fromSlotNumber} into Slot #${targetSlotNumber} because Slot #${fromSlotNumber} already has recorded payments or payouts.`,
          );
        }
      } else {
        const [payRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(paymentRecords)
          .where(
            and(
              eq(paymentRecords.membershipId, sourceMembership.id),
              eq(paymentRecords.paidByCustomerId, movingLink.customerId),
            ),
          );
        const [payoutRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(payoutRecords)
          .where(
            and(
              eq(payoutRecords.membershipId, sourceMembership.id),
              eq(payoutRecords.paidToCustomerId, movingLink.customerId),
            ),
          );
        if (Number(payRow?.count ?? 0) > 0 || Number(payoutRow?.count ?? 0) > 0) {
          throw new Error(
            `CONFLICT:Cannot move ${movingCustomerName} out of Slot #${fromSlotNumber} because they already have recorded payments or payouts on that slot.`,
          );
        }
      }

      const openPosition = targetLinks.some((l) => l.slotPosition === 1) ? 2 : 1;
      await tx
        .update(membershipCustomers)
        .set({
          membershipId: targetMembership.id,
          slotPosition: openPosition,
          isPrimary: false,
        })
        .where(eq(membershipCustomers.id, movingLink.id));

      await tx
        .update(memberships)
        .set({ updatedAt: new Date() })
        .where(eq(memberships.id, targetMembership.id));

      if (sourceLinks.length === 1) {
        await tx
          .update(auctions)
          .set({
            winningMembershipId: null,
            winningCustomersSnapshot: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(auctions.winningMembershipId, sourceMembership.id),
              eq(auctions.status, 'Scheduled'),
            ),
          );
        await tx.delete(memberships).where(eq(memberships.id, sourceMembership.id));
      } else {
        const remaining = sourceLinks.find((l) => l.id !== movingLink.id);
        if (remaining) {
          await tx
            .update(membershipCustomers)
            .set({ slotPosition: 1, isPrimary: true })
            .where(eq(membershipCustomers.id, remaining.id));
        }
        await syncAuctionWinnerSnapshotsForMembership(tx, sourceMembership.id);
      }

      await syncAuctionWinnerSnapshotsForMembership(tx, targetMembership.id);

      return {
        membershipId: targetMembership.id,
        slotNumber: targetSlotNumber,
        groupName: group.name,
        isJoint: true,
        message:
          sourceLinks.length === 1
            ? `Moved ${movingCustomerName} into Slot #${targetSlotNumber} as a Joint (50/50) co-member. Slot #${fromSlotNumber} is now open.`
            : `Moved ${movingCustomerName} from Slot #${fromSlotNumber} to share Slot #${targetSlotNumber} (Joint 50/50).`,
        auditSummary: `Moved ${movingCustomerName} from Slot #${fromSlotNumber} into shared Joint Slot #${targetSlotNumber} in "${group.name}".`,
      };
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'REASSIGN_SLOT',
      entityType: 'membership',
      entityId: result.membershipId,
      summary: result.auditSummary,
    });

    res.json({
      ok: true,
      membershipId: result.membershipId,
      slotNumber: result.slotNumber,
      isJoint: result.isJoint,
      message: result.message,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('BAD_REQUEST:')) {
        res.status(400).json({ error: error.message.slice('BAD_REQUEST:'.length) });
        return;
      }
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to update slot assignment.');
  }
}

router.patch('/memberships/:id', handleReassignSlot);
router.patch('/enrollments/:id', handleReassignSlot);
router.patch('/chit-groups/:groupId/members/:enrollmentId', handleReassignSlot);

// ---------- MONTHLY AUCTIONS ----------
router.get('/auctions', async (req: AuthRequest, res) => {
  try {
    const chitGroupId = String(req.query['chitGroupId'] ?? '').trim();
    const statusFilter = String(req.query['status'] ?? 'all');

    const [allGroups, allAuctions, allMemberships] = await Promise.all([
      db.select().from(chitGroups),
      db
        .select()
        .from(auctions)
        .orderBy(asc(auctions.scheduledDate), asc(auctions.monthNumber)),
      db
        .select({
          id: memberships.id,
          chitGroupId: memberships.chitGroupId,
          membershipNumber: memberships.membershipNumber,
          status: memberships.status,
        })
        .from(memberships),
    ]);

    const mcMap = await getMembershipCustomersMap(allMemberships.map((m) => m.id));
    const groupMap = new Map(allGroups.map((g) => [g.id, g]));
    const mNumMap = new Map(allMemberships.map((m) => [m.id, m.membershipNumber]));

    const byIdGlobal = new Map<string, SlotRecipientLookup>();
    const byGroupSlotNumber = new Map<string, Map<number, SlotRecipientLookup>>();

    for (const m of allMemberships) {
      const custs = mcMap.get(m.id) ?? [];
      const lookup: SlotRecipientLookup = {
        id: m.id,
        membershipNumber: m.membershipNumber,
        status: m.status,
        isJoint: custs.length === 2,
        customers: custs,
      };
      byIdGlobal.set(m.id, lookup);
      let gSlots = byGroupSlotNumber.get(m.chitGroupId);
      if (!gSlots) {
        gSlots = new Map();
        byGroupSlotNumber.set(m.chitGroupId, gSlots);
      }
      gSlots.set(m.membershipNumber, lookup);
    }

    const filtered = allAuctions.filter((a) => {
      const g = groupMap.get(a.chitGroupId);
      if (!g) return false;
      if (chitGroupId && a.chitGroupId !== chitGroupId) return false;
      if (!chitGroupId && g.isArchived) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      return true;
    });

    res.json({
      auctions: filtered.map((a) =>
        formatAuctionWithGroup(
          a,
          groupMap.get(a.chitGroupId)!,
          a.winningMembershipId ? (mNumMap.get(a.winningMembershipId) ?? null) : null,
          buildAuctionRecipientSummary(
            a,
            byIdGlobal,
            byGroupSlotNumber.get(a.chitGroupId) ?? new Map(),
          ),
        ),
      ),
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load monthly auctions.');
  }
});

router.put('/auctions/:id/schedule', async (req: AuthRequest, res) => {
  try {
    const auctionId = String(req.params['id'] ?? '');
    if (!isValidUuid(auctionId)) {
      res.status(400).json({ error: 'Invalid auction reference.' });
      return;
    }
    const [existing] = await db.select().from(auctions).where(eq(auctions.id, auctionId)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Auction schedule entry not found.' });
      return;
    }
    if (existing.status === 'Finalized') {
      res.status(409).json({ error: 'Finalized auction dates and snapshots cannot be modified.' });
      return;
    }

    const body = req.body as { scheduledDate?: string; dueDate?: string; remarks?: string };
    const scheduledDate = body.scheduledDate ?? existing.scheduledDate;
    const dueDate = body.dueDate ?? existing.dueDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      res.status(400).json({ error: 'Dates must be in YYYY-MM-DD format.' });
      return;
    }

    const [updated] = await db
      .update(auctions)
      .set({
        scheduledDate,
        dueDate,
        remarks: body.remarks !== undefined ? body.remarks.trim() : existing.remarks,
        updatedAt: new Date(),
      })
      .where(eq(auctions.id, auctionId))
      .returning();

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_AUCTION_SCHEDULE',
      entityType: 'auction',
      entityId: updated.id,
      summary: `Updated Month ${updated.monthNumber} scheduled auction date to ${updated.scheduledDate} (due ${updated.dueDate}).`,
    });

    res.json({ auction: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update auction schedule.');
  }
});

router.patch('/auctions/:id/recipient', async (req: AuthRequest, res) => {
  try {
    const auctionId = String(req.params['id'] ?? '');
    if (!isValidUuid(auctionId)) {
      res.status(400).json({ error: 'Invalid auction reference.' });
      return;
    }

    const body = req.body as { membershipId?: string | null };
    const rawMembershipId =
      body.membershipId === null || body.membershipId === undefined
        ? null
        : String(body.membershipId).trim() || null;

    if (rawMembershipId !== null && !isValidUuid(rawMembershipId)) {
      res.status(400).json({ error: 'Invalid membership slot selection.' });
      return;
    }

    const outcome = await db.transaction(async (tx) => {
      const aRows = await tx.execute(
        sql`SELECT * FROM auctions WHERE id = ${auctionId} FOR UPDATE`,
      );
      const aRow = aRows.rows[0] as
        | {
            id: string;
            chit_group_id: string;
            month_number: number;
            status: string;
            winning_membership_id: string | null;
          }
        | undefined;
      if (!aRow) {
        throw new Error('NOT_FOUND:Monthly schedule entry not found.');
      }

      const [group] = await tx
        .select()
        .from(chitGroups)
        .where(eq(chitGroups.id, aRow.chit_group_id))
        .limit(1);
      if (!group) {
        throw new Error('NOT_FOUND:Chit group not found.');
      }

      if (rawMembershipId === null) {
        if (aRow.status === 'Finalized') {
          throw new Error(
            'VALIDATION:Select an enrolled slot to reassign a finalized payout recipient.',
          );
        }
        const [updatedAuction] = await tx
          .update(auctions)
          .set({
            winningMembershipId: null,
            winningCustomersSnapshot: null,
            updatedAt: new Date(),
          })
          .where(eq(auctions.id, auctionId))
          .returning();

        return {
          updatedAuction,
          groupName: group.name,
          membershipNumber: aRow.month_number,
          winnerSnapshot: null as string | null,
          mode: 'reset' as const,
          auditSummary: `Reset "${group.name}" Month ${aRow.month_number} payout recipient to auto-aligned Slot #${aRow.month_number}.`,
          message: `Month ${aRow.month_number} payout recipient reset to auto-aligned Slot #${String(aRow.month_number).padStart(2, '0')}.`,
        };
      }

      const [targetMembership] = await tx
        .select()
        .from(memberships)
        .where(
          and(eq(memberships.id, rawMembershipId), eq(memberships.chitGroupId, group.id)),
        )
        .limit(1);

      if (!targetMembership) {
        throw new Error('VALIDATION:Selected slot does not belong to this chit group.');
      }
      if (targetMembership.status === 'Withdrawn') {
        throw new Error('VALIDATION:A withdrawn slot cannot be assigned as payout recipient.');
      }

      const duplicateFinalized = await tx
        .select({ monthNumber: auctions.monthNumber })
        .from(auctions)
        .where(
          and(
            eq(auctions.chitGroupId, group.id),
            eq(auctions.status, 'Finalized'),
            eq(auctions.winningMembershipId, targetMembership.id),
            ne(auctions.id, auctionId),
          ),
        )
        .limit(1);

      if (duplicateFinalized[0]) {
        throw new Error(
          `CONFLICT:Slot #${String(targetMembership.membershipNumber).padStart(2, '0')} already receives the finalized payout in Month ${duplicateFinalized[0].monthNumber}. Reassign Month ${duplicateFinalized[0].monthNumber} first or pick another slot.`,
        );
      }

      const winnerLinks = await tx
        .select({
          customerId: customers.id,
          fullName: customers.fullName,
        })
        .from(membershipCustomers)
        .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
        .where(eq(membershipCustomers.membershipId, targetMembership.id))
        .orderBy(asc(membershipCustomers.slotPosition));

      if (winnerLinks.length === 0) {
        throw new Error(
          'VALIDATION:Selected slot has no enrolled members yet. Enroll a member into that slot first.',
        );
      }

      const winnerSnapshot = winnerLinks.map((w) => w.fullName).join(' & ');

      // If this month is Scheduled and the Owner picked the auto-aligned matching slot number,
      // clear override so it remains cleanly auto-aligned, OR store explicit override if another slot
      const shouldResetToAuto =
        aRow.status === 'Scheduled' && targetMembership.membershipNumber === aRow.month_number;

      const [updatedAuction] = await tx
        .update(auctions)
        .set({
          winningMembershipId: shouldResetToAuto ? null : targetMembership.id,
          winningCustomersSnapshot: shouldResetToAuto ? null : winnerSnapshot,
          updatedAt: new Date(),
        })
        .where(eq(auctions.id, auctionId))
        .returning();

      // Keep existing winner disbursement records synced when reassigning a Finalized month
      if (aRow.status === 'Finalized' && aRow.winning_membership_id !== targetMembership.id) {
        const nextPaidToCustomerId =
          winnerLinks.length === 1 ? winnerLinks[0].customerId : null;
        await tx
          .update(payoutRecords)
          .set({
            membershipId: targetMembership.id,
            paidToCustomerId: nextPaidToCustomerId,
            updatedAt: new Date(),
          })
          .where(eq(payoutRecords.auctionId, auctionId));
      }

      return {
        updatedAuction,
        groupName: group.name,
        membershipNumber: targetMembership.membershipNumber,
        winnerSnapshot,
        mode: 'assigned' as const,
        auditSummary: `Reassigned "${group.name}" Month ${aRow.month_number} (${aRow.status}) payout recipient to Slot #${targetMembership.membershipNumber} (${winnerSnapshot}).`,
        message: `Month ${aRow.month_number} payout recipient set to Slot #${String(targetMembership.membershipNumber).padStart(2, '0')} · ${winnerSnapshot}.`,
      };
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'REASSIGN_AUCTION_RECIPIENT',
      entityType: 'auction',
      entityId: outcome.updatedAuction.id,
      summary: outcome.auditSummary,
    });

    res.json({
      ok: true,
      message: outcome.message,
      auction: outcome.updatedAuction,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
      if (error.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: error.message.slice('VALIDATION:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to update payout recipient.');
  }
});

router.post(
  '/auctions/:id/parse-proof',
  (req, res, next) => {
    proofUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : 'Unable to accept uploaded file.';
        res.status(400).json({ error: msg });
        return;
      }
      next();
    });
  },
  async (req: AuthRequest, res) => {
    try {
      const auctionId = String(req.params['id'] ?? '');
      if (!isValidUuid(auctionId)) {
        res.status(400).json({ error: 'Invalid auction reference.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select an image, PDF, or text file to upload.' });
        return;
      }

      const [auction] = await db.select().from(auctions).where(eq(auctions.id, auctionId)).limit(1);
      if (!auction) {
        res.status(404).json({ error: 'Auction record not found.' });
        return;
      }

      const [group] = await db
        .select()
        .from(chitGroups)
        .where(eq(chitGroups.id, auction.chitGroupId))
        .limit(1);
      if (!group) {
        res.status(404).json({ error: 'Chit group not found.' });
        return;
      }
      if (group.chitType === 'fixed') {
        res.status(400).json({
          error: 'Auction proof extraction is only available for Auction-Based chit groups.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini AI is not configured on this server. Set the GEMINI_API_KEY environment variable and restart to enable WhatsApp auction proof auto-fill.',
        });
        return;
      }

      const [groupMemberships, finalizedGroupAuctions] = await Promise.all([
        db
          .select()
          .from(memberships)
          .where(and(eq(memberships.chitGroupId, group.id), sql`${memberships.status} != 'Withdrawn'`))
          .orderBy(asc(memberships.membershipNumber)),
        db
          .select({ winningMembershipId: auctions.winningMembershipId })
          .from(auctions)
          .where(and(eq(auctions.chitGroupId, group.id), eq(auctions.status, 'Finalized'))),
      ]);

      const wonSet = new Set(
        finalizedGroupAuctions
          .map((f) => f.winningMembershipId)
          .filter((id): id is string => Boolean(id)),
      );
      const mcMap = await getMembershipCustomersMap(groupMemberships.map((m) => m.id));

      const candidates: MatchableSlotCandidate[] = groupMemberships.map((m) => {
        const linked = mcMap.get(m.id) ?? [];
        return {
          membershipId: m.id,
          slotNumber: m.membershipNumber,
          alreadyWon: wonSet.has(m.id),
          isJoint: linked.length === 2,
          customers: linked.map((c) => ({
            customerId: c.customerId,
            fullName: c.fullName,
            phone: c.phone,
          })),
        };
      });

      const rosterLines = candidates
        .map((c) => {
          const names = c.customers
            .map((m) => `${m.fullName} (phone ending ${m.phone.replace(/\D/g, '').slice(-4) || 'N/A'})`)
            .join(' & ');
          return `Slot #${c.slotNumber}: ${names}${c.alreadyWon ? ' [Already won earlier month]' : ''}`;
        })
        .join('\n');

      const chitAmountNum = Number(group.chitAmount);
      const instruction = `You extract monthly chit fund auction bids from WhatsApp screenshots, PDFs, or chat export text files for Sri Kumaran Chits.
Rules:
1. Extract every bid made by a participant, including repeated higher/lower counter-bids in chronological order. If a message contains Indian number shorthand (e.g., "25k" = 25000, "1.8L" = 180000, "28,500" = 28500), convert to a plain numeric INR value.
2. Classify bidMode:
   - "discount" if participants are bidding the discount/forgone amount (typically well below the total chit amount, e.g., 5,000 to 60,000 on a 2,00,000 chit — highest discountAmount wins).
   - "payout" if participants are bidding the payout amount they are willing to take home (typically close to the total chit amount, e.g., 1,60,000 to 1,98,000 on a 2,00,000 chit — lowest rawAmount wins, and discountAmount = totalChitAmount - rawAmount).
3. For each bid, set participantName to the sender or bidder name exactly as it appears in the file. If they likely correspond to one of the enrolled slots listed in the prompt (accounting for nicknames, initials, typos, or phone numbers), also set suggestedSlotNumber to that integer slot number; otherwise omit it or use 0.
4. Set winningBidIndex to the 0-based index of the winning bid in the bids array.
5. Ignore casual chatter, timestamps-only lines, emojis, or unrelated numbers that are not bids. If no bids appear in the file, return an empty bids array and explain briefly in notes.`;

      const contextText = `Chit Group: ${group.name}
Total Chit Amount (INR): ${chitAmountNum}
Month Number: ${auction.monthNumber} of ${group.durationMonths}
Total Slots: ${group.totalSlots}

Enrolled Members Roster:
${rosterLines || '(No enrolled members yet)'}

Extract all participant names and bid amounts from the attached WhatsApp auction proof and return structured JSON.`;

      const mime = (file.mimetype || '').toLowerCase();
      const ext = file.originalname.toLowerCase().split('.').pop() ?? '';
      const isText = mime.startsWith('text/') || ext === 'txt';

      const parts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];

      if (isText) {
        const rawChat = file.buffer.toString('utf-8').slice(0, 120_000);
        parts.push({
          text: `${contextText}\n\n--- WHATSAPP CHAT EXPORT (${file.originalname}) ---\n${rawChat}`,
        });
      } else {
        const resolvedMime =
          mime && mime !== 'application/octet-stream'
            ? mime
            : ext === 'pdf'
              ? 'application/pdf'
              : ext === 'png'
                ? 'image/png'
                : ext === 'webp'
                  ? 'image/webp'
                  : 'image/jpeg';
        parts.push({ text: contextText });
        parts.push({
          inlineData: {
            mimeType: resolvedMime,
            data: file.buffer.toString('base64'),
          },
        });
      }

      const response = await ai.models.generateContent({
        model: GEMINI_AUCTION_MODEL,
        contents: { parts },
        config: {
          systemInstruction: instruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              bidMode: {
                type: Type.STRING,
                enum: ['discount', 'payout'],
              },
              notes: {
                type: Type.STRING,
              },
              winningBidIndex: {
                type: Type.INTEGER,
              },
              bids: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    participantName: { type: Type.STRING },
                    rawAmount: { type: Type.NUMBER },
                    discountAmount: { type: Type.NUMBER },
                    rawLine: { type: Type.STRING },
                    suggestedSlotNumber: { type: Type.INTEGER },
                  },
                  required: ['participantName', 'rawAmount'],
                },
              },
            },
            required: ['bidMode', 'bids'],
          },
        },
      });

      const responseText = response.text?.trim();
      if (!responseText) {
        res.status(502).json({
          error: 'Could not extract any data from the uploaded file. Try a clearer image, PDF, or text export.',
        });
        return;
      }

      let parsed: {
        bidMode?: 'discount' | 'payout';
        notes?: string;
        winningBidIndex?: number;
        bids?: Array<{
          participantName?: string;
          rawAmount?: number;
          discountAmount?: number;
          rawLine?: string;
          suggestedSlotNumber?: number;
        }>;
      };
      try {
        parsed = JSON.parse(responseText);
      } catch {
        res.status(502).json({
          error: 'The AI response could not be read cleanly. Please try uploading the file again.',
        });
        return;
      }

      const bidMode: 'discount' | 'payout' = parsed.bidMode === 'payout' ? 'payout' : 'discount';
      const rawBids = Array.isArray(parsed.bids) ? parsed.bids : [];

      const matchedBids: ExtractedBidItem[] = rawBids
        .filter((b) => b && typeof b.participantName === 'string' && b.participantName.trim() && Number.isFinite(Number(b.rawAmount)) && Number(b.rawAmount) >= 0)
        .map((b) => {
          const rawAmount = Number(Number(b.rawAmount).toFixed(2));
          let discountAmount = Number.isFinite(Number(b.discountAmount))
            ? Number(Number(b.discountAmount).toFixed(2))
            : bidMode === 'payout'
              ? Number(Math.max(0, chitAmountNum - rawAmount).toFixed(2))
              : rawAmount;
          if (bidMode === 'payout' && rawAmount <= chitAmountNum && Math.abs(discountAmount - rawAmount) < 1) {
            discountAmount = Number(Math.max(0, chitAmountNum - rawAmount).toFixed(2));
          }
          const suggestedSlot =
            Number.isInteger(b.suggestedSlotNumber) && (b.suggestedSlotNumber ?? 0) > 0
              ? Number(b.suggestedSlotNumber)
              : null;
          const match = fuzzyMatchParticipantName(b.participantName!.trim(), candidates, suggestedSlot);
          return {
            participantName: b.participantName!.trim(),
            rawAmount,
            discountAmount,
            rawLine: typeof b.rawLine === 'string' ? b.rawLine.trim().slice(0, 200) : undefined,
            matchedMembershipId: match.matchedMembershipId,
            matchedSlotNumber: match.matchedSlotNumber,
            matchedMemberName: match.matchedMemberName,
            confidence: match.confidence,
            score: match.score,
            alreadyWon: match.alreadyWon,
            isJoint: match.isJoint,
          };
        });

      let winningBidIndex = -1;
      if (matchedBids.length > 0) {
        if (
          Number.isInteger(parsed.winningBidIndex) &&
          (parsed.winningBidIndex as number) >= 0 &&
          (parsed.winningBidIndex as number) < matchedBids.length
        ) {
          winningBidIndex = parsed.winningBidIndex as number;
        } else {
          // Pick highest valid discountAmount (< chitAmount), breaking ties toward later entry
          let bestIdx = 0;
          for (let i = 1; i < matchedBids.length; i++) {
            const cur = matchedBids[i].discountAmount;
            const prev = matchedBids[bestIdx].discountAmount;
            if (cur < chitAmountNum && (cur >= prev || prev >= chitAmountNum)) {
              bestIdx = i;
            }
          }
          winningBidIndex = bestIdx;
        }
      }

      const winningBid = winningBidIndex >= 0 ? matchedBids[winningBidIndex] : null;
      const suggestedWinningMembershipId =
        winningBid && winningBid.matchedMembershipId && !winningBid.alreadyWon
          ? winningBid.matchedMembershipId
          : null;
      const suggestedWinningBidAmount =
        winningBid && winningBid.discountAmount >= 0 && winningBid.discountAmount < chitAmountNum
          ? winningBid.discountAmount.toFixed(2)
          : null;

      let preview = null;
      if (suggestedWinningBidAmount !== null) {
        try {
          preview = calculateAuction({
            chitAmount: group.chitAmount,
            totalSlots: group.totalSlots,
            durationMonths: group.durationMonths,
            monthNumber: auction.monthNumber,
            ownerCommission: group.ownerCommission,
            chitType: 'auction',
            customBidAmount: suggestedWinningBidAmount,
          });
        } catch {
          preview = null;
        }
      }

      const formatInrPlain = (val: number) => `₹${val.toLocaleString('en-IN')}`;
      const allBidsSummary = matchedBids.length
        ? `WhatsApp bids (${file.originalname}): ` +
          matchedBids
            .map((b, idx) => {
              const slotTag = b.matchedSlotNumber ? ` [Slot #${String(b.matchedSlotNumber).padStart(2, '0')}]` : '';
              const winTag = idx === winningBidIndex ? ' ★WIN' : '';
              const amtTag =
                bidMode === 'payout'
                  ? `${formatInrPlain(b.rawAmount)} (disc ${formatInrPlain(b.discountAmount)})`
                  : formatInrPlain(b.discountAmount);
              return `${b.participantName}${slotTag}: ${amtTag}${winTag}`;
            })
            .join(' | ')
        : '';

      res.json({
        bidMode,
        notes: typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
        bids: matchedBids,
        winningBidIndex,
        suggestedWinningMembershipId,
        suggestedWinningBidAmount,
        allBidsSummary,
        preview,
      });
    } catch (error) {
      console.error('Failed to parse auction proof with Gemini:', error);
      const errObj = error as { status?: number; message?: string };
      const status = errObj?.status;
      if (status === 401 || status === 403) {
        res.status(502).json({
          error: 'Gemini API rejected the configured GEMINI_API_KEY. Verify the key in your environment settings.',
        });
        return;
      }
      if (status === 429) {
        res.status(429).json({
          error: 'Gemini AI rate limit reached. Wait a few moments and try uploading the proof again.',
        });
        return;
      }
      res.status(502).json({
        error:
          errObj?.message && errObj.message.length < 220
            ? errObj.message
            : 'Unable to analyze the uploaded WhatsApp proof right now. Please check the file and try again.',
      });
    }
  },
);

router.post('/auctions/:id/finalize', async (req: AuthRequest, res) => {
  try {
    const auctionId = String(req.params['id'] ?? '');
    if (!isValidUuid(auctionId)) {
      res.status(400).json({ error: 'Invalid auction reference.' });
      return;
    }
    const body = req.body as {
      winningMembershipId?: string;
      actualAuctionDate?: string;
      winningBidAmount?: string | number | null;
      extractedBids?: ExtractedBidItem[];
      remarks?: string;
    };
    const winningMembershipId = String(body.winningMembershipId ?? '');
    if (!isValidUuid(winningMembershipId)) {
      res.status(400).json({ error: 'Please select a winning membership slot.' });
      return;
    }
    const actualAuctionDate =
      body.actualAuctionDate && /^\d{4}-\d{2}-\d{2}$/.test(body.actualAuctionDate)
        ? body.actualAuctionDate
        : todayISO();
    const remarks = String(body.remarks ?? '').trim();
    const rawWinningBid =
      body.winningBidAmount !== undefined &&
      body.winningBidAmount !== null &&
      String(body.winningBidAmount).trim() !== ''
        ? String(body.winningBidAmount).trim()
        : null;
    const sanitizedExtractedBids = Array.isArray(body.extractedBids)
      ? body.extractedBids.slice(0, 100).map((b) => ({
          participantName: String(b.participantName ?? '').trim().slice(0, 120),
          rawAmount: Number.isFinite(Number(b.rawAmount)) ? Number(b.rawAmount) : 0,
          discountAmount: Number.isFinite(Number(b.discountAmount)) ? Number(b.discountAmount) : 0,
          rawLine: b.rawLine ? String(b.rawLine).slice(0, 200) : undefined,
          matchedMembershipId: b.matchedMembershipId && isValidUuid(b.matchedMembershipId) ? b.matchedMembershipId : null,
          matchedSlotNumber: Number.isInteger(b.matchedSlotNumber) ? Number(b.matchedSlotNumber) : null,
          matchedMemberName: b.matchedMemberName ? String(b.matchedMemberName).slice(0, 160) : null,
          confidence: ['high', 'medium', 'low', 'none'].includes(b.confidence) ? b.confidence : 'none',
          score: Number.isFinite(Number(b.score)) ? Number(b.score) : 0,
        }))
      : null;

    const finalized = await db.transaction(async (tx) => {
      const aRows = await tx.execute(
        sql`SELECT * FROM auctions WHERE id = ${auctionId} FOR UPDATE`,
      );
      const aRow = aRows.rows[0] as { id: string; chit_group_id: string; month_number: number; status: string } | undefined;
      if (!aRow) throw new Error('NOT_FOUND:Auction record not found.');
      if (aRow.status === 'Finalized') {
        throw new Error('CONFLICT:This month has already been finalized.');
      }

      const [group] = await tx
        .select()
        .from(chitGroups)
        .where(eq(chitGroups.id, aRow.chit_group_id))
        .limit(1);
      if (!group) throw new Error('NOT_FOUND:Chit group not found.');

      const chitType: 'auction' | 'fixed' = group.chitType === 'fixed' ? 'fixed' : 'auction';
      if (chitType === 'fixed' && rawWinningBid !== null) {
        throw new Error('VALIDATION:Fixed payment chit groups do not use auction bid amounts.');
      }

      const [winMembership] = await tx
        .select()
        .from(memberships)
        .where(
          and(eq(memberships.id, winningMembershipId), eq(memberships.chitGroupId, group.id)),
        )
        .limit(1);
      if (!winMembership) {
        throw new Error('VALIDATION:Selected membership slot does not belong to this chit group.');
      }
      if (winMembership.status === 'Withdrawn') {
        throw new Error('VALIDATION:A withdrawn membership slot cannot receive a payout.');
      }

      const alreadyWon = await tx
        .select({ monthNumber: auctions.monthNumber })
        .from(auctions)
        .where(
          and(
            eq(auctions.chitGroupId, group.id),
            eq(auctions.status, 'Finalized'),
            eq(auctions.winningMembershipId, winningMembershipId),
          ),
        )
        .limit(1);
      if (alreadyWon[0]) {
        throw new Error(
          `CONFLICT:Slot #${winMembership.membershipNumber} has already received the payout in Month ${alreadyWon[0].monthNumber} of "${group.name}".`,
        );
      }

      const winnerLinks = await tx
        .select({ fullName: customers.fullName })
        .from(membershipCustomers)
        .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
        .where(eq(membershipCustomers.membershipId, winningMembershipId))
        .orderBy(asc(membershipCustomers.slotPosition));

      const winnerSnapshot = winnerLinks.map((w) => w.fullName).join(' & ') || `Slot #${winMembership.membershipNumber}`;

      let calc;
      try {
        calc = calculateAuction({
          chitAmount: group.chitAmount,
          totalSlots: group.totalSlots,
          durationMonths: group.durationMonths,
          monthNumber: aRow.month_number,
          ownerCommission: group.ownerCommission,
          chitType,
          customBidAmount: chitType === 'auction' ? rawWinningBid : null,
        });
      } catch (err) {
        throw new Error(`VALIDATION:${err instanceof Error ? err.message : 'Invalid bid amount.'}`);
      }

      if (new Decimal(calc.cashInHand).lt(0)) {
        throw new Error(
          'VALIDATION:The entered winning bid amount is too high and results in a negative winner Cash in Hand.',
        );
      }

      const [updatedAuction] = await tx
        .update(auctions)
        .set({
          status: 'Finalized',
          actualAuctionDate,
          winningMembershipId,
          winningCustomersSnapshot: winnerSnapshot,
          isSpecialMonth: calc.isSpecialMonth,
          chitAmountSnapshot: calc.chitAmount,
          totalSlotsSnapshot: calc.totalSlots,
          durationMonthsSnapshot: calc.durationMonths,
          interestRateSnapshot: calc.interestRate,
          interestAmount: calc.interestAmount,
          discountAmount: calc.discountAmount,
          afterDiscountAmount: calc.afterDiscountAmount,
          monthlyPayPerSlot: calc.monthlyPayPerSlot,
          ownerCommission: calc.ownerCommission,
          cashInHand: calc.cashInHand,
          winningBidAmount: calc.winningBidAmount,
          extractedBidsJson:
            sanitizedExtractedBids && sanitizedExtractedBids.length > 0
              ? JSON.stringify(sanitizedExtractedBids)
              : null,
          remarks,
          finalizedBy: req.profile!.id,
          finalizedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(auctions.id, auctionId))
        .returning();

      if (group.status === 'Upcoming' || group.status === 'Registration Open') {
        await tx
          .update(chitGroups)
          .set({ status: 'Active', updatedAt: new Date() })
          .where(eq(chitGroups.id, group.id));
      }

      return {
        updatedAuction,
        groupName: group.name,
        chitType,
        winnerSnapshot,
        membershipNumber: winMembership.membershipNumber,
      };
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'FINALIZE_AUCTION',
      entityType: 'auction',
      entityId: finalized.updatedAuction.id,
      summary:
        finalized.chitType === 'fixed'
          ? `Recorded "${finalized.groupName}" Month ${finalized.updatedAuction.monthNumber} fixed payout — Recipient: Slot #${finalized.membershipNumber} (${finalized.winnerSnapshot}), Fixed Installment: ₹${finalized.updatedAuction.monthlyPayPerSlot}, Payout: ₹${finalized.updatedAuction.cashInHand}.`
          : `Finalized "${finalized.groupName}" Month ${finalized.updatedAuction.monthNumber} auction — Winner: Slot #${finalized.membershipNumber} (${finalized.winnerSnapshot}), Discount/Bid: ₹${finalized.updatedAuction.discountAmount}, Monthly Pay: ₹${finalized.updatedAuction.monthlyPayPerSlot}, Cash in Hand: ₹${finalized.updatedAuction.cashInHand}.`,
    });

    res.json({ auction: finalized.updatedAuction });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
      if (error.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: error.message.slice('VALIDATION:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to finalize auction.');
  }
});

// ---------- GEMINI AI BULK SCHEDULE / BID SHEET / PAYMENT LIST IMPORT ----------
router.post(
  '/schedule-import/parse',
  (req, res, next) => {
    proofUpload.single('file')(req, res, (err: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : 'Unable to accept uploaded file.';
        res.status(400).json({ error: msg });
        return;
      }
      next();
    });
  },
  async (req: AuthRequest, res) => {
    try {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select an image, PDF, or text file to upload.' });
        return;
      }

      const rawGroupId = String((req.body as { chitGroupId?: string })?.chitGroupId ?? '').trim();
      const rawHint = String((req.body as { importHint?: string })?.importHint ?? 'auto').trim();
      const importHint: 'auto' | AiImportDocType =
        rawHint === 'schedule' || rawHint === 'bids' || rawHint === 'payments' ? rawHint : 'auto';

      if (rawGroupId && !isValidUuid(rawGroupId)) {
        res.status(400).json({ error: 'Invalid chit group selection.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            'Gemini AI is not configured on this server. Set the GEMINI_API_KEY environment variable and restart to enable AI document import.',
        });
        return;
      }

      const activeGroups = await db
        .select()
        .from(chitGroups)
        .where(eq(chitGroups.isArchived, false))
        .orderBy(desc(chitGroups.createdAt));

      let targetGroup = rawGroupId
        ? activeGroups.find((g) => g.id === rawGroupId) ?? null
        : null;

      if (rawGroupId && !targetGroup) {
        res.status(404).json({ error: 'Selected chit group was not found.' });
        return;
      }

      const contextGroupIds = targetGroup
        ? [targetGroup.id]
        : activeGroups.slice(0, 12).map((g) => g.id);

      const [groupMemberships, finalizedAuctions] = contextGroupIds.length
        ? await Promise.all([
            db
              .select()
              .from(memberships)
              .where(
                and(
                  inArray(memberships.chitGroupId, contextGroupIds),
                  sql`${memberships.status} != 'Withdrawn'`,
                ),
              )
              .orderBy(asc(memberships.membershipNumber)),
            db
              .select({
                chitGroupId: auctions.chitGroupId,
                winningMembershipId: auctions.winningMembershipId,
              })
              .from(auctions)
              .where(
                and(
                  inArray(auctions.chitGroupId, contextGroupIds),
                  eq(auctions.status, 'Finalized'),
                ),
              ),
          ])
        : [[], []];

      const mcMap = await getMembershipCustomersMap(groupMemberships.map((m) => m.id));

      const buildGroupCandidates = (groupId: string): MatchableSlotCandidate[] => {
        const wonSet = new Set(
          finalizedAuctions
            .filter((a) => a.chitGroupId === groupId && a.winningMembershipId)
            .map((a) => a.winningMembershipId!),
        );
        return groupMemberships
          .filter((m) => m.chitGroupId === groupId)
          .map((m) => {
            const linked = mcMap.get(m.id) ?? [];
            return {
              membershipId: m.id,
              slotNumber: m.membershipNumber,
              alreadyWon: wonSet.has(m.id),
              isJoint: linked.length === 2,
              customers: linked.map((c) => ({
                customerId: c.customerId,
                fullName: c.fullName,
                phone: c.phone,
              })),
            };
          });
      };

      const groupContextSection = targetGroup
        ? (() => {
            const candidates = buildGroupCandidates(targetGroup.id);
            const rosterLines = candidates
              .map((c) => {
                const names = c.customers
                  .map(
                    (m) =>
                      `${m.fullName} (phone ending ${m.phone.replace(/\D/g, '').slice(-4) || 'N/A'})`,
                  )
                  .join(' & ');
                return `Slot #${c.slotNumber}: ${names}${c.alreadyWon ? ' [Already received payout]' : ''}`;
              })
              .join('\n');
            return `Target Chit Group: ${targetGroup.name}
Chit Type: ${targetGroup.chitType === 'fixed' ? 'Fixed Payment Chit (1.4% formula)' : 'Auction-Based Chit'}
Total Chit Amount (INR): ${Number(targetGroup.chitAmount)}
Duration Months: ${targetGroup.durationMonths}
Total Slots: ${targetGroup.totalSlots}

Enrolled Members Roster:
${rosterLines || '(No enrolled members yet)'}`;
          })()
        : `Available Active Chit Groups:\n${activeGroups
            .slice(0, 12)
            .map(
              (g) =>
                `- ${g.name} (${g.chitType === 'fixed' ? 'Fixed' : 'Auction'}, ₹${Number(g.chitAmount)}, ${g.durationMonths} months, ${g.totalSlots} slots)`,
            )
            .join('\n')}`;

      const instruction = `You extract structured chit fund records from WhatsApp screenshots, photos, PDFs, or text chat exports for Sri Kumaran Chits.
Rules:
1. Classify detectedType into one of three categories (unless clearly hinted otherwise):
   - "bids": An auction bid sheet or WhatsApp auction bidding thread where participants bid discounts or payout amounts for a month.
   - "schedule": A monthly chit schedule, recipient/winner table, or multi-month payout sheet showing Month #, Slot/Member, Monthly Pay / Payout Amount, and/or Discount.
   - "payments": A member collection / installment payment list showing which members paid for a month, amount paid, date, and payment method (Cash/UPI/Bank Transfer).
2. Hint from Owner: "${importHint}". If not "auto", prioritize extracting rows suited for "${importHint}" while still accurately capturing all visible fields.
3. Convert Indian shorthand or formatted currency into plain numeric INR values (e.g., "25k" -> 25000, "1.8L" -> 180000, "₹17,500" -> 17500).
4. For each extracted row:
   - memberName: The person's name (or sender name) as shown in the document. For joint entries like "A & B", include the text cleanly.
   - slotNumber: Integer slot/ticket number (e.g. 1..20) if present or inferable from the enrolled roster, else 0.
   - monthNumber: Integer month number (e.g. 1..20) if shown per row or in the sheet header (use defaultMonthNumber too if sheet applies to one month), else 0.
   - amount: Primary INR amount for the row (payment amount for "payments", bid or take-home payout for "bids", monthly installment or payout amount for "schedule"). Use 0 if absent.
   - discountOrBid: Discount or auction bid INR amount if visible. If "bids" lists take-home payout close to Total Chit Amount (e.g. 175000 on 200000), set discountOrBid = totalChitAmount - payout when chit amount is known, or set amount = payout and discountOrBid accordingly. Use 0 if not present.
   - paymentDate: Date in YYYY-MM-DD format if clearly shown, else "".
   - paymentMethod: One of "Cash", "UPI", "Bank Transfer", "Other" (default "UPI" if digital/unspecified for payments, or "Cash" if clearly cash).
   - isWinner: true ONLY if the row is explicitly marked as the auction winner, payout recipient, or finalized month recipient (or in a monthly schedule table where each row assigns a recipient to that month).
   - notes: Brief reference / remarks / UTR if present, else "".
5. Ignore decorative headers, timestamps-only noise, and blank separator lines. If nothing legible is present, return an empty rows array and explain briefly in summaryNotes.`;

      const contextText = `${groupContextSection}

Extract every valid member/schedule/bid/payment row from the attached file into structured JSON.`;

      const mime = (file.mimetype || '').toLowerCase();
      const ext = file.originalname.toLowerCase().split('.').pop() ?? '';
      const isText = mime.startsWith('text/') || ext === 'txt';

      type InteractionInputItem =
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'document'; mime_type: string; data: string };

      const inputItems: InteractionInputItem[] = [];
      if (isText) {
        const rawText = file.buffer.toString('utf-8').slice(0, 120_000);
        inputItems.push({
          type: 'text',
          text: `${contextText}\n\n--- UPLOADED TEXT (${file.originalname}) ---\n${rawText}`,
        });
      } else if (mime === 'application/pdf' || ext === 'pdf') {
        inputItems.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: file.buffer.toString('base64'),
        });
        inputItems.push({ type: 'text', text: contextText });
      } else {
        const resolvedMime =
          mime && mime !== 'application/octet-stream' && mime.startsWith('image/')
            ? mime
            : ext === 'png'
              ? 'image/png'
              : ext === 'webp'
                ? 'image/webp'
                : 'image/jpeg';
        inputItems.push({
          type: 'image',
          mime_type: resolvedMime,
          data: file.buffer.toString('base64'),
        });
        inputItems.push({ type: 'text', text: contextText });
      }

      const interaction = await ai.interactions.create({
        model: GEMINI_AUCTION_MODEL,
        system_instruction: instruction,
        input: inputItems,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedType: {
                type: 'string',
                enum: ['schedule', 'bids', 'payments'],
              },
              detectedGroupName: { type: 'string' },
              defaultMonthNumber: { type: 'integer' },
              summaryNotes: { type: 'string' },
              rows: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    memberName: { type: 'string' },
                    slotNumber: { type: 'integer' },
                    monthNumber: { type: 'integer' },
                    amount: { type: 'number' },
                    discountOrBid: { type: 'number' },
                    paymentDate: { type: 'string' },
                    paymentMethod: {
                      type: 'string',
                      enum: ['Cash', 'UPI', 'Bank Transfer', 'Other'],
                    },
                    isWinner: { type: 'boolean' },
                    notes: { type: 'string' },
                  },
                  required: ['memberName'],
                },
              },
            },
            required: ['detectedType', 'rows'],
          },
        },
      });

      const responseText = interaction.output_text?.trim();
      if (!responseText) {
        res.status(502).json({
          error:
            'Could not extract any data from the uploaded file. Try a clearer image, photo, or PDF.',
        });
        return;
      }

      let parsed: {
        detectedType?: string;
        detectedGroupName?: string;
        defaultMonthNumber?: number;
        summaryNotes?: string;
        rows?: Array<{
          memberName?: string;
          slotNumber?: number;
          monthNumber?: number;
          amount?: number;
          discountOrBid?: number;
          paymentDate?: string;
          paymentMethod?: string;
          isWinner?: boolean;
          notes?: string;
        }>;
      };
      try {
        parsed = JSON.parse(responseText);
      } catch {
        res.status(502).json({
          error: 'The AI response could not be parsed cleanly. Please try uploading the file again.',
        });
        return;
      }

      // Auto-suggest Chit Group when not explicitly selected
      if (!targetGroup && activeGroups.length > 0) {
        const hintName = String(parsed.detectedGroupName ?? '').trim().toLowerCase();
        if (hintName) {
          targetGroup =
            activeGroups.find((g) => g.name.toLowerCase() === hintName) ??
            activeGroups.find(
              (g) =>
                g.name.toLowerCase().includes(hintName) ||
                hintName.includes(g.name.toLowerCase()),
            ) ??
            null;
        }
        if (!targetGroup && activeGroups.length === 1) {
          targetGroup = activeGroups[0];
        }
      }

      const detectedType: AiImportDocType =
        importHint !== 'auto'
          ? importHint
          : parsed.detectedType === 'bids' ||
              parsed.detectedType === 'payments' ||
              parsed.detectedType === 'schedule'
            ? parsed.detectedType
            : 'schedule';

      const defaultMonth =
        Number.isInteger(parsed.defaultMonthNumber) && (parsed.defaultMonthNumber ?? 0) > 0
          ? Number(parsed.defaultMonthNumber)
          : null;

      const candidates = targetGroup ? buildGroupCandidates(targetGroup.id) : [];

      const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
      const rows: AiImportedRow[] = rawRows
        .filter((r) => r && (String(r.memberName ?? '').trim() || Number(r.slotNumber) > 0))
        .slice(0, 100)
        .map((r, idx) => {
          const memberName = String(r.memberName ?? '').trim();
          const rawSlot =
            Number.isInteger(r.slotNumber) && (r.slotNumber ?? 0) > 0
              ? Number(r.slotNumber)
              : null;
          const rawMonth =
            Number.isInteger(r.monthNumber) && (r.monthNumber ?? 0) > 0
              ? Number(r.monthNumber)
              : defaultMonth;

          const match = candidates.length
            ? fuzzyMatchParticipantName(
                memberName || (rawSlot ? `Slot #${rawSlot}` : ''),
                candidates,
                rawSlot,
              )
            : {
                matchedMembershipId: null,
                matchedSlotNumber: null,
                matchedMemberName: null,
                confidence: 'none' as const,
                score: 0,
                alreadyWon: false,
                isJoint: false,
              };

          const matchedCandidate = match.matchedMembershipId
            ? candidates.find((c) => c.membershipId === match.matchedMembershipId) ?? null
            : null;

          let matchedCustomerId: string | null = null;
          if (matchedCandidate && matchedCandidate.customers.length > 0) {
            if (matchedCandidate.customers.length === 1 || !memberName) {
              matchedCustomerId = matchedCandidate.customers[0].customerId;
            } else {
              const lowerName = memberName.toLowerCase();
              const bestCust =
                matchedCandidate.customers.find(
                  (c) =>
                    lowerName.includes(c.fullName.toLowerCase()) ||
                    c.fullName.toLowerCase().includes(lowerName),
                ) ?? matchedCandidate.customers[0];
              matchedCustomerId = bestCust.customerId;
            }
          }

          const numAmount = Number(r.amount);
          const numDiscount = Number(r.discountOrBid);
          const cleanDate =
            typeof r.paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.paymentDate.trim())
              ? r.paymentDate.trim()
              : '';
          const cleanMethod = ['Cash', 'UPI', 'Bank Transfer', 'Other'].includes(
            String(r.paymentMethod ?? ''),
          )
            ? (String(r.paymentMethod) as AiImportedRow['paymentMethod'])
            : 'UPI';

          return {
            id: `ai-row-${idx + 1}`,
            included: true,
            memberName:
              memberName || (rawSlot ? `Slot #${String(rawSlot).padStart(2, '0')}` : 'Member'),
            slotNumber: match.matchedSlotNumber ?? rawSlot,
            monthNumber: rawMonth,
            amount:
              Number.isFinite(numAmount) && numAmount > 0 ? numAmount.toFixed(2) : '',
            discountOrBid:
              Number.isFinite(numDiscount) && numDiscount > 0 ? numDiscount.toFixed(2) : '',
            paymentDate: cleanDate,
            paymentMethod: cleanMethod,
            isWinner: Boolean(r.isWinner),
            notes: typeof r.notes === 'string' ? r.notes.trim().slice(0, 200) : '',
            matchedMembershipId: match.matchedMembershipId,
            matchedCustomerId,
            matchedMemberName: match.matchedMemberName,
            matchConfidence: match.confidence,
          };
        });

      res.json({
        detectedType,
        suggestedGroupId: targetGroup?.id ?? null,
        summaryNotes:
          typeof parsed.summaryNotes === 'string' ? parsed.summaryNotes.trim() : '',
        rows,
      });
    } catch (error) {
      console.error('Failed to analyze file with Gemini AI:', error);
      const errObj = error as { status?: number; message?: string };
      const status = errObj?.status;
      if (status === 401 || status === 403) {
        res.status(502).json({
          error:
            'Gemini API rejected the configured GEMINI_API_KEY. Check the key in Settings > Secrets.',
        });
        return;
      }
      if (status === 429) {
        res.status(429).json({
          error: 'Gemini AI rate limit reached. Wait a moment and try uploading the file again.',
        });
        return;
      }
      res.status(502).json({
        error:
          errObj?.message && errObj.message.length < 220
            ? errObj.message
            : 'Unable to analyze the uploaded file right now. Please try a clearer image or PDF.',
      });
    }
  },
);

router.post('/schedule-import/confirm', async (req: AuthRequest, res) => {
  try {
    const body = req.body as {
      chitGroupId?: string;
      importType?: AiImportDocType;
      rows?: AiImportedRow[];
      sourceFileName?: string;
    };

    const chitGroupId = String(body.chitGroupId ?? '').trim();
    if (!isValidUuid(chitGroupId)) {
      res.status(400).json({ error: 'Select a target chit group before saving imported rows.' });
      return;
    }

    const importType: AiImportDocType =
      body.importType === 'bids' || body.importType === 'payments' || body.importType === 'schedule'
        ? body.importType
        : 'schedule';

    const rawRows = Array.isArray(body.rows) ? body.rows : [];
    const includedRows = rawRows.filter((r) => r && r.included !== false);
    if (includedRows.length === 0) {
      res.status(400).json({ error: 'Select at least one row to confirm and save.' });
      return;
    }

    const summary = await db.transaction(async (tx) => {
      const groupRows = await tx.execute(
        sql`SELECT * FROM chit_groups WHERE id = ${chitGroupId} FOR UPDATE`,
      );
      const groupRaw = groupRows.rows[0] as { id: string } | undefined;
      if (!groupRaw) {
        throw new Error('NOT_FOUND:Selected chit group was not found.');
      }

      const [group] = await tx
        .select()
        .from(chitGroups)
        .where(eq(chitGroups.id, chitGroupId))
        .limit(1);
      if (!group) {
        throw new Error('NOT_FOUND:Selected chit group was not found.');
      }

      const chitType: 'auction' | 'fixed' = group.chitType === 'fixed' ? 'fixed' : 'auction';

      const [groupAuctions, groupMemberships] = await Promise.all([
        tx
          .select()
          .from(auctions)
          .where(eq(auctions.chitGroupId, group.id))
          .orderBy(asc(auctions.monthNumber)),
        tx
          .select()
          .from(memberships)
          .where(eq(memberships.chitGroupId, group.id)),
      ]);

      const membershipIds = groupMemberships.map((m) => m.id);
      const mcRows = membershipIds.length
        ? await tx
            .select({
              membershipId: membershipCustomers.membershipId,
              customerId: customers.id,
              fullName: customers.fullName,
              slotPosition: membershipCustomers.slotPosition,
              isPrimary: membershipCustomers.isPrimary,
            })
            .from(membershipCustomers)
            .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
            .where(inArray(membershipCustomers.membershipId, membershipIds))
            .orderBy(asc(membershipCustomers.slotPosition))
        : [];

      const mcByMembership = new Map<
        string,
        Array<{ customerId: string; fullName: string; isPrimary: boolean }>
      >();
      for (const link of mcRows) {
        const list = mcByMembership.get(link.membershipId) ?? [];
        list.push({
          customerId: link.customerId,
          fullName: link.fullName,
          isPrimary: link.isPrimary,
        });
        mcByMembership.set(link.membershipId, list);
      }

      const membershipById = new Map(groupMemberships.map((m) => [m.id, m]));
      const membershipBySlotNumber = new Map(
        groupMemberships.map((m) => [m.membershipNumber, m]),
      );
      const auctionByMonth = new Map(groupAuctions.map((a) => [a.monthNumber, a]));
      const wonMembershipToMonth = new Map<string, number>();
      for (const a of groupAuctions) {
        if (a.status === 'Finalized' && a.winningMembershipId) {
          wonMembershipToMonth.set(a.winningMembershipId, a.monthNumber);
        }
      }

      const resolveMembership = (row: AiImportedRow) => {
        if (row.matchedMembershipId && isValidUuid(row.matchedMembershipId)) {
          const found = membershipById.get(row.matchedMembershipId);
          if (found) return found;
        }
        const slotNum = Number(row.slotNumber);
        if (Number.isInteger(slotNum) && slotNum >= 1 && slotNum <= group.totalSlots) {
          return membershipBySlotNumber.get(slotNum) ?? null;
        }
        return null;
      };

      const buildWinnerSnapshot = (membershipId: string, slotNumber: number) => {
        const links = mcByMembership.get(membershipId) ?? [];
        return links.map((l) => l.fullName).join(' & ') || `Slot #${slotNumber}`;
      };

      let finalizedCount = 0;
      let updatedScheduleCount = 0;
      let paymentsCreatedCount = 0;

      if (importType === 'bids') {
        const byMonth = new Map<number, AiImportedRow[]>();
        for (const row of includedRows) {
          const monthNum = Number(row.monthNumber);
          if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > group.durationMonths) {
            throw new Error(
              `VALIDATION:Row "${row.memberName}" needs a valid Month (1–${group.durationMonths}).`,
            );
          }
          const list = byMonth.get(monthNum) ?? [];
          list.push(row);
          byMonth.set(monthNum, list);
        }

        for (const [monthNum, batch] of byMonth.entries()) {
          const targetAuction = auctionByMonth.get(monthNum);
          if (!targetAuction) {
            throw new Error(`NOT_FOUND:Month ${monthNum} schedule record was not found.`);
          }
          if (targetAuction.status === 'Finalized') {
            throw new Error(
              `CONFLICT:Month ${monthNum} in "${group.name}" is already finalized. Uncheck Month ${monthNum} rows before saving.`,
            );
          }

          const winnerRow = batch.find((r) => r.isWinner) ?? (batch.length === 1 ? batch[0] : null);
          if (!winnerRow) {
            throw new Error(
              `VALIDATION:Select the winning bid row for Month ${monthNum} before confirming.`,
            );
          }

          const winMembership = resolveMembership(winnerRow);
          if (!winMembership) {
            throw new Error(
              `VALIDATION:Link Month ${monthNum} winning bidder "${winnerRow.memberName}" to an enrolled slot.`,
            );
          }
          if (winMembership.status === 'Withdrawn') {
            throw new Error(
              `VALIDATION:Slot #${winMembership.membershipNumber} is withdrawn and cannot receive a payout.`,
            );
          }

          const priorWonMonth = wonMembershipToMonth.get(winMembership.id);
          if (priorWonMonth && priorWonMonth !== monthNum) {
            throw new Error(
              `CONFLICT:Slot #${winMembership.membershipNumber} already received the payout in Month ${priorWonMonth}.`,
            );
          }

          const rawBidVal = Number(winnerRow.discountOrBid);
          const customBidAmount =
            chitType === 'auction' && Number.isFinite(rawBidVal) && rawBidVal > 0
              ? rawBidVal.toFixed(2)
              : null;

          let calc;
          try {
            calc = calculateAuction({
              chitAmount: group.chitAmount,
              totalSlots: group.totalSlots,
              durationMonths: group.durationMonths,
              monthNumber: monthNum,
              ownerCommission: group.ownerCommission,
              chitType,
              customBidAmount,
            });
          } catch (err) {
            throw new Error(
              `VALIDATION:Month ${monthNum}: ${err instanceof Error ? err.message : 'Invalid bid calculation.'}`,
            );
          }

          if (new Decimal(calc.cashInHand).lt(0)) {
            throw new Error(
              `VALIDATION:Month ${monthNum} bid amount results in a negative Cash in Hand.`,
            );
          }

          const winnerSnapshot = buildWinnerSnapshot(
            winMembership.id,
            winMembership.membershipNumber,
          );
          const extractedBids: ExtractedBidItem[] = batch.map((r) => {
            const resolved = resolveMembership(r);
            const rawAmt = Number.isFinite(Number(r.amount)) ? Number(r.amount) : 0;
            const discAmt = Number.isFinite(Number(r.discountOrBid)) ? Number(r.discountOrBid) : 0;
            return {
              participantName: r.memberName.trim().slice(0, 120) || 'Member',
              rawAmount: rawAmt > 0 ? rawAmt : discAmt,
              discountAmount: discAmt,
              matchedMembershipId: resolved?.id ?? null,
              matchedSlotNumber: resolved?.membershipNumber ?? r.slotNumber ?? null,
              matchedMemberName: resolved
                ? buildWinnerSnapshot(resolved.id, resolved.membershipNumber)
                : null,
              confidence: resolved ? 'high' : 'none',
              score: resolved ? 1 : 0,
            };
          });

          const payoutDate =
            winnerRow.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(winnerRow.paymentDate)
              ? winnerRow.paymentDate
              : todayISO();

          await tx
            .update(auctions)
            .set({
              status: 'Finalized',
              actualAuctionDate: payoutDate,
              winningMembershipId: winMembership.id,
              winningCustomersSnapshot: winnerSnapshot,
              isSpecialMonth: calc.isSpecialMonth,
              chitAmountSnapshot: calc.chitAmount,
              totalSlotsSnapshot: calc.totalSlots,
              durationMonthsSnapshot: calc.durationMonths,
              interestRateSnapshot: calc.interestRate,
              interestAmount: calc.interestAmount,
              discountAmount: calc.discountAmount,
              afterDiscountAmount: calc.afterDiscountAmount,
              monthlyPayPerSlot: calc.monthlyPayPerSlot,
              ownerCommission: calc.ownerCommission,
              cashInHand: calc.cashInHand,
              winningBidAmount: calc.winningBidAmount,
              extractedBidsJson: JSON.stringify(extractedBids),
              remarks:
                winnerRow.notes ||
                `Imported via AI${body.sourceFileName ? ` (${body.sourceFileName})` : ''}`,
              finalizedBy: req.profile!.id,
              finalizedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(auctions.id, targetAuction.id));

          wonMembershipToMonth.set(winMembership.id, monthNum);
          finalizedCount++;
        }
      } else if (importType === 'schedule') {
        for (const row of includedRows) {
          const monthNum = Number(row.monthNumber);
          if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > group.durationMonths) {
            throw new Error(
              `VALIDATION:Row "${row.memberName}" needs a valid Month (1–${group.durationMonths}).`,
            );
          }
          const targetAuction = auctionByMonth.get(monthNum);
          if (!targetAuction) {
            throw new Error(`NOT_FOUND:Month ${monthNum} schedule record was not found.`);
          }

          if (targetAuction.status === 'Finalized') {
            // Do not overwrite locked snapshots on already-finalized months
            continue;
          }

          const targetMembership = resolveMembership(row);
          if (targetMembership && targetMembership.status === 'Withdrawn') {
            throw new Error(
              `VALIDATION:Slot #${targetMembership.membershipNumber} is withdrawn and cannot be assigned for Month ${monthNum}.`,
            );
          }

          if (row.isWinner) {
            if (!targetMembership) {
              throw new Error(
                `VALIDATION:Link Month ${monthNum} recipient "${row.memberName}" to an enrolled slot before finalizing.`,
              );
            }
            const priorWonMonth = wonMembershipToMonth.get(targetMembership.id);
            if (priorWonMonth && priorWonMonth !== monthNum) {
              throw new Error(
                `CONFLICT:Slot #${targetMembership.membershipNumber} already receives the payout in Month ${priorWonMonth}.`,
              );
            }

            // Strictly preserve Fixed 1.4% monthly rules when group is Fixed
            const rawBidVal = Number(row.discountOrBid);
            const customBidAmount =
              chitType === 'auction' && Number.isFinite(rawBidVal) && rawBidVal > 0
                ? rawBidVal.toFixed(2)
                : null;

            let calc;
            try {
              calc = calculateAuction({
                chitAmount: group.chitAmount,
                totalSlots: group.totalSlots,
                durationMonths: group.durationMonths,
                monthNumber: monthNum,
                ownerCommission: group.ownerCommission,
                chitType,
                customBidAmount,
              });
            } catch (err) {
              throw new Error(
                `VALIDATION:Month ${monthNum}: ${err instanceof Error ? err.message : 'Invalid schedule calculation.'}`,
              );
            }

            if (new Decimal(calc.cashInHand).lt(0)) {
              throw new Error(
                `VALIDATION:Month ${monthNum} discount/bid results in a negative Cash in Hand.`,
              );
            }

            const winnerSnapshot = buildWinnerSnapshot(
              targetMembership.id,
              targetMembership.membershipNumber,
            );
            const payoutDate =
              row.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(row.paymentDate)
                ? row.paymentDate
                : targetAuction.scheduledDate;

            await tx
              .update(auctions)
              .set({
                status: 'Finalized',
                actualAuctionDate: payoutDate,
                winningMembershipId: targetMembership.id,
                winningCustomersSnapshot: winnerSnapshot,
                isSpecialMonth: calc.isSpecialMonth,
                chitAmountSnapshot: calc.chitAmount,
                totalSlotsSnapshot: calc.totalSlots,
                durationMonthsSnapshot: calc.durationMonths,
                interestRateSnapshot: calc.interestRate,
                interestAmount: calc.interestAmount,
                discountAmount: calc.discountAmount,
                afterDiscountAmount: calc.afterDiscountAmount,
                monthlyPayPerSlot: calc.monthlyPayPerSlot,
                ownerCommission: calc.ownerCommission,
                cashInHand: calc.cashInHand,
                winningBidAmount: calc.winningBidAmount,
                remarks: row.notes || targetAuction.remarks,
                finalizedBy: req.profile!.id,
                finalizedAt: new Date(),
                updatedAt: new Date(),
              })
              .where(eq(auctions.id, targetAuction.id));

            wonMembershipToMonth.set(targetMembership.id, monthNum);
            finalizedCount++;
          } else {
            // Update scheduled recipient alignment, date, or remarks without altering Fixed 1.4% rules
            const nextDate =
              row.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(row.paymentDate)
                ? row.paymentDate
                : targetAuction.scheduledDate;
            const nextSnapshot = targetMembership
              ? buildWinnerSnapshot(targetMembership.id, targetMembership.membershipNumber)
              : targetAuction.winningCustomersSnapshot;

            await tx
              .update(auctions)
              .set({
                scheduledDate: nextDate,
                winningMembershipId: targetMembership
                  ? targetMembership.id
                  : targetAuction.winningMembershipId,
                winningCustomersSnapshot: nextSnapshot,
                remarks: row.notes || targetAuction.remarks,
                updatedAt: new Date(),
              })
              .where(eq(auctions.id, targetAuction.id));

            updatedScheduleCount++;
          }
        }
      } else {
        // Member Payment List import -> insert into payment_records
        for (const row of includedRows) {
          const monthNum = Number(row.monthNumber);
          if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > group.durationMonths) {
            throw new Error(
              `VALIDATION:Payment row "${row.memberName}" needs a valid Month (1–${group.durationMonths}).`,
            );
          }
          const targetAuction = auctionByMonth.get(monthNum);
          if (!targetAuction) {
            throw new Error(`NOT_FOUND:Month ${monthNum} schedule record was not found.`);
          }

          const targetMembership = resolveMembership(row);
          if (!targetMembership) {
            throw new Error(
              `VALIDATION:Match payment row "${row.memberName}" to an enrolled membership slot before saving.`,
            );
          }

          let amountDec: Decimal;
          try {
            amountDec = new Decimal(String(row.amount ?? '').trim()).toDecimalPlaces(
              2,
              Decimal.ROUND_HALF_UP,
            );
          } catch {
            throw new Error(
              `VALIDATION:Enter a valid payment amount for "${row.memberName}" (Month ${monthNum}).`,
            );
          }
          if (amountDec.lte(0)) {
            throw new Error(
              `VALIDATION:Payment amount must be greater than ₹0 for "${row.memberName}" (Month ${monthNum}).`,
            );
          }

          const links = mcByMembership.get(targetMembership.id) ?? [];
          if (links.length === 0) {
            throw new Error(
              `VALIDATION:Slot #${targetMembership.membershipNumber} has no linked member profile.`,
            );
          }
          const chosenCustomer =
            (row.matchedCustomerId
              ? links.find((l) => l.customerId === row.matchedCustomerId)
              : null) ??
            links.find((l) => l.isPrimary) ??
            links[0];

          const paymentDate =
            row.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(row.paymentDate)
              ? row.paymentDate
              : todayISO();
          const paymentMethod = ['Cash', 'UPI', 'Bank Transfer', 'Other'].includes(
            row.paymentMethod,
          )
            ? row.paymentMethod
            : 'UPI';

          const existingPayments = await tx
            .select({ amount: paymentRecords.amount })
            .from(paymentRecords)
            .where(
              and(
                eq(paymentRecords.auctionId, targetAuction.id),
                eq(paymentRecords.membershipId, targetMembership.id),
              ),
            );

          const expectedStr =
            targetAuction.status === 'Finalized' && targetAuction.monthlyPayPerSlot
              ? targetAuction.monthlyPayPerSlot
              : calculateAuction({
                  chitAmount: group.chitAmount,
                  totalSlots: group.totalSlots,
                  durationMonths: group.durationMonths,
                  monthNumber: targetAuction.monthNumber,
                  ownerCommission: group.ownerCommission,
                  chitType,
                }).monthlyPayPerSlot;

          const projected = new Decimal(sumMoney(existingPayments.map((p) => p.amount))).plus(
            amountDec,
          );
          const isOverpayment = projected.gt(new Decimal(expectedStr));

          await tx.insert(paymentRecords).values({
            chitGroupId: group.id,
            auctionId: targetAuction.id,
            monthNumber: targetAuction.monthNumber,
            membershipId: targetMembership.id,
            paidByCustomerId: chosenCustomer.customerId,
            amount: amountDec.toFixed(2),
            paymentDate,
            paymentMethod,
            referenceNumber: '',
            remarks:
              row.notes ||
              `Imported via AI${body.sourceFileName ? ` (${body.sourceFileName})` : ''}`,
            receiptFileId: null,
            isOverpaymentApproved: isOverpayment,
            excessHandling: isOverpayment ? 'Approved during AI payment list import' : '',
            recordedBy: req.profile!.id,
            updatedBy: req.profile!.id,
          });

          paymentsCreatedCount++;
        }
      }

      if (
        finalizedCount > 0 &&
        (group.status === 'Upcoming' || group.status === 'Registration Open')
      ) {
        await tx
          .update(chitGroups)
          .set({ status: 'Active', updatedAt: new Date() })
          .where(eq(chitGroups.id, group.id));
      }

      return {
        groupName: group.name,
        finalizedCount,
        updatedScheduleCount,
        paymentsCreatedCount,
      };
    });

    const parts: string[] = [];
    if (summary.finalizedCount > 0) {
      parts.push(`finalized ${summary.finalizedCount} month(s)`);
    }
    if (summary.updatedScheduleCount > 0) {
      parts.push(`updated ${summary.updatedScheduleCount} scheduled row(s)`);
    }
    if (summary.paymentsCreatedCount > 0) {
      parts.push(`recorded ${summary.paymentsCreatedCount} payment(s)`);
    }

    const actionSummary =
      parts.length > 0
        ? `AI import for "${summary.groupName}": ${parts.join(', ')}.`
        : `No changes were needed for "${summary.groupName}" (finalized months are preserved).`;

    await recordAuditLog({
      actor: req.profile,
      action: 'AI_SCHEDULE_IMPORT',
      entityType: 'chit_group',
      entityId: chitGroupId,
      summary: actionSummary,
      details: {
        importType,
        sourceFileName: body.sourceFileName ?? '',
        ...summary,
      },
    });

    res.json({
      message: actionSummary,
      finalizedCount: summary.finalizedCount,
      updatedScheduleCount: summary.updatedScheduleCount,
      paymentsCreatedCount: summary.paymentsCreatedCount,
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.startsWith('NOT_FOUND:')) {
        res.status(404).json({ error: error.message.slice('NOT_FOUND:'.length) });
        return;
      }
      if (error.message.startsWith('CONFLICT:')) {
        res.status(409).json({ error: error.message.slice('CONFLICT:'.length) });
        return;
      }
      if (error.message.startsWith('VALIDATION:')) {
        res.status(400).json({ error: error.message.slice('VALIDATION:'.length) });
        return;
      }
    }
    handleDbError(res, error, 'Unable to save imported records.');
  }
});

// ---------- COLLECTIONS & MANUAL PAYMENT TRACKING ----------
router.get('/collections', async (req: AuthRequest, res) => {
  try {
    const chitGroupId = String(req.query['chitGroupId'] ?? '').trim();
    const monthNumber = Number(req.query['monthNumber'] ?? 1);
    if (!isValidUuid(chitGroupId) || !Number.isInteger(monthNumber) || monthNumber < 1) {
      res.status(400).json({ error: 'Select a valid chit group and auction month.' });
      return;
    }

    const [group] = await db.select().from(chitGroups).where(eq(chitGroups.id, chitGroupId)).limit(1);
    if (!group) {
      res.status(404).json({ error: 'Chit group not found.' });
      return;
    }

    const [auction] = await db
      .select()
      .from(auctions)
      .where(and(eq(auctions.chitGroupId, chitGroupId), eq(auctions.monthNumber, monthNumber)))
      .limit(1);
    if (!auction) {
      res.status(404).json({ error: 'Auction schedule for this month was not found.' });
      return;
    }

    const expectedPerSlot =
      auction.status === 'Finalized' && auction.monthlyPayPerSlot
        ? auction.monthlyPayPerSlot
          : calculateAuction({
              chitAmount: group.chitAmount,
              totalSlots: group.totalSlots,
              durationMonths: group.durationMonths,
              monthNumber: auction.monthNumber,
              ownerCommission: group.ownerCommission,
              chitType: group.chitType === 'fixed' ? 'fixed' : 'auction',
            }).monthlyPayPerSlot;

    const [groupMemberships, monthPayments] = await Promise.all([
      db
        .select()
        .from(memberships)
        .where(eq(memberships.chitGroupId, chitGroupId))
        .orderBy(asc(memberships.membershipNumber)),
      db
        .select()
        .from(paymentRecords)
        .where(eq(paymentRecords.auctionId, auction.id))
        .orderBy(desc(paymentRecords.paymentDate), desc(paymentRecords.createdAt)),
    ]);

    const mIds = groupMemberships.map((m) => m.id);
    const mcMap = await getMembershipCustomersMap(mIds);

    const custIds = new Set<string>(monthPayments.map((p) => p.paidByCustomerId));
    const profIds = new Set<string>(
      monthPayments.map((p) => p.recordedBy).filter((x): x is string => Boolean(x)),
    );
    const fileIds = new Set<string>(
      monthPayments.map((p) => p.receiptFileId).filter((x): x is string => Boolean(x)),
    );

    const [custRows, profRows, fileRows] = await Promise.all([
      custIds.size
        ? db
            .select({ id: customers.id, fullName: customers.fullName })
            .from(customers)
            .where(inArray(customers.id, [...custIds]))
        : [],
      profIds.size
        ? db
            .select({ id: profiles.id, fullName: profiles.fullName, email: profiles.email })
            .from(profiles)
            .where(inArray(profiles.id, [...profIds]))
        : [],
      fileIds.size
        ? db
            .select({ id: uploadedFiles.id, fileName: uploadedFiles.fileName })
            .from(uploadedFiles)
            .where(inArray(uploadedFiles.id, [...fileIds]))
        : [],
    ]);

    const custNameMap = new Map(custRows.map((c) => [c.id, c.fullName]));
    const profNameMap = new Map(profRows.map((p) => [p.id, p.fullName || p.email]));
    const fileNameMap = new Map(fileRows.map((f) => [f.id, f.fileName]));

    const today = todayISO();
    const rows = groupMemberships.map((m) => {
      const members = mcMap.get(m.id) ?? [];
      const entries = monthPayments
        .filter((p) => p.membershipId === m.id)
        .map((p) => ({
          id: p.id,
          chitGroupId: p.chitGroupId,
          chitGroupName: group.name,
          auctionId: p.auctionId,
          monthNumber: p.monthNumber,
          membershipId: p.membershipId,
          membershipNumber: m.membershipNumber,
          paidByCustomerId: p.paidByCustomerId,
          paidByCustomerName: custNameMap.get(p.paidByCustomerId) ?? 'Member',
          amount: p.amount,
          paymentDate: p.paymentDate,
          paymentMethod: p.paymentMethod,
          referenceNumber: p.referenceNumber,
          remarks: p.remarks,
          receiptFileId: p.receiptFileId,
          receiptFileName: p.receiptFileId ? (fileNameMap.get(p.receiptFileId) ?? null) : null,
          isOverpaymentApproved: p.isOverpaymentApproved,
          excessHandling: p.excessHandling,
          recordedByName: p.recordedBy ? (profNameMap.get(p.recordedBy) ?? null) : null,
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        }));

      const summary = calculatePaymentSummary(
        m.status === 'Withdrawn' ? '0' : expectedPerSlot,
        entries.map((e) => e.amount),
        auction.dueDate,
        today,
      );

      return {
        membershipId: m.id,
        membershipNumber: m.membershipNumber,
        membershipStatus: m.status,
        isJoint: members.length === 2,
        customers: members.map((c) => ({
          customerId: c.customerId,
          fullName: c.fullName,
          phone: c.phone,
          isActive: c.isActive,
          slotPosition: c.slotPosition,
        })),
        expectedAmount: summary.expectedAmount,
        perMemberExpectedAmount: calculateMemberShare(summary.expectedAmount, members.length === 2),
        totalPaid: summary.totalPaid,
        remainingBalance: summary.remainingBalance,
        excessAmount: summary.excessAmount,
        status: summary.status,
        lastPaymentDate: entries[0]?.paymentDate ?? null,
        payments: entries,
      };
    });

    const activeRows = rows.filter((r) => r.membershipStatus !== 'Withdrawn');
    const summary = {
      expectedPerSlot,
      totalExpected: sumMoney(activeRows.map((r) => r.expectedAmount)),
      totalCollected: sumMoney(rows.map((r) => r.totalPaid)),
      totalRemaining: sumMoney(activeRows.map((r) => r.remainingBalance)),
      paidSlots: activeRows.filter((r) => r.status === 'Paid').length,
      partialSlots: activeRows.filter((r) => r.status === 'Partially Paid').length,
      overdueSlots: activeRows.filter((r) => r.status === 'Overdue').length,
      unpaidSlots: activeRows.filter((r) => r.status === 'Not Paid').length,
      totalSlotsEnrolled: activeRows.length,
      auctionStatus: auction.status,
      dueDate: auction.dueDate,
      scheduledDate: auction.scheduledDate,
      auctionId: auction.id,
      isSpecialMonth: auction.isSpecialMonth,
    };

    res.json({
      chitGroupName: group.name,
      monthNumber,
      summary,
      rows,
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load monthly collections.');
  }
});

router.post('/payments', async (req: AuthRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const chitGroupId = String(body.chitGroupId ?? '');
    const auctionId = String(body.auctionId ?? '');
    const membershipId = String(body.membershipId ?? '');
    const paidByCustomerId = String(body.paidByCustomerId ?? '');
    const amountRaw = String(body.amount ?? '').trim();
    const paymentDate = String(body.paymentDate ?? '').trim();
    const paymentMethod = String(body.paymentMethod ?? '');
    const referenceNumber = String(body.referenceNumber ?? '').trim();
    const remarks = String(body.remarks ?? '').trim();
    const receiptFileId = body.receiptFileId ? String(body.receiptFileId) : null;
    const confirmDuplicate = Boolean(body.confirmDuplicate);
    const confirmOverpayment = Boolean(body.confirmOverpayment);
    const excessHandling = String(body.excessHandling ?? '').trim();

    if (
      !isValidUuid(chitGroupId) ||
      !isValidUuid(auctionId) ||
      !isValidUuid(membershipId) ||
      !isValidUuid(paidByCustomerId)
    ) {
      res.status(400).json({ error: 'Please select a valid chit group, month, membership, and payer.' });
      return;
    }

    let amountDec: Decimal;
    try {
      amountDec = new Decimal(amountRaw).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } catch {
      res.status(400).json({ error: 'Please enter a valid payment amount.' });
      return;
    }
    if (amountDec.lte(0)) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate)) {
      res.status(400).json({ error: 'Please provide a valid payment date.' });
      return;
    }
    if (!['Cash', 'UPI', 'Bank Transfer', 'Other'].includes(paymentMethod)) {
      res.status(400).json({ error: 'Please select a valid payment method.' });
      return;
    }
    if (receiptFileId && !isValidUuid(receiptFileId)) {
      res.status(400).json({ error: 'Invalid receipt file reference.' });
      return;
    }

    const [group] = await db.select().from(chitGroups).where(eq(chitGroups.id, chitGroupId)).limit(1);
    const [auction] = await db
      .select()
      .from(auctions)
      .where(and(eq(auctions.id, auctionId), eq(auctions.chitGroupId, chitGroupId)))
      .limit(1);
    const [membership] = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.id, membershipId), eq(memberships.chitGroupId, chitGroupId)))
      .limit(1);
    if (!group || !auction || !membership) {
      res.status(404).json({ error: 'Chit group, auction month, or membership slot not found.' });
      return;
    }

    // Verify payer belongs to this membership slot (individual or joint)
    const [payerLink] = await db
      .select({ fullName: customers.fullName })
      .from(membershipCustomers)
      .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
      .where(
        and(
          eq(membershipCustomers.membershipId, membershipId),
          eq(membershipCustomers.customerId, paidByCustomerId),
        ),
      )
      .limit(1);
    if (!payerLink) {
      res.status(400).json({ error: 'Selected payer does not belong to this membership slot.' });
      return;
    }

    const existingPayments = await db
      .select()
      .from(paymentRecords)
      .where(
        and(eq(paymentRecords.auctionId, auctionId), eq(paymentRecords.membershipId, membershipId)),
      );

    // Duplicate guard
    if (!confirmDuplicate) {
      const dup = existingPayments.find(
        (p) =>
          p.paymentDate === paymentDate &&
          new Decimal(p.amount).eq(amountDec) &&
          p.paidByCustomerId === paidByCustomerId,
      );
      if (dup) {
        res.status(409).json({
          code: 'DUPLICATE_WARNING',
          error: `A payment of ₹${amountDec.toFixed(2)} from ${payerLink.fullName} on ${paymentDate} is already recorded for this month. Confirm if this is a separate payment entry.`,
        });
        return;
      }
    }

    // Overpayment guard
    const expectedStr =
      auction.status === 'Finalized' && auction.monthlyPayPerSlot
        ? auction.monthlyPayPerSlot
        : calculateAuction({
            chitAmount: group.chitAmount,
            totalSlots: group.totalSlots,
            durationMonths: group.durationMonths,
            monthNumber: auction.monthNumber,
            ownerCommission: group.ownerCommission,
            chitType: group.chitType === 'fixed' ? 'fixed' : 'auction',
          }).monthlyPayPerSlot;
    const expectedDec = new Decimal(expectedStr);
    const existingPaidDec = new Decimal(sumMoney(existingPayments.map((p) => p.amount)));
    const projectedDec = existingPaidDec.plus(amountDec);
    const isOverpayment = projectedDec.gt(expectedDec);

    if (isOverpayment && !confirmOverpayment) {
      res.status(409).json({
        code: 'OVERPAYMENT_WARNING',
        expectedAmount: expectedDec.toFixed(2),
        existingPaid: existingPaidDec.toFixed(2),
        newTotal: projectedDec.toFixed(2),
        excessAmount: projectedDec.minus(expectedDec).toFixed(2),
        error: `Recording ₹${amountDec.toFixed(2)} brings total paid to ₹${projectedDec.toFixed(2)}, exceeding the expected ₹${expectedDec.toFixed(2)} by ₹${projectedDec.minus(expectedDec).toFixed(2)}.`,
      });
      return;
    }

    if (isOverpayment && !excessHandling) {
      res.status(400).json({ error: 'Please specify how the excess payment amount will be handled.' });
      return;
    }

    const [created] = await db.transaction(async (tx) => {
      if (receiptFileId) {
        await tx
          .update(uploadedFiles)
          .set({ membershipId })
          .where(eq(uploadedFiles.id, receiptFileId));
      }

      return tx
        .insert(paymentRecords)
        .values({
          chitGroupId,
          auctionId,
          monthNumber: auction.monthNumber,
          membershipId,
          paidByCustomerId,
          amount: amountDec.toFixed(2),
          paymentDate,
          paymentMethod,
          referenceNumber,
          remarks,
          receiptFileId,
          isOverpaymentApproved: isOverpayment,
          excessHandling: isOverpayment ? excessHandling : '',
          recordedBy: req.profile!.id,
          updatedBy: req.profile!.id,
        })
        .returning();
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'RECORD_PAYMENT',
      entityType: 'payment',
      entityId: created.id,
      summary: `Recorded ₹${created.amount} (${paymentMethod}) from ${payerLink.fullName} for "${group.name}" Month ${auction.monthNumber}, Member #${membership.membershipNumber}.`,
      details: {
        amount: created.amount,
        paymentDate,
        paymentMethod,
        paidByCustomerName: payerLink.fullName,
        isOverpayment,
        excessHandling,
      },
    });

    res.status(201).json({ payment: created });
  } catch (error) {
    handleDbError(res, error, 'Unable to record payment entry.');
  }
});

router.put('/payments/:id', async (req: AuthRequest, res) => {
  try {
    const paymentId = String(req.params['id'] ?? '');
    if (!isValidUuid(paymentId)) {
      res.status(400).json({ error: 'Invalid payment record reference.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(paymentRecords)
      .where(eq(paymentRecords.id, paymentId))
      .limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const paidByCustomerId = body.paidByCustomerId
      ? String(body.paidByCustomerId)
      : existing.paidByCustomerId;
    const amountDec =
      body.amount !== undefined
        ? new Decimal(String(body.amount)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : new Decimal(existing.amount);
    const paymentDate = body.paymentDate ? String(body.paymentDate) : existing.paymentDate;
    const paymentMethod = body.paymentMethod ? String(body.paymentMethod) : existing.paymentMethod;
    const referenceNumber =
      body.referenceNumber !== undefined
        ? String(body.referenceNumber).trim()
        : existing.referenceNumber;
    const remarks = body.remarks !== undefined ? String(body.remarks).trim() : existing.remarks;
    const receiptFileId =
      body.receiptFileId !== undefined
        ? body.receiptFileId
          ? String(body.receiptFileId)
          : null
        : existing.receiptFileId;
    const confirmOverpayment = Boolean(body.confirmOverpayment);
    const excessHandling =
      body.excessHandling !== undefined
        ? String(body.excessHandling).trim()
        : existing.excessHandling;

    if (amountDec.lte(0)) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }

    const [payerLink] = await db
      .select({ fullName: customers.fullName })
      .from(membershipCustomers)
      .innerJoin(customers, eq(membershipCustomers.customerId, customers.id))
      .where(
        and(
          eq(membershipCustomers.membershipId, existing.membershipId),
          eq(membershipCustomers.customerId, paidByCustomerId),
        ),
      )
      .limit(1);
    if (!payerLink) {
      res.status(400).json({ error: 'Selected payer does not belong to this membership slot.' });
      return;
    }

    const [group] = await db
      .select()
      .from(chitGroups)
      .where(eq(chitGroups.id, existing.chitGroupId))
      .limit(1);
    const [auction] = await db
      .select()
      .from(auctions)
      .where(eq(auctions.id, existing.auctionId))
      .limit(1);
    const siblingPayments = await db
      .select()
      .from(paymentRecords)
      .where(
        and(
          eq(paymentRecords.auctionId, existing.auctionId),
          eq(paymentRecords.membershipId, existing.membershipId),
          sql`${paymentRecords.id} != ${paymentId}`,
        ),
      );

    let isOverpayment = false;
    if (group && auction) {
      const expectedStr =
        auction.status === 'Finalized' && auction.monthlyPayPerSlot
          ? auction.monthlyPayPerSlot
          : calculateAuction({
              chitAmount: group.chitAmount,
              totalSlots: group.totalSlots,
              durationMonths: group.durationMonths,
              monthNumber: auction.monthNumber,
              ownerCommission: group.ownerCommission,
              chitType: group.chitType === 'fixed' ? 'fixed' : 'auction',
            }).monthlyPayPerSlot;
      const expectedDec = new Decimal(expectedStr);
      const otherPaidDec = new Decimal(sumMoney(siblingPayments.map((p) => p.amount)));
      const projected = otherPaidDec.plus(amountDec);
      isOverpayment = projected.gt(expectedDec);
      if (isOverpayment && !confirmOverpayment) {
        res.status(409).json({
          code: 'OVERPAYMENT_WARNING',
          expectedAmount: expectedDec.toFixed(2),
          existingPaid: otherPaidDec.toFixed(2),
          newTotal: projected.toFixed(2),
          excessAmount: projected.minus(expectedDec).toFixed(2),
          error: `Updated amount brings total paid to ₹${projected.toFixed(2)}, exceeding ₹${expectedDec.toFixed(2)}.`,
        });
        return;
      }
    }

    const [updated] = await db.transaction(async (tx) => {
      if (receiptFileId) {
        await tx
          .update(uploadedFiles)
          .set({ membershipId: existing.membershipId })
          .where(eq(uploadedFiles.id, receiptFileId));
      }
      return tx
        .update(paymentRecords)
        .set({
          paidByCustomerId,
          amount: amountDec.toFixed(2),
          paymentDate,
          paymentMethod,
          referenceNumber,
          remarks,
          receiptFileId,
          isOverpaymentApproved: isOverpayment,
          excessHandling: isOverpayment ? excessHandling : '',
          updatedBy: req.profile!.id,
          updatedAt: new Date(),
        })
        .where(eq(paymentRecords.id, paymentId))
        .returning();
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_PAYMENT',
      entityType: 'payment',
      entityId: updated.id,
      summary: `Edited payment for "${group?.name ?? 'Chit'}" Month ${existing.monthNumber}: ₹${existing.amount} → ₹${updated.amount} (${payerLink.fullName}).`,
      details: { previousAmount: existing.amount, newAmount: updated.amount },
    });

    res.json({ payment: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update payment record.');
  }
});

// ---------- WINNER PAYOUTS ----------
router.get('/payouts', async (req: AuthRequest, res) => {
  try {
    const chitGroupId = String(req.query['chitGroupId'] ?? '').trim();

    const [allGroups, finalizedAuctions, allMemberships, allPayouts, allCusts, allProfs, allFiles] =
      await Promise.all([
        db.select().from(chitGroups),
        db
          .select()
          .from(auctions)
          .where(eq(auctions.status, 'Finalized'))
          .orderBy(desc(auctions.actualAuctionDate), desc(auctions.monthNumber)),
        db.select({ id: memberships.id, membershipNumber: memberships.membershipNumber }).from(memberships),
        db
          .select()
          .from(payoutRecords)
          .orderBy(desc(payoutRecords.payoutDate), desc(payoutRecords.createdAt)),
        db.select({ id: customers.id, fullName: customers.fullName }).from(customers),
        db.select({ id: profiles.id, fullName: profiles.fullName, email: profiles.email }).from(profiles),
        db
          .select({ id: uploadedFiles.id, fileName: uploadedFiles.fileName })
          .from(uploadedFiles)
          .where(eq(uploadedFiles.category, 'payout_proof')),
      ]);

    const groupMap = new Map(allGroups.map((g) => [g.id, g]));
    const mNumMap = new Map(allMemberships.map((m) => [m.id, m.membershipNumber]));
    const custMap = new Map(allCusts.map((c) => [c.id, c.fullName]));
    const profMap = new Map(allProfs.map((p) => [p.id, p.fullName || p.email]));
    const fileMap = new Map(allFiles.map((f) => [f.id, f.fileName]));

    const relevantAuctions = finalizedAuctions.filter((a) => {
      if (!a.winningMembershipId) return false;
      if (chitGroupId && a.chitGroupId !== chitGroupId) return false;
      return groupMap.has(a.chitGroupId);
    });

    const mcMap = await getMembershipCustomersMap(
      relevantAuctions.map((a) => a.winningMembershipId!),
    );

    const rows = relevantAuctions.map((a) => {
      const g = groupMap.get(a.chitGroupId)!;
      const winCustomers = (mcMap.get(a.winningMembershipId!) ?? []).map((c) => ({
        customerId: c.customerId,
        fullName: c.fullName,
        phone: c.phone,
      }));
      const entries = allPayouts
        .filter((po) => po.auctionId === a.id)
        .map((po) => ({
          id: po.id,
          chitGroupId: po.chitGroupId,
          chitGroupName: g.name,
          auctionId: po.auctionId,
          monthNumber: a.monthNumber,
          membershipId: po.membershipId,
          membershipNumber: mNumMap.get(po.membershipId) ?? 0,
          paidToCustomerId: po.paidToCustomerId,
          paidToCustomerName: po.paidToCustomerId ? (custMap.get(po.paidToCustomerId) ?? null) : null,
          amount: po.amount,
          payoutDate: po.payoutDate,
          paymentMethod: po.paymentMethod,
          referenceNumber: po.referenceNumber,
          remarks: po.remarks,
          proofFileId: po.proofFileId,
          proofFileName: po.proofFileId ? (fileMap.get(po.proofFileId) ?? null) : null,
          recordedByName: po.recordedBy ? (profMap.get(po.recordedBy) ?? null) : null,
          createdAt: po.createdAt.toISOString(),
        }));

      const summary = calculatePayoutSummary(
        a.cashInHand ?? '0',
        entries.map((e) => e.amount),
      );

      return {
        auctionId: a.id,
        chitGroupId: g.id,
        chitGroupName: g.name,
        monthNumber: a.monthNumber,
        auctionDate: a.actualAuctionDate ?? a.scheduledDate,
        membershipId: a.winningMembershipId!,
        membershipNumber: mNumMap.get(a.winningMembershipId!) ?? 0,
        winnerNames:
          a.winningCustomersSnapshot ||
          winCustomers.map((c) => c.fullName).join(' & ') ||
          'Winner',
        winnerCustomers: winCustomers,
        isJoint: winCustomers.length === 2,
        cashInHand: summary.cashInHand,
        perMemberCashInHand: calculateMemberShare(summary.cashInHand, winCustomers.length === 2),
        totalPaid: summary.totalPaid,
        remainingBalance: summary.remainingBalance,
        excessAmount: summary.excessAmount,
        status: summary.status,
        payouts: entries,
      };
    });

    res.json({ payouts: rows });
  } catch (error) {
    handleDbError(res, error, 'Unable to load winner payouts.');
  }
});

router.post('/payouts', async (req: AuthRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const auctionId = String(body.auctionId ?? '');
    const paidToCustomerId = body.paidToCustomerId ? String(body.paidToCustomerId) : null;
    const amountRaw = String(body.amount ?? '').trim();
    const payoutDate = String(body.payoutDate ?? '').trim();
    const paymentMethod = String(body.paymentMethod ?? 'Bank Transfer');
    const referenceNumber = String(body.referenceNumber ?? '').trim();
    const remarks = String(body.remarks ?? '').trim();
    const proofFileId = body.proofFileId ? String(body.proofFileId) : null;
    const confirmOverpayment = Boolean(body.confirmOverpayment);

    if (!isValidUuid(auctionId)) {
      res.status(400).json({ error: 'Invalid auction reference.' });
      return;
    }

    let amountDec: Decimal;
    try {
      amountDec = new Decimal(amountRaw).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } catch {
      res.status(400).json({ error: 'Enter a valid payout amount.' });
      return;
    }
    if (amountDec.lte(0)) {
      res.status(400).json({ error: 'Payout amount must be greater than zero.' });
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payoutDate)) {
      res.status(400).json({ error: 'Provide a valid payout date.' });
      return;
    }
    if (!['Cash', 'UPI', 'Bank Transfer', 'Other'].includes(paymentMethod)) {
      res.status(400).json({ error: 'Select a valid payout method.' });
      return;
    }

    const [auction] = await db.select().from(auctions).where(eq(auctions.id, auctionId)).limit(1);
    if (!auction || auction.status !== 'Finalized' || !auction.winningMembershipId) {
      res.status(404).json({ error: 'Finalized winning auction not found.' });
      return;
    }
    const [group] = await db
      .select()
      .from(chitGroups)
      .where(eq(chitGroups.id, auction.chitGroupId))
      .limit(1);

    const existingPayouts = await db
      .select()
      .from(payoutRecords)
      .where(eq(payoutRecords.auctionId, auctionId));
    const existingTotal = new Decimal(sumMoney(existingPayouts.map((p) => p.amount)));
    const targetDec = new Decimal(auction.cashInHand ?? '0');
    const projected = existingTotal.plus(amountDec);

    if (projected.gt(targetDec) && !confirmOverpayment) {
      res.status(409).json({
        code: 'OVERPAYMENT_WARNING',
        error: `This payout brings total disbursed to ₹${projected.toFixed(2)}, exceeding the calculated Cash in Hand of ₹${targetDec.toFixed(2)}. Confirm to proceed.`,
      });
      return;
    }

    const [created] = await db.transaction(async (tx) => {
      if (proofFileId && isValidUuid(proofFileId)) {
        await tx
          .update(uploadedFiles)
          .set({ membershipId: auction.winningMembershipId })
          .where(eq(uploadedFiles.id, proofFileId));
      }
      return tx
        .insert(payoutRecords)
        .values({
          chitGroupId: auction.chitGroupId,
          auctionId,
          membershipId: auction.winningMembershipId!,
          paidToCustomerId: paidToCustomerId && isValidUuid(paidToCustomerId) ? paidToCustomerId : null,
          amount: amountDec.toFixed(2),
          payoutDate,
          paymentMethod,
          referenceNumber,
          remarks,
          proofFileId: proofFileId && isValidUuid(proofFileId) ? proofFileId : null,
          recordedBy: req.profile!.id,
        })
        .returning();
    });

    await recordAuditLog({
      actor: req.profile,
      action: 'RECORD_PAYOUT',
      entityType: 'payout',
      entityId: created.id,
      summary: `Recorded winner payout of ₹${created.amount} (${paymentMethod}) for "${group?.name ?? 'Chit'}" Month ${auction.monthNumber} (${auction.winningCustomersSnapshot ?? 'Winner'}).`,
    });

    res.status(201).json({ payout: created });
  } catch (error) {
    handleDbError(res, error, 'Unable to record winner payout.');
  }
});

// ---------- SECURE FILE UPLOADS (ADMIN ONLY) ----------
router.post('/uploads', (req, res, next) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : 'File upload rejected.';
      res.status(400).json({ error: msg });
      return;
    }
    next();
  });
}, async (req: AuthRequest, res) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No file uploaded.' });
      return;
    }
    const category = String((req.body as { category?: string }).category ?? 'payment_receipt');
    if (!['logo', 'payment_receipt', 'payout_proof'].includes(category)) {
      res.status(400).json({ error: 'Invalid document category.' });
      return;
    }
    const membershipIdRaw = String((req.body as { membershipId?: string }).membershipId ?? '').trim();
    const membershipId = membershipIdRaw && isValidUuid(membershipIdRaw) ? membershipIdRaw : null;

    if (category === 'logo' && !file.mimetype.startsWith('image/')) {
      res.status(400).json({ error: 'Business logo must be a PNG, JPG, or WebP image.' });
      return;
    }

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const [saved] = await db
      .insert(uploadedFiles)
      .values({
        category,
        fileName: safeName || 'document',
        mimeType: file.mimetype,
        sizeBytes: file.size,
        dataBase64: file.buffer.toString('base64'),
        membershipId,
        uploadedBy: req.profile!.id,
      })
      .returning({
        id: uploadedFiles.id,
        fileName: uploadedFiles.fileName,
        mimeType: uploadedFiles.mimeType,
        sizeBytes: uploadedFiles.sizeBytes,
      });

    res.status(201).json({
      file: {
        ...saved,
        url: `/api/files/${saved.id}`,
      },
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to upload file.');
  }
});

// ---------- SETTINGS & ADMIN MANAGEMENT ----------
router.get('/settings', async (_req: AuthRequest, res) => {
  try {
    const [settings, adminProfiles, invitations, logs] = await Promise.all([
      getOrCreateBusinessSettings(),
      db
        .select()
        .from(profiles)
        .where(inArray(profiles.role, ['owner', 'admin']))
        .orderBy(asc(profiles.role), asc(profiles.email)),
      db
        .select()
        .from(adminInvitations)
        .where(eq(adminInvitations.isActive, true))
        .orderBy(desc(adminInvitations.createdAt)),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(50),
    ]);

    const activeEmails = new Set(adminProfiles.map((p) => p.email.toLowerCase()));
    const admins = [
      ...adminProfiles.map((p) => ({
        id: p.id,
        email: p.email,
        fullName: p.fullName || p.email,
        role: p.role as 'owner' | 'admin',
        status: p.status,
        type: 'account' as const,
        createdAt: p.createdAt.toISOString(),
      })),
      ...invitations
        .filter((inv) => !activeEmails.has(inv.email.toLowerCase()))
        .map((inv) => ({
          id: inv.id,
          email: inv.email,
          fullName: inv.fullName || inv.email,
          role: inv.role as 'owner' | 'admin',
          status: 'pending' as const,
          type: 'invitation' as const,
          createdAt: inv.createdAt.toISOString(),
        })),
    ];

    res.json({
      settings,
      admins,
      auditLogs: logs.map((l) => ({
        id: l.id,
        actorName: l.actorName,
        action: l.action,
        entityType: l.entityType,
        summary: l.summary,
        createdAt: l.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load settings.');
  }
});

router.put('/settings', async (req: AuthRequest, res) => {
  try {
    const current = await getOrCreateBusinessSettings();
    const body = req.body as Record<string, unknown>;
    const businessName =
      body.businessName !== undefined ? String(body.businessName).trim() : current.businessName;
    const tagline = body.tagline !== undefined ? String(body.tagline).trim() : current.tagline;
    const address = body.address !== undefined ? String(body.address).trim() : current.address;
    const contactNumber =
      body.contactNumber !== undefined ? String(body.contactNumber).trim() : current.contactNumber;
    const email = body.email !== undefined ? String(body.email).trim() : current.email;
    const logoFileId =
      body.logoFileId !== undefined
        ? body.logoFileId && isValidUuid(String(body.logoFileId))
          ? String(body.logoFileId)
          : null
        : current.logoFileId;
    const defaultOwnerCommission =
      body.defaultOwnerCommission !== undefined
        ? new Decimal(String(body.defaultOwnerCommission)).toFixed(2)
        : current.defaultOwnerCommission;

    if (!businessName) {
      res.status(400).json({ error: 'Business name is required.' });
      return;
    }
    if (new Decimal(defaultOwnerCommission).lt(0)) {
      res.status(400).json({ error: 'Default owner commission cannot be negative.' });
      return;
    }

    // Global interest rate is fixed at 1.40% and cannot be overwritten through normal settings.
    const [updated] = await db
      .update(businessSettings)
      .set({
        businessName,
        tagline,
        logoFileId,
        address,
        contactNumber,
        email,
        currency: 'INR',
        interestRate: GLOBAL_INTEREST_RATE_STR,
        defaultOwnerCommission,
        updatedAt: new Date(),
      })
      .where(eq(businessSettings.id, current.id))
      .returning();

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_SETTINGS',
      entityType: 'settings',
      entityId: updated.id,
      summary: `Updated business settings (default commission: ₹${updated.defaultOwnerCommission}).`,
    });

    res.json({ settings: await getOrCreateBusinessSettings() });
  } catch (error) {
    handleDbError(res, error, 'Unable to save settings.');
  }
});

router.post('/settings/admins', requireOwner, async (req: AuthRequest, res) => {
  try {
    const body = req.body as { email?: string; fullName?: string; role?: string };
    const email = String(body.email ?? '').trim().toLowerCase();
    const fullName = String(body.fullName ?? '').trim();
    const role = body.role === 'owner' ? 'owner' : 'admin';

    if (!email || !email.includes('@')) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    // Check if user already has a profile
    const [existingProfile] = await db
      .select()
      .from(profiles)
      .where(sql`lower(${profiles.email}) = ${email}`)
      .limit(1);

    if (existingProfile) {
      const [updated] = await db
        .update(profiles)
        .set({
          role,
          status: 'active',
          fullName: fullName || existingProfile.fullName,
          updatedAt: new Date(),
        })
        .where(eq(profiles.id, existingProfile.id))
        .returning();

      await recordAuditLog({
        actor: req.profile,
        action: 'GRANT_ADMIN_ROLE',
        entityType: 'profile',
        entityId: updated.id,
        summary: `Assigned ${role} role to existing account ${email}.`,
      });
      res.status(201).json({ ok: true });
      return;
    }

    const [invitation] = await db
      .insert(adminInvitations)
      .values({
        email,
        fullName,
        role,
        invitedByProfileId: req.profile!.id,
      })
      .returning();

    await recordAuditLog({
      actor: req.profile,
      action: 'INVITE_ADMIN',
      entityType: 'admin_invitation',
      entityId: invitation.id,
      summary: `Authorized ${email} as ${role}. Access activates on Google sign-in.`,
    });

    res.status(201).json({ invitation });
  } catch (error) {
    handleDbError(res, error, 'Unable to authorize admin account.');
  }
});

router.put('/settings/admins/:id', requireOwner, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params['id'] ?? '');
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid admin account reference.' });
      return;
    }
    const [target] = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (!target || (target.role !== 'owner' && target.role !== 'admin')) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }

    const body = req.body as { role?: 'owner' | 'admin'; status?: 'active' | 'suspended' };
    const nextRole = body.role === 'owner' || body.role === 'admin' ? body.role : target.role;
    const nextStatus =
      body.status === 'active' || body.status === 'suspended' ? body.status : target.status;

    if (target.role === 'owner' && (nextRole !== 'owner' || nextStatus !== 'active')) {
      const owners = await db
        .select({ id: profiles.id })
        .from(profiles)
        .where(and(eq(profiles.role, 'owner'), eq(profiles.status, 'active')));
      if (owners.length <= 1) {
        res.status(409).json({ error: 'At least one active Owner account must remain.' });
        return;
      }
    }

    const [updated] = await db
      .update(profiles)
      .set({ role: nextRole, status: nextStatus, updatedAt: new Date() })
      .where(eq(profiles.id, id))
      .returning();

    await recordAuditLog({
      actor: req.profile,
      action: 'UPDATE_ADMIN_ACCOUNT',
      entityType: 'profile',
      entityId: updated.id,
      summary: `Updated admin ${updated.email} (role: ${updated.role}, status: ${updated.status}).`,
    });

    res.json({ profile: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update admin account.');
  }
});

router.delete('/settings/invitations/:id', requireOwner, async (req: AuthRequest, res) => {
  try {
    const id = String(req.params['id'] ?? '');
    if (!isValidUuid(id)) {
      res.status(400).json({ error: 'Invalid invitation reference.' });
      return;
    }
    const [deleted] = await db
      .delete(adminInvitations)
      .where(eq(adminInvitations.id, id))
      .returning();
    if (!deleted) {
      res.status(404).json({ error: 'Invitation not found.' });
      return;
    }
    await recordAuditLog({
      actor: req.profile,
      action: 'REVOKE_ADMIN_INVITATION',
      entityType: 'admin_invitation',
      entityId: id,
      summary: `Revoked pending admin invitation for ${deleted.email}.`,
    });
    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Unable to revoke invitation.');
  }
});

export default router;
