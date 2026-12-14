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
  calculateMemberRemaining,
  calculateMemberShare,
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

    const isJointByMembership = new Map<string, boolean>();
    for (const m of data.myMemberships) {
      const members = data.mcMap.get(m.id) ?? [];
      isJointByMembership.set(m.id, members.length === 2);
    }
    const hasJointMembership = [...isJointByMembership.values()].some(Boolean);

    const activeChits = data.myMemberships.filter((m) => {
      const g = data.groupMap.get(m.chitGroupId);
      return m.status === 'Active' && g && !g.isArchived && g.status !== 'Closed';
    }).length;

    const upcomingAuctionsRaw = data.groupAuctions.filter((a) => {
      const g = data.groupMap.get(a.chitGroupId);
      return a.status === 'Scheduled' && g && !g.isArchived && g.status !== 'Closed';
    });

    let totalMonthlyDues = new Decimal(0);
    let totalAmountPaidDec = new Decimal(0);
    let outstandingBalance = new Decimal(0);

    for (const m of data.myMemberships) {
      const isJoint = isJointByMembership.get(m.id) ?? false;
      const membershipPayments = data.myPayments.filter((p) => p.membershipId === m.id);
      const myMembershipPayments = isJoint
        ? membershipPayments.filter((p) => p.paidByCustomerId === customerId)
        : membershipPayments;
      totalAmountPaidDec = totalAmountPaidDec.plus(sumMoney(myMembershipPayments.map((p) => p.amount)));

      if (m.status === 'Withdrawn') continue;
      const gFinalized = data.groupAuctions.filter(
        (a) => a.chitGroupId === m.chitGroupId && a.status === 'Finalized',
      );
      for (const a of gFinalized) {
        const slotExpected = new Decimal(a.monthlyPayPerSlot ?? '0');
        const myExpected = calculateMemberShare(slotExpected, isJoint);
        totalMonthlyDues = totalMonthlyDues.plus(myExpected);

        const slotPaid = membershipPayments
          .filter((p) => p.auctionId === a.id)
          .map((p) => p.amount);
        const myPaid = myMembershipPayments
          .filter((p) => p.auctionId === a.id)
          .map((p) => p.amount);

        const slotSummary = calculatePaymentSummary(slotExpected, slotPaid, a.dueDate, today);
        const myRemaining = calculateMemberRemaining(
          myExpected,
          sumMoney(myPaid),
          slotSummary.remainingBalance,
        );
        outstandingBalance = outstandingBalance.plus(myRemaining);
      }
    }

    const mySlots = data.myMemberships.map((m) => {
      const g = data.groupMap.get(m.chitGroupId)!;
      const members = data.mcMap.get(m.id) ?? [];
      const isJoint = members.length === 2;
      const coMember =
        members.find((c: { customerId: string }) => c.customerId !== customerId) ?? null;

      const gAuctions = data.groupAuctions.filter((a) => a.chitGroupId === m.chitGroupId);
      const latestFinalized = [...gAuctions]
        .filter((a) => a.status === 'Finalized')
        .sort((a, b) => b.monthNumber - a.monthNumber)[0];
      const nextScheduled = [...gAuctions]
        .filter((a) => a.status === 'Scheduled')
        .sort((a, b) => a.monthNumber - b.monthNumber)[0];
      const refAuction = latestFinalized ?? nextScheduled ?? null;

      let currentSlotMonthlyPay: string | null = null;
      let currentMonthNumber: number | null = null;
      let isEstimatedMonthlyPay = false;
      if (refAuction) {
        currentMonthNumber = refAuction.monthNumber;
        if (refAuction.status === 'Finalized' && refAuction.monthlyPayPerSlot) {
          currentSlotMonthlyPay = refAuction.monthlyPayPerSlot;
        } else {
          currentSlotMonthlyPay = calculateAuction({
            chitAmount: g.chitAmount,
            totalSlots: g.totalSlots,
            durationMonths: g.durationMonths,
            monthNumber: refAuction.monthNumber,
            ownerCommission: g.ownerCommission,
            chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
          }).monthlyPayPerSlot;
          isEstimatedMonthlyPay = g.chitType !== 'fixed';
        }
      }

      const winningAuction =
        gAuctions.find((a) => a.status === 'Finalized' && a.winningMembershipId === m.id) ?? null;
      const wonSlotCashInHand = winningAuction?.cashInHand ?? null;

      return {
        id: m.id,
        chitGroupName: g.name,
        chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
        chitAmount: g.chitAmount,
        durationMonths: g.durationMonths,
        totalSlots: g.totalSlots,
        chitStatus: g.status,
        membershipNumber: m.membershipNumber,
        membershipStatus: m.status,
        isJoint,
        coMemberName: coMember?.fullName ?? null,
        currentMonthNumber,
        isEstimatedMonthlyPay,
        currentSlotMonthlyPay,
        myMonthlyShare: currentSlotMonthlyPay
          ? calculateMemberShare(currentSlotMonthlyPay, isJoint)
          : null,
        wonMonthNumber: winningAuction?.monthNumber ?? null,
        wonSlotCashInHand,
        myPayoutShare: wonSlotCashInHand ? calculateMemberShare(wonSlotCashInHand, isJoint) : null,
      };
    });

    const upcomingAuctionRows: Array<{
      key: string;
      id: string;
      chitGroupName: string;
      chitType: 'auction' | 'fixed';
      membershipNumber: number;
      isJoint: boolean;
      monthNumber: number;
      scheduledDate: string;
      dueDate: string;
      isSpecialMonth: boolean;
      monthlyPayPerSlot: string;
      myMonthlyShare: string;
      cashInHand: string;
      myPayoutShare: string;
    }> = [];

    for (const a of upcomingAuctionsRaw) {
      const g = data.groupMap.get(a.chitGroupId)!;
      const chitType = g.chitType === 'fixed' ? 'fixed' : 'auction';
      const preview = calculateAuction({
        chitAmount: g.chitAmount,
        totalSlots: g.totalSlots,
        durationMonths: g.durationMonths,
        monthNumber: a.monthNumber,
        ownerCommission: g.ownerCommission,
        chitType,
      });
      const groupMySlots = data.myMemberships.filter(
        (m) => m.chitGroupId === a.chitGroupId && m.status !== 'Withdrawn',
      );
      for (const m of groupMySlots) {
        const isJoint = isJointByMembership.get(m.id) ?? false;
        upcomingAuctionRows.push({
          key: `${a.id}:${m.id}`,
          id: a.id,
          chitGroupName: g.name,
          chitType,
          membershipNumber: m.membershipNumber,
          isJoint,
          monthNumber: a.monthNumber,
          scheduledDate: a.scheduledDate,
          dueDate: a.dueDate,
          isSpecialMonth: preview.isSpecialMonth,
          monthlyPayPerSlot: preview.monthlyPayPerSlot,
          myMonthlyShare: calculateMemberShare(preview.monthlyPayPerSlot, isJoint),
          cashInHand: preview.cashInHand,
          myPayoutShare: calculateMemberShare(preview.cashInHand, isJoint),
        });
      }
      if (upcomingAuctionRows.length >= 6) break;
    }

    const mNumMap = new Map(data.myMemberships.map((m) => [m.id, m.membershipNumber]));

    res.json({
      summary: {
        activeChits,
        upcomingAuctions: upcomingAuctionsRaw.length,
        totalMonthlyDues: totalMonthlyDues.toFixed(2),
        totalAmountPaid: totalAmountPaidDec.toFixed(2),
        outstandingBalance: outstandingBalance.toFixed(2),
        hasJointMembership,
      },
      mySlots,
      upcomingAuctions: upcomingAuctionRows.slice(0, 6),
      recentPayments: data.myPayments.slice(0, 8).map((p) => ({
        id: p.id,
        chitGroupName: data.groupMap.get(p.chitGroupId)?.name ?? 'Chit',
        monthNumber: p.monthNumber,
        membershipNumber: mNumMap.get(p.membershipId) ?? 0,
        isJoint: isJointByMembership.get(p.membershipId) ?? false,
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
      const isJoint = members.length === 2;
      const coMember = members.find((c: { customerId: string }) => c.customerId !== customerId) ?? null;
      const gAuctions = data.groupAuctions.filter((a) => a.chitGroupId === m.chitGroupId);
      const latestFinalized = [...gAuctions]
        .filter((a) => a.status === 'Finalized')
        .sort((a, b) => b.monthNumber - a.monthNumber)[0];
      const nextScheduled = [...gAuctions]
        .filter((a) => a.status === 'Scheduled')
        .sort((a, b) => a.monthNumber - b.monthNumber)[0];
      const refAuction = latestFinalized ?? nextScheduled ?? null;
      const currentSlotMonthlyPay = refAuction
        ? refAuction.status === 'Finalized' && refAuction.monthlyPayPerSlot
          ? refAuction.monthlyPayPerSlot
          : calculateAuction({
              chitAmount: g.chitAmount,
              totalSlots: g.totalSlots,
              durationMonths: g.durationMonths,
              monthNumber: refAuction.monthNumber,
              ownerCommission: g.ownerCommission,
              chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
            }).monthlyPayPerSlot
        : null;
      const winningAuction =
        gAuctions.find((a) => a.status === 'Finalized' && a.winningMembershipId === m.id) ?? null;

      return {
        id: m.id,
        chitGroupName: g.name,
        chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
        chitAmount: g.chitAmount,
        durationMonths: g.durationMonths,
        totalSlots: g.totalSlots,
        startDate: g.startDate,
        chitStatus: g.status,
        membershipNumber: m.membershipNumber,
        joiningDate: m.joiningDate,
        membershipStatus: m.status,
        isJoint,
        currentSlotMonthlyPay,
        myMonthlyShare: currentSlotMonthlyPay
          ? calculateMemberShare(currentSlotMonthlyPay, isJoint)
          : null,
        wonMonthNumber: winningAuction?.monthNumber ?? null,
        wonSlotCashInHand: winningAuction?.cashInHand ?? null,
        myPayoutShare: winningAuction?.cashInHand
          ? calculateMemberShare(winningAuction.cashInHand, isJoint)
          : null,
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
      const isMyWin = Boolean(
        a.status === 'Finalized' && a.winningMembershipId && myMembershipSet.has(a.winningMembershipId),
      );
      const winNum =
        a.status === 'Finalized' && a.winningMembershipId
          ? (winNumMap.get(a.winningMembershipId) ?? null)
          : null;
      const chitType = g.chitType === 'fixed' ? 'fixed' : 'auction';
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
              chitType,
            });

      return {
        id: a.id,
        chitGroupName: g.name,
        chitType,
        monthNumber: a.monthNumber,
        scheduledDate: a.scheduledDate,
        actualAuctionDate: a.actualAuctionDate,
        status: a.status,
        isSpecialMonth:
          a.status === 'Finalized'
            ? a.isSpecialMonth
            : 'isSpecialMonth' in preview
              ? preview.isSpecialMonth
              : a.monthNumber === 2 || a.monthNumber === g.durationMonths,
        winningMembershipNumber: winNum,
        isMyWin,
        resultLabel:
          a.status === 'Finalized'
            ? isMyWin
              ? `${chitType === 'fixed' ? 'Payout to your slot' : 'Won by your slot'} (Slot #${String(winNum ?? 0).padStart(2, '0')})`
              : `Slot #${String(winNum ?? 0).padStart(2, '0')}`
            : 'Scheduled',
        ...preview,
      };
    });

    res.json({ auctions: items });
  } catch (error) {
    handleDbError(res, error, 'Unable to load monthly schedule.');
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
      myExpectedAmount: string;
      totalPaid: string;
      myPaidAmount: string;
      remainingBalance: string;
      myRemainingBalance: string;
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
                chitType: g.chitType === 'fixed' ? 'fixed' : 'auction',
              }).monthlyPayPerSlot;

        const isJoint = members.length === 2;
        const slotExpectedInput = m.status === 'Withdrawn' ? '0' : expected;
        const summary = calculatePaymentSummary(
          slotExpectedInput,
          entries.map((e) => e.amount),
          a.dueDate,
          today,
        );
        const myExpectedAmount = calculateMemberShare(summary.expectedAmount, isJoint);
        const myPaidAmount = isJoint
          ? sumMoney(
              data.myPayments
                .filter(
                  (p) =>
                    p.auctionId === a.id &&
                    p.membershipId === m.id &&
                    p.paidByCustomerId === customerId,
                )
                .map((p) => p.amount),
            )
          : summary.totalPaid;
        const myRemainingBalance = calculateMemberRemaining(
          myExpectedAmount,
          myPaidAmount,
          summary.remainingBalance,
        );

        rows.push({
          key: `${m.id}:${a.id}`,
          chitGroupName: g.name,
          membershipNumber: m.membershipNumber,
          isJoint,
          monthNumber: a.monthNumber,
          dueDate: a.dueDate,
          auctionStatus: a.status,
          expectedAmount: summary.expectedAmount,
          myExpectedAmount,
          totalPaid: summary.totalPaid,
          myPaidAmount,
          remainingBalance: summary.remainingBalance,
          myRemainingBalance,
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

      const winMembers = data.mcMap.get(a.winningMembershipId!) ?? [];
      const isJoint = winMembers.length === 2;
      const summary = calculatePayoutSummary(
        a.cashInHand ?? '0',
        entries.map((e) => e.amount),
      );
      const myCashInHand = calculateMemberShare(summary.cashInHand, isJoint);
      const myTotalPaid = isJoint
        ? sumMoney(
            data.myPayouts
              .filter((po) => po.auctionId === a.id && po.paidToCustomerId === customerId)
              .map((po) => po.amount),
          )
        : summary.totalPaid;
      const myRemainingBalance = calculateMemberRemaining(
        myCashInHand,
        myTotalPaid,
        summary.remainingBalance,
      );

      return {
        auctionId: a.id,
        chitGroupName: g.name,
        monthNumber: a.monthNumber,
        auctionDate: a.actualAuctionDate ?? a.scheduledDate,
        membershipNumber: mNumMap.get(a.winningMembershipId!) ?? 0,
        isJoint,
        cashInHand: summary.cashInHand,
        myCashInHand,
        totalPaid: summary.totalPaid,
        myTotalPaid,
        remainingBalance: summary.remainingBalance,
        myRemainingBalance,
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
