import Decimal from 'decimal.js';

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

export const GLOBAL_INTEREST_RATE = new Decimal('1.4');
export const GLOBAL_INTEREST_RATE_STR = '1.40';
export const DEFAULT_OWNER_COMMISSION = new Decimal('2000');
export const DEFAULT_OWNER_COMMISSION_STR = '2000.00';
export const MAX_CUSTOMERS_PER_SLOT = 2;

export type ChitTypeMode = 'auction' | 'fixed';

export interface AuctionCalculationInput {
  chitAmount: string | number | Decimal;
  totalSlots: number;
  durationMonths: number;
  monthNumber: number;
  ownerCommission?: string | number | Decimal;
  chitType?: ChitTypeMode;
  customBidAmount?: string | number | Decimal | null;
}

export interface AuctionCalculationResult {
  monthNumber: number;
  durationMonths: number;
  totalSlots: number;
  chitType: ChitTypeMode;
  isSpecialMonth: boolean;
  specialMonthReason: string | null;
  interestRate: string;
  chitAmount: string;
  interestAmount: string;
  discountMultiplier: number;
  discountAmount: string;
  dividendPerSlot: string;
  afterDiscountAmount: string;
  monthlyPayPerSlot: string;
  ownerCommission: string;
  cashInHand: string;
  winningBidAmount: string | null;
}

function toFixedMoney(value: Decimal): string {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

/**
 * Second month AND final month are special months.
 * For a 2-month duration chit, month 2 is both the second and final month,
 * and is treated as a special month exactly once.
 */
export function isSpecialAuctionMonth(monthNumber: number, durationMonths: number): boolean {
  return monthNumber === 2 || monthNumber === durationMonths;
}

export function getSpecialMonthReason(monthNumber: number, durationMonths: number): string | null {
  if (durationMonths === 2 && monthNumber === 2) {
    return 'Second & Final Month (Special Rule — Zero Discount, Zero Commission)';
  }
  if (monthNumber === 2) {
    return 'Second Month (Special Rule — Zero Discount, Zero Commission)';
  }
  if (monthNumber === durationMonths) {
    return 'Final Month (Special Rule — Zero Discount, Zero Commission)';
  }
  return null;
}

/**
 * Computes exact decimal-safe Sri Kumaran Chits auction math.
 * Always uses total membership slots (N) — never individual customer profile count.
 */
export function calculateAuction(input: AuctionCalculationInput): AuctionCalculationResult {
  const C = new Decimal(input.chitAmount);
  const N = input.totalSlots;
  const duration = input.durationMonths;
  const M = input.monthNumber;
  const configuredCommission =
    input.ownerCommission !== undefined && input.ownerCommission !== null
      ? new Decimal(input.ownerCommission)
      : DEFAULT_OWNER_COMMISSION;

  if (!C.isFinite() || C.lte(0)) {
    throw new Error('Chit amount must be greater than zero.');
  }
  if (!Number.isInteger(N) || N < 1) {
    throw new Error('Total membership slots must be a positive whole number.');
  }
  if (!Number.isInteger(duration) || duration < 1) {
    throw new Error('Duration in months must be a positive whole number.');
  }
  if (!Number.isInteger(M) || M < 1 || M > duration) {
    throw new Error(`Auction month number must be between 1 and ${duration}.`);
  }
  if (!configuredCommission.isFinite() || configuredCommission.lt(0)) {
    throw new Error('Owner commission cannot be negative.');
  }

  const chitType: ChitTypeMode = input.chitType === 'fixed' ? 'fixed' : 'auction';
  const slotsDec = new Decimal(N);

  const hasCustomBid =
    chitType === 'auction' &&
    input.customBidAmount !== undefined &&
    input.customBidAmount !== null &&
    String(input.customBidAmount).trim() !== '';

  if (hasCustomBid) {
    const bidDec = new Decimal(input.customBidAmount!);
    if (!bidDec.isFinite() || bidDec.lt(0)) {
      throw new Error('Winning bid amount cannot be negative.');
    }
    if (bidDec.gte(C)) {
      throw new Error('Winning bid amount must be less than the total chit amount.');
    }
    const discountAmount = bidDec;
    const dividendPerSlot = discountAmount.div(slotsDec);
    const afterDiscountAmount = C.minus(discountAmount);
    const monthlyPayPerSlot = afterDiscountAmount.div(slotsDec);
    const ownerCommission = configuredCommission;
    const cashInHand = afterDiscountAmount.minus(monthlyPayPerSlot).minus(ownerCommission);
    const interestAmount = C.times(GLOBAL_INTEREST_RATE).div(100);

    return {
      monthNumber: M,
      durationMonths: duration,
      totalSlots: N,
      chitType: 'auction',
      isSpecialMonth: false,
      specialMonthReason: null,
      interestRate: GLOBAL_INTEREST_RATE.toFixed(2),
      chitAmount: toFixedMoney(C),
      interestAmount: toFixedMoney(interestAmount),
      discountMultiplier: 0,
      discountAmount: toFixedMoney(discountAmount),
      dividendPerSlot: toFixedMoney(dividendPerSlot),
      afterDiscountAmount: toFixedMoney(afterDiscountAmount),
      monthlyPayPerSlot: toFixedMoney(monthlyPayPerSlot),
      ownerCommission: toFixedMoney(ownerCommission),
      cashInHand: toFixedMoney(cashInHand),
      winningBidAmount: toFixedMoney(bidDec),
    };
  }

  const interestAmount = C.times(GLOBAL_INTEREST_RATE).div(100);
  const special = isSpecialAuctionMonth(M, duration);

  if (special) {
    const discountAmount = new Decimal(0);
    const afterDiscountAmount = C;
    const monthlyPayPerSlot = afterDiscountAmount.div(slotsDec);
    const ownerCommission = new Decimal(0);
    const cashInHand = afterDiscountAmount.minus(monthlyPayPerSlot);

    return {
      monthNumber: M,
      durationMonths: duration,
      totalSlots: N,
      chitType,
      isSpecialMonth: true,
      specialMonthReason: getSpecialMonthReason(M, duration),
      interestRate: GLOBAL_INTEREST_RATE.toFixed(2),
      chitAmount: toFixedMoney(C),
      interestAmount: toFixedMoney(interestAmount),
      discountMultiplier: 0,
      discountAmount: toFixedMoney(discountAmount),
      dividendPerSlot: '0.00',
      afterDiscountAmount: toFixedMoney(afterDiscountAmount),
      monthlyPayPerSlot: toFixedMoney(monthlyPayPerSlot),
      ownerCommission: toFixedMoney(ownerCommission),
      cashInHand: toFixedMoney(cashInHand),
      winningBidAmount: null,
    };
  }

  const discountMultiplier = N - M + 1;
  const multiplierDec = new Decimal(discountMultiplier);
  const discountAmount = interestAmount.times(multiplierDec);
  const dividendPerSlot = discountAmount.div(slotsDec);
  const afterDiscountAmount = C.minus(discountAmount);
  const monthlyPayPerSlot = afterDiscountAmount.div(slotsDec);
  const ownerCommission = configuredCommission;
  const cashInHand = afterDiscountAmount.minus(monthlyPayPerSlot).minus(ownerCommission);

  return {
    monthNumber: M,
    durationMonths: duration,
    totalSlots: N,
    chitType,
    isSpecialMonth: false,
    specialMonthReason: null,
    interestRate: GLOBAL_INTEREST_RATE.toFixed(2),
    chitAmount: toFixedMoney(C),
    interestAmount: toFixedMoney(interestAmount),
    discountMultiplier,
    discountAmount: toFixedMoney(discountAmount),
    dividendPerSlot: toFixedMoney(dividendPerSlot),
    afterDiscountAmount: toFixedMoney(afterDiscountAmount),
    monthlyPayPerSlot: toFixedMoney(monthlyPayPerSlot),
    ownerCommission: toFixedMoney(ownerCommission),
    cashInHand: toFixedMoney(cashInHand),
    winningBidAmount: null,
  };
}

/**
 * Generates the full month-by-month decimal-safe calculation breakdown for Months 1..durationMonths.
 */
export function generateCalculationSchedule(input: {
  chitAmount: string | number | Decimal;
  totalSlots: number;
  durationMonths: number;
  ownerCommission?: string | number | Decimal;
  chitType?: ChitTypeMode;
}): Array<AuctionCalculationResult & { jointMonthlyShare: string; jointCashInHand: string }> {
  const rows: Array<AuctionCalculationResult & { jointMonthlyShare: string; jointCashInHand: string }> = [];
  for (let m = 1; m <= input.durationMonths; m++) {
    const calc = calculateAuction({
      chitAmount: input.chitAmount,
      totalSlots: input.totalSlots,
      durationMonths: input.durationMonths,
      monthNumber: m,
      ownerCommission: input.ownerCommission,
      chitType: input.chitType,
    });
    rows.push({
      ...calc,
      jointMonthlyShare: calculateMemberShare(calc.monthlyPayPerSlot, true),
      jointCashInHand: calculateMemberShare(calc.cashInHand, true),
    });
  }
  return rows;
}

export type PaymentStatus = 'Paid' | 'Partially Paid' | 'Not Paid' | 'Overdue';

export interface PaymentBalanceSummary {
  expectedAmount: string;
  totalPaid: string;
  remainingBalance: string;
  excessAmount: string;
  status: PaymentStatus;
}

export function sumMoney(values: Array<string | number | Decimal>): string {
  let total = new Decimal(0);
  for (const val of values) {
    if (val !== null && val !== undefined && val !== '') {
      total = total.plus(new Decimal(val));
    }
  }
  return toFixedMoney(total);
}

/**
 * Returns an individual member's share of a slot amount (50/50 split when joint).
 */
export function calculateMemberShare(
  slotAmount: string | number | Decimal,
  isJoint: boolean,
): string {
  const dec = new Decimal(slotAmount || 0);
  return toFixedMoney(isJoint ? dec.div(2) : dec);
}

/**
 * Computes a co-member's remaining share capped by the slot's overall remaining balance
 * so if one joint holder covers the full slot, the other is not shown an artificial due.
 */
export function calculateMemberRemaining(
  memberExpected: string | number | Decimal,
  memberPaid: string | number | Decimal,
  slotRemaining: string | number | Decimal,
): string {
  const ownGap = new Decimal(memberExpected || 0).minus(new Decimal(memberPaid || 0));
  const capped = Decimal.min(ownGap, new Decimal(slotRemaining || 0));
  return capped.gt(0) ? toFixedMoney(capped) : '0.00';
}

export function calculatePaymentSummary(
  expected: string | number | Decimal,
  payments: Array<string | number | Decimal>,
  dueDate?: string | null,
  todayIso?: string,
): PaymentBalanceSummary {
  const expectedDec = new Decimal(expected || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const paidDec = new Decimal(sumMoney(payments));
  const rawRemaining = expectedDec.minus(paidDec);

  const remainingBalance = rawRemaining.gt(0) ? toFixedMoney(rawRemaining) : '0.00';
  const excessAmount = rawRemaining.lt(0) ? toFixedMoney(rawRemaining.abs()) : '0.00';

  const today = todayIso ?? new Date().toISOString().slice(0, 10);
  const isPastDue = Boolean(dueDate && today > dueDate);

  let status: PaymentStatus;
  if (expectedDec.gt(0) && paidDec.gte(expectedDec)) {
    status = 'Paid';
  } else if (expectedDec.gt(0) && isPastDue) {
    status = 'Overdue';
  } else if (paidDec.gt(0)) {
    status = 'Partially Paid';
  } else {
    status = 'Not Paid';
  }

  return {
    expectedAmount: toFixedMoney(expectedDec),
    totalPaid: toFixedMoney(paidDec),
    remainingBalance,
    excessAmount,
    status,
  };
}

export type PayoutStatus = 'Pending' | 'Partially Paid' | 'Paid';

export interface PayoutBalanceSummary {
  cashInHand: string;
  totalPaid: string;
  remainingBalance: string;
  excessAmount: string;
  status: PayoutStatus;
}

export function calculatePayoutSummary(
  cashInHand: string | number | Decimal,
  payouts: Array<string | number | Decimal>,
): PayoutBalanceSummary {
  const targetDec = new Decimal(cashInHand || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const paidDec = new Decimal(sumMoney(payouts));
  const rawRemaining = targetDec.minus(paidDec);

  const remainingBalance = rawRemaining.gt(0) ? toFixedMoney(rawRemaining) : '0.00';
  const excessAmount = rawRemaining.lt(0) ? toFixedMoney(rawRemaining.abs()) : '0.00';

  let status: PayoutStatus;
  if (targetDec.gt(0) && paidDec.gte(targetDec)) {
    status = 'Paid';
  } else if (paidDec.gt(0)) {
    status = 'Partially Paid';
  } else {
    status = 'Pending';
  }

  return {
    cashInHand: toFixedMoney(targetDec),
    totalPaid: toFixedMoney(paidDec),
    remainingBalance,
    excessAmount,
    status,
  };
}

export function generateMonthlySchedule(
  startDate: string,
  durationMonths: number,
  auctionDay: number,
  monthlyDueDay: number,
  _chitType: ChitTypeMode = 'auction',
): Array<{ monthNumber: number; scheduledDate: string; dueDate: string; isSpecialMonth: boolean }> {
  void _chitType;
  const [yearStr, monthStr] = startDate.split('-');
  const startYear = Number(yearStr);
  const startMonthIndex = Number(monthStr) - 1;

  const pad = (n: number) => String(n).padStart(2, '0');
  const clampDay = (y: number, mIdx: number, day: number) => {
    const lastDay = new Date(Date.UTC(y, mIdx + 1, 0)).getUTCDate();
    return Math.min(Math.max(1, day), lastDay);
  };

  const rows: Array<{
    monthNumber: number;
    scheduledDate: string;
    dueDate: string;
    isSpecialMonth: boolean;
  }> = [];

  for (let i = 0; i < durationMonths; i++) {
    const totalMonths = startYear * 12 + startMonthIndex + i;
    const y = Math.floor(totalMonths / 12);
    const mIdx = totalMonths % 12;
    const aDay = clampDay(y, mIdx, auctionDay);
    const dDay = clampDay(y, mIdx, monthlyDueDay);
    const monthNumber = i + 1;

    rows.push({
      monthNumber,
      scheduledDate: `${y}-${pad(mIdx + 1)}-${pad(aDay)}`,
      dueDate: `${y}-${pad(mIdx + 1)}-${pad(dDay)}`,
      isSpecialMonth: isSpecialAuctionMonth(monthNumber, durationMonths),
    });
  }

  return rows;
}
