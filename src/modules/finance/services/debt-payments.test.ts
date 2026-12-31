import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../../core/domain/errors';
import { accountInput, freshDb } from '../../../test/factories';
import type { Account } from '../domain/schemas';
import { createFinanceService, type FinanceService } from './finance.service';
import { createDebtService, type DebtService } from './debt.service';
import { accountBalance } from '../queries/balances';

/**
 * Integration tests for the debt subdomain service against a real
 * (fake-indexeddb-backed) DayflowDB: payment calculations, partial
 * payments, duplicate prevention, early settlement and transaction
 * linking with the finance ledger.
 */

interface Harness {
  db: ReturnType<typeof freshDb>;
  finance: FinanceService;
  debts: DebtService;
}

function harness(): Harness {
  const db = freshDb();
  return { db, finance: createFinanceService(db), debts: createDebtService(db) };
}

type AccountOverrides = Partial<Parameters<typeof accountInput>[0]>;

/** A funded wallet account (opening balance recorded through the ledger). */
async function wallet(finance: FinanceService, overrides: AccountOverrides = {}): Promise<Account> {
  const acc = await finance.accounts.create(accountInput(overrides));
  await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 200_000, date: '2026-01-01' });
  return acc;
}

const LOAN_BASE = {
  type: 'loan' as const,
  direction: 'i_owe' as const,
  name: 'Laptop installments',
  principalMinor: 120_000,
  currency: 'IRR' as const,
  startDate: '2026-01-15',
  calendar: 'gregorian' as const,
  schedule: { count: 3 },
};

describe('debt creation', () => {
  it('materializes an auto-generated schedule atomically with metadata', async () => {
    const { debts } = harness();
    const { debt, installments } = await debts.create({
      ...LOAN_BASE,
      counterparty: 'TechMart',
      attachments: ['files/laptop-contract.pdf'],
      reminders: { enabled: true, beforeDays: [3, 0] },
      lateFee: { graceDays: 3, flatMinor: 2_000 },
    });
    expect(debt.status).toBe('active');
    expect(debt.attachments).toEqual(['files/laptop-contract.pdf']);
    expect(debt.reminders?.beforeDays).toEqual([3, 0]);
    expect(debt.lateFee?.graceDays).toBe(3);
    expect(installments.map((i) => i.dueDate)).toEqual(['2026-02-15', '2026-03-15', '2026-04-15']);
    expect(installments.reduce((s, i) => s + i.amountMinor, 0)).toBe(120_000);
    expect(installments.every((i) => i.paidTransactionId === null)).toBe(true);
  });

  it('rejects schedule+installments combos and currency-mismatched links', async () => {
    const { debts, finance } = harness();
    await expect(
      debts.create({
        ...LOAN_BASE,
        installments: [{ dueDate: '2026-02-01', amountMinor: 10 }],
      }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));

    const usdAcc = await finance.accounts.create(accountInput({ currency: 'USD' }));
    await expect(
      debts.create({ ...LOAN_BASE, accountId: usdAcc.id }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'CURRENCY_MISMATCH'));
  });

  it('manual installments are indexed in date order; absent plans become a lump IOU', async () => {
    const { debts } = harness();
    const manual = await debts.create({
      type: 'personal', direction: 'owed_to_me', name: 'Ali owes me',
      principalMinor: 50_000, currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      installments: [
        { dueDate: '2026-03-01', amountMinor: 20_000 },
        { dueDate: '2026-02-01', amountMinor: 30_000 },
      ],
    });
    expect(manual.installments.map((i) => i.idx)).toEqual([0, 1]);
    expect(manual.installments.map((i) => i.dueDate)).toEqual(['2026-02-01', '2026-03-01']);

    const lump = await debts.create({
      type: 'personal', direction: 'i_owe', name: 'Sara IOU',
      principalMinor: 7_500, currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
    });
    expect(lump.installments).toHaveLength(1);
    expect(lump.installments[0]).toMatchObject({ dueDate: '2026-01-01', amountMinor: 7_500 });
  });
});

describe('payments · ledger linkage & balances', () => {
  it('records a LINKED expense; the account balance moves only through the ledger', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt, installments } = await debts.create(LOAN_BASE);

    const result = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-02-10',
      note: 'first installment', clientRequestId: 'pay-1',
    });

    expect(result.transactions).toHaveLength(1);
    const [tx] = result.transactions;
    expect(tx!.kind).toBe('expense');
    expect(tx!.amountMinor).toBe(-40_000);
    expect(tx!.debtId).toBe(debt.id);
    expect(tx!.installmentId).toBe(installments[0]!.id);
    // Derived balance reflects the payment — no direct writes happened.
    expect(await accountBalance(db, acc.id)).toBe(160_000);
    // The installment is now fully covered (legacy pointer set).
    expect((await debts.installments.get(installments[0]!.id))?.paidTransactionId).toBe(tx!.id);
    const quote = await debts.quote(debt.id, '2026-02-10');
    expect(quote.outstandingMinor).toBe(80_000);
    expect(quote.paidTotalMinor).toBe(40_000);
  });

  it('owed_to_me repayments arrive as income and drain the receivable', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt } = await debts.create({
      type: 'personal', direction: 'owed_to_me', name: 'Ali loan',
      principalMinor: 100_000, currency: 'IRR', startDate: '2026-01-01', calendar: 'gregorian',
      schedule: { count: 2 },
    });
    const res = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 50_000, date: '2026-02-01',
    });
    expect(res.transactions[0]!.kind).toBe('income');
    expect(res.transactions[0]!.amountMinor).toBe(50_000);
    expect(await accountBalance(db, acc.id)).toBe(250_000);
    expect((await debts.quote(debt.id, '2026-02-01')).outstandingMinor).toBe(50_000);
  });
});

describe('payments · partial payments & allocation', () => {
  it('accumulates partial payments until the installment is covered', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt, installments } = await debts.create(LOAN_BASE);
    const first = installments[0]!;

    await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 15_000, date: '2026-02-01',
    });
    let q = await debts.quote(debt.id, '2026-02-01');
    expect(q.lines.find((l) => l.installmentId === first.id)?.paidMinor).toBe(15_000);
    expect(q.lines.find((l) => l.installmentId === first.id)?.owedMinor).toBe(25_000);
    // Partially paid → legacy pointer stays null (not "fully covered").
    expect((await debts.installments.get(first.id))?.paidTransactionId).toBeNull();

    const second = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 25_000, date: '2026-02-05',
    });
    expect((await debts.installments.get(first.id))?.paidTransactionId).toBe(second.transactions[0]!.id);
    expect(await accountBalance(db, acc.id)).toBe(160_000); // −15k −25k total
    q = await debts.quote(debt.id, '2026-02-05');
    expect(q.outstandingMinor).toBe(80_000);
  });

  it('one large payment waterfall-allocates oldest-first across installments', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt, installments } = await debts.create(LOAN_BASE);

    const res = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 50_000, date: '2026-02-10',
    });
    expect(res.allocations).toEqual([
      { installmentId: installments[0]!.id, appliedMinor: 40_000 },
      { installmentId: installments[1]!.id, appliedMinor: 10_000 },
    ]);
    expect(res.transactions).toHaveLength(2);
    expect(res.transactions.reduce((s, t) => s + Math.abs(t.amountMinor), 0)).toBe(50_000);
    expect((await debts.installments.get(installments[0]!.id))?.paidTransactionId).not.toBeNull();
    expect((await debts.installments.get(installments[1]!.id))?.paidTransactionId).toBeNull();
    expect(await accountBalance(db, acc.id)).toBe(150_000);
  });

  it('rejects overpayment and re-payment after full coverage', async () => {
    const { finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt } = await debts.create(LOAN_BASE);

    await expect(
      debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 120_001, date: '2026-02-01' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'OVERPAYMENT_REJECTED'));

    await debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 120_000, date: '2026-02-01' });
    await expect(
      debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 1, date: '2026-02-02' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'DEBT_NOT_PAYABLE')); // auto-settled
  });
});

describe('payments · duplicate prevention', () => {
  it('the same clientRequestId can never create two payment records', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt } = await debts.create(LOAN_BASE);

    const first = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-02-10',
      clientRequestId: 'retry-safe-key',
    });
    await expect(
      debts.recordPayment({
        debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-02-10',
        clientRequestId: 'retry-safe-key', // e.g. a retried network call / double tap
      }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'DUPLICATE_PAYMENT'));

    // Ledger untouched by the rejected attempt.
    expect(await accountBalance(db, acc.id)).toBe(160_000);
    const txCount = await db.table('transactions').where('debtId').equals(debt.id).count();
    expect(txCount).toBe(first.transactions.length);
    // A different key on the SAME remaining amount is a legitimate new payment.
    await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-03-10',
      clientRequestId: 'next-installment',
    });
    expect((await debts.quote(debt.id, '2026-03-10')).outstandingMinor).toBe(40_000);
  });
});

describe('payments · early settlement', () => {
  it('settleEarly pays the exact outstanding remainder and settles the debt', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt } = await debts.create(LOAN_BASE);

    await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-02-10',
    });

    const res = await debts.settleEarly({
      debtId: debt.id, accountId: acc.id, date: '2026-02-11', clientRequestId: 'payoff-1',
    });
    expect(res.fullySettled).toBe(true);
    expect(res.debt.status).toBe('settled');
    // Remaining two installments (80k) paid in one batch → two linked legs.
    expect(res.allocations.reduce((s, a) => s + a.appliedMinor, 0)).toBe(80_000);
    expect(res.transactions).toHaveLength(2);
    expect(res.transactions.every((t) => t.clientRequestId === 'payoff-1')).toBe(true);
    expect(await accountBalance(db, acc.id)).toBe(80_000); // 200k − 40k − 80k

    // Settled debts reject further payments…
    await expect(
      debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 1, date: '2026-03-01' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'DEBT_NOT_PAYABLE'));
    // …and reopening without anything left owed reports ALREADY_PAID.
    const reopened = await debts.reopen(debt.id);
    expect(reopened.status).toBe('active');
    await expect(
      debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 1, date: '2026-03-01' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'ALREADY_PAID'));
  });

  it('early payoff includes accrued late fees at the payoff date', async () => {
    const { finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt } = await debts.create({
      ...LOAN_BASE,
      schedule: { count: 1 }, // single 120k installment due 2026-02-15
      lateFee: { graceDays: 0, percentOfInstallmentBps: 500 }, // 5%
    });
    const q = await debts.quote(debt.id, '2026-03-01');
    expect(q.lines[0]!.lateFeeMinor).toBe(6_000); // 5% of 120k
    expect(q.outstandingMinor).toBe(126_000);

    const res = await debts.settleEarly({ debtId: debt.id, accountId: acc.id, date: '2026-03-01' });
    expect(res.fullySettled).toBe(true);
    expect(res.transactions[0]!.amountMinor).toBe(-126_000);
  });
});

describe('payments · late fees accumulate into the obligation', () => {
  it('a flat fee is owed on top of the installment when paid past grace', async () => {
    const { finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt, installments } = await debts.create({
      ...LOAN_BASE,
      schedule: { count: 1 },
      lateFee: { graceDays: 5, flatMinor: 2_000 },
    });

    // Within grace (due 2026-02-15, +3 days) → no fee.
    const ok = await debts.quote(debt.id, '2026-02-18');
    expect(ok.lines[0]!.lateFeeMinor).toBe(0);

    // 10 days late → quote grows by the fee; partial coverage leaves fee owed.
    const late = await debts.quote(debt.id, '2026-02-25');
    expect(late.outstandingMinor).toBe(122_000); // 120k installment + 2k fee
    const partial = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 120_000, date: '2026-02-25',
    });
    expect(partial.fullySettled).toBe(false);
    expect((await debts.quote(debt.id, '2026-02-25')).outstandingMinor).toBe(2_000);

    const finish = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 2_000, date: '2026-02-26',
    });
    expect(finish.fullySettled).toBe(true);
    expect(finish.debt.status).toBe('settled');
    // Pointer lands only once the installment is FULLY covered (base + fee),
    // i.e. on the leg that closed the fee gap.
    expect((await debts.installments.get(installments[0]!.id))?.paidTransactionId)
      .toBe(finish.transactions[0]!.id);
  });
});

describe('payments · guards & reversal', () => {
  it('archived accounts and currency mismatches block payments', async () => {
    const { finance, debts } = harness();
    const acc = await wallet(finance);
    const usdAcc = await finance.accounts.create(accountInput({ name: 'USD wallet', currency: 'USD' }));
    const { debt } = await debts.create(LOAN_BASE);

    await finance.archiveAccount(acc.id);
    await expect(
      debts.recordPayment({ debtId: debt.id, accountId: acc.id, amountMinor: 1_000, date: '2026-02-01' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'ACCOUNT_ARCHIVED'));

    await expect(
      debts.recordPayment({ debtId: debt.id, accountId: usdAcc.id, amountMinor: 1_000, date: '2026-02-01' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'CURRENCY_MISMATCH'));

    await expect(
      debts.recordPayment({ debtId: 'missing-id', accountId: usdAcc.id, amountMinor: 1, date: '2026-02-01' }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'NOT_FOUND'));
  });

  it('deleting a payment transaction restores the outstanding balance (derived state)', async () => {
    const { db, finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt, installments } = await debts.create(LOAN_BASE);

    const pay = await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 40_000, date: '2026-02-10',
    });
    expect(await accountBalance(db, acc.id)).toBe(160_000);

    await finance.deleteTransaction(pay.transactions[0]!.id);
    expect(await accountBalance(db, acc.id)).toBe(200_000); // ledger delta gone → balance restored
    expect((await debts.installments.get(installments[0]!.id))?.paidTransactionId).toBeNull();
    expect((await debts.quote(debt.id, '2026-02-10')).outstandingMinor).toBe(120_000);
    // With payment history gone, the installment becomes removable again.
    await debts.removeInstallment(installments[0]!.id);
    expect(await debts.installments.get(installments[0]!.id)).toBeUndefined();
  });

  it('installments with payment history are locked against removal', async () => {
    const { finance, debts } = harness();
    const acc = await wallet(finance);
    const { debt, installments } = await debts.create(LOAN_BASE);
    await debts.recordPayment({
      debtId: debt.id, accountId: acc.id, amountMinor: 10_000, date: '2026-02-01',
    });
    await expect(debts.removeInstallment(installments[0]!.id))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'INSTALLMENT_LOCKED'));
  });

  it('addInstallments extends the plan with continuing indexes', async () => {
    const { debts } = harness();
    const { debt, installments } = await debts.create(LOAN_BASE);
    const added = await debts.addInstallments(debt.id, [
      { dueDate: '2026-05-15', amountMinor: 5_000 },
      { dueDate: '2026-06-15', amountMinor: 5_000 },
    ]);
    expect(added.map((i) => i.idx)).toEqual([3, 4]);
    expect(installments).toHaveLength(3);
    const q = await debts.quote(debt.id, '2026-01-16');
    expect(q.scheduledTotalMinor).toBe(130_000);
  });
});