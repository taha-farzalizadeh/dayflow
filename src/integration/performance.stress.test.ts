import { describe, expect, it } from 'vitest';
import { DayflowDB } from '../core/db/database';
import { createFinanceService, accountBalance, periodSummary } from '../modules/finance';
import { PlanningService } from '../modules/planning';
import { createNotesService } from '../modules/notes';
import { createCalendarService } from '../modules/calendar';
import { wallTimeToEpoch } from '../core/calendar/timezone';

/**
 * Performance review at personal-data scale (fake-indexeddb runs slower than
 * real IDB, so guards are deliberately generous — they exist to catch
 * ALGORITHMIC blowups (accidental full scans, unbounded expansions), not
 * microsecond regressions. Every measured assertion is paired with an exact
 * correctness check so speed never masks wrong results.
 */

const TX_BUDGET_MS = 8_000;    // seeding thousands of rows
const QUERY_BUDGET_MS = 3_000; // any single read-model query

function uniqueName(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}`;
}

async function elapsed<T>(fn: () => Promise<T>): Promise<{ result: T; ms: number }> {
  const started = performance.now();
  const result = await fn();
  return { result, ms: performance.now() - started };
}

describe('large transaction lists', () => {
  it('balances & summaries stay fast over 2,500 transactions with exact totals', async () => {
    const db = new DayflowDB(uniqueName('perf-tx'));
    await db.open();
    const finance = createFinanceService(db);
    const acc = await finance.accounts.create({
      name: 'Heavy', kind: 'bank', currency: 'IRR', includeInNetWorth: true,
      color: '#000', icon: 'b', sortOrder: 0, archivedAt: null,
    });

    const seeded = await elapsed(async () => {
      await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 1_000_000, date: '2026-01-01' });
      for (let i = 0; i < 2_500; i++) {
        await finance.recordEntry({
          accountId: acc.id, kind: 'expense', amountMinor: (i % 97) + 1,
          date: `2026-${String((i % 12) + 1).padStart(2, '0')}-15`,
        });
      }
      return db.table('transactions').count();
    });
    expect(seeded.result).toBe(2_501);
    expect(seeded.ms).toBeLessThan(TX_BUDGET_MS);

    // Exact derived balance: opening − Σ(i%97+1) for i in 0..2499.
    let expectedSpend = 0;
    for (let i = 0; i < 2_500; i++) expectedSpend += (i % 97) + 1;
    const balance = await elapsed(() => accountBalance(db, acc.id));
    expect(balance.result).toBe(1_000_000 - expectedSpend);
    expect(balance.ms).toBeLessThan(QUERY_BUDGET_MS);

    const summary = await elapsed(() => periodSummary(db, 'gregorian:2026-06'));
    expect(summary.result.transactionCount).toBeGreaterThan(200); // ~1/12 of the year
    expect(summary.ms).toBeLessThan(QUERY_BUDGET_MS);

    // Index-based access returns exactly the account's rows (no cross-talk).
    const viaIndex = await db.table('transactions').where('accountId').equals(acc.id).count();
    expect(viaIndex).toBe(2_501);
    db.close();
  });
});

describe('large task collections', () => {
  // MEASURED FINDING (integration review): createTask recomputes its sort
  // order by materializing the whole target scope (getInbox/getByProject/
  // getSubtasks), so bulk creation is O(scope) PER CALL → quadratic overall
  // (~15 s for 600 tasks under fake-indexeddb). A structural fix needs a
  // sortOrder index/counter via a new DB version (doc 06 process); until
  // then this test guards at realistic PERSONAL scale (300 tasks) tightly
  // enough to catch pathological regressions (e.g. full-table getAll() per
  // create would blow this budget instantly). See INTEGRATION_REVIEW.md.
  it('indexed status/due-date queries stay fast over 300 tasks', async () => {
    const db = new DayflowDB(uniqueName('perf-tasks'));
    await db.open();
    const planning = new PlanningService(db);

    const seeded = await elapsed(async () => {
      for (let i = 0; i < 300; i++) {
        await planning.createTask({
          title: i % 3 === 0 ? `urgent chore ${i}` : `task ${i}`,
          dueDate: '2026-06-15',
          tags: [i % 2 === 0 ? 'even' : 'odd'],
        });
      }
      return db.table('tasks').count();
    });
    expect(seeded.result).toBe(300);
    expect(seeded.ms).toBeLessThan(6_000);

    const queries = await elapsed(async () => {
      const byStatus = await db.table('tasks').where('status').equals('open')
        .filter((t: { deletedAt: number | null }) => t.deletedAt === null).count();
      const byDue = await db.table('tasks').where('[status+dueDate]')
        .between(['open', '2026-06-01'], ['open', '2026-06-30']).count();
      return { byStatus, byDue };
    });
    expect(queries.result.byStatus).toBe(300);
    expect(queries.result.byDue).toBe(300);
    expect(queries.ms).toBeLessThan(QUERY_BUDGET_MS);
    db.close();
  });
});

describe('calendar rendering workload', () => {
  it('expansion is bounded by maxInstances and stays fast across many recurring events', async () => {
    const db = new DayflowDB(uniqueName('perf-cal'));
    await db.open();
    const calendar = createCalendarService(db);

    // 40 daily-recurring events × a ~365-day window would emit ~14,600 rows;
    // the safety cap must keep any render pass bounded.
    for (let i = 0; i < 40; i++) {
      await calendar.createEvent({
        title: `Daily standup ${i}`,
        start: wallTimeToEpoch('2026-06-01', '09:00', 'UTC'),
        end: wallTimeToEpoch('2026-06-01', '09:15', 'UTC'),
        tz: 'UTC',
        recurrence: { freq: 'daily', interval: 1, calendar: 'gregorian' },
      });
    }
    const expanded = await elapsed(() =>
      calendar.expandRange('2026-06-01', '2027-05-31', { maxInstances: 100 }),
    );
    expect(expanded.result.length).toBeLessThanOrEqual(100);
    expect(expanded.ms).toBeLessThan(QUERY_BUDGET_MS);

    const day = await elapsed(() => calendar.agendaForDay('2026-06-15'));
    expect(day.result).toHaveLength(40); // every daily event appears once per day
    expect(day.ms).toBeLessThan(QUERY_BUDGET_MS);
    db.close();
  });
});

describe('search over large note collections', () => {
  it('ranks correctly and stays fast across 400 notes', async () => {
    const db = new DayflowDB(uniqueName('perf-notes'));
    await db.open();
    const notes = createNotesService(db);

    const seeded = await elapsed(async () => {
      for (let i = 0; i < 399; i++) {
        await notes.capture({ body: `note number ${i} about everyday things`, tags: ['bulk'] });
      }
      await notes.capture({ title: 'The launch plan', body: 'launch details', tags: ['work'] });
      return db.table('notes').count();
    });
    expect(seeded.result).toBe(400);
    expect(seeded.ms).toBeLessThan(TX_BUDGET_MS);

    const found = await elapsed(() => notes.searchNotes('launch'));
    expect(found.result.length).toBe(1);
    expect(found.result[0]!.title).toBe('The launch plan'); // title hit wins
    expect(found.ms).toBeLessThan(QUERY_BUDGET_MS);
    db.close();
  });
});