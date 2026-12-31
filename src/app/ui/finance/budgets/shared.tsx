import {IconTarget} from '../../icons';
import { Button } from '../../Controls';
import {Loading} from '../../Primitives';
import { liveQuery } from 'dexie';
import { useMemo } from 'react';
import { useApp } from '../../context';
import { useLiveData } from '../../hooks';
import { currencyLabel, fmtMoney, fmtToman, fmtPlainNumber, fmtDualDate } from '../../format';
import type { CurrencyCode } from '../../../../core/domain/types';
import {
  budgetRows,
  readBudgetData,
  budgeting,
  saved,
  statusFor,
  daysBetween,
  FinanceEnhancedService,
  month,
  percent,
  type Book,
  type BudgetData,
} from '../../../../modules/finance';
import { categoryName } from '../transactions/model';
import { useLabels } from '../labels';

export function useBook() {
  const {
    services: { db },
  } = useApp();
  const api = useMemo(() => budgeting(db), [db]);
  return useLiveData(
    () =>
      liveQuery(async () => {
        const [data, book, prefs] = await Promise.all([
          readBudgetData(db),
          api.book(),
          new FinanceEnhancedService(db).preferences(),
        ]);
        return { ...data, book, prefs, api };
      }),
    [api],
  );
}
export type Snapshot = NonNullable<ReturnType<typeof useBook>['data']>;
export function useBudgetText(data: Snapshot) {
  const { fctx, lang } = useApp(),
    l = useLabels(),
    toman = !!data.prefs.toman;
  const unit = (c: CurrencyCode) => (c === 'IRR' && toman ? l('toman') : currencyLabel(c,fctx.lang));
  const money = (n: number, c: CurrencyCode) =>
    data.prefs.private
      ? '••••'
      : c === 'IRR' && toman
        ? fmtToman(n, fctx) + ' ' + l('toman')
        : fmtMoney(n, c, fctx);
  const num = (n: number) => fmtPlainNumber(n, fctx);
  const cat = (id?: string | null) => {
    const c = data.categories.find((x) => x.id === id);
    return c ? categoryName(c, lang) : l(id === null ? 'overall' : 'uncat');
  };
  const date = (s: string, j = fctx.jalali ?? true) => fmtDualDate(s, fctx)[j ? 'jalali' : 'gregorian'];
  return { l, money, num, date, lang, cat, toman, unit };
}
export function alertEntries(
  data: BudgetData & { book: Book },
  today: string,
  l: ReturnType<typeof useLabels>,
  lang: string,
) {
  const { options, goals } = data.book;
  const result = new Map<string, string>();
  for (const j of [false, true])
    for (const r of budgetRows(data, { start: today, end: today }, j)) {
      const c = data.categories.find((x) => x.id === r.budget.categoryId);
      const a = data.accounts.find((x) => x.id === r.budget.accountId);
      const name = [
        c ? categoryName(c, lang) : l('overall'),
        a?.name,
        r.currency,
        l(r.budget.cadence ?? 'monthly'),
        l(j ? 'jalali' : 'gregorian'),
      ]
        .filter(Boolean)
        .join(' · ');
      const status = statusFor(r, options);
      if (status !== 'healthy' && options.enabled.includes(status === 'critical' ? 'approaching' : status))
        result.set(
          r.budget.id,
          name + ' — ' + l(status) + ' · ' + new Intl.NumberFormat(lang).format(r.percentageUsed) + '%',
        );
      if (options.enabled.includes('reset') && daysBetween(today, r.range.end) < options.lead)
        result.set(r.budget.id + 'reset', name + ' — ' + l('reset'));
    }
  for (const g of goals) {
    if (g.archived || saved(g) >= g.target) continue;
    const recent =
      g.history
        .filter((x) => x.amount > 0)
        .map((x) => x.date)
        .sort()
        .at(-1) ?? g.created;
    if (options.enabled.includes('contribute') && daysBetween(recent, today) >= options.interval)
      result.set(g.id, g.name + ' — ' + l('addFunds'));
    const days = daysBetween(today, g.deadline);
    if (options.enabled.includes('deadline') && days <= options.lead && days >= 0)
      result.set(
        g.id + 'due',
        g.name +
          ' — ' +
          l('deadline') +
          ' · ' +
          new Intl.DateTimeFormat(lang, { timeZone: 'UTC', dateStyle: 'medium' }).format(
            new Date(g.deadline),
          ),
      );
  }
  return result;
}
export function messages(...args:Parameters<typeof alertEntries>){return [...new Set(alertEntries(...args).values())]}
export function useAlerts() {
  const { data } = useBook(),
    l = useLabels(),
    { todayKey, lang } = useApp();
  return useMemo(() => (data ? messages(data, todayKey, l, lang) : []), [data, todayKey, lang]);
}
export function Meter({ value, name }: { value: number; name: string }) {
  return <progress aria-label={name} max={100} value={Math.max(0, Math.min(100, value))} />;
}
export function BudgetPreview({
  open,
  anchor,
  jalali,
}: {
  open: () => void;
  anchor?: string;
  jalali?: boolean;
}) {
  const { data, error } = useBook(),
    { todayKey } = useApp(),
    l = useLabels();
  if (!data) return <Loading failed={!!error} label={l(error ? 'failed' : 'load')}/>;
  return <Preview data={data} anchor={anchor ?? todayKey} j={jalali} open={open} />;
}
function Preview({
  data,
  anchor,
  j,
  open,
}: {
  data: Snapshot;
  anchor: string;
  j?: boolean;
  open: () => void;
}) {
  const { l, money, num, cat } = useBudgetText(data);
  const rows = (j === undefined ? [false, true] : [j]).flatMap((k) =>
    budgetRows(data, month(anchor, k), k).filter(
      (r) =>
        (r.budget.cadence ?? 'monthly') === 'monthly' || (r.range.start <= anchor && r.range.end >= anchor),
    ),
  );
  const goals = data.book.goals.filter((g) => !g.archived);
  return (
    <section className="card budget-preview">
      <div className="fin-row">
        <div className="widget-head"><span className="widget-icon"><IconTarget size={18}/></span><h2 className="widget-title">{l('budgets')}</h2></div>
        <Button className="btn btn-ghost" onClick={open}>
          {l(rows.length ? 'budgets' : 'addBudget')} ›
        </Button>
      </div>
      {rows.slice(0, 4).map((r) => (
        <div key={r.budget.id} className="fin-line">
          <div className="fin-row">
            <strong>
              {cat(r.budget.categoryId)}
              {r.budget.accountId
                ? ' · ' + (data.accounts.find((a) => a.id === r.budget.accountId)?.name ?? '')
                : ''}
            </strong>
            <bdi>
              {money(r.remainingMinor, r.currency)} · {l('left')}
            </bdi>
          </div>
          <small>
            {l(r.budget.cadence ?? 'monthly')} ·{' '}
            {l(r.budget.periodKey.startsWith('jalali:') ? 'jalali' : 'gregorian')} ·{' '}
            {l(statusFor(r, data.book.options))} · {num(r.percentageUsed)}%
          </small>
        </div>
      ))}
      {!rows.length && <p>{l('noBudget')}</p>}
      <div className="fin-row fin-line">
        <strong>
          {l('goals')} · {num(goals.length)}
        </strong>
      </div>
      {goals.slice(0, 2).map((g) => (
        <div key={g.id} className="fin-row">
          {g.name}
          <bdi>
            {money(saved(g), g.currency)} · {num(percent(saved(g), g.target))}%
          </bdi>
        </div>
      ))}
    </section>
  );
}
