import { it, expect } from 'vitest';
import { freshDb } from '../../test/factories';
import {
  accountBalance,
  createFinanceService,
  FinanceEnhancedService,
  ledger,
  budgeting,
  budgetProgress,
  budgetRows,
  readBudgetData,
  saved,
  month,
  periodBounds,
  type Entry,
  type Limit,
} from './index';
async function setup() {
  const db = freshDb(),
    service = new FinanceEnhancedService(db),
    api = budgeting(db);
  const a = await service.createAccount({
    name: 'A',
    kind: 'bank',
    currency: 'IRR',
    openingBalanceMinor: 1_000_000_000,
  });
  const b = await service.createAccount({ name: 'B', kind: 'bank', currency: 'IRR' });
  const food = await service.createCategory({ kind: 'expense', name: 'Food' });
  const sub = await service.createCategory({ kind: 'expense', name: 'Lunch', parentId: food.id });
  const transport = await service.createCategory({ kind: 'expense', name: 'Transport' });
  const base: Limit = {
    categoryId: null,
    periodKey: 'gregorian:2025-03',
    limitMinor: 200000000,
    rollover: true,
    recurring: true,
  };
  const expense: Entry = {
    date: '2025-03-20',
    time: '12:00',
    amountMinor: 40000000,
    accountId: a.id,
    kind: 'expense',
    categoryId: sub.id,
    tags: [],
  };
  return { db, a, b, food, sub, transport, base, expense, api, post: ledger(db).save };
}
it('nets refunds against original category, includes fees and keeps foreign currency separate', async () => {
  const { db, a, b, food, sub, transport, base, expense, api, post } = await setup();
  for (const [id, n] of [
    [null, 200000000],
    [food.id, 50000000],
    [transport.id, 30000000],
    [sub.id, 50000000],
  ] as const)
    await api.save({ ...base, categoryId: id, limitMinor: n });
  await post(expense);
  const original = (await createFinanceService(db).transactions.getAll()).find((t) => t.kind === 'expense')!;
  await post({ ...expense, amountMinor: 15000000, categoryId: transport.id });
  const progress = () => budgetProgress(db, base.periodKey);
  const start = await progress();
  expect(start.find((r) => !r.budget.categoryId)).toMatchObject({
    spentMinor: 55000000,
    remainingMinor: 145000000,
  });
  expect(start.find((r) => r.budget.categoryId === food.id)).toMatchObject({
    percentageUsed: 80,
    remainingMinor: 10000000,
  });
  expect(start.find((r) => r.budget.categoryId === transport.id)).toMatchObject({
    percentageUsed: 50,
    remainingMinor: 15000000,
  });
  await post({
    ...expense,
    kind: 'refund',
    categoryId: undefined,
    amountMinor: 5000000,
    refundOfTransactionId: original.id,
  });
  expect((await progress()).find((r) => r.budget.categoryId === food.id)).toMatchObject({
    spentMinor: 35000000,
    percentageUsed: 70,
  });
  expect((await progress()).find((r) => !r.budget.categoryId)).toMatchObject({
    spentMinor: 50000000,
    remainingMinor: 150000000,
  });
  const usd = await new FinanceEnhancedService(db).createAccount({
    name: 'USD',
    kind: 'cash',
    currency: 'USD',
  });
  await post({ ...expense, accountId: usd.id });
  await post({ ...expense, kind: 'transfer', destination: b.id, fee: 100000 });
  expect((await progress()).find((r) => !r.budget.categoryId)?.spentMinor).toBe(50100000);
  await post({ ...expense, amountMinor: 41000000 }, original);
  expect((await progress()).find((r) => r.budget.categoryId === food.id)?.spentMinor).toBe(36000000);
  await expect(ledger(db).reverse(original)).rejects.toThrow();
  expect(await accountBalance(db, a.id)).toBe(908900000);
});
it('preserves historical limits on projected edits, supports Jalali leap month rollover and rejects duplicates', async () => {
  const { db, base, api, expense, post } = await setup();
  const first = { ...base, periodKey: 'jalali:1403-12' };
  expect(periodBounds(first.periodKey)).toEqual({ start: '2025-02-19', end: '2025-03-20' });
  await api.save(first);
  await post(expense);
  const range = month('2025-03-21', true);
  const row = budgetRows(await readBudgetData(db), range, true)[0]!;
  expect(row.carry).toBe(160000000);
  await expect(api.save({ ...first, periodKey: range.key })).rejects.toThrow('duplicateLimit');
  await api.save({ ...api.instance(row), limitMinor: 300000000 }, row);
  expect((await budgetProgress(db, first.periodKey))[0]!.remainingMinor).toBe(160000000);
  expect((await budgetProgress(db, range.key))[0]!.remainingMinor).toBe(460000000);
  const future = budgetRows(await readBudgetData(db), month('2025-05-01', true), true)[0]!;
  await api.archive(future);
  expect(await budgetProgress(db, 'jalali:1404-02')).toHaveLength(0);
  expect(await budgetProgress(db, range.key)).toHaveLength(1);
});
it('moves allocations atomically, without writing any transactions', async () => {
  const { db, base, api, food, transport } = await setup();
  for (const categoryId of [food.id, transport.id]) await api.save({ ...base, categoryId });
  const [a, b] = budgetRows(await readBudgetData(db), periodBounds(base.periodKey), false);
  await api.move(a!, b!, 10000000);
  const after = await readBudgetData(db);
  expect(after.budgets.map((x) => x.limitMinor).sort()).toEqual([190000000, 210000000]);
  expect(after.transactions).toHaveLength(1);
});
it('serializes virtual reservations, withdrawals and reversals against actual funds', async () => {
  const { db, a, api } = await setup();
  const input = {
    name: 'Travel',
    description: '',
    currency: 'IRR' as const,
    accountId: a.id,
    target: 1000000000,
    created: '2025-03-01',
    deadline: '2026-01-01',
    icon: '◆',
    color: '#432aaa',
    priority: 0,
  };
  await api.goal(input, 200000000);
  const id = (await api.book()).goals[0]!.id;
  const item = { amount: 50000000, note: '', date: '2025-03-05' };
  await api.contribute(id, item);
  const goal = (await api.book()).goals[0]!;
  expect(saved(goal)).toBe(250000000);
  expect(goal.target - saved(goal)).toBe(750000000);
  const concurrent = await Promise.allSettled([api.goal(input, 500000000), api.goal(input, 500000000)]);
  expect(concurrent.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await expect(api.contribute(id, { ...item, amount: -300000000 })).rejects.toThrow('overdrawn');
  await api.contribute(id, { ...item, amount: -10000000 });
  await api.contribute(id, null, goal.history[1]!.id);
  expect(saved((await api.book()).goals.find((g) => g.id === id)!)).toBe(190000000);
  expect(await accountBalance(db, a.id)).toBe(1000000000);
});
it('limits weekly budgets to the selected account and carries unused amounts once', async () => {
  const { api, db, expense, post, a, b, base } = await setup();
  const week: Limit = { ...base, accountId: a.id, cadence: 'weekly', start: '2025-03-18', end: '2025-03-24' };
  await api.save(week);
  await post({ ...expense, accountId: b.id });
  await post(expense);
  const first = budgetRows(await readBudgetData(db), { start: '2025-03-24', end: '2025-03-25' }, false);
  expect(first.map((x) => [x.range.start, x.range.end, x.spentMinor, x.limitMinor])).toEqual([
    ['2025-03-18', '2025-03-24', 40000000, 200000000],
    ['2025-03-25', '2025-03-31', 0, 360000000],
  ]);
  await expect(api.save({ ...week, start: '2025-03-25', end: '2025-03-31' })).rejects.toThrow(
    'duplicateLimit',
  );
});
it('counts custom period boundaries inclusively and refreshes after a reversal', async () => {
  const { db, api, expense, post, base } = await setup();
  const range = { start: '2025-03-20', end: '2025-04-02' };
  await api.save({ ...base, ...range, recurring: false, cadence: 'custom' });
  for (const date of ['2025-03-19', range.start, range.end, '2025-04-03']) await post({ ...expense, date });
  const custom = async () => budgetRows(await readBudgetData(db), range, false)[0]!;
  const row = await custom();
  expect(row.spentMinor).toBe(80000000);
  await ledger(db).reverse(row.items[0]!);
  expect((await custom()).spentMinor).toBe(40000000);
});
