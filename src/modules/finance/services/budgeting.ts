import type { DayflowDB } from '../../../core/db/database';
import type { CurrencyCode } from '../../../core/domain/types';
import { rwTransaction } from '../../../core/db/transaction';
import type { NewEntity } from '../../../core/db/repository';
import { uuidv7 } from '../../../core/domain/ids';
import { assertSafeMinor, sumMinor } from '../../../core/domain/money';
import type { Budget } from '../domain/schemas';
import { createFinanceService } from './finance.service';
import { month } from '../domain/periods';
import { budgetRows, periodOf, scopeKey, type BudgetRow, type BudgetData } from '../queries/budgeting';
import { deriveBalance } from '../domain/rules';
export type Limit = NewEntity<Budget>;
export interface Contribution {
  id: string;
  amount: number;
  date: string;
  note: string;
}
export interface Goal {
  id: string;
  name: string;
  description: string;
  target: number;
  currency: CurrencyCode;
  deadline: string;
  icon: string;
  color: string;
  priority: number;
  accountId?: string;
  history: Contribution[];
  archived: boolean;
  created: string;
}
export interface Plan {
  income: number;
  fixed: number;
  variable: number;
  savings: number;
}
export const alertKeys = ['approaching', 'reached', 'overspent', 'reset', 'contribute', 'deadline'] as const;
export type AlertKind = (typeof alertKeys)[number];
export interface Options {
  thresholds: number[];
  enabled: AlertKind[];
  lead: number;
  interval: number;
}
export interface Book {
  goals: Goal[];
  plans: Record<string, Plan>;
  options: Options;
}
export function saved(goal: Goal) {
  return sumMinor(goal.history.map((x) => x.amount));
}
export function available(
  data: Pick<BudgetData, 'accounts' | 'transactions'>,
  goals: Goal[],
  currency: CurrencyCode,
  accountId?: string,
) {
  const accounts = data.accounts.filter((a) => a.currency === currency && !a.archivedAt);
  const ids = new Set(accounts.map((a) => a.id));
  const active = goals.filter((g) => !g.archived && g.currency === currency);
  const free = (id?: string) =>
    sumMinor([
      deriveBalance(data.transactions.filter((t) => ids.has(t.accountId) && (!id || t.accountId === id))),
      ...active.filter((g) => !id || g.accountId === id).map((g) => -saved(g)),
    ]);
  return Math.min(free(), accountId ? free(accountId) : Number.MAX_SAFE_INTEGER);
}
export function statusFor(row: BudgetRow, opt: Options) {
  const p = row.percentageUsed;
  if (row.remainingMinor < 0) return 'overspent';
  if (p >= opt.thresholds[2]!) return 'reached';
  if (p >= opt.thresholds[1]!) return 'critical';
  return p >= opt.thresholds[0]! ? 'approaching' : 'healthy';
}
export function budgeting(db: DayflowDB) {
  const finance = createFinanceService(db);
  const table = db.table<{ key: string; value: Book }, string>('settings'),
    key = 'finance.budgetBook';
  async function book(): Promise<Book> {
    return (
      (await table.get(key))?.value ?? {
        goals: [],
        plans: {},
        options: { thresholds: [75, 90, 100], enabled: [...alertKeys], lead: 3, interval: 30 },
      }
    );
  }
  function update(fn: (b: Book) => Promise<void> | void) {
    return rwTransaction(db, ['settings', 'accounts', 'transactions'], async () => {
      const b = await book();
      await fn(b);
      await table.put({ key, value: b });
    });
  }
  async function write(input: Limit, old?: BudgetRow) {
    const range = periodOf(input);
    if (range.end < range.start || input.limitMinor <= 0) throw Error('invalid');
    const all = await finance.budgets.getAll();
    if (input.accountId) {
      const a = await finance.accounts.get(input.accountId);
      if (!a || a.currency !== (input.currency ?? 'IRR')) throw Error('invalid');
    }
    if (input.categoryId && (await finance.categories.get(input.categoryId))?.kind !== 'expense')
      throw Error('invalid');
    const j = input.periodKey.startsWith('jalali:');
    const duplicate = all.find((b) => scopeKey(b) === scopeKey(input) && periodOf(b).start === range.start);
    if (old) {
      const current = all.find((b) => b.id === old.budget.id);
      if (
        !current ||
        current.rev !== old.budget.rev ||
        scopeKey(current) !== scopeKey(input) ||
        range.start !== old.range.start ||
        range.end !== old.range.end ||
        (duplicate && duplicate.id !== current.id)
      )
        throw Error('changed');
      if (periodOf(current).start === old.range.start) return finance.budgets.update(current.id, input);
    } else {
      if (duplicate && !duplicate.archivedAt) throw Error('duplicateLimit');
      if (
        budgetRows({ accounts: [], transactions: [], categories: [], budgets: all }, range, j).some(
          (row) => scopeKey(row.budget) === scopeKey(input),
        )
      )
        throw Error('duplicateLimit');
      if (duplicate) return finance.budgets.update(duplicate.id, { ...input, archivedAt: null });
    }
    return finance.budgets.create(input);
  }
  function instance(row: BudgetRow): Limit {
    const b = row.budget;
    return {
      periodKey: month(row.range.start, b.periodKey.startsWith('jalali:')).key,
      ...row.range,
      categoryId: b.categoryId,
      limitMinor: b.limitMinor,
      recurring: b.recurring,
      rollover: b.rollover,
      accountId: b.accountId,
      currency: b.currency ?? 'IRR',
      cadence: b.cadence ?? 'monthly',
    };
  }
  const atomic = (fn: () => Promise<unknown>) =>
    rwTransaction(db, ['budgets', 'accounts', 'categories'], async () => {
      await fn();
    });
  async function putGoal(b: Book, g: Goal, prior?: Goal) {
    if (!g.name || !g.deadline || g.target <= 0) throw Error('invalid');
    assertSafeMinor(g.target);
    let balance = 0;
    for (const h of [...g.history].sort((a, b) => a.date.localeCompare(b.date))) {
      balance = sumMinor([balance, h.amount]);
      if (balance < 0) throw Error('overdrawn');
    }
    const other = b.goals.filter((x) => x.id !== g.id);
    if (
      !g.archived &&
      (!prior || prior.archived || saved(prior) < balance || prior.accountId !== g.accountId)
    ) {
      const accounts = await finance.accounts.getAll(),
        transactions = await finance.transactions.getAll();
      if (
        g.accountId &&
        !accounts.some((a) => a.id === g.accountId && !a.archivedAt && a.currency === g.currency)
      )
        throw Error('insufficient');
      if (balance > 0 && balance > available({ accounts, transactions }, other, g.currency, g.accountId))
        throw Error('insufficient');
    }
    b.goals = [...other, g];
  }
  return {
    book,
    instance,
    save: (input: Limit, row?: BudgetRow) => atomic(() => write(input, row)),
    archive: (row: BudgetRow) => atomic(() => write({ ...instance(row), archivedAt: Date.now() }, row)),
    copy: (items: Limit[]) =>
      atomic(async () => {
        for (const item of items) await write(item);
      }),
    move: (a: BudgetRow, b: BudgetRow, n: number) =>
      atomic(async () => {
        assertSafeMinor(n);
        if (
          n <= 0 ||
          n >= a.budget.limitMinor ||
          a.budget.id === b.budget.id ||
          a.currency !== b.currency ||
          a.budget.accountId !== b.budget.accountId ||
          !a.budget.categoryId ||
          !b.budget.categoryId ||
          a.range.start !== b.range.start ||
          a.range.end !== b.range.end
        )
          throw Error('invalid');
        await write({ ...instance(a), limitMinor: a.budget.limitMinor - n }, a);
        await write({ ...instance(b), limitMinor: sumMinor([b.budget.limitMinor, n]) }, b);
      }),
    plan: (id: string, p: Plan) =>
      update((b) => {
        if (Object.values(p).some((n) => n < 0 || !Number.isSafeInteger(n))) throw Error('invalid');
        b.plans[id] = p;
      }),
    options: (o: Options) =>
      update((b) => {
        const [a, c, d] = o.thresholds;
        if (!(a! > 0 && a! < c! && c! < d! && d! <= 100 && o.lead >= 0 && o.interval >= 1))
          throw Error('badThreshold');
        b.options = o;
      }),
    goal: (input: Omit<Goal, 'id' | 'history' | 'archived'>, initial: number, id?: string) =>
      update(async (b) => {
        const prior = b.goals.find((g) => g.id === id);
        if (id && (!prior || prior.currency !== input.currency)) throw Error('changed');
        if (initial < 0) throw Error('invalid');
        const history =
          prior?.history ??
          (initial ? [{ id: uuidv7(), amount: initial, date: input.created, note: '' }] : []);
        await putGoal(b, { ...input, id: id ?? uuidv7(), history, archived: false }, prior);
      }),
    archiveGoal: (id: string) =>
      update(async (b) => {
        const g = b.goals.find((g) => g.id === id)!;
        await putGoal(b, { ...g, archived: !g.archived }, g);
      }),
    contribute: (goal: string, item: Omit<Contribution, 'id'> | null, id?: string) =>
      update(async (b) => {
        const g = b.goals.find((x) => x.id === goal);
        if (!g || g.archived || (id && !g.history.some((x) => x.id === id))) throw Error('changed');
        if (item && (!item.amount || !item.date || item.date > new Date().toISOString().slice(0, 10)))
          throw Error('invalid');
        const history = g.history.flatMap((x) => (x.id !== id ? [x] : item ? [{ ...item, id: x.id }] : []));
        if (item && !id) history.push({ ...item, id: uuidv7() });
        await putGoal(b, { ...g, history }, g);
      }),
  };
}
