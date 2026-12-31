import { describe, expect, it } from 'vitest';
import { createData } from '../app/data';
import { DayflowDB } from '../core/db/database';
import { DATA_TABLES } from '../core/db/tableNames';
import { uuidv7 } from '../core/domain/ids';
import { wallTimeToEpoch } from '../core/calendar/timezone';
import { jalaaliMonthLength, toGregorian, toJalaali } from 'jalaali-js';
import { createFinanceService, createDebtService, periodSummary, type FinanceService } from '../modules/finance';
import { PlanningService } from '../modules/planning';
import { createNotesService } from '../modules/notes';
import { createShoppingService } from '../modules/shopping';
import { createMedicationsService, expandOccurrences, snoozeReminder } from '../modules/medications';
import { createCalendarService } from '../modules/calendar';

/**
 * Cross-module integration review (QA pass). Each module stays independent
 * (doc 02: optional FK links only), but the composition root must let them
 * interoperate: links resolve, ledgers stay consistent, backups round-trip
 * EVERY table, and dashboard-style reads compose from public services alone.
 */

function uniqueName(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}`;
}

describe('tasks ↔ calendar integration', () => {
  it('completing a recurring task materializes the predicted next date; events link via taskId FK', async () => {
    const db = new DayflowDB(uniqueName('taskcal'));
    await db.open();
    const planning = new PlanningService(db);
    const calendar = createCalendarService(db);

    const task = await planning.createTask({
      title: 'Water plants',
      dueDate: '2026-06-01', // Monday
      recurrence: { freq: 'weekly', interval: 1, calendar: 'gregorian' },
    });
    const completed = await planning.completeTask(task.id);
    expect(completed.status).toBe('done');

    const openNext = await db.table<{ title: string; status: string; dueDate: string | null; id: string; deletedAt: number | null }, string>('tasks')
      .filter((t) => t.deletedAt === null && t.status === 'open' && t.title === 'Water plants')
      .toArray();
    expect(openNext).toHaveLength(1);
    expect(openNext[0]!.dueDate).toBe('2026-06-08'); // exactly one week later

    const event = await calendar.createEvent({
      title: 'Water plants',
      start: wallTimeToEpoch('2026-06-08', '09:00', 'UTC'),
      end: wallTimeToEpoch('2026-06-08', '09:30', 'UTC'),
      tz: 'UTC',
      taskId: openNext[0]!.id,
    });
    expect(event.taskId).toBe(openNext[0]!.id);

    const agenda = await calendar.agendaForDay('2026-06-08');
    expect(agenda).toHaveLength(1);
    expect(agenda[0]!.event.taskId).toBe(openNext[0]!.id);
    db.close();
  });
});

describe('shopping ↔ finance integration', () => {
  it('a purchase links its ledger transaction WITHOUT double-counting the balance', async () => {
    const db = new DayflowDB(uniqueName('shopfin'));
    await db.open();
    const finance = createFinanceService(db);
    const shopping = createShoppingService(db);

    const acc = await finance.accounts.create({
      name: 'Wallet', kind: 'cash', currency: 'IRR', includeInNetWorth: true,
      color: '#000', icon: 'wallet', sortOrder: 0, archivedAt: null,
    });
    await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 100_000, date: '2026-06-01' });

    const list = await shopping.createList('Weekly');
    const item = await shopping.addItem(list.id, { name: 'milk', estimatedPriceMinor: 15_000 });
    const tx = await finance.recordEntry({
      accountId: acc.id, kind: 'expense', amountMinor: 15_000, date: '2026-06-08', note: 'milk',
    });
    const purchased = await shopping.recordPurchase(item.id, { transactionId: tx.id, totalPriceMinor: 15_000 });

    expect(purchased.checked).toBe(true);
    expect(purchased.transactionId).toBe(tx.id);
    // The expense is counted EXACTLY once — the shopping link is metadata only.
    const rows = await db.table<{ amountMinor: number }, string>('transactions')
      .where('accountId').equals(acc.id).toArray();
    expect(rows.reduce((s, r) => s + r.amountMinor, 0)).toBe(85_000);
    db.close();
  });
});

describe('notes ↔ tasks integration', () => {
  it('note task links reference real planning tasks and survive updates', async () => {
    const db = new DayflowDB(uniqueName('notetask'));
    await db.open();
    const planning = new PlanningService(db);
    const notes = createNotesService(db);

    const task = await planning.createTask({ title: 'Review lease', dueDate: '2026-06-10' });
    const note = await notes.capture({ body: 'Landmark clauses to verify', tags: ['lease'] });
    const linked = await notes.setTaskLinks(note.id, [task.id, uuidv7()]);
    expect(linked.taskIds).toContain(task.id);

    // The link still resolves after an autosave-style content update.
    await notes.updateNote(note.id, { body: 'Landmark clauses + balcony clause' });
    const reloaded = await notes.notes.get(note.id);
    expect(reloaded?.taskIds).toEqual(linked.taskIds);
    db.close();
  });
});

describe('medications ↔ calendar (jalali recurrence) integration', () => {
  it('custom jalali medication schedules expand on REAL Persian months', () => {
    // Regression lock for the expander converter-stub fix, at module level.
    const occurrences = expandOccurrences(
      {
        schedule: {
          type: 'custom',
          rule: { freq: 'monthly', interval: 1, calendar: 'jalali' },
          times: ['09:00'],
        },
        startDate: '2026-06-15',
        endDate: null,
        timeZone: 'Asia/Tehran',
      },
      { fromKey: '2026-06-01', toKey: '2027-01-31' },
      'UTC',
    );
    expect(occurrences.length).toBeGreaterThanOrEqual(7);

    // Independent oracle: step the anchor through jalali months directly.
    const [ay, am, ad] = '2026-06-15'.split('-').map(Number);
    const anchor = toJalaali(ay!, am!, ad!);
    const expected: string[] = [];
    for (let k = 0; k < occurrences.length; k++) {
      const total = anchor.jm - 1 + k;
      const jy = anchor.jy + Math.floor(total / 12);
      const jm = (total % 12) + 1;
      const jd = Math.min(anchor.jd, jalaaliMonthLength(jy, jm));
      const g = toGregorian(jy, jm, jd);
      expected.push(`${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}`);
    }
    expect(occurrences.map((o) => o.dateKey)).toEqual(expected);
  });
});

describe('dashboard-style aggregation (public APIs only)', () => {
  it('composes finance, notes, shopping, debts and medication reads into one snapshot', async () => {
    const data = createData(uniqueName('dash'));
    await data.db.open();
    const finance: FinanceService = data.finance;
    const debts = createDebtService(data.db);
    const notes = createNotesService(data.db);
    const shopping = createShoppingService(data.db);
    const meds = createMedicationsService(data.db);

    const acc = await finance.accounts.create({
      name: 'Main', kind: 'bank', currency: 'IRR', includeInNetWorth: true,
      color: '#000', icon: 'bank', sortOrder: 0, archivedAt: null,
    });
    await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 500_000, date: '2026-06-01' });
    await finance.recordEntry({ accountId: acc.id, kind: 'expense', amountMinor: 50_000, date: '2026-06-05' });
    await notes.capture({ body: 'Dashboard idea sketch' });
    const list = await shopping.createList('Groceries');
    await shopping.addItem(list.id, { name: 'rice', estimatedPriceMinor: 80_000 });
    await meds.create({
      name: 'Vitamin D', dose: '1 cap',
      schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-06-01', endDate: null, active: true, remindersEnabled: true,
    });
    const { debt } = await debts.create({
      type: 'personal', direction: 'i_owe', name: 'Temp', principalMinor: 1_000,
      currency: 'IRR', startDate: '2026-06-01', calendar: 'gregorian',
    });

    // Aggregate purely through module services (no table poaching).
    const summary = await periodSummary(data.db, 'gregorian:2026-06');
    const snapshot = {
      monthExpenses: summary.expenseMinor,
      noteCount: (await notes.listNotes()).length,
      groceryEstimate: (await shopping.listSummary(list.id)).totalEstimatedMinor,
      activeMeds: (await meds.listMedications({ activeOnly: true })).length,
      debtOutstanding: (await debts.quote(debt.id)).outstandingMinor,
    };
    expect(snapshot.monthExpenses).toBe(50_000);
    expect(snapshot.noteCount).toBe(1);
    expect(snapshot.groceryEstimate).toBe(80_000);
    expect(snapshot.activeMeds).toBe(1);
    expect(snapshot.debtOutstanding).toBe(1_000);
    data.db.close();
  });
});

describe('full-stack backup round-trip across ALL tables', () => {
  it('every module’s rows survive export→import with links and derived state intact', async () => {
    const src = createData(uniqueName('bk-src'));
    await src.db.open();

    // Seed every module through its service door.
    const acc = await src.finance.accounts.create({
      name: 'A', kind: 'cash', currency: 'IRR', includeInNetWorth: true,
      color: '#000', icon: 'w', sortOrder: 0, archivedAt: null,
    });
    await src.finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 70_000, date: '2026-06-01' });
    const debts = createDebtService(src.db);
    await debts.create({
      type: 'loan', direction: 'i_owe', name: 'L', principalMinor: 120_000,
      currency: 'IRR', startDate: '2026-01-15', calendar: 'gregorian', schedule: { count: 3 },
    });
    const planning = new PlanningService(src.db);
    await planning.createTask({ title: 'T', dueDate: '2026-06-02' });
    const calendar = createCalendarService(src.db);
    await calendar.createEvent({
      title: 'E', start: wallTimeToEpoch('2026-06-02', '10:00', 'UTC'),
      end: wallTimeToEpoch('2026-06-02', '11:00', 'UTC'), tz: 'UTC',
    });
    const notes = createNotesService(src.db);
    const note = await notes.capture({ body: 'v1' });
    await notes.updateNote(note.id, { body: 'v2' }); // → history snapshot exists
    const shopping = createShoppingService(src.db);
    const list = await shopping.createList('S');
    const item = await shopping.addItem(list.id, { name: 'bread' });
    await shopping.checkItem(item.id);
    await shopping.addFavorite({ name: 'bread' });
    const meds = createMedicationsService(src.db);
    const med = await meds.create({
      name: 'M', dose: '1', schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-06-01', endDate: null, active: true, remindersEnabled: true,
    });
    await meds.logDose({
      medicationId: med.id, status: 'taken', occurrenceKey: '2026-06-01T08:00',
      scheduledAt: Date.UTC(2026, 5, 1, 8),
    });
    await snoozeReminder(src.db, { medicationId: med.id, occurrenceKey: '2026-06-02T08:00', minutes: 15 });

    const bytes = await src.exportBackup();

    const dst = createData(uniqueName('bk-dst'));
    await dst.db.open();
    await dst.importBackup(bytes, { mode: 'replace' });

    // Row-for-row parity across EVERY data table (proves registry coverage too).
    for (const table of DATA_TABLES) {
      const srcCount = await src.db.table(table).count();
      const dstCount = await dst.db.table(table).count();
      expect(dstCount, `table ${table} lost rows`).toBe(srcCount);
    }

    // Spot-check derived/stateful content survived verbatim.
    const restoredNote = (await dst.db.table('notes').toArray())[0] as { history?: unknown[] };
    expect(restoredNote.history).toHaveLength(1);
    const states = await dst.db.table<{ status: string; occurrenceKey: string; snoozedUntil?: number }, string>('reminderStates').toArray();
    const snoozed = states.find((s) => s.occurrenceKey === '2026-06-02T08:00');
    expect(snoozed?.status).toBe('snoozed');
    expect(snoozed?.snoozedUntil).toBeGreaterThan(0);
    const insts = await dst.db.table<{ amountMinor: number }, string>('installments').toArray();
    expect(insts[0]!.amountMinor).toBe(40_000);
    src.db.close();
    dst.db.close();
  });
});