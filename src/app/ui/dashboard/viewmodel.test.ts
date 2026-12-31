import { describe, expect, it } from 'vitest';
import { freshDb } from '../../../test/factories';
import { createFinanceService, currentPeriodKey, createDebtService } from '../../../modules/finance';
import { createNotesService } from '../../../modules/notes';
import { createMedicationsService } from '../../../modules/medications';
import { PlanningService, TaskQueries, getTodayKey } from '../../../modules/planning';
import { buildDashboardSnapshot } from './viewmodel';

/**
 * Dashboard wiring proof (spec #7): every displayed number must come from
 * seeded ledger/task/medication data through the PUBLIC service surfaces —
 * no hardcoded values anywhere in the aggregation layer.
 */

const TODAY = getTodayKey('UTC');

function addDaysKey(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function seedEverything() {
  const db = freshDb();
  const finance = createFinanceService(db);
  const notes = createNotesService(db);
  const meds = createMedicationsService(db);
  const planning = new PlanningService(db);
  const tasks = new TaskQueries(db);
  const debts = createDebtService(db);

  // Finance: one IRR account + a today-expense + a monthly budget.
  const acc = await finance.accounts.create({
    name: 'Main', kind: 'bank', currency: 'IRR', includeInNetWorth: true,
    color: '#000', icon: 'b', sortOrder: 0, archivedAt: null,
  });
  await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 500_000, date: addDaysKey(TODAY, -10) });
  await finance.recordEntry({ accountId: acc.id, kind: 'expense', amountMinor: 25_000, date: TODAY });
  await finance.budgets.create({
    periodKey: currentPeriodKey(), categoryId: null, limitMinor: 100_000, rollover: false,
  });

  // Tasks: overdue / today / upcoming around the real clock.
  await planning.createTask({ title: 'late errand', dueDate: addDaysKey(TODAY, -2) });
  await planning.createTask({ title: 'due today thing', dueDate: TODAY });
  await planning.createTask({ title: 'next week chore', dueDate: addDaysKey(TODAY, 3) });

  // Debts: 3×40k loan drawn 45 days ago → dues ≈ -15d (paid), +15d, +45d.
  const { debt, installments } = await debts.create({
    type: 'loan', direction: 'i_owe', name: 'Device plan', principalMinor: 120_000,
    currency: 'IRR', startDate: addDaysKey(TODAY, -45), calendar: 'gregorian',
    schedule: { count: 3 },
  });
  await debts.recordPayment({
    debtId: debt.id, accountId: acc.id, amountMinor: installments[0]!.amountMinor,
    date: addDaysKey(TODAY, -16),
  });

  // Medications: two daily doses; morning logged taken, evening still pending.
  await meds.create({
    name: 'Vitamin D', dose: '1 cap',
    schedule: { type: 'daily_times', times: ['08:00', '20:00'] },
    startDate: addDaysKey(TODAY, -1), endDate: null, active: true, remindersEnabled: true,
    timeZone: 'UTC',
  });
  const medRow = (await meds.listMedications()).find((m) => m.name === 'Vitamin D')!;
  await meds.logDose({
    medicationId: medRow.id, status: 'taken',
    occurrenceKey: `${TODAY}T08:00`, scheduledAt: Date.parse(`${TODAY}T08:00:00Z`),
  });

  // Notes: two captures, second pinned.
  await notes.capture({ body: 'first thought' });
  const second = await notes.capture({ body: 'pinned idea', tags: ['idea'] });
  await notes.setPinned(second.id, true);

  return { db, deps: { db, tasks, notes }, meds };
}

describe('dashboard view-model · every section reflects seeded reality', () => {
  it('builds a fully derived snapshot', async () => {
    const { deps } = await seedEverything();
    const snapshot = await buildDashboardSnapshot(deps, {
      todayKey: TODAY,
      nowMs: Date.parse(`${TODAY}T12:00:00Z`),
      timezone: 'UTC',
    });

    // Tasks: 1 overdue, 1 due-today, 1 upcoming (≤7d window).
    expect(snapshot.tasks.overdue.map((task) => task.title)).toEqual(['late errand']);
    expect(snapshot.tasks.today.some((task) => task.title === 'due today thing')).toBe(true);
    expect(snapshot.tasks.upcoming.some((task) => task.title === 'next week chore')).toBe(true);

    // Expenses: EXACTLY the seeded today-expense (transfers/opening excluded).
    expect(snapshot.expensesToday.spentMinor).toBe(25_000);
    expect(snapshot.expensesToday.currency).toBe('IRR');

    // Budget: limit 100k. The seeded 25k today-expense ALWAYS counts; the
    // 40k debt repayment counts too WHEN its date shares this calendar month
    // (run-date dependent) — derive the expectation instead of guessing.
    const repaymentDate = addDaysKey(TODAY, -16);
    const repaymentInMonth = repaymentDate.slice(0, 7) === TODAY.slice(0, 7);
    const expectedSpent = 25_000 + (repaymentInMonth ? 40_000 : 0);
    expect(snapshot.budgets).toHaveLength(1);
    expect(snapshot.budgets[0]!.spentMinor).toBe(expectedSpent);
    expect(snapshot.budgets[0]!.remainingMinor).toBe(100_000 - expectedSpent);
    expect(snapshot.budgets[0]!.percentageUsed).toBe(Math.round((expectedSpent / 100_000) * 100));

    // Installments: first (≈-15d) is paid; only the +15d line falls in the
    // 30-day forward window (+45d is outside it).
    expect(snapshot.installments).toHaveLength(1);
    expect(snapshot.installments[0]!.debt.name).toBe('Device plan');
    expect(snapshot.installments[0]!.installment.dueDate > TODAY).toBe(true);

    // Medications: morning taken (logged), evening pending at noon.
    const entry = snapshot.medications.find((e) => e.medication.name === 'Vitamin D');
    expect(entry).toBeDefined();
    const statuses: Record<string, string> = {};
    for (const occurrence of entry!.occurrences) {
      statuses[occurrence.timeLabel] = occurrence.status;
    }
    expect(statuses['08:00']).toBe('taken');
    expect(statuses['20:00']).toBe('pending');

    // Notes: pinned first, limited.
    expect(snapshot.notes[0]!.pinned).toBe(true);
    expect(snapshot.notes.length).toBeLessThanOrEqual(5);
  });

  it('honours injected limits (noteLimit)', async () => {
    const { deps } = await seedEverything();
    const snapshot = await buildDashboardSnapshot(deps, {
      todayKey: TODAY, nowMs: Date.parse(`${TODAY}T12:00:00Z`), timezone: 'UTC', noteLimit: 1,
    });
    expect(snapshot.notes).toHaveLength(1);
    expect(snapshot.notes[0]!.pinned).toBe(true); // pinned still leads
  });
});