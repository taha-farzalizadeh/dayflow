import { it, expect } from 'vitest';
import { freshDb, accountInput } from '../../../test/factories';
import { createFinanceService } from './finance.service';
import { ledger, type Entry } from './ledger';
import { allocate, type Split } from './split';
import { accountBalance } from '../queries/balances';
import { flows } from '../queries/analytics';
import { obligations } from './obligations';
import { createDebtService } from './debt.service';

const split: Split = {
  calendar: 'jalali',
  mode: 'amount',
  people: [
    { name: 'Ali', value: 350 },
    { name: 'Sara', value: 250 },
  ],
};
it('balances equal, percentage and fully reimbursable purchases', () => {
  expect(allocate(1000, { ...split, mode: 'equal' }).own).toBe(334);
  expect(allocate(1000, { ...split, mode: 'percent' }).own).toBe(940);
  expect(allocate(600, split).own).toBe(0);
  expect(() => allocate(599, split)).toThrow();
});
it('posts one total outflow, rolls back failures and excludes repayments from income', async () => {
  const db = freshDb(),
    f = createFinanceService(db),
    api = ledger(db);
  const { id: accountId } = await f.accounts.create(accountInput());
  const date = '2026-01-01';
  const e: Entry = { accountId, date, kind: 'expense', time: '10:00', amountMinor: 1000, tags: [] };
  await expect(
    api.splitExpense(e, { ...split, people: [split.people[0]!, { name: ' ', value: 20 }] })
  ).rejects.toThrow();
  expect(await accountBalance(db, accountId)).toBe(0);
  expect(await db.table('debts').count()).toBe(0);
  await api.splitExpense(e, split);
  const rows = await f.transactions.getAll();
  expect(rows).toHaveLength(3);
  expect(rows[0]!.splitId).toBeTruthy();
  expect(new Set(rows.map((r) => r.splitId)).size).toBe(1);
  expect(await accountBalance(db, accountId)).toBe(-1000);
  expect(flows(rows).expenses).toBe(400);
  const debtId = rows.find((r) => r.amountMinor === -350)!.debtId!;
  await obligations(db).pay({
    accountId,
    debtId,
    date,
    occurredAt: Date.parse(date),
    amountMinor: 100,
    discount: 0,
    fee: 0,
    balance: -1000,
    expected: 350,
    clientRequestId: 'repay',
  });
  expect((await createDebtService(db).quote(debtId, date)).outstandingMinor).toBe(250);
  expect(await accountBalance(db, accountId)).toBe(-900);
  expect(flows(await f.transactions.getAll()).income).toBe(0);
  await api.quickExpense({ ...e, amountMinor: 600 }, 'IRR', 'cash', 'Cash', split);
  expect(flows(await f.transactions.getAll()).expenses).toBe(400);
});
