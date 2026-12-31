import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../core/domain/errors';
import { uuidv7 } from '../../core/domain/ids';
import { freshData, seedAccount, TODAY } from '../../test/factories';
import { accountBalance } from './queries/balances';

describe('ledger integrity', () => {
  it('balance is derived from signed deltas incl. opening; tombstones excluded', async () => {
    const { db, finance } = freshData();
    const acc = await seedAccount(finance);
    await finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 100_000, date: TODAY });
    await finance.recordEntry({ accountId: acc.id, kind: 'income', amountMinor: 50_000, date: TODAY });
    const expense = await finance.recordEntry({ accountId: acc.id, kind: 'expense', amountMinor: 30_000, date: TODAY });
    expect(await accountBalance(db, acc.id)).toBe(120_000);
    await finance.deleteTransaction(expense.id);
    expect(await accountBalance(db, acc.id)).toBe(150_000); // tombstone excluded
    // The row still exists physically (undo/backup fidelity):
    expect(await db.table('transactions').count()).toBe(3);
  });

  it('transfer writes two balanced legs atomically', async () => {
    const { db, finance } = freshData();
    const a = await seedAccount(finance, { name: 'A' });
    const b = await seedAccount(finance, { name: 'B' });
    await finance.recordEntry({ accountId: a.id, kind: 'opening', amountMinor: 100_000, date: TODAY });
    const { legs } = await finance.transfer({ fromAccountId: a.id, toAccountId: b.id, amountMinor: 40_000, date: TODAY });
    expect(legs[0].amountMinor + legs[1].amountMinor).toBe(0);
    expect(await accountBalance(db, a.id)).toBe(60_000);
    expect(await accountBalance(db, b.id)).toBe(40_000);
  });

  it('ROLLBACK: failure on the second leg leaves ZERO rows (forced mid-transaction crash)', async () => {
    const { db, finance } = freshData();
    const a = await seedAccount(finance, { name: 'A' });
    const b = await seedAccount(finance, { name: 'B' });
    // Sabotage: abort exactly when the incoming (positive) leg is created.
    const sabotage = (_pk: unknown, obj: { kind?: string; amountMinor?: number }) => {
      if (obj.kind === 'transfer' && (obj.amountMinor ?? 0) > 0) throw new Error('simulated crash');
    };
    db.table('transactions').hook('creating', sabotage);
    await expect(
      finance.transfer({ fromAccountId: a.id, toAccountId: b.id, amountMinor: 10_000, date: TODAY }),
    ).rejects.toThrow('simulated crash');
    db.table('transactions').hook('creating').unsubscribe(sabotage);
    expect(await db.table('transactions').count()).toBe(0); // first leg rolled back
  });

  it('rejects invalid transfers before any write', async () => {
    const { db, finance } = freshData();
    const irr = await seedAccount(finance, { currency: 'IRR' });
    const usd = await seedAccount(finance, { currency: 'USD' });
    await expect(finance.transfer({ fromAccountId: irr.id, toAccountId: usd.id, amountMinor: 1, date: TODAY }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'CURRENCY_MISMATCH'));
    await expect(finance.transfer({ fromAccountId: irr.id, toAccountId: irr.id, amountMinor: 1, date: TODAY }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'SAME_ACCOUNT_TRANSFER'));
    await expect(finance.transfer({ fromAccountId: irr.id, toAccountId: uuidv7(), amountMinor: 1, date: TODAY }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'NOT_FOUND'));
    expect(await db.table('transactions').count()).toBe(0);
  });

  it('repository rejects schema-invalid and sign-inconsistent rows', async () => {
    const { db, finance } = freshData();
    const acc = await seedAccount(finance);
    await expect(finance.recordEntry({ accountId: acc.id, kind: 'expense', amountMinor: 1.5, date: TODAY }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'UNSAFE_MONEY'));
    // Direct repo write bypassing the service still cannot corrupt signs:
    await expect(finance.transactions.create({
      accountId: acc.id, kind: 'expense', amountMinor: 500, // positive expense!
      date: TODAY, occurredAt: Date.now(), tags: [],
    })).rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));
    expect(await db.table('transactions').count()).toBe(0);
  });
});
