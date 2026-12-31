import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../core/domain/errors';
import { freshData, seedAccount, TODAY } from '../../test/factories';
import { accountBalance, netWorth } from './queries/balances';

describe('deletion & archival policies', () => {
  it('deleting a transfer tombstones BOTH legs; editing a leg amount is forbidden', async () => {
    const { db, finance } = freshData();
    const a = await seedAccount(finance, { name: 'A' });
    const b = await seedAccount(finance, { name: 'B' });
    const { legs } = await finance.transfer({ fromAccountId: a.id, toAccountId: b.id, amountMinor: 5_000, date: TODAY });
    await expect(finance.updateTransaction(legs[0].id, { amountMinor: 9_999 }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'TRANSFER_EDIT_FORBIDDEN'));
    await finance.deleteTransaction(legs[0].id);
    expect(await accountBalance(db, a.id)).toBe(0);
    expect(await accountBalance(db, b.id)).toBe(0);
  });

  it('accounts with ledger history cannot be deleted; archival blocks new entries', async () => {
    const { finance } = freshData();
    const acc = await seedAccount(finance);
    await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 1_000, date: TODAY });
    await expect(finance.deleteAccount(acc.id))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'ACCOUNT_HAS_TRANSACTIONS'));
    await finance.archiveAccount(acc.id);
    await expect(finance.recordEntry({ accountId: acc.id, kind: 'expense', amountMinor: 1, date: TODAY }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'ACCOUNT_ARCHIVED'));
    const empty = await seedAccount(finance, { name: 'Empty' });
    await finance.deleteAccount(empty.id); // no history → tombstone allowed
    expect(await finance.accounts.get(empty.id)).toBeUndefined();
  });

  it('installment payment is atomic, double-pay guarded, and reversible', async () => {
    const { db, finance } = freshData();
    const acc = await seedAccount(finance);
    const debt = await finance.debts.create({
      type: 'installment', direction: 'i_owe', name: 'Laptop', principalMinor: 120_000,
      currency: 'IRR', startDate: TODAY, calendar: 'gregorian', status: 'active',
    });
    const inst = await finance.installments.create({
      debtId: debt.id, idx: 0, dueDate: TODAY, amountMinor: 10_000, paidTransactionId: null,
    });
    const tx = await finance.payInstallment({ installmentId: inst.id, accountId: acc.id, date: TODAY });
    expect((await finance.installments.get(inst.id))?.paidTransactionId).toBe(tx.id);
    expect(await accountBalance(db, acc.id)).toBe(-10_000);
    await expect(finance.payInstallment({ installmentId: inst.id, accountId: acc.id, date: TODAY }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'ALREADY_PAID'));
    await finance.deleteTransaction(tx.id); // undo payment → installment unpaid again
    expect((await finance.installments.get(inst.id))?.paidTransactionId).toBeNull();
    expect(await accountBalance(db, acc.id)).toBe(0);
  });

  it('net worth aggregates only live, unarchived, included accounts per currency', async () => {
    const { db, finance } = freshData();
    const a = await seedAccount(finance, { name: 'A' });
    const b = await seedAccount(finance, { name: 'B' });
    const hidden = await seedAccount(finance, { name: 'Hidden', includeInNetWorth: false });
    const usd = await seedAccount(finance, { name: 'USD', currency: 'USD' });
    await finance.recordEntry({ accountId: a.id, kind: 'opening', amountMinor: 100, date: TODAY });
    await finance.recordEntry({ accountId: b.id, kind: 'opening', amountMinor: 200, date: TODAY });
    await finance.recordEntry({ accountId: hidden.id, kind: 'opening', amountMinor: 999, date: TODAY });
    await finance.recordEntry({ accountId: usd.id, kind: 'opening', amountMinor: 50, date: TODAY });
    await finance.archiveAccount(b.id);
    expect(await netWorth(db, 'IRR')).toBe(100);
    expect(await netWorth(db, 'USD')).toBe(50);
  });
});
