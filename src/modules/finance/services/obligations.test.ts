import { addMonthsKey } from '../domain/debt-rules';
import { describe, it, expect } from 'vitest';
import { freshDb, accountInput } from '../../../test/factories';
import { accountBalance } from '../queries/balances';
import { readBudgetData, spending } from '../queries/budgeting';
import { flows } from '../queries/analytics';
import { upcomingPayments } from '../queries/debts';
import { obligations, repaymentPlan, monthlyLoanParts } from './obligations';
import { createDebtService } from './debt.service';
import { createFinanceService } from './finance.service';
import type { Debt } from '../domain/schemas';
const today = '2026-01-01',
  M = 10000000;
async function setup(
  type: Debt['type'],
  principalMinor: number,
  count: number,
  direction: Debt['direction'] = 'i_owe',
  late = 0,
  manual = false,
  priorCount = 0,
) {
  const db = freshDb(),
    f = createFinanceService(db),
    svc = createDebtService(db),
    api = obligations(db);
  const a = await f.accounts.create(accountInput());
  await f.recordEntry({ kind: 'opening', accountId: a.id, date: today, amountMinor: 100 * M });
  const base = { startDate: today, calendar: 'gregorian' as const, count, principalMinor };
  const parts = manual ? monthlyLoanParts(100, count, today, base.calendar) : repaymentPlan(base, 0);
  const id = await api.create({
    ...base,
    request: 'unique',
    manualInstallments: manual,
    priorCount,
    direction,
    type,
    name: type,
    parts,
    accountId: a.id,
    currency: 'IRR',
    downMinor: type === 'installment' ? 10 * M : 0,
    lateFee: late ? { flatMinor: late, graceDays: 2 } : undefined,
  });
  const balance = () => accountBalance(db, a.id),
    quote = (date = today) => svc.quote(id, date);
  async function pay(
    request: string,
    amountMinor: number,
    discount = 0,
    fee = 0,
    date = today,
    targetId?: string,
  ) {
    const q = await quote(date);
    return api.pay({
      debtId: id,
      accountId: a.id,
      date,
      occurredAt: Date.parse(date),
      amountMinor,
      discount,
      fee,
      balance: await balance(),
      expected: q.outstandingMinor,
      clientRequestId: request,
      targetId,
    });
  }
  return { db, f, svc, id, api, balance, quote, pay };
}
describe('obligation payment integration', () => {
  it('pays a purchase in parts and reverses the last payment atomically', async () => {
    const { db, f, pay, api, quote, balance } = await setup('installment', 20 * M, 4);
    await pay('1', 5 * M);
    const p = await pay('2', 2 * M);
    const q = await quote();
    expect(q.paidTotalMinor).toBe(7 * M);
    expect(q.outstandingMinor).toBe(13 * M);
    expect(q.lines.map((x) => x.owedMinor)).toEqual([0, 3 * M, 5 * M, 5 * M]);
    expect(await balance()).toBe(93 * M);
    expect((await upcomingPayments(db, today, '2026-12-31', {}, today)).map((x) => x.state)).toEqual([
      'partial',
      'unpaid',
      'unpaid',
    ]);
    expect(
      flows(spending(await readBudgetData(db), 'IRR').matching({ start: today, end: today })).expenses,
    ).toBe(7 * M);
    await api.reverse(p.debt, '2');
    expect(await balance()).toBe(95 * M);
    expect((await quote()).outstandingMinor).toBe(15 * M);
    expect((await f.transactions.getAll()).filter((t) => t.clientRequestId === '2')).toHaveLength(0);
  });
  it('separates loan principal from consumption, prevents duplicates and overpayments', async () => {
    const { pay, f, quote, balance } = await setup('loan', 50 * M, 10);
    await pay('1', 5 * M);
    await pay('2', 5 * M);
    await pay('3', 5 * M);
    await expect(pay('3', M)).rejects.toThrow();
    await expect(pay('4', 36 * M)).rejects.toThrow();
    const q = await quote();
    expect(q.lines.filter((l) => l.owedMinor)).toHaveLength(7);
    expect(q.paidTotalMinor).toBe(15 * M);
    expect(q.outstandingMinor).toBe(35 * M);
    expect(await balance()).toBe(85 * M);
    expect(flows(await f.transactions.getAll()).expenses).toBe(0);
  });
  it('does not classify principal recovered as earned income', async () => {
    const { pay, f, quote, balance } = await setup('personal', 10 * M, 1, 'owed_to_me');
    await pay('1', 3 * M);
    await pay('2', 2 * M);
    expect((await quote()).outstandingMinor).toBe(5 * M);
    expect(await balance()).toBe(105 * M);
    expect(flows(await f.transactions.getAll()).income).toBe(0);
  });
  it('applies discounts and fees once and restores all legs on reversal', async () => {
    const { pay, api, quote, balance, f } = await setup('loan', 10 * M, 2);
    const p = await pay('early', 8 * M, 2 * M, 100);
    expect((await quote()).outstandingMinor).toBe(0);
    expect(p.fullySettled).toBe(true);
    expect(await balance()).toBe(92 * M - 100);
    expect(flows(await f.transactions.getAll()).expenses).toBe(100);
    await api.reverse(p.debt, 'early');
    expect((await quote()).outstandingMinor).toBe(10 * M);
    expect(await balance()).toBe(100 * M);
  });
  it('does not recharge late fees on reload or after settlement', async () => {
    const { pay, quote, db, id, f } = await setup('loan', M, 1, 'i_owe', 100);
    expect((await quote('2026-02-02')).outstandingMinor).toBe(M);
    await pay('1', M, 0, 0, '2026-02-08');
    expect((await createDebtService(db).quote(id, '2026-02-10')).outstandingMinor).toBe(100);
    await pay('2', 100, 0, 0, '2026-02-12');
    expect((await quote('2026-03-04')).outstandingMinor).toBe(0);
    expect(flows(await f.transactions.getAll()).expenses).toBe(100);
  });
  it('respects Jalali month ends and unequal custom schedules', () => {
    const spec = {
      startDate: '2025-02-18',
      firstDate: '2025-03-20',
      calendar: 'jalali' as const,
      principalMinor: 10 * M,
      count: 2,
    };
    const rows = repaymentPlan(spec, 0);
    expect(rows.map((r) => r.dueDate)).toEqual(['2025-03-20', '2025-04-19']);
    const unequal = rows.map((r, i) => ({
      ...r,
      amountMinor: (i ? 7 : 3) * M,
      principalComponentMinor: (i ? 7 : 3) * M,
    }));
    expect(repaymentPlan(spec, 0, unequal)).toEqual(unequal);
    expect(() => repaymentPlan(spec, 0, unequal.slice(1))).toThrow();
  });

  it('applies one explicit penalty, permits waiver and protects the linked ledger', async () => {
    const { svc, id, pay, api, quote, f } = await setup('loan', M, 1, 'i_owe', 100);
    const day = '2026-03-01',
      line = (await quote(day)).lines[0]!;
    const adjust = async (penaltyMinor: number) =>
      api.schedule(
        (await svc.debts.get(id))!,
        [
          {
            id: line.installmentId,
            dueDate: line.dueDate,
            amountMinor: M,
            principalComponentMinor: M,
            interestComponentMinor: 0,
            financingMinor: 0,
            penaltyMinor,
          },
        ],
        day,
      );
    await adjust(300);
    expect((await quote(day)).outstandingMinor).toBe(M + 300);
    await adjust(0);
    expect((await quote(day)).outstandingMinor).toBe(M);
    const tx = (await pay('waived', M, 0, 0, day)).transactions[0]!;
    await expect(f.deleteTransaction(tx.id)).rejects.toThrow();
    await expect(f.updateTransaction(tx.id, { amountMinor: -10 })).rejects.toThrow();
    expect((await quote(day)).outstandingMinor).toBe(0);
  });
});
it('separates monthly dues from actual payments', async () => {
  const { api, svc, id, quote, pay, balance } = await setup('loan', 300, 3, 'i_owe', 0, true);
  const lines = (await quote()).lines;
  await pay('first', 50, 0, 0, today, lines[0]!.installmentId);
  expect((await quote()).lines.map((x) => x.owedMinor)).toEqual([50, 100, 100]);
  const before = await balance();
  await api.schedule(
    (await svc.debts.get(id))!,
    monthlyLoanParts(100, 3, today, 'gregorian').map((x, i) => ({
      ...x,
      id: lines[i]!.installmentId,
      amountMinor: i === 1 ? 50 : 100,
      principalComponentMinor: i === 1 ? 50 : 100,
    })),
    today,
  );
  expect(await balance()).toEqual(before);
  await pay('second', 50, 0, 0, today, lines[1]!.installmentId);
  expect((await quote()).lines.map((x) => x.owedMinor)).toEqual([50, 0, 100]);
});

it('imports eight paid installments without withdrawals and deletes only the loan', async () => {
  const {api,svc,id,quote,pay,balance,db} = await setup('loan',1500,15,'i_owe',0,true,8);
  const q = await quote('2026-09-01');
  expect(q.paidTotalMinor).toBe(800);
  expect(q.outstandingMinor).toBe(700);
  expect(q.lines.filter(x=>x.owedMinor).map(x=>x.idx)).toEqual([8,9,10,11,12,13,14]);
  expect(await balance()).toBe(100*M);
  await pay('ninth',100,0,0,'2026-09-01');
  expect((await quote()).outstandingMinor).toBe(600);
  await api.removeLoan((await svc.debts.get(id))!);
  expect(await balance()).toBe(100*M-100);
  expect(await upcomingPayments(db,today,'2028-01-01',{},today)).toEqual([]);
});

it('clamps past month boundaries in both calendars', () => {
  expect(addMonthsKey('2025-03-31', -1)).toBe('2025-02-28');
  expect(addMonthsKey('2025-03-21', -1, { calendar: 'jalali' })).toBe('2025-02-19');
});
