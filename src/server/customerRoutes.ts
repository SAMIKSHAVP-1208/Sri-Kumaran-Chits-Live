import { Router } from 'express';
import Decimal from 'decimal.js';
import { asc, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auctions,
  chitGroups,
  customers,
  memberships,
  paymentRecords,
  payoutRecords,
  profiles,
  uploadedFiles,
} from '../db/schema.ts';
import { requireActiveCustomer, requireAuth, type AuthRequest } from '../middleware/auth.ts';
import {
  calculateAuction,
  calculatePaymentSummary,
  calculatePayoutSummary,
  sumMoney,
} from '../utils/chitCalculations.ts';
import { todayISO } from '../utils/formatters.ts';
import {
  getCustomerMembershipIds,
  getMembershipCustomersMap,
  handleDbError,
} from './helpers.ts';

// Strictly scoped to the authenticated customer's own and shared joint memberships.
// Read-only for chits, auctions, payments, and payouts. No payment submission routes exist.
const router = Router();
router.use(requireAuth, requireActiveCustomer);

async function loadScopedCustomerData(customerId: string) {
  const mIds = await getCustomerMembershipIds(customerId);
  if (mIds.length === 0) {
    return {
      mIds: [],
      myMemberships: [],
      groups: [],
      groupMap: new Map<string, typeof chitGroups.$inferSelect>(),
      mcMap: new Map(),
      groupAuctions: [],
      myPayments: [],
      myPayouts: [],
      custNameMap: new Map<string, string>(),
      fileNameMap: new Map<string, string>(),
    };
  }

  const myMemberships = await db
    .select()
    .from(memberships)
    .where(inArray(memberships.id, mIds))
    .orderBy(asc(memberships.membershipNumber));

  const groupIds = [...new Set(myMemberships.map((m) => m.chitGroupId))];

  const [groups, mcMap, groupAuctions, myPayments, myPayouts] = await Promise.all([
    db.select().from(chitGroups).where(inArray(chitGroups.id, groupIds)).orderBy(asc(chitGroups.name)),
    getMembershipCustomersMap(mIds),
    db
      .select()
      .from(auctions)
      .where(inArray(auctions.chitGroupId, groupIds))
      .orderBy(asc(auctions.scheduledDate), asc(auctions.monthNumber)),
    db
      .select()
      .from(paymentRecords)
      .where(inArray(paymentRecords.membershipId, mIds))
      .orderBy(desc(paymentRecords.paymentDate), desc(paymentRecords.createdAt)),
    db
      .select()
      .from(payoutRecords)
      .where(inArray(payoutRecords.membershipId, mIds))
      .orderBy(desc(payoutRecords.payoutDate), desc(payoutRecords.createdAt)),
  ]);

  const custIds = new Set<string>();
  const fileIds = new Set<string>();
  for (const p of myPayments) {
    custIds.add(p.paidByCustomerId);
    if (p.receiptFileId) fileIds.add(p.receiptFileId);
  }
  for (const po of myPayouts) {
    if (po.paidToCustomerId) custIds.add(po.paidToCustomerId);
    if (po.proofFileId) fileIds.add(po.proofFileId);
  }

  const [custRows, fileRows] = await Promise.all([
    custIds.size
      ? db
          .select({ id: customers.id, fullName: customers.fullName })
          .from(customers)
          .where(inArray(customers.id, [...custIds]))
      : [],
    fileIds.size
      ? db
          .select({ id: uploadedFiles.id, fileName: uploadedFiles.fileName })
          .from(uploadedFiles)
          .where(inArray(uploadedFiles.id, [...fileIds]))
      : [],
  ]);

  return {
    mIds,
    myMemberships,
    groups,
    groupMap: new Map(groups.map((g) => [g.id, g])),
    mcMap,
    groupAuctions,
    myPayments,
    myPayouts,
    custNameMap: new Map(custRows.map((c) => [c.id, c.fullName])),
    fileNameMap: new Map(fileRows.map((f) => [f.id, f.fileName])),
  };
}

router.get('/dashboard', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const data = await loadScopedCustomerData(customerId);
    const today = todayISO();

    const activeChits = data.myMemberships.filter((m) => {
      const g = data.groupMap.get(m.chitGroupId);
      return m.status === 'Active' && g && !g.isArchived && g.status !== 'Closed';
    }).length;

    const upcomingAuctions = data.groupAuctions.filter((a) => {
      const g = data.groupMap.get(a.chitGroupId);
      return a.status === 'Scheduled' && g && !g.isArchived && g.status !== 'Closed';
    });

    let totalMonthlyDues = new Decimal(0);
    let outstandingBalance = new Decimal(0);

    for (const m of data.myMemberships) {
      if (m.status === 'Withdrawn') continue;
      const gFinalized = data.groupAuctions.filter(
        (a) => a.chitGroupId === m.chitGroupId && a.status === 'Finalized',
      );
      for (const a of gFinalized) {
        const expected = new Decimal(a.monthlyPayPerSlot ?? '0');
        totalMonthlyDues = totalMonthlyDues.plus(expected);
        const paid = data.myPayments
          .filter((p) => p.auctionId === a.id && p.membershipId === m.id)
          .map((p) => p.amount);
        const summary = calculatePaymentSummary(expected, paid, a.dueDate, today);
        outstandingBalance = outstandingBalance.plus(summary.remainingBalance);
      }
    }

    const totalAmountPaid = sumMoney(data.myPayments.map((p) => p.amount));
    const mNumMap = new Map(data.myMemberships.map((m) => [m.id, m.membershipNumber]));

    res.json({
      summary: {
        activeChits,
        upcomingAuctions: upcomingAuctions.length,
        totalMonthlyDues: totalMonthlyDues.toFixed(2),
        totalAmountPaid,
        outstandingBalance: outstandingBalance.toFixed(2),
      },
      upcomingAuctions: upcomingAuctions.slice(0, 5).map((a) => {
        const g = data.groupMap.get(a.chitGroupId)!;
        const preview = calculateAuction({
          chitAmount: g.chitAmount,
          totalSlots: g.totalSlots,
          durationMonths: g.durationMonths,
          monthNumber: a.monthNumber,
          ownerCommission: g.ownerCommission,
        });
        return {
          id: a.id,
          chitGroupName: g.name,
          monthNumber: a.monthNumber,
          scheduledDate: a.scheduledDate,
          dueDate: a.dueDate,
          isSpecialMonth: a.isSpecialMonth,
          monthlyPayPerSlot: preview.monthlyPayPerSlot,
        };
      }),
      recentPayments: data.myPayments.slice(0, 8).map((p) => ({
        id: p.id,
        chitGroupName: data.groupMap.get(p.chitGroupId)?.name ?? 'Chit',
        monthNumber: p.monthNumber,
        membershipNumber: mNumMap.get(p.membershipId) ?? 0,
        paidByCustomerName: data.custNameMap.get(p.paidByCustomerId) ?? 'Member',
        amount: p.amount,
        paymentDate: p.paymentDate,
        paymentMethod: p.paymentMethod,
        referenceNumber: p.referenceNumber,
        receiptFileId: p.receiptFileId,
        receiptFileName: p.receiptFileId ? (data.fileNameMap.get(p.receiptFileId) ?? null) : null,
      })),
    });
  } catch (error) {
    handleDbError(res, error, 'Unable to load customer dashboard.');
  }
});

router.get('/chits', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const data = await loadScopedCustomerData(customerId);

    const chits = data.myMemberships.map((m) => {
      const g = data.groupMap.get(m.chitGroupId)!;
      const members = data.mcMap.get(m.id) ?? [];
      const coMember = members.find((c: { customerId: string }) => c.customerId !== customerId) ?? null;
      return {
        id: m.id,
        chitGroupName: g.name,
        chitAmount: g.chitAmount,
        durationMonths: g.durationMonths,
        totalSlots: g.totalSlots,
        startDate: g.startDate,
        chitStatus: g.status,
        membershipNumber: m.membershipNumber,
        joiningDate: m.joiningDate,
        membershipStatus: m.status,
        isJoint: members.length === 2,
        jointCoMember: coMember
          ? {
              fullName: coMember.fullName,
              phone: coMember.phone,
              isActive: coMember.isActive,
            }
          : null,
      };
    });

    res.json({ chits });
  } catch (error) {
    handleDbError(res, error, 'Unable to load your chit memberships.');
  }
});

router.get('/auctions', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const data = await loadScopedCustomerData(customerId);
    const myMembershipSet = new Set(data.mIds);

    // Fetch winning membership numbers only (never expose unrelated customers' private profiles)
    const winningIds = data.groupAuctions
      .map((a) => a.winningMembershipId)
      .filter((id): id is string => Boolean(id));
    const winMembershipRows = winningIds.length
      ? await db
          .select({ id: memberships.id, membershipNumber: memberships.membershipNumber })
          .from(memberships)
          .where(inArray(memberships.id, winningIds))
      : [];
    const winNumMap = new Map(winMembershipRows.map((m) => [m.id, m.membershipNumber]));

    const items = data.groupAuctions.map((a) => {
      const g = data.groupMap.get(a.chitGroupId)!;
      const isMyWin = Boolean(a.winningMembershipId && myMembershipSet.has(a.winningMembershipId));
      const winNum = a.winningMembershipId ? (winNumMap.get(a.winningMembershipId) ?? null) : null;
      const preview =
        a.status === 'Finalized'
          ? {
              interestAmount: a.interestAmount ?? '0.00',
              discountAmount: a.discountAmount ?? '0.00',
              afterDiscountAmount: a.afterDiscountAmount ?? g.chitAmount,
              monthlyPayPerSlot: a.monthlyPayPerSlot ?? '0.00',
              ownerCommission: a.ownerCommission ?? '0.00',
              cashInHand: a.cashInHand ?? '0.00',
            }
          : calculateAuction({
              chitAmount: g.chitAmount,
              totalSlots: g.totalSlots,
              durationMonths: g.durationMonths,
              monthNumber: a.monthNumber,
              ownerCommission: g.ownerCommission,
            });

      return {
        id: a.id,
        chitGroupName: g.name,
        monthNumber: a.monthNumber,
        scheduledDate: a.scheduledDate,
        actualAuctionDate: a.actualAuctionDate,
        status: a.status,
        isSpecialMonth: a.isSpecialMonth,
        winningMembershipNumber: winNum,
        isMyWin,
        resultLabel:
          a.status === 'Finalized'
            ? isMyWin
              ? `Won by your membership (Member #${String(winNum ?? 0).padStart(2, '0')})`
              : `Member #${String(winNum ?? 0).padStart(2, '0')}`
            : 'Scheduled',
        ...preview,
      };
    });

    res.json({ auctions: items });
  } catch (error) {
    handleDbError(res, error, 'Unable to load auction history.');
  }
});

router.get('/payments', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const data = await loadScopedCustomerData(customerId);
    const today = todayISO();

    const rows: Array<{
      key: string;
      chitGroupName: string;
      membershipNumber: number;
      isJoint: boolean;
      monthNumber: number;
      dueDate: string;
      auctionStatus: string;
      expectedAmount: string;
      totalPaid: string;
      remainingBalance: string;
      excessAmount: string;
      status: string;
      lastPaymentDate: string | null;
      payments: Array<{
        id: string;
        paidByCustomerName: string;
        amount: string;
        paymentDate: string;
        paymentMethod: string;
        referenceNumber: string;
        remarks: string;
        receiptFileId: string | null;
        receiptFileName: string | null;
      }>;
    }> = [];

    for (const m of data.myMemberships) {
      const g = data.groupMap.get(m.chitGroupId)!;
      const members = data.mcMap.get(m.id) ?? [];
      const gAuctions = data.groupAuctions.filter((a) => a.chitGroupId === m.chitGroupId);

      for (const a of gAuctions) {
        const entries = data.myPayments
          .filter((p) => p.auctionId === a.id && p.membershipId === m.id)
          .map((p) => ({
            id: p.id,
            paidByCustomerName: data.custNameMap.get(p.paidByCustomerId) ?? 'Member',
            amount: p.amount,
            paymentDate: p.paymentDate,
            paymentMethod: p.paymentMethod,
            referenceNumber: p.referenceNumber,
            remarks: p.remarks,
            receiptFileId: p.receiptFileId,
            receiptFileName: p.receiptFileId ? (data.fileNameMap.get(p.receiptFileId) ?? null) : null,
          }));

        if (a.status !== 'Finalized' && entries.length === 0) continue;

        const expected =
          a.status === 'Finalized' && a.monthlyPayPerSlot
            ? a.monthlyPayPerSlot
            : calculateAuction({
                chitAmount: g.chitAmount,
                totalSlots: g.totalSlots,
                durationMonths: g.durationMonths,
                monthNumber: a.monthNumber,
                ownerCommission: g.ownerCommission,
              }).monthlyPayPerSlot;

        const summary = calculatePaymentSummary(
          m.status === 'Withdrawn' ? '0' : expected,
          entries.map((e) => e.amount),
          a.dueDate,
          today,
        );

        rows.push({
          key: `${m.id}:${a.id}`,
          chitGroupName: g.name,
          membershipNumber: m.membershipNumber,
          isJoint: members.length === 2,
          monthNumber: a.monthNumber,
          dueDate: a.dueDate,
          auctionStatus: a.status,
          expectedAmount: summary.expectedAmount,
          totalPaid: summary.totalPaid,
          remainingBalance: summary.remainingBalance,
          excessAmount: summary.excessAmount,
          status: summary.status,
          lastPaymentDate: entries[0]?.paymentDate ?? null,
          payments: entries,
        });
      }
    }

    rows.sort((a, b) => b.dueDate.localeCompare(a.dueDate));
    res.json({ payments: rows });
  } catch (error) {
    handleDbError(res, error, 'Unable to load payment history.');
  }
});

router.get('/payouts', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const data = await loadScopedCustomerData(customerId);
    const myMembershipSet = new Set(data.mIds);
    const mNumMap = new Map(data.myMemberships.map((m) => [m.id, m.membershipNumber]));

    const myWins = data.groupAuctions.filter(
      (a) =>
        a.status === 'Finalized' &&
        a.winningMembershipId &&
        myMembershipSet.has(a.winningMembershipId),
    );

    const payouts = myWins.map((a) => {
      const g = data.groupMap.get(a.chitGroupId)!;
      const entries = data.myPayouts
        .filter((po) => po.auctionId === a.id)
        .map((po) => ({
          id: po.id,
          paidToCustomerName: po.paidToCustomerId
            ? (data.custNameMap.get(po.paidToCustomerId) ?? null)
            : null,
          amount: po.amount,
          payoutDate: po.payoutDate,
          paymentMethod: po.paymentMethod,
          referenceNumber: po.referenceNumber,
          remarks: po.remarks,
          proofFileId: po.proofFileId,
          proofFileName: po.proofFileId ? (data.fileNameMap.get(po.proofFileId) ?? null) : null,
        }));

      const summary = calculatePayoutSummary(
        a.cashInHand ?? '0',
        entries.map((e) => e.amount),
      );

      return {
        auctionId: a.id,
        chitGroupName: g.name,
        monthNumber: a.monthNumber,
        auctionDate: a.actualAuctionDate ?? a.scheduledDate,
        membershipNumber: mNumMap.get(a.winningMembershipId!) ?? 0,
        cashInHand: summary.cashInHand,
        totalPaid: summary.totalPaid,
        remainingBalance: summary.remainingBalance,
        status: summary.status,
        payouts: entries,
      };
    });

    res.json({ payouts });
  } catch (error) {
    handleDbError(res, error, 'Unable to load payout details.');
  }
});

router.get('/profile', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const [customer] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
    if (!customer) {
      res.status(404).json({ error: 'Customer profile not found.' });
      return;
    }
    res.json({ customer, accountEmail: req.profile!.email });
  } catch (error) {
    handleDbError(res, error, 'Unable to load profile.');
  }
});

router.put('/profile', async (req: AuthRequest, res) => {
  try {
    const customerId = req.profile!.customerId!;
    const body = req.body as Record<string, unknown>;
    const fullName = String(body.fullName ?? '').trim();
    const phone = String(body.phone ?? '').trim();

    if (!fullName || !phone) {
      res.status(400).json({ error: 'Full name and phone number are required.' });
      return;
    }

    const [updated] = await db
      .update(customers)
      .set({
        fullName,
        phone,
        email: String(body.email ?? '').trim().toLowerCase() || null,
        address: String(body.address ?? '').trim(),
        nomineeName: String(body.nomineeName ?? '').trim(),
        nomineeContact: String(body.nomineeContact ?? '').trim(),
        occupation: String(body.occupation ?? '').trim(),
        updatedAt: new Date(),
      })
      .where(eq(customers.id, customerId))
      .returning();

    await db
      .update(profiles)
      .set({ fullName, phone, updatedAt: new Date() })
      .where(eq(profiles.id, req.profile!.id));

    res.json({ customer: updated });
  } catch (error) {
    handleDbError(res, error, 'Unable to update profile.');
  }
});

export default router;
