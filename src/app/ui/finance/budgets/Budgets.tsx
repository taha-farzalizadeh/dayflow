import { NavigationArrow } from '../../icons';
import {ask} from '../../Confirm';
import { Button, Input, NativeSelect } from '../../Controls';
import {Loading} from '../../Primitives';
import {FilterSheet} from '../../Picker';
import { useState, useEffect } from 'react';
import { liveQuery } from 'dexie';
import { useLiveData } from '../../hooks';
import { useApp } from '../../context';
import {currencyLabel} from '../../format';
import { currencyCodes, type CurrencyCode } from '../../../../core/domain/types';
import { sumMinor } from '../../../../core/domain/money';
import {
  FinanceEnhancedService,
  month,
  addDaysKey,
  daysBetween,
  deriveBalance,
  spending,
  ledger,
  budgetRows,
  percent,
  statusFor,
  alertKeys,
  upcomingPayments,
  scopeKey,
  type BudgetRow,
  type Range,
  type Limit,
} from '../../../../modules/finance';
import { Modal } from '../transactions/Transactions';
import { seeds } from '../transactions/model';
import { useLabels } from '../labels';
import { Amount, DateField, Form, errorText, fields } from './Forms';
import { Goals } from './Goals';
import { useBook, useBudgetText, Meter, messages, type Snapshot } from './shared';
import './budget.css';

interface Props {
 target?:{goal:boolean;source?:string;c:CurrencyCode;j:boolean;start:string;account?:string;period?:string}
  back: () => void;
  transfer: () => void;
  transaction: (id: string) => void;
}
type Dialog =
  | { type: 'limit'; row?: BudgetRow; category?: string }
  | { type: 'move' | 'entries'; row: BudgetRow }
  | { type: 'alerts' | 'plan' };
export function Budgets(props: Props) {
  const {
      services: { db },
    } = useApp(),
    l = useLabels();
  const { data, error } = useBook();
  const [seedError, fail] = useState(false);
  useEffect(() => {
    void ledger(db)
      .defaults(seeds)
      .catch(() => fail(true));
  }, [db]);
  if (seedError) return <p role="alert">{l('failed')}</p>;
  if (!data) return <Loading failed={!!error} label={l(error ? 'failed' : 'load')}/>;
  return <Page data={data} {...props} />;
}
function Page({ data, back, transfer, transaction,target }: Props & { data: Snapshot }) {
  const {
      t,
      todayKey,
      services: { db },
      fctx,
    } = useApp(),
    { api, book } = data;
  const { l, lang, date, cat, money, num, toman } = useBudgetText(data);
  const [j, calendar] = useState(target?.j??fctx.jalali??true),
    [anchor, go] = useState(target?.start??todayKey),
    [c, currency] = useState<CurrencyCode>(target?.c??'IRR'),
    [account, link] = useState(target?.account??'');
  const [tab, select] = useState<'budgets' | 'goals' | 'planning' | 'alerts'>(target?.goal?'goals':'budgets'),
    [dialog, open] = useState<Dialog>(),
    [msg, set] = useState('');
  const [cadence, frequency] = useState<'monthly' | 'weekly' | 'custom'>('monthly');
  const [period, setPeriod] = useState(target?.period??'monthly');
  const [lastDay, setLastDay] = useState(todayKey);
  useEffect(() => {
    if (lastDay !== todayKey) {
      if (anchor === lastDay) go(todayKey);
      setLastDay(todayKey);
    }
  }, [todayKey, lastDay, anchor]);
  const p = month(anchor, j),
    prev = month(addDaysKey(p.start, -1), j);
  const due = useLiveData(
    () => liveQuery(() => upcomingPayments(db, p.start, p.end, { direction: 'i_owe' })),
    [db, p.key],
  );
  const alerts = messages(data, todayKey, l, lang);
  const scoped = (range: Range) =>
    budgetRows(data, range, j).filter((r) => r.currency === c && (r.budget.accountId ?? '') === account);
  const all = scoped(p);
  const periodId = (r: BudgetRow) => [r.budget.cadence, r.range.start, r.range.end].join('/');
  const extra = new Map(
    all.filter((r) => (r.budget.cadence ?? 'monthly') !== 'monthly').map((r) => [periodId(r), r]),
  );
  const selected = extra.get(period);
  const monthly = all.filter((r) => (r.budget.cadence ?? 'monthly') === 'monthly');
  const rows = selected ? all.filter((r) => periodId(r) === period) : monthly;
  const overall = rows.find((r) => !r.budget.categoryId);
  const range = overall?.range ?? selected?.range ?? p;
  const expense = spending(data, c, account || undefined);
  const spent = (ts: typeof data.transactions) => -deriveBalance(ts) || 0;
  const amount = overall?.spentMinor ?? spent(expense.matching(range));
  const prior = expense.matching(prev);
  const categories = rows.filter((r) => r.budget.categoryId);
  const categoryList = data.categories
    .filter((x) => x.kind === 'expense' && !x.archivedAt)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  const root = (r: BudgetRow, list: BudgetRow[]) =>
    !list.some(
      (other) =>
        other.budget.categoryId === data.categories.find((x) => x.id === r.budget.categoryId)?.parentId,
    );
  const total = (list: BudgetRow[]) => sumMinor(list.filter((r) => root(r, list)).map((r) => r.limitMinor));
  const limit = overall?.limitMinor ?? total(categories);
  const left = sumMinor([limit, -amount]);
  const days = Math.max(0, daysBetween(todayKey > range.start ? todayKey : range.start, range.end) + 1);
  const daily = days ? Number(BigInt(Math.max(0, left)) / BigInt(days)) : 0;
  const planId = p.key + '/' + c;
  const plan = book.plans[planId] ?? { income: 0, fixed: 0, variable: 0, savings: 0 };
  const obligations = sumMinor((due.data ?? []).filter((d) => d.debt.currency === c).map((d) => d.owedMinor));
  const received = deriveBalance(
    data.transactions.filter(
      (t) =>
        t.kind === 'income' &&
        t.date >= p.start &&
        t.date <= p.end &&
        data.accounts.find((a) => a.id === t.accountId)?.currency === c,
    ),
  );
  const variable = sumMinor([plan.income, -plan.fixed, -plan.savings, -obligations]);
  const allocated = total(monthly.filter((r) => r.budget.categoryId));
  const missing = categoryList.filter(
    (x) =>
      !categories.some((r) => r.budget.categoryId === x.id || r.budget.categoryId === x.parentId) &&
      expense.matching(range, x.id).length,
  );
  const copy = scoped(prev)
    .filter(
      (r) =>
        (r.budget.cadence ?? 'monthly') === 'monthly' &&
        !monthly.some((x) => scopeKey(x.budget) === scopeKey(r.budget)),
    )
    .map((r) => ({ ...api.instance(r), start: p.start, end: p.end, periodKey: p.key }));
  const legacy = currencyCodes.filter(k=>k==='IRR'||data.budgets.some(b=>b.currency===k)||k===c);
  const options = book.options;
  const accounts = data.accounts.filter(
    (a) => a.currency === c && (!a.archivedAt || data.budgets.some((b) => b.accountId === a.id)),
  );
  const heading = new Intl.DateTimeFormat(lang, {
    month: 'long',
    year: 'numeric',
    calendar: j ? 'persian' : 'gregory',
    numberingSystem: fctx.numerals,
    timeZone: 'UTC',
  }).format(new Date(p.start));
  function close() {
    open(undefined);
  }
  function nav(key: string) {
    go(key);
    setPeriod('monthly');
  }
  function form(row?: BudgetRow, category?: string) {
    frequency(row?.budget.cadence ?? selected?.budget.cadence ?? 'monthly');
    open({ type: 'limit', row, category });
  }
  async function save(promise: Promise<unknown>) {
    await promise;
    close();
    set(l('saved'));
  }
  function run(action: Promise<unknown>) {
    void save(action).catch((e) => set(errorText(e, l)));
  }
  useEffect(() => {
    if (msg) {
      const timer = setTimeout(() => set(''), 3200);
      return () => clearTimeout(timer);
    }
  }, [msg]);
  const choices = (r: BudgetRow) =>
    categories.filter(
      (other) =>
        other.budget.id !== r.budget.id &&
        other.range.start === r.range.start &&
        other.range.end === r.range.end &&
        data.categories.find((x) => x.id === other.budget.categoryId)?.parentId ===
          data.categories.find((x) => x.id === r.budget.categoryId)?.parentId,
    );
  const current = dialog?.type === 'limit' ? dialog.row : undefined;
  const dateLabel = (r: Range) => date(r.start, j) + ' – ' + date(r.end, j);
  const actions = (r: BudgetRow) => (
    <div className="tx-chips">
      <Button onClick={() => form(r)}>{l('edit')}</Button>
      <Button onClick={() => open({ type: 'entries', row: r })}>{l('viewEntries')}</Button>
      {!!r.budget.categoryId && !!choices(r).length && (
        <Button onClick={() => open({ type: 'move', row: r })}>{l('move')}</Button>
      )}
      <Button
        onClick={async () => {
          if (await ask(l(r.budget.recurring ? 'archiveSeries' : 'confirm'))) run(api.archive(r));
        }}
      >
        {l('archive')}
      </Button>
    </div>
  );
  const line = (label: string, n: number) => (
    <span className="fin-row">
      <span>{label}</span>
      <strong dir="ltr" className={n < 0 ? 'out' : ''}>
        {money(n, c)}
      </strong>
    </span>
  );
  return (
    <div className="finance tx budgets">
      <header className="fin-row">
        <div>
          <Button className="bud-back" onClick={back}>
            <NavigationArrow /> {t('nav.finance')}
          </Button>
          <h1>{l('budgets')}</h1>
        </div>
        {tab !== 'goals' && (
          <Button className="btn btn-primary" onClick={() => form()}>
            + {l('addBudget')}
          </Button>
        )}
      </header>
      <nav className="tx-chips tx-tabs">
        {(['budgets', 'planning', 'goals', 'alerts'] as const).map((k) => (
          <Button
            key={k}
            aria-pressed={tab === k}
            onClick={() => {
              select(k);
              if (k === 'planning') {
                link('');
                setPeriod('monthly');
              }
            }}
          >
            {l(k)}
            {k === 'alerts' && alerts.length ? ' · ' + num(alerts.length) : ''}
          </Button>
        ))}
      </nav>
      <div className="fin-row bud-tools">
        {tab !== 'goals' && tab !== 'alerts' && (
          <div className="fin-row">
            <Button aria-label={l('prev')} onClick={() => nav(prev.start)}>
              <NavigationArrow />
            </Button>
            <strong>{heading}</strong>
            <Button aria-label={l('next')} onClick={() => nav(addDaysKey(p.end, 1))}>
              <NavigationArrow next />
            </Button>
            <Button onClick={() => nav(todayKey)}>{l('today')}</Button>
          </div>
        )}
        <FilterSheet title={<>{l('filters')} · {tab==='goals'||tab==='alerts'?l(j?'jalali':'gregorian'):c==='IRR'?l(toman?'toman':'IRR'):currencyLabel(c,lang)}{account&&tab==='budgets'?' · '+accounts.find(a=>a.id===account)?.name:''}</>}>
        <NativeSelect
          aria-label={l('calendar')}
          value={Number(j)}
          onChange={() => {
            calendar(!j);
            nav(anchor);
          }}
        >
          <option value="0">{l('gregorian')}</option>
          <option value="1">{l('jalali')}</option>
        </NativeSelect>
        <NativeSelect
          aria-label={l('unit')}
          value={Number(toman)}
          onChange={() => run(new FinanceEnhancedService(db).setPreference('toman', !toman))}
        >
          <option value="0">{l('IRR')}</option>
          <option value="1">{l('toman')}</option>
        </NativeSelect>
        {legacy.length>1 && tab !== 'goals' && tab !== 'alerts' && (
          <NativeSelect
            aria-label={l('currency')}
            value={c}
            onChange={(e) => {
              currency(e.target.value as CurrencyCode);
              link('');
              setPeriod('monthly');
            }}
          >
            {legacy.map((k) => (
              <option key={k} value={k}>
                {currencyLabel(k,lang)}
              </option>
            ))}
          </NativeSelect>
        )}
        {tab === 'budgets' && (
          <>
            <NativeSelect
              aria-label={l('account')}
              value={account}
              onChange={(e) => {
                link(e.target.value);
                setPeriod('monthly');
              }}
            >
              <option value="">{l('overview')}</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.archivedAt ? ' · ' + l('archived') : ''}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label={l('period')}
              value={selected ? period : 'monthly'}
              onChange={(e) => setPeriod(e.target.value)}
            >
              <option value="monthly">{l('monthly')}</option>
              {Array.from(extra, ([k, r]) => (
                <option key={k} value={k}>
                  {l(r.budget.cadence!)} · {dateLabel(r.range)}
                </option>
              ))}
            </NativeSelect>
          </>
        )}
        </FilterSheet>
      </div>
      {tab === 'goals' ? (
        <Goals source={target?.source} data={data} currency={c} j={j} transfer={transfer} />
      ) : tab === 'alerts' ? (
        <section className="card bud-stack">
          <div className="fin-row">
            <h2>{l('alerts')}</h2>
            <Button onClick={() => open({ type: 'alerts' })}>{l('settingsAlerts')}</Button>
          </div>
          <p>{l('inApp')}</p>
          {alerts.map((m) => (
            <div key={m} className="fin-line">
              {m}
            </div>
          ))}
          {!alerts.length && <p>{l('noAlerts')}</p>}
        </section>
      ) : tab === 'planning' ? (
        <section className="bud-cards">
          <article className="card bud-stack">
            <div className="fin-row">
              <h2>{l('planning')}</h2>
              <Button onClick={() => open({ type: 'plan' })}>{l('edit')}</Button>
            </div>
            <p>{l('planHint')}</p>
            {line(l('incomePlan'), plan.income)}
            {line(l('received'), received)}
            {line(l('fixed'), plan.fixed)}
            {line(l('variable'), plan.variable)}
            {line(l('planSavings'), plan.savings)}
            {due.data ? line(l('obligations'), obligations) : <p>{l(due.error ? 'failed' : 'load')}</p>}
            {due.data && (
              <>
                <hr />
                {line(l('availableSpend'), variable)}
                {line(l('unallocated'), variable - plan.variable)}
              </>
            )}
          </article>
          <article className="card bud-stack">
            <h2>{l('budgetByCategory')}</h2>
            {line(l('toAllocate'), plan.variable - allocated)}
            {categories.map((r) => (
              <Button key={r.budget.id} onClick={() => form(r)}>
                {line(cat(r.budget.categoryId), r.limitMinor)}
              </Button>
            ))}
            <Button
              onClick={() =>
                form(
                  undefined,
                  categoryList.find((x) => !categories.some((r) => x.id === r.budget.categoryId))?.id,
                )
              }
            >
              + {l('addBudget')}
            </Button>
          </article>
        </section>
      ) : (
        <div className="bud-grid">
          <div className="bud-stack">
            <section className="card fin-total bud-stack">
              <div className="fin-row">
                <h2>{l(overall ? 'overall' : 'allocated')}</h2>
                <span>{dateLabel(range)}</span>
              </div>
              <strong className="bud-number" dir="ltr">
                {limit ? money(limit, c) : '—'}
              </strong>
              {limit > 0 ? (
                <>
                  <Meter name={l('used')} value={percent(amount, limit)} />
                  <div className="fin-row">
                    <span>
                      {num(percent(amount, limit))}% · {l('used')}
                    </span>
                    {overall && <strong>{l(statusFor(overall, options))}</strong>}
                    {overall && !!overall.carry && (
                      <span>
                        {l('carry')} · {money(overall.carry, c)}
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p>{l('noBudget')}</p>
              )}
              <div className="bud-metrics">
                {(
                  [
                    [l('spent'), money(amount, c)],
                    [l('left'), limit ? money(left, c) : '—'],
                    [l('allowance'), days && limit ? money(daily, c) : '—'],
                    [l('days'), num(days)],
                  ] as const
                ).map(([name, val]) => (
                  <div key={name}>
                    <small>{name}</small>
                    <strong dir="ltr">{val}</strong>
                  </div>
                ))}
              </div>
              {overall && actions(overall)}
            </section>
            {!selected && (
              <div className="card fin-row">
                <small>{l('compare')}</small>
                <strong dir="ltr">
                  {prior.length ? money(spent(expense.matching(p)) - spent(prior), c) : l('insufficientData')}
                </strong>
              </div>
            )}
            <div className="fin-row">
              <h2>{l('budgetByCategory')}</h2>
              {!selected && !!copy.length && (
                <Button onClick={() => run(api.copy(copy))}>{l('copyPrevious')}</Button>
              )}
            </div>
            <div className="bud-cards">
              {categories
                .sort((a, b) => b.percentageUsed - a.percentageUsed)
                .map((r) => {
                  const category = data.categories.find((x) => x.id === r.budget.categoryId),
                    status = statusFor(r, options);
                  const before = expense.matching(prev, r.budget.categoryId);
                  return (
                    <article className="card bud-stack" key={r.budget.id}>
                      <div className="fin-row">
                        <span className="tx-icon" style={{ backgroundColor: category?.color }}>
                          {category?.icon ?? '◆'}
                        </span>
                        <h3>{cat(r.budget.categoryId)}</h3>
                        <span className={'bud-status ' + status}>{l(status)}</span>
                      </div>
                      <div className="fin-row">
                        <strong>{num(r.percentageUsed)}%</strong>
                        <small>{l('used')}</small>
                      </div>
                      <Meter name={cat(r.budget.categoryId)} value={r.percentageUsed} />
                      <small>{dateLabel(r.range)}</small>
                      {line(l('allocated'), r.limitMinor)}
                      {!!r.carry && line(l('carry'), r.carry)}
                      {line(l('spent'), r.spentMinor)}
                      {line(l('left'), r.remainingMinor)}
                      {!selected && !!before.length && line(l('compare'), r.spentMinor - spent(before))}
                      {actions(r)}
                    </article>
                  );
                })}
            </div>
            {!categories.length && (
              <Button onClick={() => form(undefined, categoryList[0]?.id)}>+ {l('budgetByCategory')}</Button>
            )}
            {!!missing.length && (
              <article className="card bud-stack">
                <h3>{l('spending')}</h3>
                {missing.map((x) => (
                  <Button key={x.id} onClick={() => form(undefined, x.id)}>
                    {line('+ ' + cat(x.id), spent(expense.matching(range, x.id)))}
                  </Button>
                ))}
              </article>
            )}
          </div>
          <div className="bud-stack">
            <section className="card bud-stack">
              <div className="fin-row">
                <h2>{l('alerts')}</h2>
                <Button onClick={() => open({ type: 'alerts' })}>{l('settingsAlerts')}</Button>
              </div>
              {alerts.slice(0, 4).map((m) => (
                <p key={m}>{m}</p>
              ))}
              {!alerts.length && <p>{l('noAlerts')}</p>}
            </section>
            <Goals data={data} j={j} currency={c} transfer={transfer} compact />
          </div>
        </div>
      )}
      {dialog?.type === 'limit' && (
        <Form
          title={l(current ? 'editBudget' : 'addBudget')}
          close={close}
          save={async (f) => {
            const { get, amount, date } = fields(f, c, toman, j);
            const start = current?.range.start ?? date('start'),
              end =
                current?.range.end ??
                (cadence === 'weekly'
                  ? addDaysKey(start, 6)
                  : cadence === 'monthly'
                    ? month(start, j).end
                    : date('end'));
            const id = current ? current.budget.accountId : get('account') || undefined;

            const input: Limit = {
              start,
              end,
              periodKey: month(start, j).key,
              limitMinor: amount('amount'),
              categoryId: current ? current.budget.categoryId : get('category') || null,
              accountId: id,
              currency: c,
              cadence,
              recurring: f.has('recurring') || f.has('rollover'),
              rollover: f.has('rollover'),
            };
            await save(api.save(input, current));
            if (id || cadence !== 'monthly') select('budgets');
            link(id ?? '');
            go(start);
            setPeriod(cadence === 'monthly' ? 'monthly' : [cadence, start, end].join('/'));
          }}
        >
          <Amount
            name="amount"
            label={l('limit')}
            currency={c}
            toman={toman}
            value={current?.budget.limitMinor}
            required
          />
          <label>
            {l('category')}
            <NativeSelect
              disabled={!!current}
              name="category"
              defaultValue={current?.budget.categoryId ?? dialog.category ?? ''}
            >
              <option value="">{l('overall')}</option>
              {categoryList.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.icon} {x.parentId ? cat(x.parentId) + ' / ' : ''}
                  {cat(x.id)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <details open={!!current || cadence !== 'monthly'}>
            <summary>{l('advanced')}</summary>
            <label>
              {l('period')}
              <NativeSelect
                disabled={!!current}
                value={cadence}
                onChange={(e) => frequency(e.target.value as typeof cadence)}
              >
                {(['monthly', 'weekly', 'custom'] as const).map((k) => (
                  <option key={k} value={k}>
                    {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            {current ? (
              <p>{dateLabel(current.range)}</p>
            ) : (
              <>
                <DateField
                  name="start"
                  label={l('startDate')}
                  j={j}
                  value={selected?.range.start ?? p.start}
                />
                {cadence === 'custom' && (
                  <DateField name="end" label={l('endDate')} j={j} value={selected?.range.end ?? p.end} />
                )}
              </>
            )}
            <label>
              {l('account')}
              <NativeSelect disabled={!!current} name="account" defaultValue={account}>
                <option value="">{l('overview')}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.archivedAt ? ' · ' + l('archived') : ''}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              <Input type="checkbox" name="recurring" defaultChecked={current?.budget.recurring} />
              {l('recurring')}
            </label>
            <label>
              <Input type="checkbox" name="rollover" defaultChecked={current?.budget.rollover} />
              {l('rollover')}
            </label>
            <small>{l('carryHint')}</small>
            <small>{l('repeatHint')}</small>
          </details>
        </Form>
      )}
      {dialog?.type === 'move' && (
        <Form
          title={l('move')}
          close={close}
          save={(f) => {
            const { amount, get } = fields(f, c, toman, j);
            return save(
              api.move(
                dialog.row,
                choices(dialog.row).find((r) => r.budget.id === get('to'))!,
                amount('amount'),
              ),
            );
          }}
        >
          <p>{l('moveHint')}</p>
          {line(cat(dialog.row.budget.categoryId), dialog.row.budget.limitMinor)}
          <label>
            {l('moveTo')}
            <NativeSelect name="to">
              {choices(dialog.row).map((r) => (
                <option key={r.budget.id} value={r.budget.id}>
                  {cat(r.budget.categoryId)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Amount name="amount" label={l('amount')} currency={c} toman={toman} required />
        </Form>
      )}
      {dialog?.type === 'entries' && (
        <Modal title={cat(dialog.row.budget.categoryId)} close={close}>
          <div className="bud-stack">
            {dialog.row.items.map((t) => (
              <Button key={t.id} onClick={() => transaction(t.id)}>
                {line(date(t.date, j) + ' · ' + (t.payee || l(t.kind)), t.amountMinor)}
              </Button>
            ))}
            {!dialog.row.items.length && <p>{l('empty')}</p>}
          </div>
        </Modal>
      )}
      {dialog?.type === 'plan' && (
        <Form
          title={l('planning')}
          close={close}
          save={(f) => {
            const { amount } = fields(f, c, toman, j);
            return save(
              api.plan(planId, {
                income: amount('income'),
                fixed: amount('fixed'),
                variable: amount('variable'),
                savings: amount('savings'),
              }),
            );
          }}
        >
          {(['income', 'fixed', 'variable', 'savings'] as const).map((k) => (
            <Amount
              key={k}
              name={k}
              label={l(k === 'income' ? 'incomePlan' : k === 'savings' ? 'planSavings' : k)}
              currency={c}
              toman={toman}
              value={plan[k]}
            />
          ))}
        </Form>
      )}
      {dialog?.type === 'alerts' && (
        <Form
          title={l('settingsAlerts')}
          close={close}
          save={(f) =>
            save(
              api.options({
                enabled: alertKeys.filter((k) => f.has(k)),
                thresholds: f.getAll('percent').map(Number),
                lead: Number(f.get('lead')),
                interval: Number(f.get('interval')),
              }),
            )
          }
        >
          <p>{l('inApp')}</p>
          {alertKeys.map((k) => (
            <label key={k}>
              <Input type="checkbox" name={k} defaultChecked={options.enabled.includes(k)} />
              {l(k)}
            </label>
          ))}
          {options.thresholds.map((v, i) => (
            <label key={i}>
              {l('threshold')} · {l((['approaching', 'critical', 'reached'] as const)[i]!)} %
              <Input required type="number" name="percent" min="1" max="100" defaultValue={v} />
            </label>
          ))}
          <label>
            {l('lead')}
            <Input name="lead" type="number" required min="0" defaultValue={options.lead} />
          </label>
          <label>
            {l('intervalAlert')}
            <Input type="number" required min="1" name="interval" defaultValue={options.interval} />
          </label>
        </Form>
      )}
      {msg && (
        <div className="fin-toast" role="status">
          {msg}
        </div>
      )}
    </div>
  );
}
