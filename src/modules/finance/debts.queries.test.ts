import { describe, expect, it } from 'vitest';
import { accountInput, freshDb } from '../../test/factories';
import type { DayflowDB } from '../../core/db/database';
import type { Account } from './domain/schemas';
import { createFinanceService, type FinanceService } from './services/finance.service';
import { createDebtService, type DebtService } from './services/debt.service';
import {
  debtSummary, monthlyPaymentSummary, overduePayments, paidInstallments,
  paymentReminders, remainingInstallments, totalOutstandingDebts, upcomingPayments,
} from './queries/debts';

/**
 * Read-model tests for the debt subdomain queries: upcoming / overdue /
 * paid / remaining installments, per-debt summaries, outstanding totals,
 * monthly payment summaries and reminders. Every query receives an explicit
 * as-of date so the suite is deterministic regardless of the real calendar.
 */

const AS_OF = '2026-03-01';

interface Harness {
  db: DayflowDB;
  finance: FinanceService;
  debts: DebtService;
}

function harness(): Harness {
  const db = freshDb();
  return { db, finance: createFinanceService(db), debts: createDebtService(db) };
}

async function wallet(finance: FinanceService): Promise<Account> {
  return finance.accounts.create(accountInput());
}

/**
 * Standard fixture — 4 × 40k i_owe loan drawn 2025-12-15:
 * dues 2026-01-15 (#1), 2026-02-15 (#2), 2026-03-15 (#3), 2026-04-15 (#4).
 */
const LOAN = {
  type: 'loan' as const,
  direction: 'i_owe' as const,
  name: 'Loan',
  principalMinor: 160_000,
  currency: 'IRR' as const,
  startDate: '2025-12-15',
  calendar: 'gregorian' as const,
  schedule: { count: 4 },
};

/** A compact 3 × 40k loan drawn 2026-01-15 (dues Feb/Mar/Apr 15). */
const QUARTERLY = {
  type: 'loan' as const,
  direction: 'i_owe' as const,
  name: 'Quarterly loan',
  principalMinor: 120_000,
  currency: 'IRR' as const,
  startDate: '2026-01-15',
  calendar: 'gregorian' as const,
  schedule: { count: 3 },
};

/** Fixture at AS_OF: #1 fully paid, #2 half paid (overdue), #3/#4 untouched. */
async function seededLoan(h: Harness): Promise<{ debtId: string }> {
  const acc = await wallet(h.finance);
  const { debt } = await h.debts.create(LOAN);
  await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-01-20' });
  await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 20_000, date: '2026-02-20' });
  return { debtId: debt.id };
}

describe('debt queries · installment states', () => {
  it('classifies paid / partial-overdue / upcoming at a fixed as-of', async () => {
    const h = harness();
    const { debtId } = await seededLoan(h);

    const overdue = await overduePayments(h.db, AS_OF, { debtId });
    expect(overdue).toHaveLength(1); // only #2 remains unpaid & past due
    expect(overdue[0]!.installment.idx).toBe(1);
    expect(overdue[0]!.state).toBe('partial');
    expect(overdue[0]!.daysOverdue).toBe(14); // Feb 15 → Mar 1
    expect(overdue[0]!.owedMinor).toBe(20_000);

    const upcoming = await upcomingPayments(h.db, '2026-03-01', '2026-04-30', { debtId }, AS_OF);
    expect(upcoming.map((v) => v.installment.idx)).toEqual([2, 3]);
    expect(upcoming.every((v) => v.state === 'unpaid' && !v.isOverdue)).toBe(true);

    const paid = await paidInstallments(h.db, { debtId }, AS_OF);
    expect(paid.map((v) => v.installment.idx)).toEqual([0]);
    expect(paid[0]!.paidMinor).toBe(40_000);

    const remaining = await remainingInstallments(h.db, { debtId }, AS_OF);
    expect(remaining.map((v) => v.installment.idx)).toEqual([1, 2, 3]);
  });

  it('a due-date equal to as-of is NOT overdue (edge case)', async () => {
    const h = harness();
    await h.debts.create({ ...LOAN, schedule: { count: 1 } }); // single due 2026-01-15
    expect(await overduePayments(h.db, '2026-01-15')).toHaveLength(0);
    expect(await overduePayments(h.db, '2026-01-16')).toHaveLength(1);
  });

  it('archived debts disappear from every read model', async () => {
    const h = harness();
    const acc = await wallet(h.finance);
    const { debt } = await h.debts.create(LOAN);
    await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 10_000, date: '2026-02-01' });
    await h.debts.archive(debt.id);

    expect(await remainingInstallments(h.db, {}, AS_OF)).toHaveLength(0);
    expect(await overduePayments(h.db, AS_OF)).toHaveLength(0);
    expect(await totalOutstandingDebts(h.db, {}, AS_OF)).toHaveLength(0);
  });
});

describe('debt queries · summaries & totals', () => {
  it('debtSummary aggregates scheduled, paid, outstanding and progress', async () => {
    const h = harness();
    const { debtId } = await seededLoan(h);
    const summary = await debtSummary(h.db, debtId, AS_OF);
    expect(summary.scheduledTotalMinor).toBe(160_000);
    expect(summary.paidTotalMinor).toBe(60_000);
    expect(summary.outstandingMinor).toBe(100_000);
    expect(summary.totalInstallments).toBe(4);
    expect(summary.paidCount).toBe(1);
    expect(summary.overdueCount).toBe(1); // #2 partially paid & past due
    expect(summary.progressPct).toBe(38); // round(60/160 × 100) = 37.5 → 38
  });

  it('totalOutstandingDebts groups by currency + direction without mixing', async () => {
    const h = harness();
    await h.debts.create({ ...LOAN, schedule: { count: 1 } }); // i_owe IRR 160k single
    await h.debts.create({
      type: 'personal', direction: 'owed_to_me', name: 'Ali IOU', principalMinor: 30_000,
      currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      installments: [{ dueDate: '2026-06-01', amountMinor: 30_000 }],
    });
    await h.debts.create({
      type: 'loan', direction: 'i_owe', name: 'USD loan', principalMinor: 1_000,
      currency: 'USD', startDate: '2026-01-01', calendar: 'gregorian',
      schedule: { count: 1 },
    });

    const all = await totalOutstandingDebts(h.db, {}, AS_OF);
    expect(all).toEqual([
      { currency: 'IRR', direction: 'i_owe', outstandingMinor: 160_000, debtCount: 1 },
      { currency: 'IRR', direction: 'owed_to_me', outstandingMinor: 30_000, debtCount: 1 },
      { currency: 'USD', direction: 'i_owe', outstandingMinor: 1_000, debtCount: 1 },
    ]);

    const filtered = await totalOutstandingDebts(h.db, { currency: 'IRR', direction: 'i_owe' }, AS_OF);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.outstandingMinor).toBe(160_000);
  });
});

describe('debt queries · monthly payment summary', () => {
  it('reports scheduled vs paid per currency+direction for one month', async () => {
    const h = harness();
    const acc = await wallet(h.finance);
    // QUARTERLY: dues Feb/Mar/Apr 15 × 40k. Pay #1 on Feb 10, #2 on Mar 2.
    const { debt } = await h.debts.create(QUARTERLY);
    await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-02-10' });
    await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-03-02' });

    const feb = await monthlyPaymentSummary(h.db, '2026-02');
    expect(feb.periodKey).toBe('gregorian:2026-02');
    expect(feb.entries).toHaveLength(1);
    expect(feb.entries[0]).toMatchObject({
      currency: 'IRR', direction: 'i_owe',
      scheduledMinor: 40_000, scheduledCount: 1,
      paidOutMinor: 40_000, paymentCount: 1, paidInMinor: 0,
    });

    const mar = await monthlyPaymentSummary(h.db, 'gregorian:2026-03');
    expect(mar.entries[0]!.scheduledMinor).toBe(40_000); // #2 due Mar 15
    expect(mar.entries[0]!.paidOutMinor).toBe(40_000);   // payment made Mar 2
  });

  it('counts owed_to_me repayments as inflow, not outflow', async () => {
    const h = harness();
    const acc = await wallet(h.finance);
    const { debt } = await h.debts.create({
      type: 'personal', direction: 'owed_to_me', name: 'Ali IOU', principalMinor: 50_000,
      currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      installments: [{ dueDate: '2026-02-20', amountMinor: 50_000 }],
    });
    await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 50_000, date: '2026-02-18' });

    const feb = await monthlyPaymentSummary(h.db, '2026-02');
    expect(feb.entries[0]).toMatchObject({
      direction: 'owed_to_me', paidInMinor: 50_000, paidOutMinor: 0, paymentCount: 1,
    });
  });
});

describe('debt queries · payment reminders', () => {
  it('plans reminder dates for enabled debts inside the horizon only', async () => {
    const h = harness();
    await h.debts.create({ ...QUARTERLY, reminders: { enabled: true, beforeDays: [3, 0] } });
    await h.debts.create({ ...QUARTERLY, name: 'No reminders' });

    const items = await paymentReminders(h.db, '2026-03-10', 14);
    // Only the installment due 2026-03-15 falls in the 03-10..03-24 window.
    expect(items).toHaveLength(1);
    const [item] = items;
    expect(item!.dueDate).toBe('2026-03-15');
    expect(item!.amountDueMinor).toBe(40_000);
    // Offsets 3 and 0 → remind on 03-12 and 03-15 (both ≥ as-of).
    expect(item!.remindOnDates).toEqual(['2026-03-12', '2026-03-15']);
  });

  it('skips disabled, fully-paid, and beyond-horizon installments', async () => {
    const h = harness();
    const acc = await wallet(h.finance);
    // Paid + reminders enabled → excluded.
    const { debt } = await h.debts.create({
      type: 'loan', direction: 'i_owe', name: 'Paid loan', principalMinor: 120_000,
      currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      schedule: { count: 1 }, // single 120k due 2026-02-01
      reminders: { enabled: true, beforeDays: [0] },
    });
    await h.debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 120_000, date: '2026-01-15' });
    // Due far outside the horizon → excluded.
    await h.debts.create({
      type: 'personal', direction: 'i_owe', name: 'Far future', principalMinor: 10_000,
      currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      installments: [{ dueDate: '2027-01-01', amountMinor: 10_000 }],
      reminders: { enabled: true, beforeDays: [7] },
    });

    expect(await paymentReminders(h.db, AS_OF, 14)).toHaveLength(0);
  });

  it('drops reminder offsets that already passed but keeps the item', async () => {
    const h = harness();
    // Manual plan: due 2026-03-13, as-of 2026-03-10 → the −10d offset (03-03) is past.
    await h.debts.create({
      type: 'personal', direction: 'i_owe', name: 'Manual', principalMinor: 9_000,
      currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      installments: [{ dueDate: '2026-03-13', amountMinor: 9_000 }],
      reminders: { enabled: true, beforeDays: [10, 0] },
    });
    const items = await paymentReminders(h.db, '2026-03-10', 14);
    expect(items).toHaveLength(1);
    expect(items[0]!.remindOnDates).toEqual(['2026-03-13']); // only the due date remains
  });
});