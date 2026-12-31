import type { DayflowDB } from '../../../core/db/database';
import { sumMinor } from '../../../core/domain/money';
import { isLive } from '../../../core/sync/meta';
import type { CurrencyCode, DateKey, ID } from '../../../core/domain/types';
import type { Account, Budget, Category, Transaction } from '../domain/schemas';
import { accountBalance } from './balances';

// ─── Period helpers ───────────────────────────────────────────────────────────

import {periodBounds} from '../domain/periods';
export {periodBounds};
import {budgetRows,readBudgetData} from './budgeting';

export function currentPeriodKey(): string {
  const d = new Date();
  return `gregorian:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function prevPeriodKey(periodKey: string): string {
  const m = periodKey.match(/^gregorian:(\d{4})-(\d{2})$/);
  if (!m) throw new Error(`Unsupported periodKey: ${periodKey}`);
  const d = new Date(Number(m[1]), Number(m[2]) - 2, 1); // subtract one month
  return `gregorian:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ─── Period income / expense ──────────────────────────────────────────────────

export interface PeriodSummary {
  periodKey: string;
  incomeMinor: number;
  expenseMinor: number;    // positive magnitude
  netMinor: number;        // income − expense
  transactionCount: number;
}

export async function periodSummary(
  db: DayflowDB,
  periodKey: string,
  accountId?: ID,          // undefined = all accounts
): Promise<PeriodSummary> {
  const { start, end } = periodBounds(periodKey);

  let txs: Transaction[];
  if (accountId) {
    txs = await db.table<Transaction, ID>('transactions')
      .where('[accountId+date]').between([accountId, start], [accountId, end], true, true)
      .filter(isLive).toArray();
  } else {
    txs = await db.table<Transaction, ID>('transactions')
      .where('date').between(start, end, true, true)
      .filter(isLive).toArray();
  }

  return summarizeTransactions(txs, periodKey);
}

export function summarizeTransactions(txs: Transaction[], periodKey: string): PeriodSummary {
  let incomeMinor = 0;
  let expenseMinor = 0;

  for (const t of txs) {
    // Transfers are excluded from income/expense totals (ADR-003 invariant)
    if (t.kind === 'income' || t.kind === 'refund') incomeMinor += t.amountMinor;
    else if (t.kind === 'expense') expenseMinor += -t.amountMinor; // store as positive
  }

  return {
    periodKey,
    incomeMinor,
    expenseMinor,
    netMinor: incomeMinor - expenseMinor,
    transactionCount: txs.length,
  };
}

// ─── Category breakdown ───────────────────────────────────────────────────────

export interface CategorySpend {
  categoryId: ID | null;
  categoryName: string;
  amountMinor: number;      // positive magnitude
  transactionCount: number;
  percentage: number;       // of total period expenses
}

export async function categoryBreakdown(
  db: DayflowDB,
  periodKey: string,
  kind: 'expense' | 'income' = 'expense',
): Promise<CategorySpend[]> {
  const { start, end } = periodBounds(periodKey);

  const txs = await db.table<Transaction, ID>('transactions')
    .where('[kind+date]').between([kind, start], [kind, end], true, true)
    .filter(isLive).toArray();

  const categories = await db.table<Category, ID>('categories')
    .filter(isLive).toArray();
  const catMap = new Map(categories.map(c => [c.id, c.name]));

  const groups = new Map<ID | null, { amount: number; count: number }>();

  for (const t of txs) {
    const key = t.categoryId ?? null;
    const existing = groups.get(key) ?? { amount: 0, count: 0 };
    existing.amount += Math.abs(t.amountMinor);
    existing.count += 1;
    groups.set(key, existing);
  }

  const totalAmount = Array.from(groups.values()).reduce((s, g) => s + g.amount, 0);

  const result: CategorySpend[] = Array.from(groups.entries()).map(([catId, g]) => ({
    categoryId: catId,
    categoryName: catId ? (catMap.get(catId) ?? 'Unknown') : 'Uncategorized',
    amountMinor: g.amount,
    transactionCount: g.count,
    percentage: totalAmount > 0 ? Math.round((g.amount / totalAmount) * 100) : 0,
  }));

  return result.sort((a, b) => b.amountMinor - a.amountMinor);
}

// ─── Budget progress ──────────────────────────────────────────────────────────

export interface BudgetProgress {
  budget: Budget;
  categoryName: string | null;
  spentMinor: number;
  remainingMinor: number;
  percentageUsed: number;
  isExceeded: boolean;
  isWarning: boolean;      // > 80% used
}

export async function budgetProgress(
  db: DayflowDB,
  periodKey: string,
): Promise<BudgetProgress[]> {
  const data=await readBudgetData(db)
  return budgetRows(data,periodBounds(periodKey),periodKey.startsWith('jalali:'))
}

// ─── Account summaries ────────────────────────────────────────────────────────

export interface AccountSummary {
  account: Account;
  balanceMinor: number;
  availableMinor: number;   // = balance for non-credit; = limit+balance for credit
  transactionCount: number;
}

export async function accountSummaries(
  db: DayflowDB,
  currency?: CurrencyCode,
): Promise<AccountSummary[]> {
  let accounts = await db.table<Account, ID>('accounts')
    .filter(a => isLive(a) && a.archivedAt === null).toArray();

  if (currency) accounts = accounts.filter(a => a.currency === currency);

  return Promise.all(accounts.map(async account => {
    const balanceMinor = await accountBalance(db, account.id);
    const availableMinor = account.kind === 'credit' && account.creditLimitMinor
      ? account.creditLimitMinor + balanceMinor
      : balanceMinor;
    const transactionCount = await db.table<Transaction, ID>('transactions')
      .where('accountId').equals(account.id).filter(isLive).count();

    return { account, balanceMinor, availableMinor, transactionCount };
  }));
}

// ─── Spending trends (last N months) ─────────────────────────────────────────

export interface MonthlyTrend {
  periodKey: string;
  incomeMinor: number;
  expenseMinor: number;
  netMinor: number;
}

export async function spendingTrends(
  db: DayflowDB,
  months = 6,
): Promise<MonthlyTrend[]> {
  const results: MonthlyTrend[] = [];
  let key = currentPeriodKey();

  for (let i = 0; i < months; i++) {
    const s = await periodSummary(db, key);
    results.unshift({
      periodKey: key,
      incomeMinor: s.incomeMinor,
      expenseMinor: s.expenseMinor,
      netMinor: s.netMinor,
    });
    key = prevPeriodKey(key);
  }

  return results;
}

// ─── Month-over-month comparison ─────────────────────────────────────────────

export interface MonthComparison {
  current: PeriodSummary;
  previous: PeriodSummary;
  expenseChangePct: number;    // positive = more spending
  incomeChangePct: number;
}

export async function monthComparison(
  db: DayflowDB,
  periodKey = currentPeriodKey(),
): Promise<MonthComparison> {
  const [current, previous] = await Promise.all([
    periodSummary(db, periodKey),
    periodSummary(db, prevPeriodKey(periodKey)),
  ]);

  const pct = (curr: number, prev: number) =>
    prev === 0 ? 0 : Math.round(((curr - prev) / prev) * 100);

  return {
    current,
    previous,
    expenseChangePct: pct(current.expenseMinor, previous.expenseMinor),
    incomeChangePct:  pct(current.incomeMinor,  previous.incomeMinor),
  };
}

// ─── Cash flow ────────────────────────────────────────────────────────────────

export interface CashFlowEntry {
  date: DateKey;
  inflowMinor: number;
  outflowMinor: number;
  netMinor: number;
}

export async function cashFlow(
  db: DayflowDB,
  start: DateKey,
  end: DateKey,
): Promise<CashFlowEntry[]> {
  const txs = await db.table<Transaction, ID>('transactions')
    .where('date').between(start, end, true, true)
    .filter(isLive).toArray();

  const byDate = new Map<DateKey, { in: number; out: number }>();

  for (const t of txs) {
    if (t.kind === 'transfer') continue; // excluded from cash flow
    const entry = byDate.get(t.date) ?? { in: 0, out: 0 };
    if (t.amountMinor > 0) entry.in  += t.amountMinor;
    else                    entry.out += -t.amountMinor;
    byDate.set(t.date, entry);
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, e]) => ({
      date,
      inflowMinor:  e.in,
      outflowMinor: e.out,
      netMinor:     e.in - e.out,
    }));
}

// ─── Net worth over time ──────────────────────────────────────────────────────

export interface NetWorthSnapshot {
  periodKey: string;
  netWorthMinor: number;    // per-currency; caller picks currency
}

export async function netWorthHistory(
  db: DayflowDB,
  currency: CurrencyCode,
  months = 6,
): Promise<NetWorthSnapshot[]> {
  const accounts = await db.table<Account, ID>('accounts')
    .filter(a => isLive(a) && a.includeInNetWorth && a.currency === currency)
    .toArray();

  if (accounts.length === 0) return [];

  const snapshots: NetWorthSnapshot[] = [];
  let key = currentPeriodKey();

  for (let i = 0; i < months; i++) {
    const { end } = periodBounds(key);

    // Balance of each account as of period end date
    const balances = await Promise.all(
      accounts.map(async a => {
        const txs = await db.table<Transaction, ID>('transactions')
          .where('[accountId+date]')
          .between([a.id, '0000-00-00'], [a.id, end], true, true)
          .filter(isLive).toArray();
        return sumMinor(txs.map(t => t.amountMinor));
      }),
    );

    snapshots.unshift({ periodKey: key, netWorthMinor: sumMinor(balances) });
    key = prevPeriodKey(key);
  }

  return snapshots;
}

// ─── Top payees ───────────────────────────────────────────────────────────────

export interface PayeeSpend {
  payee: string;
  amountMinor: number;
  transactionCount: number;
}

export async function topPayees(
  db: DayflowDB,
  periodKey: string,
  limit = 10,
): Promise<PayeeSpend[]> {
  const { start, end } = periodBounds(periodKey);
  const txs = await db.table<Transaction, ID>('transactions')
    .where('[kind+date]').between(['expense', start], ['expense', end], true, true)
    .filter(t => isLive(t) && Boolean(t.payee)).toArray();

  const groups = new Map<string, { amount: number; count: number }>();
  for (const t of txs) {
    const key = t.payee!;
    const e = groups.get(key) ?? { amount: 0, count: 0 };
    e.amount += -t.amountMinor;
    e.count  += 1;
    groups.set(key, e);
  }

  return Array.from(groups.entries())
    .map(([payee, g]) => ({ payee, amountMinor: g.amount, transactionCount: g.count }))
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .slice(0, limit);
}
