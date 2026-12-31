import type { DayflowDB } from '../../../core/db/database';
import type { CurrencyCode } from '../../../core/domain/types';
import { sumMinor } from '../../../core/domain/money';
import { isLive } from '../../../core/sync/meta';
import type { Budget, Account, Category, Transaction } from '../domain/schemas';
import { month, periodBounds } from '../domain/periods';
import { addDaysKey } from '../domain/debt-rules';
import { deriveBudgetProgress } from '../domain/rules';
export interface Range {
  start: string;
  end: string;
}
export interface BudgetData {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
}
export async function readBudgetData(db: DayflowDB): Promise<BudgetData> {
  const [accounts, categories, transactions, budgets] = await Promise.all([
    db.table<Account, string>('accounts').filter(isLive).toArray(),
    db.table<Category, string>('categories').filter(isLive).toArray(),
    db.table<Transaction, string>('transactions').filter(isLive).toArray(),
    db.table<Budget, string>('budgets').filter(isLive).toArray(),
  ]);
  return { accounts, categories, transactions, budgets };
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
export function periodOf(b: Pick<Budget, 'periodKey' | 'start' | 'end'>): Range {
  const p = periodBounds(b.periodKey);
  return { start: b.start ?? p.start, end: b.end ?? p.end };
}
export function nextRange(p: Range, monthly: boolean, j: boolean): Range {
  const start = addDaysKey(p.end, 1);
  return { start, end: monthly ? month(start, j).end : addDaysKey(start, daysBetween(p.start, p.end)) };
}
export function scopeKey(b: Pick<Budget, 'periodKey' | 'categoryId' | 'accountId' | 'currency' | 'cadence'>) {
  return [
    b.periodKey.split(':')[0],
    b.cadence ?? 'monthly',
    b.currency ?? 'IRR',
    b.accountId ?? '',
    b.categoryId ?? '',
  ].join('|');
}
export function spending(data: BudgetData, currency: CurrencyCode, accountId?: string) {
  const ids = new Set(
    data.accounts
      .filter((a) => a.currency === currency && (!accountId || a.id === accountId))
      .map((a) => a.id),
  );
  const parents = new Map(data.categories.map((c) => [c.id, c.parentId]));
  const originals = new Map(data.transactions.filter((t) => t.kind === 'expense').map((t) => [t.id, t]));
  const rows = data.transactions.filter(
    (t) => ids.has(t.accountId) && (t.kind === 'expense' || t.kind === 'refund'),
  );
  const category = (t: Transaction) =>
    t.refundOfTransactionId ? originals.get(t.refundOfTransactionId)?.categoryId : t.categoryId;
  return {
    ids,
    category,
    matching: (p: Range, id?: string | null) =>
      rows.filter((t) => {
        const c = category(t);
        return t.date >= p.start && t.date <= p.end && (!id || c === id || (c && parents.get(c) === id));
      }),
  };
}
export function percent(n: number, d: number) {
  return d ? Number((BigInt(n) * 10000n) / BigInt(d)) / 100 : 0;
}
export function budgetRows(data: BudgetData, range: Range, j: boolean) {
  const grouped = new Map<string, Budget[]>();
  for (const b of data.budgets) {
    if (b.periodKey.startsWith('jalali:') !== j) continue;
    const key = scopeKey(b),
      list = grouped.get(key) ?? [];
    list.push(b);
    grouped.set(key, list);
  }
  const results: BudgetRow[] = [];
  const scopes = new Map<string, ReturnType<typeof spending>>();
  for (const list of grouped.values()) {
    list.sort((a, b) => periodOf(a).start.localeCompare(periodOf(b).start));
    let priorEnd = '',
      unused = 0;
    for (const [i, b] of list.entries()) {
      const curr = b.currency ?? 'IRR',
        scope = curr + (b.accountId ?? '');
      if (!scopes.has(scope)) scopes.set(scope, spending(data, curr, b.accountId));
      const source = scopes.get(scope)!;
      let p = periodOf(b);
      const stop = list[i + 1] ? periodOf(list[i + 1]!).start : undefined;
      if (!b.rollover && !b.recurring && p.end < range.start) {
        unused = 0;
        priorEnd = p.end;
        continue;
      }
      while (p.start <= range.end && (!stop || p.start < stop)) {
        if (b.archivedAt) {
          unused = 0;
          break;
        }
        const carry = priorEnd && addDaysKey(priorEnd, 1) === p.start ? unused : 0;
        const limit = sumMinor([b.limitMinor, carry]);
        const items = source.matching(p, b.categoryId);
        const progress = deriveBudgetProgress(limit, items);
        const percentageUsed = percent(progress.spentMinor, limit);
        if (p.end >= range.start)
          results.push({
            ...progress,
            percentageUsed,
            carry,
            items,
            budget: b,
            range: p,
            currency: curr,
            categoryName: data.categories.find((c) => c.id === b.categoryId)?.name ?? null,
          });
        priorEnd = p.end;
        unused = b.rollover ? Math.max(0, progress.remainingMinor) : 0;
        if (!b.recurring) break;
        p = nextRange(p, (b.cadence ?? 'monthly') === 'monthly', j);
      }
    }
  }
  return results;
}
export interface BudgetRow extends ReturnType<typeof deriveBudgetProgress> {
  budget: Budget;
  range: Range;
  currency: CurrencyCode;
  carry: number;
  items: Transaction[];
  categoryName: string | null;
}
