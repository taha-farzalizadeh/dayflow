import { it, expect } from 'vitest';
import { freshDb } from '../../test/factories';
import {
  ledger,
  occurrences,
  accountBalance,
  FinanceEnhancedService,
  periodSummary,
  createFinanceService,
  type Entry,
} from './index';
import { parseDisplayAmount, formatScaled } from '../../core/domain/money';

async function setup() {
  const db = freshDb();
  const service = new FinanceEnhancedService(db);
  const make = (name: string, value: string) =>
    service.createAccount({
      name,
      currency: 'IRR',
      kind: 'bank',
      openingBalanceMinor: parseDisplayAmount(value, 'IRR', true),
    });
  const a = await make('A', '10000000'),
    b = await make('B', '2000000');
  const e: Entry = {
    accountId: a.id,
    kind: 'expense',
    amountMinor: 5000000,
    date: '2025-03-05',
    time: '12:00',
    tags: [],
  };
  const repo = createFinanceService(db);
  return {
    db,
    a,
    b,
    e,
    service,
    api: ledger(db),
    rows: () => repo.transactions.getAll(),
    balance: () => Promise.all([accountBalance(db, a.id), accountBalance(db, b.id)]),
  };
}
it('separates transfer fees from both principal legs and reverses all three atomically', async () => {
  const { api, e, b, db, balance, rows } = await setup();
  await api.save(e);
  await api.save({ ...e, kind: 'income', amountMinor: 30000000 });
  const transfer: Entry = { ...e, kind: 'transfer', destination: b.id, amountMinor: 10000000, fee: 100000 };
  await api.save(transfer);
  expect(await balance()).toEqual([114900000, 30000000]);
  expect(await periodSummary(db, 'gregorian:2025-03')).toMatchObject({
    incomeMinor: 30000000,
    expenseMinor: 5100000,
  });
  const leg = (await rows()).find((t) => t.kind === 'transfer')!;
  await api.save({ ...transfer, fee: 200000, amountMinor: 20000000 }, leg);
  expect(await balance()).toEqual([104800000, 40000000]);
  await expect(api.reverse(leg)).rejects.toThrow();
  await api.reverse((await rows()).find((t) => t.kind === 'transfer')!);
  expect(await balance()).toEqual([125000000, 20000000]);
  expect((await rows()).some((t) => t.feeFor)).toBe(false);
});
it('guards concurrent partial refunds, prevents orphan refunds and blocks mismatched currencies', async () => {
  const { api, e, balance, rows, service } = await setup();
  await api.save(e);
  const item = (await rows()).find((t) => t.kind === 'expense')!;
  const refund: Entry = { ...e, kind: 'refund', refundOfTransactionId: item.id, amountMinor: 3000000 };
  const result = await Promise.allSettled([api.save(refund), api.save(refund)]);
  expect(result.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await api.save({ ...refund, amountMinor: 2000000 });
  await expect(api.reverse(item)).rejects.toThrow();
  await expect(api.save({ ...e, amountMinor: 100 }, item)).rejects.toThrow();
  const foreign = await service.createAccount({ name: 'C', kind: 'bank', currency: 'USD' });
  await expect(api.save({ ...e, kind: 'transfer', destination: foreign.id, fee: 123 })).rejects.toThrow();
  expect(await balance()).toEqual([100000000, 20000000]);
});
it('persists pending occurrences separately and permits one posting per date', async () => {
  const { api, e, balance, db } = await setup();
  await api.schedule(e, { freq: 'daily', interval: 1, calendar: 'gregorian', until: e.date });
  expect(await balance()).toEqual([100000000, 20000000]);
  const id = (await api.plans())[0]!.id;
  await api.change(id, 'pause');
  await expect(api.change(id, 'post', e.date)).rejects.toThrow();
  await api.change(id, 'pause');
  await api.change(id, 'post', e.date);
  await expect(ledger(db).change(id, 'post', e.date)).rejects.toThrow();
  expect(await balance()).toEqual([95000000, 20000000]);
});
it('retains subunit signs and all significant digits when formatting', () => {
  expect(formatScaled(-1, 1, {})).toBe('-0.1');
  expect(formatScaled(Number.MAX_SAFE_INTEGER, 2, {})).toBe('90,071,992,547,409.91');
});

it('respects selected civil weekdays and inclusive schedule ends', async () => {
  const { api, e } = await setup();
  await api.schedule(e, {
    freq: 'weekly',
    interval: 1,
    calendar: 'gregorian',
    byWeekday: [3, 5],
    until: '2025-03-12',
  });
  const [plan] = await api.plans();
  expect(occurrences(plan!, '2025-03-05')).toEqual(['2025-03-05', '2025-03-07', '2025-03-12']);
});

it('keeps quick cash and unassigned expenses separate and rolls back invalid entries', async () => {
  const { api, db, e, balance } = await setup();
  await expect(api.quickExpense({ ...e, amountMinor: 0 }, 'IRR', 'cash', 'Cash')).rejects.toThrow();
  expect(await db.table('accounts').count()).toBe(2);
  const [cash, same] = await Promise.all([
    api.quickExpense(e, 'IRR', 'cash', 'Cash'),
    api.quickExpense(e, 'IRR', 'cash', 'Cash'),
  ]);
  expect(same).toBe(cash);
  const held = await api.quickExpense(e, 'IRR', 'unassigned', 'Unassigned');
  expect(held).not.toBe(cash);
  expect(await accountBalance(db, held)).toBe(-5000000);
  expect(await accountBalance(db, cash)).toBe(-10000000);
  expect(await balance()).toEqual([100000000, 20000000]);
  expect(await periodSummary(db, 'gregorian:2025-03')).toMatchObject({ expenseMinor: 15000000 });
});
