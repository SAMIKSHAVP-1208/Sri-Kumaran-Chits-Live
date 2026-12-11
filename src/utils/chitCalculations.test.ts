import { describe, expect, it } from 'vitest';
import {
  calculateAuction,
  calculateMemberRemaining,
  calculateMemberShare,
  calculatePaymentSummary,
  calculatePayoutSummary,
  generateCalculationSchedule,
  generateMonthlySchedule,
  isSpecialAuctionMonth,
} from './chitCalculations.ts';

describe('Sri Kumaran Chits — Auction Calculation Engine (Decimal-safe)', () => {
  it('matches Example 1 exactly: ₹3,00,000, 15 slots, Month 1', () => {
    const res = calculateAuction({
      chitAmount: 300000,
      totalSlots: 15,
      durationMonths: 15,
      monthNumber: 1,
      ownerCommission: 2000,
    });

    expect(res.isSpecialMonth).toBe(false);
    expect(res.interestRate).toBe('1.40');
    expect(res.interestAmount).toBe('4200.00');
    expect(res.discountMultiplier).toBe(15);
    expect(res.discountAmount).toBe('63000.00');
    expect(res.afterDiscountAmount).toBe('237000.00');
    expect(res.monthlyPayPerSlot).toBe('15800.00');
    expect(res.ownerCommission).toBe('2000.00');
    expect(res.cashInHand).toBe('219200.00');
  });

  it('matches Example 2 exactly: ₹2,00,000, 10 slots, Month 1 (normal)', () => {
    const res = calculateAuction({
      chitAmount: 200000,
      totalSlots: 10,
      durationMonths: 10,
      monthNumber: 1,
      ownerCommission: 2000,
    });

    expect(res.isSpecialMonth).toBe(false);
    expect(res.interestAmount).toBe('2800.00');
    expect(res.discountMultiplier).toBe(10);
    expect(res.discountAmount).toBe('28000.00');
    expect(res.afterDiscountAmount).toBe('172000.00');
    expect(res.monthlyPayPerSlot).toBe('17200.00');
    expect(res.ownerCommission).toBe('2000.00');
    expect(res.cashInHand).toBe('152800.00');
  });

  it('matches Example 2 special rule: Month 2 and Month 10 have zero discount and zero commission', () => {
    for (const monthNumber of [2, 10]) {
      const res = calculateAuction({
        chitAmount: 200000,
        totalSlots: 10,
        durationMonths: 10,
        monthNumber,
        ownerCommission: 2000,
      });

      expect(res.isSpecialMonth).toBe(true);
      expect(res.interestAmount).toBe('2800.00');
      expect(res.discountAmount).toBe('0.00');
      expect(res.afterDiscountAmount).toBe('200000.00');
      expect(res.monthlyPayPerSlot).toBe('20000.00');
      expect(res.ownerCommission).toBe('0.00');
      expect(res.cashInHand).toBe('180000.00');
    }
  });

  it('computes middle normal months accurately using N - M + 1', () => {
    const res = calculateAuction({
      chitAmount: 200000,
      totalSlots: 10,
      durationMonths: 10,
      monthNumber: 5,
      ownerCommission: 3000,
    });

    expect(res.isSpecialMonth).toBe(false);
    expect(res.discountMultiplier).toBe(6); // 10 - 5 + 1
    expect(res.discountAmount).toBe('16800.00'); // 2800 * 6
    expect(res.afterDiscountAmount).toBe('183200.00');
    expect(res.monthlyPayPerSlot).toBe('18320.00');
    expect(res.ownerCommission).toBe('3000.00');
    expect(res.cashInHand).toBe('161880.00');
  });

  it('handles 2-month-duration edge case: Month 1 normal, Month 2 special exactly once', () => {
    expect(isSpecialAuctionMonth(1, 2)).toBe(false);
    expect(isSpecialAuctionMonth(2, 2)).toBe(true);

    const m1 = calculateAuction({
      chitAmount: 100000,
      totalSlots: 2,
      durationMonths: 2,
      monthNumber: 1,
      ownerCommission: 2000,
    });
    expect(m1.isSpecialMonth).toBe(false);
    expect(m1.interestAmount).toBe('1400.00');
    expect(m1.discountAmount).toBe('2800.00');
    expect(m1.afterDiscountAmount).toBe('97200.00');
    expect(m1.monthlyPayPerSlot).toBe('48600.00');
    expect(m1.ownerCommission).toBe('2000.00');
    expect(m1.cashInHand).toBe('46600.00');

    const m2 = calculateAuction({
      chitAmount: 100000,
      totalSlots: 2,
      durationMonths: 2,
      monthNumber: 2,
      ownerCommission: 2000,
    });
    expect(m2.isSpecialMonth).toBe(true);
    expect(m2.discountAmount).toBe('0.00');
    expect(m2.afterDiscountAmount).toBe('100000.00');
    expect(m2.monthlyPayPerSlot).toBe('50000.00');
    expect(m2.ownerCommission).toBe('0.00');
    expect(m2.cashInHand).toBe('50000.00');

    const schedule = generateMonthlySchedule('2026-01-01', 2, 10, 15);
    expect(schedule).toHaveLength(2);
    expect(schedule.filter((s) => s.isSpecialMonth)).toHaveLength(1);
    expect(schedule[1].monthNumber).toBe(2);
  });

  it('avoids floating-point drift on fractional per-slot amounts', () => {
    const res = calculateAuction({
      chitAmount: 100000,
      totalSlots: 3,
      durationMonths: 3,
      monthNumber: 1,
      ownerCommission: 2000,
    });
    // interest = 1400, discount = 4200, afterDiscount = 95800
    // monthlyPay = 95800 / 3 = 31933.3333... -> 31933.33
    // cashInHand = 95800 - 31933.3333... - 2000 = 61866.6666... -> 61866.67
    expect(res.monthlyPayPerSlot).toBe('31933.33');
    expect(res.cashInHand).toBe('61866.67');
  });

  it('rejects out-of-range auction month numbers', () => {
    expect(() =>
      calculateAuction({
        chitAmount: 100000,
        totalSlots: 10,
        durationMonths: 10,
        monthNumber: 11,
      }),
    ).toThrow();
  });

  it('calculates ₹2,00,000 / 10-slot / ₹2,000 fixed chit schedule with Months 2 & 10 special', () => {
    const schedule = generateCalculationSchedule({
      chitAmount: 200000,
      totalSlots: 10,
      durationMonths: 10,
      ownerCommission: 2000,
      chitType: 'fixed',
    });

    expect(schedule).toHaveLength(10);
    expect(schedule.filter((r) => r.isSpecialMonth).map((r) => r.monthNumber)).toEqual([2, 10]);

    // Month 1 (normal: multiplier 10)
    const m1 = schedule[0];
    expect(m1.chitType).toBe('fixed');
    expect(m1.isSpecialMonth).toBe(false);
    expect(m1.interestRate).toBe('1.40');
    expect(m1.interestAmount).toBe('2800.00');
    expect(m1.discountMultiplier).toBe(10);
    expect(m1.discountAmount).toBe('28000.00');
    expect(m1.afterDiscountAmount).toBe('172000.00');
    expect(m1.monthlyPayPerSlot).toBe('17200.00');
    expect(m1.jointMonthlyShare).toBe('8600.00');
    expect(m1.ownerCommission).toBe('2000.00');
    expect(m1.cashInHand).toBe('152800.00');

    // Months 2 & 10 (special: ₹0 discount & ₹0 commission)
    for (const idx of [1, 9]) {
      const sp = schedule[idx];
      expect(sp.chitType).toBe('fixed');
      expect(sp.isSpecialMonth).toBe(true);
      expect(sp.discountAmount).toBe('0.00');
      expect(sp.afterDiscountAmount).toBe('200000.00');
      expect(sp.monthlyPayPerSlot).toBe('20000.00');
      expect(sp.jointMonthlyShare).toBe('10000.00');
      expect(sp.ownerCommission).toBe('0.00');
      expect(sp.cashInHand).toBe('180000.00');
      expect(sp.jointCashInHand).toBe('90000.00');
    }

    // Month 3 (normal: multiplier 8)
    const m3 = schedule[2];
    expect(m3.discountMultiplier).toBe(8);
    expect(m3.discountAmount).toBe('22400.00');
    expect(m3.afterDiscountAmount).toBe('177600.00');
    expect(m3.monthlyPayPerSlot).toBe('17760.00');
    expect(m3.jointMonthlyShare).toBe('8880.00');
    expect(m3.ownerCommission).toBe('2000.00');
    expect(m3.cashInHand).toBe('157840.00');

    // Month 9 (normal: multiplier 2)
    const m9 = schedule[8];
    expect(m9.discountMultiplier).toBe(2);
    expect(m9.discountAmount).toBe('5600.00');
    expect(m9.afterDiscountAmount).toBe('194400.00');
    expect(m9.monthlyPayPerSlot).toBe('19440.00');
    expect(m9.ownerCommission).toBe('2000.00');
    expect(m9.cashInHand).toBe('172960.00');

    const dates = generateMonthlySchedule('2026-01-01', 10, 10, 15, 'fixed');
    expect(dates.filter((s) => s.isSpecialMonth).map((s) => s.monthNumber)).toEqual([2, 10]);
  });

  it('calculates 15-month fixed chit schedule (₹3,00,000 / 15 slots / ₹2,000) with Months 2 & 15 special', () => {
    const schedule = generateCalculationSchedule({
      chitAmount: 300000,
      totalSlots: 15,
      durationMonths: 15,
      ownerCommission: 2000,
      chitType: 'fixed',
    });

    expect(schedule).toHaveLength(15);
    expect(schedule.filter((r) => r.isSpecialMonth).map((r) => r.monthNumber)).toEqual([2, 15]);

    expect(schedule[0].discountAmount).toBe('63000.00');
    expect(schedule[0].afterDiscountAmount).toBe('237000.00');
    expect(schedule[0].monthlyPayPerSlot).toBe('15800.00');
    expect(schedule[0].jointMonthlyShare).toBe('7900.00');
    expect(schedule[0].ownerCommission).toBe('2000.00');
    expect(schedule[0].cashInHand).toBe('219200.00');

    for (const idx of [1, 14]) {
      expect(schedule[idx].discountAmount).toBe('0.00');
      expect(schedule[idx].afterDiscountAmount).toBe('300000.00');
      expect(schedule[idx].monthlyPayPerSlot).toBe('20000.00');
      expect(schedule[idx].jointMonthlyShare).toBe('10000.00');
      expect(schedule[idx].ownerCommission).toBe('0.00');
      expect(schedule[idx].cashInHand).toBe('280000.00');
    }

    // Month 14 (multiplier 2): interest 4200 * 2 = 8400
    expect(schedule[13].discountAmount).toBe('8400.00');
    expect(schedule[13].afterDiscountAmount).toBe('291600.00');
    expect(schedule[13].monthlyPayPerSlot).toBe('19440.00');
    expect(schedule[13].cashInHand).toBe('270160.00');
  });

  it('calculates 20-month fixed chit schedule (₹5,00,000 / 20 slots / ₹2,000) with Months 2 & 20 special', () => {
    const schedule = generateCalculationSchedule({
      chitAmount: 500000,
      totalSlots: 20,
      durationMonths: 20,
      ownerCommission: 2000,
      chitType: 'fixed',
    });

    expect(schedule).toHaveLength(20);
    expect(schedule.filter((r) => r.isSpecialMonth).map((r) => r.monthNumber)).toEqual([2, 20]);

    // Month 1 (multiplier 20): interest 7000 * 20 = 140000
    expect(schedule[0].interestAmount).toBe('7000.00');
    expect(schedule[0].discountAmount).toBe('140000.00');
    expect(schedule[0].afterDiscountAmount).toBe('360000.00');
    expect(schedule[0].monthlyPayPerSlot).toBe('18000.00');
    expect(schedule[0].jointMonthlyShare).toBe('9000.00');
    expect(schedule[0].ownerCommission).toBe('2000.00');
    expect(schedule[0].cashInHand).toBe('340000.00');

    // Month 10 (multiplier 11): interest 7000 * 11 = 77000
    expect(schedule[9].discountAmount).toBe('77000.00');
    expect(schedule[9].afterDiscountAmount).toBe('423000.00');
    expect(schedule[9].monthlyPayPerSlot).toBe('21150.00');
    expect(schedule[9].jointMonthlyShare).toBe('10575.00');
    expect(schedule[9].ownerCommission).toBe('2000.00');
    expect(schedule[9].cashInHand).toBe('399850.00');

    for (const idx of [1, 19]) {
      expect(schedule[idx].discountAmount).toBe('0.00');
      expect(schedule[idx].afterDiscountAmount).toBe('500000.00');
      expect(schedule[idx].monthlyPayPerSlot).toBe('25000.00');
      expect(schedule[idx].jointMonthlyShare).toBe('12500.00');
      expect(schedule[idx].ownerCommission).toBe('0.00');
      expect(schedule[idx].cashInHand).toBe('475000.00');
    }
  });

  it('respects configurable owner commission and ignores customBidAmount in fixed mode', () => {
    const res = calculateAuction({
      chitAmount: 200000,
      totalSlots: 10,
      durationMonths: 10,
      monthNumber: 1,
      ownerCommission: 3500,
      chitType: 'fixed',
      customBidAmount: 50000,
    });
    expect(res.discountAmount).toBe('28000.00');
    expect(res.ownerCommission).toBe('3500.00');
    expect(res.cashInHand).toBe('151300.00');
    expect(res.winningBidAmount).toBeNull();
  });

  it('calculates auction-based chit with a custom winning bid amount and dividend per slot', () => {
    const res = calculateAuction({
      chitAmount: 200000,
      totalSlots: 10,
      durationMonths: 10,
      monthNumber: 1,
      ownerCommission: 2000,
      chitType: 'auction',
      customBidAmount: '25000',
    });

    expect(res.chitType).toBe('auction');
    expect(res.discountAmount).toBe('25000.00');
    expect(res.dividendPerSlot).toBe('2500.00');
    expect(res.afterDiscountAmount).toBe('175000.00');
    expect(res.monthlyPayPerSlot).toBe('17500.00');
    expect(res.ownerCommission).toBe('2000.00');
    expect(res.cashInHand).toBe('155500.00');
    expect(res.winningBidAmount).toBe('25000.00');
  });

  it('rejects negative or excessive custom winning bid amounts', () => {
    expect(() =>
      calculateAuction({
        chitAmount: 200000,
        totalSlots: 10,
        durationMonths: 10,
        monthNumber: 1,
        customBidAmount: -100,
      }),
    ).toThrow();

    expect(() =>
      calculateAuction({
        chitAmount: 200000,
        totalSlots: 10,
        durationMonths: 10,
        monthNumber: 1,
        customBidAmount: 200000,
      }),
    ).toThrow();
  });
});

describe('Payment & Payout Balance Calculations', () => {
  it('tracks multiple partial payments without losing precision until fully paid', () => {
    const step0 = calculatePaymentSummary(15800, [], '2026-12-25', '2026-12-10');
    expect(step0.status).toBe('Not Paid');
    expect(step0.remainingBalance).toBe('15800.00');

    const step1 = calculatePaymentSummary(15800, ['5000.00'], '2026-12-25', '2026-12-10');
    expect(step1.status).toBe('Partially Paid');
    expect(step1.totalPaid).toBe('5000.00');
    expect(step1.remainingBalance).toBe('10800.00');

    const step2 = calculatePaymentSummary(15800, ['5000.00', '5000.00'], '2026-12-25', '2026-12-10');
    expect(step2.status).toBe('Partially Paid');
    expect(step2.totalPaid).toBe('10000.00');
    expect(step2.remainingBalance).toBe('5800.00');

    const step3 = calculatePaymentSummary(
      15800,
      ['5000.00', '5000.00', '5800.00'],
      '2026-12-25',
      '2026-12-10',
    );
    expect(step3.status).toBe('Paid');
    expect(step3.totalPaid).toBe('15800.00');
    expect(step3.remainingBalance).toBe('0.00');
    expect(step3.excessAmount).toBe('0.00');
  });

  it('marks unpaid or partially paid balances overdue after the due date', () => {
    const overdue = calculatePaymentSummary(15800, ['5000'], '2026-12-05', '2026-12-11');
    expect(overdue.status).toBe('Overdue');
    expect(overdue.remainingBalance).toBe('10800.00');
  });

  it('captures excess amount when an approved overpayment exceeds expected amount', () => {
    const over = calculatePaymentSummary(15800, ['16500'], '2026-12-25', '2026-12-11');
    expect(over.status).toBe('Paid');
    expect(over.remainingBalance).toBe('0.00');
    expect(over.excessAmount).toBe('700.00');
  });

  it('tracks winner payout installments separately', () => {
    expect(calculatePayoutSummary(219200, []).status).toBe('Pending');

    const partial = calculatePayoutSummary(219200, [100000, 50000]);
    expect(partial.status).toBe('Partially Paid');
    expect(partial.totalPaid).toBe('150000.00');
    expect(partial.remainingBalance).toBe('69200.00');

    const settled = calculatePayoutSummary(219200, [100000, 50000, 69200]);
    expect(settled.status).toBe('Paid');
    expect(settled.remainingBalance).toBe('0.00');
  });

  it('splits monthly installment and auction payout 50/50 for joint slot holders', () => {
    expect(calculateMemberShare('17200.00', false)).toBe('17200.00');
    expect(calculateMemberShare('17200.00', true)).toBe('8600.00');
    expect(calculateMemberShare('152800.00', true)).toBe('76400.00');
    expect(calculateMemberShare('31933.33', true)).toBe('15966.67');

    // Co-member remaining balance caps at the slot's remaining balance
    expect(calculateMemberRemaining('8600.00', '0.00', '17200.00')).toBe('8600.00');
    expect(calculateMemberRemaining('8600.00', '8600.00', '8600.00')).toBe('0.00');
    expect(calculateMemberRemaining('8600.00', '0.00', '8600.00')).toBe('8600.00');
    expect(calculateMemberRemaining('8600.00', '3000.00', '14200.00')).toBe('5600.00');
    expect(calculateMemberRemaining('8600.00', '0.00', '0.00')).toBe('0.00');
  });
});
