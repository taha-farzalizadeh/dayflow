import { NavigationArrow } from '../../icons';
import { Button, Input, NativeSelect } from '../../Controls';
import {FinanceChart} from '../Chart';
import {Loading} from '../../Primitives';
import {FilterSheet} from '../../Picker';
import { useState, useMemo } from 'react';
import { liveQuery } from 'dexie';
import { useApp } from '../../context';
import { useLiveData } from '../../hooks';
import { fmtDualDate, fmtPlainNumber, fmtToman, currencyLabel, fmtMoney } from '../../format';
import { currencyCodes, type CurrencyCode } from '../../../../core/domain/types';
import { sumMinor } from '../../../../core/domain/money';
import {
  budgeting,
  budgetRows,
  FinanceEnhancedService,
  collectInstallmentViews,
  currencyLedger,
  periods,
  ranges,
  parts,
  daysBetween,
  month,
  weekStart,
  addDaysKey,
  percent,
  divide,
  flows,
  sum,
  group,
  saved,
  csv,
  type Transaction as Tx,
  type Range,
} from '../../../../modules/finance';
import { categoryName, decimal, readDate, displayDate } from '../transactions/model';
import { Modal } from '../transactions/Transactions';
import { useLabels } from '../labels';
import { useWords } from './words';
import './reports.css';
type Props = {
  back: () => void;
  budget: (
    goal: boolean,
    c: CurrencyCode,
    j: boolean,
    start: string,
    account?: string,
    period?: string,
  ) => void;
  detail: (id: string) => void;
};
const blank = { account: '', card: '', type: '', category: '', tags: '' };
function useSource(c: CurrencyCode) {
  const {
    services: { db, finance },
  } = useApp();
  return useLiveData(
    () =>
      liveQuery(async () => {
        const svc = new FinanceEnhancedService(db);
        const [all, cards, categories, prefs, book, budgets, dues, debts] = await Promise.all([
          finance.accounts.getAll(),
          svc.cards.getAll(),
          finance.categories.getAll(),
          svc.preferences(),
          budgeting(db).book(),
          finance.budgets.getAll(),
          collectInstallmentViews(db),
          finance.debts.getAll(),
        ]);
        const accounts = all.filter((a) => a.currency === c);
        const rows = await currencyLedger(
          db,
          accounts.map((a) => a.id),
        );
        rows.sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt - a.occurredAt);
        return { currencies: currencyCodes.filter(k=>k==='IRR'||all.some(a=>a.currency===k)||k===c), accounts, cards, categories, prefs, book, budgets, dues, debts, rows, c };
      }),
    [db, c],
  );
}
type Data = NonNullable<ReturnType<typeof useSource>['data']>;
export function Reports(props: Props) {
  const [c, set] = useState<CurrencyCode>('IRR'),
    { data, error } = useSource(c),
    l = useLabels();
  if (!data) return <Loading failed={!!error} label={l(error ? 'failed' : 'load')}/>;
  return <Page {...props} data={data} setCurrency={set} />;
}
type Point = { label: string; value: number; items: Tx[]; other?: number };
type Sheet = { headers: string[]; rows: (string | number)[][]; amounts: number[] };
function Page({
  data,
  back,
  budget,
  detail,
  setCurrency,
}: Props & { data: Data; setCurrency: (c: CurrencyCode) => void }) {
  const { lang, fctx, todayKey, t } = useApp(),
    l = useLabels(),
    w = useWords();
  const { accounts, cards, categories, prefs, c, rows, book, dues, debts } = data;
  const [j, calendar] = useState(fctx.jalali ?? true),
    [period, setPeriod] = useState<(typeof periods)[number]>('today'),
    [filter, set] = useState(blank);
  const [custom, dates] = useState({ start: todayKey, end: todayKey }),
    [bad, invalid] = useState(false);
  const [agg, setAgg] = useState('auto'),
    [sort, order] = useState('amount');
  const [focus, inspect] = useState<Point>(),
    [count, more] = useState(40),
    [exporting, open] = useState(false),
    [sheet, choose] = useState(0),
    [print, preview] = useState(false);
  const [override, change] = useState<boolean>(),
    toman = override ?? !!prefs.toman;
  const money = (n: number) =>
    prefs.private
      ? '••••'
      : c === 'IRR' && toman
        ? fmtToman(n, fctx) + ' ' + l('toman')
        : fmtMoney(n, c, fctx);
  const num = (n: number) => fmtPlainNumber(n, fctx),
    pct = (n: number, d: number) => (d > 0 ? num(percent(n, d)) + '%' : '—');
  const date = (s: string) => fmtDualDate(s, fctx)[j ? 'jalali' : 'gregorian'];
  const span = (r: Range) => date(r.start) + ' – ' + date(r.end);
  const range = useMemo(
    () => ranges(period, todayKey, j, custom, rows.at(-1)?.date ?? todayKey),
    [period, j, custom, rows, todayKey],
  );
  const elapsed = range.end > todayKey && range.start <= todayKey ? todayKey : range.end;
  const days = daysBetween(range.start, elapsed) + 1;
  const a = parts(range.start, j),
    b = parts(elapsed, j),
    months = (b.jy - a.jy) * 12 + b.jm - a.jm + 1;
  const grain =
    agg === 'auto'
      ? days <= 31
        ? 'daily'
        : days <= 100
          ? 'weekly'
          : months <= 36
            ? 'monthly'
            : 'yearly'
      : agg;
  const model = useMemo(() => {
    const cats = new Map(categories.map((x) => [x.id, x])),
      ids = new Map(rows.map((x) => [x.id, x]));
    const original = (x: Tx) => ids.get(x.refundOfTransactionId ?? '') ?? x;
    const cat = (x: Tx) => original(x).categoryId ?? '';
    const root = (x: Tx) => cats.get(cat(x))?.parentId ?? cat(x);
    const tags = filter.tags
      .toLowerCase()
      .split(/[,،]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const base = rows.filter((x) => !filter.account || x.accountId === filter.account);
    const filtered = base.filter(
      (x) =>
        (!filter.card || (x.cardId ?? original(x).cardId) === filter.card) &&
        (!filter.category || [root(x), cat(x)].includes(filter.category)) &&
        (!filter.type || filter.type === x.kind) &&
        tags.every((s) => x.tags.some((z) => z.toLowerCase() === s)),
    );
    const within = (r: Range) => filtered.filter((x) => x.date >= r.start && x.date <= r.end);
    const current = within(range),
      prior = within(range.prior);
    const breakdown = group(current, (x) => x.accountId),
      history = group(base, (x) => x.accountId);
    const expenses = (xs: Tx[]) => xs.filter((x) => x.kind === 'expense' || x.kind === 'refund');
    const spend = expenses(current),
      old = expenses(prior);
    const budgets = budgetRows(
      {
        accounts,
        categories,
        transactions: rows,
        budgets: data.budgets.filter(
          (x) =>
            (x.currency ?? 'IRR') === c &&
            (filter.account ? !x.accountId || x.accountId === filter.account : true),
        ),
      },
      range,
      j,
    );
    return {
      breakdown,
      history,
      cats,
      original,
      cat,
      root,
      base,
      current,
      prior,
      spend,
      old,
      budgets,
      now: flows(current),
      before: flows(prior),
      byDay: group(spend, (x) => x.date),
      parents: group(spend, root),
      previous: group(old, root),
    };
  }, [data, range, filter, j]);
  const {
    cats,
    original,
    cat,
    root,
    base,
    current,
    prior,
    spend,
    old,
    now,
    before,
    byDay,
    parents,
    previous,
  } = model;
  const label = (id: string) => (cats.has(id) ? categoryName(cats.get(id)!, lang) : l('uncat'));
  const account = (id: string) => accounts.find((x) => x.id === id)?.name ?? '';
  const title = (x: Tx) => (x.feeFor ? l('fee') : x.payee || label(cat(x)));
  const cost = (xs: Tx[]) => -sum(xs) || 0;
  const restricted = !!(filter.card || filter.tags || filter.type || filter.category);
  const comparable = period !== 'allTime' && prior.length > 0;
  const changeText = (n: number, o: number, positive = true) =>
    !comparable
      ? w('noPrior')
      : n === o
        ? w('same')
        : (n > o === positive ? '↗ ' + w('better') : '↘ ' + w('worse')) +
          ' · ' +
          (o > 0 ? pct(Math.abs(n - o), o) : money(Math.abs(n - o)));
  function drill(label: string, items: Tx[]) {
    more(40);
    inspect({ label, items, value: sum(items) });
  }
  const buckets = useMemo(() => {
    const map = new Map<string, Tx[]>();
    function bucket(day: string) {
      const x = parts(day, j);
      return grain === 'daily'
        ? day
        : grain === 'weekly'
          ? weekStart(day, j)
          : grain === 'monthly'
            ? x.jy + '/' + x.jm
            : String(x.jy);
    }
    const end = period === 'allTime' ? range.end : elapsed;
    if (days <= 1200) for (let d = range.start; d <= end; d = addDaysKey(d, 1)) map.set(bucket(d), []);
    for (const x of current.slice().reverse()) {
      const key = bucket(x.date);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(x);
    }
    return Array.from(map, ([key, items]) => ({ key, items, ...flows(items) }));
  }, [current, grain, j, elapsed, range]);

  const [chart, plot] = useState('both'),
    [page, paginate] = useState(0);
  const series = useMemo<Point[]>(() => {
    let total = 0;
    return buckets.map((x) => {
      total = sumMinor([total, x.expenses]);
      return {
        label: x.key.includes('-') ? date(x.key) : x.key.replace(/\d+/g, (n) => num(+n)),
        items: x.items.filter(
          (t) =>
            ['expense', 'refund'].includes(t.kind) ||
            (chart !== 'daily' && chart !== 'cumulative' && t.kind === 'income'),
        ),
        value:
          chart === 'both'
            ? x.income
            : chart === 'flow'
              ? x.net
              : chart === 'cumulative'
                ? total
                : x.expenses,
        other: chart === 'both' ? x.expenses : undefined,
      };
    });
  }, [buckets, chart, lang, fctx.numerals]);
  function bars(points: Point[], amount = true, scale = 0) {
    const max = Math.max(1, scale, ...points.flatMap((p) => [Math.abs(p.value), Math.abs(p.other ?? 0)]));
    return (
      <div className="rp-bars">
        {points.map((p, i) => {
          const text =
            (amount ? money : num)(p.value) + (p.other !== undefined ? ' / ' + money(p.other) : '');
          return (
            <Button
              key={i}
              disabled={!p.items.length}
              title={p.label + ' · ' + text}
              onClick={() =>
                drill(
                  p.label,
                  chart === 'cumulative' && series.includes(p)
                    ? series.slice(0, series.indexOf(p) + 1).flatMap((s) => s.items)
                    : p.items,
                )
              }
            >
              <span>{p.label}</span>
              <span className="rp-track">
                {[p.value, p.other].map((v, k) =>
                  v === undefined ? null : (
                    <i
                      key={k}
                      className={k || v < 0 ? 'rp-debit' : ''}
                      style={{ width: Math.abs(percent(v, max)) + '%' }}
                    />
                  ),
                )}
              </span>
              <bdi dir="ltr">{text}</bdi>
            </Button>
          );
        })}
      </div>
    );
  }
  const categoryRows = Array.from(new Set([...parents.keys(), ...previous.keys()]), (id) => {
    const items = parents.get(id) ?? [];
    const value = cost(items),
      priorItems = previous.get(id) ?? [],
      prev = cost(priorItems),
      count = items.filter((x) => x.kind === 'expense').length;
    return {
      id,
      items,
      value,
      prev,
      count,
      label: label(id),
      growth: value - prev,
    };
  }).sort((a, b) => b.value - a.value);
  const top = categoryRows.find((x) => x.items.length);
  const daily = Array.from(byDay, ([key, items]) => ({ label: key, value: cost(items), items })).sort(
    (a, b) => b.value - a.value,
  );
  const recurring = spend.filter((x) => original(x).isRecurring || original(x).recurrenceRule);
  const recurringSet = new Set(recurring);
  const biggest = current.filter((x) => x.kind === 'expense').sort((a, b) => a.amountMinor - b.amountMinor);
  const accountsView = accounts
    .filter((x) => !filter.account || x.id === filter.account)
    .map((x) => {
      const items = model.breakdown.get(x.id) ?? [];
      const history = model.history.get(x.id) ?? [];
      const opening = sum(history.filter((y) => y.date < range.start)),
        closing = sum(history.filter((y) => y.date <= range.end));
      return { ...x, items, opening, closing, balance: sum(history), ...flows(items) };
    });
  const opening = sumMinor(accountsView.map((x) => x.opening)),
    closing = sumMinor(accountsView.map((x) => x.closing));
  const outstanding = debts
    .filter(
      (x) => x.currency === c && x.status === 'active' && (!filter.account || x.accountId === filter.account),
    )
    .map((x) => {
      const schedule = dues.filter((v) => v.debt.id === x.id);
      return {
        ...x,
        due: schedule.length
          ? sumMinor(schedule.map((v) => v.owedMinor))
          : Math.max(
              0,
              x.principalMinor -
                sumMinor(rows.filter((r) => r.debtId === x.id).map((r) => Math.abs(r.amountMinor))),
            ),
        scheduled: !!schedule.length,
      };
    });
  const owed = outstanding.filter((x) => x.direction === 'i_owe'),
    debt = sumMinor(owed.map((x) => x.due)),
    receivable = sumMinor(outstanding.filter((x) => x.direction === 'owed_to_me').map((x) => x.due));
  const tracked = accountsView.filter((x) => x.includeInNetWorth && !x.archivedAt);
  const assets = sumMinor([receivable, ...tracked.map((x) => Math.max(0, x.balance))]),
    liabilities = sumMinor([debt, ...tracked.map((x) => Math.max(0, -x.balance))]);
  const plans = model.budgets
    .map((r) => {
      const items = spend.filter(
        (x) =>
          x.date >= r.range.start &&
          x.date <= r.range.end &&
          (!r.budget.accountId || x.accountId === r.budget.accountId) &&
          (!r.budget.categoryId || [root(x), cat(x)].includes(r.budget.categoryId)),
      );
      const value = cost(items);
      return { ...r, items, value, name: r.budget.categoryId ? label(r.budget.categoryId) : l('overall') };
    })
    .filter(
      (r) =>
        !filter.category ||
        !r.budget.categoryId ||
        r.budget.categoryId === filter.category ||
        cats.get(filter.category)?.parentId === r.budget.categoryId ||
        cats.get(r.budget.categoryId)?.parentId === filter.category,
    );
  const sheets: Sheet[] = [
    {
      headers: [
        l('when'),
        l('time'),
        l('type'),
        l('title'),
        l('account'),
        l('card'),
        l('category'),
        l('description'),
        l('tags'),
        l('amount'),
      ],
      amounts: [9],
      rows:
        (exporting || print) && sheet === 0
          ? current.map((x) => [
              date(x.date),
              new Date(x.occurredAt).toLocaleTimeString(lang,{hour12:fctx.h12,numberingSystem:fctx.numerals}),
              l(x.kind),
              title(x),
              account(x.accountId),
              cards.find((y) => y.id === x.cardId)?.nickname ?? '',
              label(cat(x)),
              x.note ?? '',
              x.tags.join(', '),
              x.amountMinor,
            ])
          : [],
    },
    {
      headers: [l('period'), l('income'), w('netSpend'), l('net'), w('rate')],
      amounts: [1, 2, 3],
      rows: [[span(range), now.income, now.expenses, now.net, pct(now.net, now.income)]],
    },
    {
      headers: [l('category'), w('netSpend'), l('count'), w('share'), w('prior')],
      amounts: [1, 4],
      rows: categoryRows.map((x) => [
        x.label,
        x.value,
        x.count,
        pct(x.value, now.expenses),
        comparable ? x.prev : '—',
      ]),
    },
    {
      headers: [l('account'), l('opening'), l('income'), w('netSpend'), l('net'), w('closing')],
      amounts: [1, 2, 3, 4, 5],
      rows: accountsView.map((x) => [
        x.name,
        restricted ? '—' : x.opening,
        x.income,
        x.expenses,
        x.net,
        restricted ? '—' : x.closing,
      ]),
    },
    {
      headers: [
        l('period'),
        l('category'),
        l('account'),
        l('allocated'),
        l('spent'),
        w('variance'),
        l('used'),
      ],
      amounts: [3, 4, 5],
      rows: plans.map((r) => [
        span(r.range),
        r.name,
        account(r.budget.accountId ?? '') || l('overview'),
        r.limitMinor,
        r.value,
        r.limitMinor - r.value,
        pct(r.value, r.limitMinor),
      ]),
    },
  ];
  const names = [l('transactions'), w('summary'), l('categories'), l('accounts'), l('budgets')];
  const chosen = sheets[sheet]!,
    unit = c === 'IRR' && toman ? l('toman') : currencyLabel(c,lang);
  function download() {
    const out = chosen.rows.map((r) =>
      r.map((v, i) =>
        typeof v === 'number' && chosen.amounts.includes(i) ? { decimal: decimal(v, c, toman) } : v,
      ),
    );
    const blob = new Blob(
      [csv([chosen.headers.map((v, i) => (chosen.amounts.includes(i) ? v + ' (' + unit + ')' : v)), ...out])],
      { type: 'text/csv;charset=utf-8' },
    );
    const url = URL.createObjectURL(blob),
      link = document.createElement('a');
    link.href = url;
    link.download = 'Dayflow-' + range.start + '-' + range.end + '.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const line = (name: string, value: string, items?: Tx[]) =>
    items?.length ? (
      <Button className="rp-line" onClick={() => drill(name, items)}>
        {name}
        <bdi>{value} ›</bdi>
      </Button>
    ) : (
      <div className="rp-line">
        {name}
        <bdi>{value}</bdi>
      </div>
    );
  const section = (name: string, body: React.ReactNode) => (
    <section>
      <h2>{name}</h2>
      {body}
    </section>
  );
  const metrics = [
    ['income', l('income')],
    ['expenses', w('netSpend')],
    ['net', l('net')],
  ] as const;
  const tabs = [w('summary'), l('categories'), w('flow'), w('worth'), l('budgets'), w('patterns')];
  const periodLabel = (k: typeof period) =>
    k === 'day' || k === 'yesterday' || k === 'week' || k === 'today' || k === 'previous' || k === 'custom'
      ? l(k)
      : w(k);
  function field(k: keyof typeof blank) {
    return {
      value: filter[k],
      onChange: (e: { target: { value: string } }) => {
        paginate(0);
        set({ ...filter, ...(k === 'account' ? { card: '' } : {}), [k]: e.target.value });
      },
    };
  }
  const any = <option value="">{l('any')}</option>;
  const [index, iTab] = useState(0);
  const monthlyTrend = useMemo(
    () =>
      Array.from(
        group(current, (x) => {
          const d = parts(x.date, j);
          return d.jy + '/' + d.jm;
        }),
        ([k, items]) => ({ label: k.replace(/\d+/g, (n) => num(+n)), items, value: flows(items).net }),
      ).reverse(),
    [current, j, fctx.numerals, lang],
  );
  const subs = spend.filter((x) => cats.get(root(x))?.systemKey === 'dayflow.Subscriptions');
  const audit = plans.filter((x) => x.value > x.limitMinor);
  const trend = (points:Point[]) => {
    if(!points.length||prefs.private||!points.some(p=>p.value||p.other))return null
    const compare=chart==='both'
    return <FinanceChart points={points} mode={compare?'compare':'trend'} rtl={lang==='fa'} money={money}
      labels={compare?[l('income'),w('netSpend')]:[chart==='flow'?w('flow'):w('netSpend')]}
      inspect={i=>{
        const p=points[i]
        if(!p)return
        const rows=chart==='cumulative'?series.slice(0,series.indexOf(p)+1).flatMap(s=>s.items):p.items
        if(rows.length)drill(p.label,rows)
      }}/>
  };
  const start = Math.min(page, Math.max(0, Math.ceil(series.length / 12) - 1)) * 12;
  function frequency(key: (x: Tx) => string, name: (s: string) => string) {
    return bars(
      Array.from(group(biggest, key), ([id, items]) => ({ label: name(id), items, value: items.length }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 10),
      false,
    );
  }
  return (
    <div className="rp">
      <header>
        <div>
          <Button onClick={back}>
            <NavigationArrow /> {t('nav.finance')}
          </Button>
          <h1>{w('reports')}</h1>
        </div>
        <Button className="btn btn-primary" onClick={() => open(true)}>
          {w('export')} ↓
        </Button>
      </header>
      <div className="rp-tools">
        <NativeSelect
          aria-label={l('period')}
          value={period}
          onChange={(e) => {
            setPeriod(e.target.value as typeof period);
            invalid(false);
            paginate(0);
          }}
        >
          {periods.map((k) => (
            <option key={k} value={k}>
              {periodLabel(k)}
            </option>
          ))}
        </NativeSelect>
        
        <NativeSelect
          aria-label={l('currency')}
          value={c === 'IRR' && toman ? 'toman' : c}
          onChange={(e) => {
            change(e.target.value === 'toman');
            setCurrency(e.target.value === 'toman' ? 'IRR' : (e.target.value as CurrencyCode));
            set(blank);
          }}
        >
          <option value="toman">{l('toman')}</option>
          {data.currencies.map((k) => (
            <option key={k} value={k}>
              {k === 'IRR' ? l('IRR') : currencyLabel(k,lang)}
            </option>
          ))}
        </NativeSelect>
        
        <FilterSheet title={<> {l('filters')} · {num(Object.values(filter).filter(Boolean).length)} </>}>
          <div className="rp-tools"><label>{l('calendar')}<NativeSelect
          aria-label={l('calendar')}
          value={Number(j)}
          onChange={() => {
            calendar(!j);
            invalid(false);
          }}
        >
          <option value="0">{l('gregorian')}</option>
          <option value="1">{l('jalali')}</option>
        </NativeSelect></label>
<label>{l('account')}<NativeSelect aria-label={l('account')} {...field('account')}>
          <option value="">{l('overview')}</option>
          {accounts.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </NativeSelect></label>

            <label>
              {l('card')}
              <NativeSelect {...field('card')}>
                {any}
                {cards
                  .filter((x) => accountsView.some((a) => a.id === x.accountId))
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nickname}
                    </option>
                  ))}
              </NativeSelect>
            </label>
            <label>
              {l('category')}
              <NativeSelect {...field('category')}>
                {any}
                {categories.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.parentId ? label(x.parentId) + ' / ' : ''}
                    {label(x.id)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('type')}
              <NativeSelect {...field('type')}>
                {any}
                {(['income', 'expense', 'transfer', 'refund', 'adjustment', 'opening'] as const).map((k) => (
                  <option key={k} value={k}>
                    {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('tags')}
              <Input {...field('tags')} />
            </label>
          </div>
        </FilterSheet>
        {Object.values(filter).some(Boolean) && <Button onClick={() => set(blank)}>{l('clear')}</Button>}
      </div>
      {period === 'custom' && (
        <form
          key={String(j)}
          className="rp-tools"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            try {
              const start = readDate(String(f.get('start')), j),
                end = readDate(String(f.get('end')), j);
              if (!start || !end || start > end) throw Error();
              dates({ start, end });
              invalid(false);
            } catch {
              invalid(true);
            }
          }}
        >
          {(['start', 'end'] as const).map((k) => (
            <label key={k}>
              {l(k === 'start' ? 'startDate' : 'endDate')}
              <Input required name={k} type={j ? 'text' : 'date'} defaultValue={displayDate(custom[k], j)} />
            </label>
          ))}
          <Button>{l('filters')}</Button>
          {bad && <span role="alert">{l('badDate')}</span>}
        </form>
      )}
      <small>
        {span(range)} · {comparable ? w('prior') + ' ' + span(range.prior) : w('noPrior')}
      </small>
      <nav>
        {tabs.map((name, i) => (
          <Button key={i} aria-pressed={index === i} onClick={() => iTab(i)}>
            {name}
          </Button>
        ))}
      </nav>
      {!current.length && (
        <p>
          {l('empty')}{' '}
          <Button
            onClick={() => {
              set(blank);
              setPeriod('allTime');
            }}
          >
            {w('allTime')}
          </Button>
        </p>
      )}
      {index === 0 && (
        <>
          <div className="rp-kpi">
            {metrics.map(([k, name]) => (
              <div key={k}>
                {name}
                <strong dir="ltr">{money(now[k])}</strong>
                <small>{changeText(now[k], before[k], k !== 'expenses')}</small>
              </div>
            ))}
            <div>
              {w('rate')}
              <strong>{pct(now.net, now.income)}</strong>
              <small>
                {w('prior')} · {comparable ? pct(before.net, before.income) : '—'}
              </small>
            </div>
          </div>
          <div className="rp-grid">
            {section(
              w('both'),
              <>
                <div className="rp-tools">
                  <NativeSelect
                    aria-label={w('group')}
                    value={agg}
                    onChange={(e) => {
                      if (chart === 'daily') plot('both');
                      setAgg(e.target.value);
                      paginate(0);
                    }}
                  >
                    {(['auto', 'daily', 'weekly', 'monthly', 'yearly'] as const).map((k) => (
                      <option key={k} value={k}>
                        {k === 'auto' ? w(k) + ' · ' + l(grain as 'daily') : l(k)}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    aria-label={w('reports')}
                    value={chart}
                    onChange={(e) => {
                      plot(e.target.value);
                      if (e.target.value === 'daily') setAgg('daily');
                      paginate(0);
                    }}
                  >
                    {['both', 'flow', 'daily', 'cumulative'].map((k) => (
                      <option key={k} value={k}>
                        {k === 'daily' ? l('chart') : w(k as 'both')}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
                {chart === 'both' && (
                  <p className="rp-key">
                    <span>● {l('income')}</span> <span>● {w('netSpend')}</span>
                  </p>
                )}
                {trend(series.slice(start, start + 12))}
                {bars(series.slice(start, start + 12))}
                {series.length > 12 && (
                  <div className="rp-tools">
                    <Button
                      aria-label={l('previous')}
                      disabled={!start}
                      onClick={() => paginate(start / 12 - 1)}
                    >
                      <NavigationArrow />
                    </Button>
                    {num(start + 1)}–{num(Math.min(series.length, start + 12))} / {num(series.length)}
                    <Button
                      aria-label={l('nextPage')}
                      disabled={start + 12 >= series.length}
                      onClick={() => paginate(start / 12 + 1)}
                    >
                      <NavigationArrow next />
                    </Button>
                  </div>
                )}
                <small>{w('refundNote')}</small>
              </>,
            )}
            <div>
              {section(
                w('insights'),
                <>
                  {audit.slice(0, 2).map((x) => (
                    <div key={x.budget.id + x.range.start}>
                      {line(x.name + ' · ' + l('overspent'), money(x.value - x.limitMinor), x.items)}
                    </div>
                  ))}
                  {line(w('dailyAvg'), money(divide(now.expenses, days)))}
                  {line(w('monthlyAvg'), money(divide(now.expenses, months)))}
                  {top &&
                    top.value > 0 &&
                    line(w('top') + ' · ' + top.label, pct(top.value, now.expenses), top.items)}
                  {biggest[0] && line(title(biggest[0]), money(-biggest[0].amountMinor), [biggest[0]])}
                  {recurring.length > 0 &&
                    line(l('recurring'), pct(cost(recurring), now.expenses), recurring)}
                  <small>{w('elapsed')}</small>
                </>,
              )}
              {section(l('categories'), bars(categoryRows.slice(0, 5)))}
              {section(
                w('balanceNow'),
                <>
                  {accountsView.map((x) => (
                    <div key={x.id}>{line(x.name, money(x.balance), x.items)}</div>
                  ))}
                  {line(w('debt'), money(debt))}
                  {line(w('worth'), money(assets - liabilities))}
                  <small>{w('snapshot')}</small>
                </>,
              )}
            </div>
          </div>
          {section(
            w('sources'),
            bars(
              Array.from(
                group(
                  current.filter((t) => t.kind === 'income'),
                  title,
                ),
                ([label, items]) => ({ label, value: sum(items), items }),
              ),
            ),
          )}
        </>
      )}
      {index === 1 && (
        <>
          <NativeSelect aria-label={l('sort')} value={sort} onChange={(e) => order(e.target.value)}>
            <option value="amount">{l('amount')}</option>
            <option value="count">{l('count')}</option>
            <option value="growth">{w('growth')}</option>
          </NativeSelect>
          {[...categoryRows]
            .sort((x, y) =>
              sort === 'count' ? y.count - x.count : sort === 'growth' ? y.growth - x.growth : 0,
            )
            .map((x) => (
              <section key={x.id}>
                <h2>{x.label}</h2>
                {bars([x], true, top?.value)}
                <div className="rp-grid">
                  <div>
                    {line(w('share'), pct(x.value, now.expenses))}
                    {line(l('count'), num(x.count))}
                    {line(w('average'), x.count ? money(divide(x.value, x.count)) : '—')}
                  </div>
                  <div>
                    {line(w('prior'), comparable ? money(x.prev) : '—')}
                    {line(
                      w('change'),
                      comparable ? money(x.growth) + ' · ' + changeText(x.value, x.prev, false) : '—',
                    )}
                    {plans
                      .filter((r) => r.budget.categoryId === x.id)
                      .map((r) => (
                        <div key={r.budget.id + r.range.start}>
                          {line(l('budgetByCategory') + ' · ' + span(r.range), pct(r.value, r.limitMinor))}
                        </div>
                      ))}
                  </div>
                </div>
                {bars(
                  Array.from(
                    group(
                      x.items.filter((t) => cat(t) !== x.id),
                      cat,
                    ),
                    ([id, items]) => ({ label: label(id), items, value: cost(items) }),
                  ),
                )}
              </section>
            ))}
        </>
      )}
      {index === 2 && (
        <div className="rp-grid">
          {section(
            w('flow'),
            <>
              {restricted ? <p>{w('scope')}</p> : line(l('opening'), money(opening))}
              {(
                [
                  ['income', current.filter((x) => x.kind === 'income')],
                  ['external', current.filter((x) => x.kind === 'expense' && !x.feeFor)],
                  ['fee', current.filter((x) => x.feeFor)],
                  ['refund', current.filter((x) => x.kind === 'refund')],
                  ['inbound', current.filter((x) => x.kind === 'transfer' && x.amountMinor > 0)],
                  ['outbound', current.filter((x) => x.kind === 'transfer' && x.amountMinor < 0)],
                  ['adjustment', current.filter((x) => x.kind === 'adjustment')],
                  ['openingDelta', current.filter((x) => x.kind === 'opening')],
                ] as const
              ).map(([k, xs]) => (
                <div key={k}>
                  {line(
                    k === 'income' || k === 'fee' || k === 'refund' || k === 'adjustment' ? l(k) : w(k),
                    money(sum(xs)),
                    xs,
                  )}
                </div>
              ))}
              {line(w('netSpend'), money(now.expenses), spend)}
              {line(l('net'), money(now.net))}
              {line(restricted ? w('subtotal') : w('closing'), money(restricted ? sum(current) : closing))}
            </>,
          )}
          {section(
            w('monthlyFlow'),
            <>
              {trend(monthlyTrend.slice(-24))}
              {bars(monthlyTrend)}
            </>,
          )}
          {accountsView.map((x) => (
            <section key={x.id}>
              <h2>{x.name}</h2>
              {!restricted && line(l('opening'), money(x.opening))}
              {line(l('income'), money(x.income))}
              {line(w('netSpend'), money(x.expenses))}
              {line(l('transfer'), money(sum(x.items.filter((t) => t.kind === 'transfer'))))}
              {line(l('net'), money(x.net), x.items)}
              {!restricted && line(w('closing'), money(x.closing))}
            </section>
          ))}
        </div>
      )}
      {index === 3 && (
        <>
          <p>{w('snapshot')}</p>
          <div className="rp-grid">
            {section(
              w('worth'),
              <>
                {line(w('assets'), money(assets))}
                {line(w('receivable'), money(receivable))}
                {line(w('liabilities'), money(liabilities))}
                {line(w('debt'), money(debt))}
                {line(w('inst'), money(sumMinor(owed.filter((x) => x.scheduled).map((x) => x.due))))}
                {line(w('worth'), money(assets - liabilities))}
              </>,
            )}
            {section(
              w('balanceNow'),
              accountsView.map((x) => <div key={x.id}>{line(x.name, money(x.balance), x.items)}</div>),
            )}
          </div>
          {section(
            w('ledger'),
            <>
              {restricted
                ? w('scope')
                : bars(
                    buckets
                      .reduce<Point[]>((out, x) => {
                        out.push({
                          label: x.key,
                          items: x.items,
                          value: (out.at(-1)?.value ?? opening) + sum(x.items),
                        });
                        return out;
                      }, [])
                      .slice(-24),
                  )}
              <small>{w('limited')}</small>
            </>,
          )}
        </>
      )}
      {index === 4 && (
        <>
          <p>{w('partial')}</p>
          {!plans.length && (
            <Button onClick={() => budget(false, c, j, range.start, filter.account)}>{l('addBudget')}</Button>
          )}
          <div className="rp-grid">
            {plans.map((r) => (
              <section key={r.budget.id + r.range.start}>
                <h2>
                  {r.name} ·{' '}
                  {r.value > r.limitMinor
                    ? l('overspent')
                    : r.value === r.limitMinor
                      ? l('reached')
                      : w('under')}
                </h2>
                <small>
                  {span(r.range)} · {account(r.budget.accountId ?? '') || l('overview')}
                </small>
                {line(l('allocated'), money(r.limitMinor))}
                {line(l('spent'), money(r.value), r.items)}
                {line(w('variance'), money(r.limitMinor - r.value))}
                <Button
                  onClick={() =>
                    budget(
                      false,
                      c,
                      j,
                      r.range.start,
                      r.budget.accountId,
                      (r.budget.cadence ?? 'monthly') === 'monthly'
                        ? 'monthly'
                        : [r.budget.cadence, r.range.start, r.range.end].join('/'),
                    )
                  }
                >
                  {l('budgets')} · {pct(r.value, r.limitMinor)} ›
                </Button>
              </section>
            ))}
          </div>
          {section(
            l('goals'),
            <>
              {book.goals
                .filter(
                  (g) =>
                    !g.archived && g.currency === c && (!filter.account || filter.account === g.accountId),
                )
                .map((g) => (
                  <div key={g.id}>{line(g.name, money(saved(g)) + ' · ' + pct(saved(g), g.target))}</div>
                ))}
              <Button onClick={() => budget(true, c, j, range.start)}>{l('goals')} ›</Button>
            </>,
          )}
        </>
      )}
      {index === 5 && (
        <div className="rp-grid">
          {section(
            w('weekday'),
            bars(
              Array.from(
                group(spend, (x) => String(new Date(x.date).getUTCDay())),
                ([k, items]) => ({
                  label: new Intl.DateTimeFormat(lang, { weekday: 'long', timeZone: 'UTC' }).format(
                    new Date(items[0]!.date),
                  ),
                  items,
                  value: cost(items),
                }),
              ),
            ),
          )}
          {section(
            w('monthday'),
            bars(
              Array.from(
                group(spend, (x) => String(parts(x.date, j).jd)),
                ([k, items]) => ({ label: num(+k), items, value: cost(items) }),
              ).reverse(),
            ),
          )}
          {section(w('frequentCat'), frequency(root, label))}
          {section(
            w('frequent'),
            frequency((x) => x.accountId, account),
          )}
          {section(
            w('largest'),
            <>
              {daily[0] &&
                line(w('peak') + ' · ' + date(daily[0].label), money(daily[0].value), daily[0].items)}
              {bars(biggest.slice(0, 8).map((x) => ({ label: title(x), items: [x], value: -x.amountMinor })))}
            </>,
          )}
          {section(
            l('recurring'),
            <>
              {line(l('recurring'), money(cost(recurring)), recurring)}
              {line(
                w('once'),
                money(now.expenses - cost(recurring)),
                spend.filter((x) => !recurringSet.has(x)),
              )}
              {subs.length > 0 && line(w('subscriptions'), money(cost(subs)), subs)}
              <small>{w('fixedInfo')}</small>
            </>,
          )}
        </div>
      )}
      {focus && (
        <Modal panel close={() => inspect(undefined)} title={focus.label}>
          <div className="rp">
            {focus.items.slice(0, count).map((x) => (
              <Button className="rp-line" key={x.id} onClick={() => detail(x.id)}>
                {date(x.date)} · {title(x)}
                <bdi>{money(x.amountMinor)}</bdi>
              </Button>
            ))}
            {count < focus.items.length && <Button onClick={() => more(count + 40)}>{l('nextPage')}</Button>}
          </div>
        </Modal>
      )}
      {exporting && (
        <Modal title={w('export')} close={() => open(false)}>
          <div className="rp">
            <p>{w('warning')}</p>
            <NativeSelect aria-label={w('export')} value={sheet} onChange={(e) => choose(+e.target.value)}>
              {names.map((x, i) => (
                <option value={i} key={i}>
                  {x}
                </option>
              ))}
            </NativeSelect>
            <Button onClick={download}>{w('csv')}</Button>
            <Button
              onClick={() => {
                open(false);
                preview(true);
              }}
            >
              {w('preview')}
            </Button>
          </div>
        </Modal>
      )}
      {print && (
        <div className="rp-print">
          <Button onClick={() => preview(false)}>{l('close')}</Button>
          <Button onClick={() => window.print()}>{w('print')}</Button>
          <h2>
            {names[sheet]} · {unit}
          </h2>
          <p>{span(range)}</p>
          <table>
            <thead>
              <tr>
                {chosen.headers.map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {chosen.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((v, k) => (
                    <td key={k}>
                      {typeof v === 'number' && chosen.amounts.includes(k) ? decimal(v, c, toman) : v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
