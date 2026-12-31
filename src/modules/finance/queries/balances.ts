import type { DayflowDB } from '../../../core/db/database';
import { sumMinor } from '../../../core/domain/money';
import type { CurrencyCode, ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import type { Account, Transaction } from '../domain/schemas';

/**
 * Balances are DERIVED, never stored (ADR-002): balance = Σ signed deltas
 * of live transactions (the opening balance is itself a transaction).
 */
export async function accountBalance(db: DayflowDB, accountId: string): Promise<number> {
  const rows = await db.table<Transaction, string>('transactions')
    .where('accountId').equals(accountId).filter(isLive).toArray();
  return sumMinor(rows.map((r) => r.amountMinor));
}

/**
 * Get balance for multiple accounts efficiently.
 */
export async function accountBalances(
  db: DayflowDB,
  accountIds: ID[]
): Promise<Map<ID, number>> {
  const balances = new Map<ID, number>();
  
  await Promise.all(
    accountIds.map(async (id) => {
      const balance = await accountBalance(db, id);
      balances.set(id, balance);
    })
  );
  
  return balances;
}

/**
 * Get available credit for a credit card account.
 */
export async function creditAvailable(db: DayflowDB, accountId: ID): Promise<number> {
  const account = await db.table<Account, string>('accounts').get(accountId);
  if (!account || account.kind !== 'credit' || !account.creditLimitMinor) {
    return 0;
  }
  
  const balance = await accountBalance(db, accountId);
  // Credit cards: available = limit + balance (balance is negative when you spend)
  return account.creditLimitMinor + balance;
}

/** Net worth per currency — v1 has no FX conversion (doc 10, deferred). */
export async function netWorth(db: DayflowDB, currency: CurrencyCode): Promise<number> {
  const accounts = (await db.table<Account, string>('accounts').toArray())
    .filter((a) => isLive(a) && a.archivedAt === null && a.includeInNetWorth && a.currency === currency);
  const balances = await Promise.all(accounts.map((a) => accountBalance(db, a.id)));
  return sumMinor(balances);
}

/**
 * Get total net worth across all currencies.
 */
export async function totalNetWorth(db: DayflowDB): Promise<Map<CurrencyCode, number>> {
  const accounts = (await db.table<Account, string>('accounts').toArray())
    .filter((a) => isLive(a) && a.archivedAt === null && a.includeInNetWorth);
  
  const byCurrency = new Map<CurrencyCode, Account[]>();
  for (const account of accounts) {
    const list = byCurrency.get(account.currency) ?? [];
    list.push(account);
    byCurrency.set(account.currency, list);
  }
  
  const netWorthMap = new Map<CurrencyCode, number>();
  
  for (const [currency, accs] of byCurrency) {
    const balances = await Promise.all(accs.map((a) => accountBalance(db, a.id)));
    netWorthMap.set(currency, sumMinor(balances));
  }
  
  return netWorthMap;
}

/**
 * Get account balance history (daily snapshots).
 */
export async function accountBalanceHistory(
  db: DayflowDB,
  accountId: ID,
  startDate: string,
  endDate: string
): Promise<Array<{ date: string; balance: number }>> {
  const transactions = await db.table<Transaction, string>('transactions')
    .where('[accountId+date]')
    .between([accountId, startDate], [accountId, endDate], true, true)
    .filter(isLive)
    .toArray();
  
  transactions.sort((a, b) => a.date.localeCompare(b.date));
  
  const history: Array<{ date: string; balance: number }> = [];
  let runningBalance = 0;
  
  // Get balance before start date
  const priorTxs = await db.table<Transaction, string>('transactions')
    .where('[accountId+date]')
    .between([accountId, '0000-00-00'], [accountId, startDate], true, false)
    .filter(isLive)
    .toArray();
  
  runningBalance = sumMinor(priorTxs.map(t => t.amountMinor));
  
  // Build daily history
  for (const tx of transactions) {
    runningBalance += tx.amountMinor;
    history.push({ date: tx.date, balance: runningBalance });
  }
  
  return history;
}
