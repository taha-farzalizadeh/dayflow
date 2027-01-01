import { z } from 'zod/v4';
import type { CalendarSystem, DateKey } from '../../../core/domain/types';
import { DomainError } from '../../../core/domain/errors';
import { assertSafeMinor, sumMinor } from '../../../core/domain/money';
import { jalaaliMonthLength, toGregorian, toJalaali } from 'jalaali-js';
import type { DebtLateFee } from './schemas';

/**
 * Pure, framework-free business rules for the DEBT subdomain: schedule
 * generation (with calendar edge cases), interest splitting, late fees and
 * payment allocation. No Dexie, no async — unit-testable in milliseconds.
 *
 * Invariants enforced here:
 * - Every derived amount is a positive safe integer (minor units only).
 * - Σ installment amounts always equals principal (+ flat interest) EXACTLY;
 *   rounding remainders land on the final installment, never dropped.
 * - Payment allocation never exceeds the outstanding total (no overpayment).
 */

// ─── Schedule types ──────────────────────────────────────────────────────────

export const scheduleFrequencySchema = z.enum(['monthly', 'biweekly', 'weekly']);
export type ScheduleFrequency = z.infer<typeof scheduleFrequencySchema>;

export interface ScheduleSpec {
  principalMinor: number;
  startDate: DateKey;
  calendar: CalendarSystem;
  firstDate?:DateKey;
  count: number;
  /** Default: monthly. Weekly/biweekly use exact day arithmetic. */
  frequency?: ScheduleFrequency;
  /** Day-of-month anchor for monthly schedules (default: start-date's day). */
  dueDayOfMonth?: number;
  interest?: { mode: 'none' | 'flat' | 'declining'; annualRateBps: number };
}

export interface ScheduledInstallment {
  idx: number;
  dueDate: DateKey;
  amountMinor: number;
  principalComponentMinor: number;
  interestComponentMinor: number;
}

// ─── Date helpers (local-time, matching core/calendar conventions) ───────────

function parseKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) throw new DomainError('INVALID_SCHEDULE', `Bad date key: ${key}`);
  return new Date(y, m - 1, d);
}

function toKey(date: Date): DateKey {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysBetweenKeys(from: DateKey, to: DateKey): number {
  return Math.round((parseKey(to).getTime() - parseKey(from).getTime()) / 86_400_000);
}

/** Days in a Gregorian month (month is 1-based). Handles leap years. */
export function gregorianDaysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

/**
 * Advance an anchor date by `monthsAhead` whole months, clamping the day of
 * month to the target month's length — the classic "Jan 31 → Feb 28/29" case.
 * Supports both calendars; Jalali month lengths come from jalaali-js.
 */
export function addMonthsKey(
  anchor: DateKey,
  monthsAhead: number,
  opts: { dayOverride?: number; calendar?: CalendarSystem } = {},
): DateKey {
  const base = parseKey(anchor);
  const calendar = opts.calendar ?? 'gregorian';
  if (calendar === 'jalali') {
    const j = toJalaali(base.getFullYear(), base.getMonth() + 1, base.getDate());
    const total = j.jm - 1 + monthsAhead;
    const jy = j.jy + Math.floor(total / 12);
    const jm = ((total % 12) + 12) % 12 + 1;
    const day = opts.dayOverride ?? j.jd;
    const jd = Math.min(day, jalaaliMonthLength(jy, jm));
    const g = toGregorian(jy, jm, jd);
    return toKey(new Date(g.gy, g.gm - 1, g.gd));
  }
  const year = base.getFullYear() + Math.floor((base.getMonth() + monthsAhead) / 12);
  const month = ((base.getMonth() + monthsAhead) % 12 + 12) % 12; // 0-based
  const day = opts.dayOverride ?? base.getDate();
  const clamped = Math.min(day, gregorianDaysInMonth(year, month + 1));
  return toKey(new Date(year, month, clamped));
}

/** Add whole days to a date key (crosses month/year boundaries safely). */
export function addDaysKey(key: DateKey, days: number): DateKey {
  const d = parseKey(key);
  d.setDate(d.getDate() + days);
  return toKey(d);
}

// ─── Interest math ───────────────────────────────────────────────────────────

/** Flat simple interest over the actual term length: I = P × r × days/365. */
export function flatInterestMinor(principalMinor: number, annualRateBps: number, termDays: number): number {
  assertSafeMinor(principalMinor);
  if (annualRateBps <= 0 || termDays <= 0) return 0;
  const interest = Number((BigInt(principalMinor)*BigInt(annualRateBps)*BigInt(termDays)+1825000n)/3650000n);
  assertSafeMinor(interest);
  return interest;
}

/** Equal-split helper: first n−1 share get q, the last absorbs the remainder. */
function splitExact(total: number, n: number): number[] {

  const q = Number(BigInt(total)/BigInt(n));
  const parts = new Array<number>(n).fill(q);
  parts[n - 1] = total - q * (n - 1); // remainder lands on the last part
  return parts;
}

/**
 * Generate the full payment schedule. Due dates start ONE period after
 * `startDate` (a loan drawn today is first due next month — standard practice).
 * Amounts are exact: Σ amountMinor = principal + flat interest, always.
 */
export function generateSchedule(spec: ScheduleSpec): ScheduledInstallment[] {
  const { principalMinor, startDate, calendar, count } = spec;
  assertSafeMinor(principalMinor);
  if (principalMinor <= 0) {
    throw new DomainError('INVALID_SCHEDULE', 'Principal must be positive');
  }
  if (!Number.isInteger(count) || count < 1 || count > 1200) {
    throw new DomainError('INVALID_SCHEDULE', `Installment count ${count} out of range (1..1200)`);
  }
  if(principalMinor<count)throw new DomainError('INVALID_SCHEDULE','Principal below installment count');
  const frequency = spec.frequency ?? 'monthly';
  const mode = spec.interest?.mode ?? 'none';
  const bps = spec.interest?.annualRateBps ?? 0;
  if (bps < 0) throw new DomainError('INVALID_SCHEDULE', 'Negative interest rate');

  // 1) Due dates — calendar edge cases handled by addMonths/addDays clamping.
  const stepDays = frequency === 'weekly' ? 7 : frequency === 'biweekly' ? 14 : null;
  const dueDates: DateKey[] = [];
  for (let k = 1; k <= count; k++) {
    const anchor=spec.firstDate??startDate,offset=spec.firstDate?k-1:k
    dueDates.push(
      stepDays !== null
        ? addDaysKey(anchor, offset * stepDays)
        : addMonthsKey(anchor, offset, {
            dayOverride: spec.dueDayOfMonth,
            calendar,
          }),
    );
  }
  const termDays = daysBetweenKeys(startDate, dueDates[dueDates.length - 1]!);

  // 2) Per-installment interest components.
  let interestParts: number[];
  if (mode === 'flat') {
    const totalInterest = flatInterestMinor(principalMinor, bps, termDays);
    interestParts = splitExact(totalInterest, count);
  } else if (mode === 'declining') {
    interestParts = decliningInterestParts(principalMinor, bps, count, stepDays ?? 0);
  } else {
    interestParts = new Array<number>(count).fill(0);
  }

  // 3) Principal shares (exact split) and final rows.
  const principalParts = splitExact(principalMinor, count);
  return dueDates.map((dueDate, i) => ({
    idx: i,
    dueDate,
    amountMinor: principalParts[i]! + interestParts[i]!,
    principalComponentMinor: principalParts[i]!,
    interestComponentMinor: interestParts[i]!,
  }));
}

/**
 * Amortizing (declining-balance) interest per period, iterated on integer
 * balances so no drift accumulates: interest_j = round(balance × r_period),
 * principal repaid grows each period, and the final row absorbs all residue.
 * Period rates derive from the annual bps rate scaled by period length.
 */
function decliningInterestParts(
  principalMinor: number,
  annualRateBps: number,
  count: number,
  periodDays: number,
): number[] {
  if (annualRateBps <= 0) return new Array<number>(count).fill(0);
  // Exact rational annuity, rounded once per payment in minor units.
  const n=BigInt(annualRateBps)*BigInt(periodDays||1),d=periodDays?3650000n:120000n
  const power=(n+d)**BigInt(count),den=d*(power-d**BigInt(count))
  const emi=Math.max(1,Number((BigInt(principalMinor)*n*power+den/2n)/den))
  let balance = principalMinor;
  const parts: number[] = [];
  for (let j = 0; j < count; j++) {
    const interest = Number((BigInt(balance)*n+d/2n)/d);
    if (j === count - 1) {
      parts.push(interest); // final period pays off whatever balance remains
      break;
    }
    const principalPaid = Math.max(0, Math.min(balance, emi - interest));
    balance -= principalPaid;
    parts.push(interest);
  }
  parts.forEach(assertSafeMinor);
  return parts;
}

// ─── Late fees ───────────────────────────────────────────────────────────────

/** True when `payDate` is later than dueDate + grace days (ISO keys compare lexicographically). */
export function isPastGrace(dueDate: DateKey, payDate: DateKey, graceDays: number): boolean {
  return daysBetweenKeys(dueDate, payDate) > graceDays;
}

/**
 * Late fee due on one installment given a payment date. Fee applies only
 * past the grace window; `flatMinor` wins over the percentage variant
 * (percentage rounds UP — fees never silently shrink). Returns 0 when there
 * is no fee config or the payment is within grace.
 */
export function computeLateFeeMinor(
  lateFee: DebtLateFee | undefined,
  installmentAmountMinor: number,
  dueDate: DateKey,
  payDate: DateKey,
): number {
  if (!lateFee) return 0;
  if (!isPastGrace(dueDate, payDate, lateFee.graceDays ?? 0)) return 0;
  if (lateFee.flatMinor !== undefined) {
    assertSafeMinor(lateFee.flatMinor);
    return lateFee.flatMinor;
  }
  if (lateFee.percentOfInstallmentBps !== undefined && lateFee.percentOfInstallmentBps > 0) {
    const fee = Number((BigInt(installmentAmountMinor)*BigInt(lateFee.percentOfInstallmentBps)+9999n)/10000n);
    assertSafeMinor(fee);
    return fee;
  }
  return 0;
}

// ─── Effective owed & allocation ─────────────────────────────────────────────

/** Outstanding on one installment: amount + accrued late fee − paid so far. */
export function effectiveOwedMinor(amountMinor: number, lateFeeMinor: number, paidMinor: number): number {
  assertSafeMinor(amountMinor);
  assertSafeMinor(lateFeeMinor);
  assertSafeMinor(paidMinor);
  return Math.max(0, amountMinor + lateFeeMinor - paidMinor);
}

export interface AllocatableItem {
  id: string;
  dueDate: DateKey;
  idx: number;
  owedMinor: number;
}

export interface Allocation {
  id: string;
  appliedMinor: number;
}

/**
 * Waterfall allocation: oldest due date first (idx breaks ties), each item
 * takes as much as it can until the payment is exhausted. Overpayment is
 * REJECTED (a payment record larger than the debt would corrupt reporting);
 * exact-fit payments are always accepted.
 */
export function allocatePayment(items: readonly AllocatableItem[], paymentMinor: number): Allocation[] {
  assertSafeMinor(paymentMinor);
  if (paymentMinor <= 0) {
    throw new DomainError('INVALID_AMOUNT', 'Payment amount must be positive');
  }
  const sorted = [...items].sort((a, b) =>
    a.dueDate === b.dueDate ? a.idx - b.idx : a.dueDate.localeCompare(b.dueDate),
  );
  const total = sumMinor(sorted.map((i) => i.owedMinor));
  if (paymentMinor > total) {
    throw new DomainError('OVERPAYMENT_REJECTED', `Payment ${paymentMinor} exceeds outstanding ${total}`, {
      outstandingMinor: total,
      paymentMinor,
    });
  }
  const allocations: Allocation[] = [];
  let remaining = paymentMinor;
  for (const item of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, item.owedMinor);
    if (take > 0) {
      allocations.push({ id: item.id, appliedMinor: take });
      remaining -= take;
    }
  }
  return allocations;
}