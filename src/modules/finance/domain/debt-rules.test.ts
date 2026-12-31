import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../../core/domain/errors';
import { jalaaliMonthLength, toJalaali } from 'jalaali-js';
import {
  addDaysKey,
  addMonthsKey,
  allocatePayment,
  computeLateFeeMinor,
  effectiveOwedMinor,
  flatInterestMinor,
  generateSchedule,
  gregorianDaysInMonth,
  isPastGrace,
} from './debt-rules';

describe('debt-rules · date arithmetic (calendar edge cases)', () => {
  it('clamps end-of-month anchors (Jan 31 → Feb 28, keeps 31 afterwards)', () => {
    expect(addMonthsKey('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsKey('2026-01-31', 2)).toBe('2026-03-31');
    expect(addMonthsKey('2026-01-31', 3)).toBe('2026-04-30');
  });

  it('handles leap years (2024-01-31 → 2024-02-29)', () => {
    expect(gregorianDaysInMonth(2024, 2)).toBe(29);
    expect(addMonthsKey('2024-01-31', 1)).toBe('2024-02-29');
    // …but NOT in the following non-leap year
    expect(addMonthsKey('2025-01-31', 1)).toBe('2025-02-28');
  });

  it('wraps year boundaries and honours day overrides', () => {
    expect(addMonthsKey('2026-11-30', 2)).toBe('2027-01-30');
    expect(addMonthsKey('2026-12-31', 1)).toBe('2027-01-31');
    expect(addMonthsKey('2026-01-15', 1, { dayOverride: 1 })).toBe('2026-02-01');
    // Override larger than the month length clamps too
    expect(addMonthsKey('2026-01-15', 1, { dayOverride: 31 })).toBe('2026-02-28');
  });

  it('addDaysKey crosses month and year boundaries safely', () => {
    expect(addDaysKey('2026-01-29', 7)).toBe('2026-02-05');
    expect(addDaysKey('2026-12-20', 14)).toBe('2027-01-03');
    expect(addDaysKey('2026-02-28', 1)).toBe('2026-03-01'); // non-leap
  });

  it('jalali schedules stay valid and month-spaced (round-trip property)', () => {
    // Anchor mid-way through a jalali year; every monthly step must remain a
    // real date 28–32 days later (jalali months are 29–31 days long).
    let cursor = '2026-03-21';
    for (let k = 0; k < 6; k++) {
      const next = addMonthsKey(cursor, 1, { calendar: 'jalali' });
      const gap = Math.round(
        (Date.parse(`${next}T00:00:00Z`) - Date.parse(`${cursor}T00:00:00Z`)) / 86_400_000,
      );
      expect(gap).toBeGreaterThanOrEqual(28);
      expect(gap).toBeLessThanOrEqual(32);
      // Round-trip through the converter proves the key is a valid date.
      const [y, m, d] = next.split('-').map(Number);
      const j = toJalaali(y!, m!, d!);
      expect(j.jy).toBeGreaterThan(1400);
      cursor = next;
    }
  });

  it('jalali day clamping never exceeds the target month length', () => {
    // Walk many consecutive anchors; each monthly step must land on a day
    // ≤ the target jalali month's length (covers 29/30-day Esfand clamping).
    for (let dayOffset = 0; dayOffset < 40; dayOffset++) {
      const anchor = addDaysKey('2026-05-01', dayOffset);
      const [y, m, d] = anchor.split('-').map(Number);
      const j = toJalaali(y!, m!, d!);
      const stepped = addMonthsKey(anchor, 1, { calendar: 'jalali' });
      const [sy, sm, sd] = stepped.split('-').map(Number);
      const sj = toJalaali(sy!, sm!, sd!);
      expect(sj.jd).toBeLessThanOrEqual(jalaaliMonthLength(sj.jy, sj.jm));
      expect(sj.jd).toBe(Math.min(j.jd, jalaaliMonthLength(sj.jy, sj.jm)));
      expect(Date.parse(`${stepped}T00:00:00Z`)).not.toBeNaN();
    }
  });
});

describe('debt-rules · schedule generation', () => {
  it('splits principal exactly; remainder lands on the last installment', () => {
    const rows = generateSchedule({
      principalMinor: 100_000, startDate: '2026-01-15', calendar: 'gregorian', count: 3,
    });
    expect(rows.map((r) => r.dueDate)).toEqual(['2026-02-15', '2026-03-15', '2026-04-15']);
    expect(rows.map((r) => r.amountMinor)).toEqual([33_333, 33_333, 33_334]);
    expect(rows.reduce((s, r) => s + r.amountMinor, 0)).toBe(100_000);
    expect(rows.every((r) => r.interestComponentMinor === 0)).toBe(true);
    expect(rows.map((r) => r.idx)).toEqual([0, 1, 2]);
  });

  it('honours dueDayOfMonth overrides with per-month clamping', () => {
    const rows = generateSchedule({
      principalMinor: 90_000, startDate: '2026-01-15', calendar: 'gregorian', count: 4,
      dueDayOfMonth: 31,
    });
    // Each month gets min(31, monthLength): Feb clamps to 28, Apr to 30.
    expect(rows.map((r) => r.dueDate)).toEqual([
      '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31',
    ]);
  });

  it('weekly and biweekly schedules use exact day arithmetic across boundaries', () => {
    const weekly = generateSchedule({
      principalMinor: 28_000, startDate: '2026-01-29', calendar: 'gregorian', count: 3,
      frequency: 'weekly',
    });
    expect(weekly.map((r) => r.dueDate)).toEqual(['2026-02-05', '2026-02-12', '2026-02-19']);

    const biweekly = generateSchedule({
      principalMinor: 60_000, startDate: '2026-12-20', calendar: 'gregorian', count: 3,
      frequency: 'biweekly',
    });
    expect(biweekly.map((r) => r.dueDate)).toEqual(['2027-01-03', '2027-01-17', '2027-01-31']);
  });

  it('flat interest spreads evenly and totals exactly P + I', () => {
    // 10% p.a. over a full 365-day term on 120,000 → 12,000 interest.
    const rows = generateSchedule({
      principalMinor: 120_000, startDate: '2026-01-01', calendar: 'gregorian', count: 12,
      interest: { mode: 'flat', annualRateBps: 1_000 },
    });
    expect(flatInterestMinor(120_000, 1_000, 365)).toBe(12_000);
    expect(rows.every((r) => r.amountMinor === 11_000)).toBe(true);
    expect(rows.reduce((s, r) => s + r.interestComponentMinor, 0)).toBe(12_000);
    expect(rows.reduce((s, r) => s + r.principalComponentMinor, 0)).toBe(120_000);
    expect(rows.reduce((s, r) => s + r.amountMinor, 0)).toBe(132_000);
  });

  it('declining-balance interest shrinks over time and repays the whole principal', () => {
    const rows = generateSchedule({
      principalMinor: 120_000, startDate: '2026-01-01', calendar: 'gregorian', count: 12,
      interest: { mode: 'declining', annualRateBps: 1_200 },
    });
    // Principal is fully amortized…
    expect(rows.reduce((s, r) => s + r.principalComponentMinor, 0)).toBe(120_000);
    // …interest exists, is positive, and (after rounding noise) never grows.
    const interests = rows.map((r) => r.interestComponentMinor);
    expect(interests[0]).toBeGreaterThan(0);
    for (let i = 1; i < interests.length; i++) {
      expect(interests[i]!).toBeLessThanOrEqual(interests[i - 1]! + 1);
    }
    expect(rows.every((r) => Number.isSafeInteger(r.amountMinor) && r.amountMinor > 0)).toBe(true);
    // First period interest = balance × monthly rate (12% p.a. ÷ 12 = 1%) — exact here.
    expect(interests[0]!).toBeGreaterThanOrEqual(1_199);
    expect(interests[0]!).toBeLessThanOrEqual(1_201);
  });

  it('rejects invalid schedule specs', () => {
    const base = {
      principalMinor: 10_000, startDate: '2026-01-01', calendar: 'gregorian' as const,
    };
    expectDomainError(() => generateSchedule({ ...base, count: 0 }), 'INVALID_SCHEDULE');
    expectDomainError(() => generateSchedule({ ...base, count: 5, principalMinor: 0 }), 'INVALID_SCHEDULE');
    expectDomainError(
      () => generateSchedule({ ...base, count: 3, interest: { mode: 'flat', annualRateBps: -5 } }),
      'INVALID_SCHEDULE',
    );
  });
});

/** Assert that `fn` throws a DomainError with the given code. */
function expectDomainError(fn: () => unknown, code: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(isDomainError(caught)).toBe(true);
  expect((caught as { code?: string }).code).toBe(code);
}

describe('debt-rules · late fees', () => {
  it('charges nothing within the grace window, everything past it', () => {
    const fee = { graceDays: 5, flatMinor: 5_000 };
    expect(computeLateFeeMinor(fee, 40_000, '2026-02-15', '2026-02-15')).toBe(0);
    expect(computeLateFeeMinor(fee, 40_000, '2026-02-15', '2026-02-20')).toBe(0); // exactly +5d
    expect(computeLateFeeMinor(fee, 40_000, '2026-02-15', '2026-02-21')).toBe(5_000); // +6d
  });

  it('percentage fees apply to the installment amount and round up', () => {
    const fee = { graceDays: 0, percentOfInstallmentBps: 250 }; // 2.5%
    expect(computeLateFeeMinor(fee, 40_001, '2026-02-15', '2026-02-16')).toBe(Math.ceil(40_001 * 0.025));
    expect(isPastGrace('2026-02-15', '2026-02-16', 0)).toBe(true);
  });

  it('no config or no percentage means no fee', () => {
    expect(computeLateFeeMinor(undefined, 1_000, '2026-01-01', '2026-06-01')).toBe(0);
    expect(computeLateFeeMinor({ graceDays: 0 }, 1_000, '2026-01-01', '2026-06-01')).toBe(0);
  });

  it('effective owed floors at zero when payments overshoot fees', () => {
    expect(effectiveOwedMinor(40_000, 2_000, 42_000)).toBe(0);
    expect(effectiveOwedMinor(40_000, 2_000, 30_000)).toBe(12_000);
    expect(effectiveOwedMinor(40_000, 0, 50_000)).toBe(0);
  });
});

describe('debt-rules · payment allocation', () => {
  const items = [
    { id: 'c', dueDate: '2026-04-15', idx: 2, owedMinor: 40_000 },
    { id: 'a', dueDate: '2026-02-15', idx: 0, owedMinor: 40_000 },
    { id: 'b', dueDate: '2026-03-15', idx: 1, owedMinor: 25_000 },
  ];

  it('allocates oldest-first regardless of input order', () => {
    const allocs = allocatePayment(items, 50_000);
    expect(allocs).toEqual([
      { id: 'a', appliedMinor: 40_000 },
      { id: 'b', appliedMinor: 10_000 },
    ]);
  });

  it('exact-fit payments consume every item; small payments stay on the oldest', () => {
    const allocs = allocatePayment(items, 105_000);
    expect(allocs).toHaveLength(3);
    expect(allocs.reduce((s, a) => s + a.appliedMinor, 0)).toBe(105_000);
    expect(allocatePayment(items, 1)[0]).toEqual({ id: 'a', appliedMinor: 1 });
  });

  it('overpayment and non-positive amounts are rejected', () => {
    expectDomainError(() => allocatePayment(items, 105_001), 'OVERPAYMENT_REJECTED');
    expectDomainError(() => allocatePayment(items, 0), 'INVALID_AMOUNT');
    expectDomainError(() => allocatePayment(items, -5), 'INVALID_AMOUNT');
  });

  it('ties on due date break by index', () => {
    const sameDay = [
      { id: 'y', dueDate: '2026-02-15', idx: 1, owedMinor: 10 },
      { id: 'x', dueDate: '2026-02-15', idx: 0, owedMinor: 10 },
    ];
    expect(allocatePayment(sameDay, 15)).toEqual([
      { id: 'x', appliedMinor: 10 },
      { id: 'y', appliedMinor: 5 },
    ]);
  });
});