import { NavigationArrow } from '../icons';
import {ask} from '../Confirm';
import { Button, NativeSelect } from '../Controls';
import {FinanceChart} from './Chart';
import {Progress} from '../Primitives';
import {Loading} from '../Primitives';
import {FilterSheet} from '../Picker';
import {useWords} from './reports/words';
import { BudgetPreview } from './budgets/shared';
import {IconWallet} from '../icons';
import {categoryName} from './transactions/model';
import { useEffect, useMemo, useState } from 'react';
import { liveQuery } from 'dexie';
import { useLiveData } from '../hooks';
import {currencyLabel} from '../format';
import { useApp } from '../context';
import { fmtToman, fmtDualDate, fmtMoney, fmtPlainNumber } from '../format';
import {
  FinanceEnhancedService,
  addDaysKey,
  deriveBalance,

  summarizeTransactions,
  upcomingPayments,
  type Transaction,
} from '../../../modules/finance';
import type { CurrencyCode } from '../../../core/domain/types';
import { sumMinor } from '../../../core/domain/money';
import { month } from './periods';
import { Editor, type Edit } from './Editor';
import { useLabels } from './labels';
import './finance.css';

function group<T, K>(rows: T[], key: (row: T) => K) {
  const result = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row),
      list = result.get(k) ?? [];
    list.push(row);
    result.set(k, list);
  }
  return result;
}
export function FinanceView({ debts,onExpense,openTransaction,budgetsPage,reports }: { debts:(id?:string)=>void;reports:()=>void; budgetsPage:()=>void; openTransaction:(id:string)=>void;onExpense: (id?: string) => void }) {
  const {
      services: { db, finance },
      fctx,
      lang,
      t,
      todayKey,
    } = useApp(),
    l = useLabels();
  const words=useWords();
  const service = useMemo(() => new FinanceEnhancedService(db), [db]);
  const query = useMemo(
    () =>
      liveQuery(async () => {
        const [accounts, cards, transactions, categories, due, prefs] = await Promise.all([
          finance.accounts.getAll(),
          service.cards.getAll(),
          finance.transactions.getAll(),
          finance.categories.getAll(),

          upcomingPayments(db, todayKey, addDaysKey(todayKey, 29), { direction: 'i_owe' }),
          service.preferences(),
        ]);
        transactions.sort((a, b) => b.date.localeCompare(a.date) || b.occurredAt - a.occurredAt);
        return { accounts, cards, transactions, categories, due, prefs };
      }),
    [db, finance, service, todayKey],
  );
  const { data, error: failed } = useLiveData(() => query, [query]);

  const [anchor, setAnchor] = useState(todayKey),
    [jalali, setJalali] = useState(fctx.jalali ?? true),
    [from, setFrom] = useState(1),
    [to, setTo] = useState(31);
  const [selected, setSelected] = useState(''),
    [archived, setArchived] = useState(false),
    [edit, setEdit] = useState<Edit>(),
    [message, setMessage] = useState(''),
    [history, setHistory] = useState(false);
  useEffect(() => {
    if (message) {
      const id = setTimeout(() => setMessage(''), 3200);
      return () => clearTimeout(id);
    }
  }, [message]);
  if (failed || !data) return <Loading failed={!!failed} label={l(failed ? 'failed' : 'load')}/>;
  const { accounts, cards, transactions, categories, due, prefs } = data;
  function done() {
    if (edit && !edit.item) {
      setArchived(false);
      setSelected('');
      setHistory(false);
    }
    setEdit(undefined);
    setMessage(l('saved'));
  }
  async function run(op: () => Promise<unknown>, confirm = false) {
    if (confirm && !await ask(l('confirm'))) return;
    try {
      await op();
      done();
    } catch {
      setMessage(l('error'));
    }
  }
  const hidden = prefs.private,
    unit = prefs.toman ? 'toman' : 'IRR';
  const num = (n: number) => fmtPlainNumber(n, fctx);
  const formatAmount = (n: number, c: CurrencyCode) =>
    c === 'IRR' && prefs.toman
      ? fmtToman(n,fctx) + ' ' + l('toman')
      : fmtMoney(n, c, fctx);
  const money = (n: number, c: CurrencyCode) => (
    <bdi dir="ltr" className={'num ' + (n < 0 ? 'out' : '')}>
      {hidden ? '••••' : formatAmount(n, c)}
    </bdi>
  );
  const period = month(anchor, jalali),
    endDay = Math.min(period.length, to);
  const date = (d: string) => fmtDualDate(d, fctx)[jalali ? 'jalali' : 'gregorian'];
  function navigate(key: string) {
    setAnchor(key);
    setFrom(1);
    setTo(31);
    setHistory(false);
  }
  const start = addDaysKey(period.start, from - 1),
    end = addDaysKey(period.start, endDay - 1);
  const days = Array.from({ length: period.length }, (_, i) => i + 1);
  const active = accounts
    .filter((a) => !a.archivedAt)
    .sort(
      (a, b) => Number(b.id === prefs.account) - Number(a.id === prefs.account) || a.sortOrder - b.sortOrder,
    );
  const list = archived ? accounts.filter((a) => a.archivedAt) : active;
  const focus = list.find((a) => a.id === selected),
    scope = focus ? [focus] : active;
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const byAccount = group(transactions, (t) => t.accountId);
  const balance = (id: string) => deriveBalance(byAccount.get(id) ?? []);
  const ids = new Set(scope.map((a) => a.id));
  const rows = transactions.filter((t) => ids.has(t.accountId) && t.date >= start && t.date <= end);
  const currencyRows = group(rows, (t) => byId.get(t.accountId)!.currency);
  const visibleCards = cards
    .filter((c) => ids.has(c.accountId) && (focus?.archivedAt || !!c.archivedAt === archived))
    .sort((a, b) => Number(b.id === prefs.card) - Number(a.id === prefs.card));
  const names=new Map(categories.map(c=>[c.id,categoryName(c,lang)]));
  const category = (id?: string) => names.get(id??'') ?? l('uncat');

  const newAccount = (
    <Button className="btn btn-primary" onClick={() => setEdit({ kind: 'account' })}>
      + {l('newAccount')}
    </Button>
  );
  const expense = (
    <Button className="btn btn-ghost" onClick={() => onExpense(focus?.id)}>
      + {l('addExpense')}
    </Button>
  );
  const options = days.map((i) => (
    <option key={i} value={i}>
      {num(i)}
    </option>
  ));
  const monthName = new Intl.DateTimeFormat(lang, {
    calendar: jalali ? 'persian' : 'gregory',
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
    numberingSystem: fctx.numerals,
  }).format(new Date(period.start));
  function report(currency: CurrencyCode, values: Transaction[]) {
    const { incomeMinor, expenseMinor, netMinor } = summarizeTransactions(values, period.key);
    const expenses = values.filter((t) => t.kind === 'expense');
    const daily = group(expenses, (t) => t.date);
    const bars = days
      .slice(from - 1, endDay)
      .map((i) => ({ i, value: -deriveBalance(daily.get(addDaysKey(period.start, i - 1)) ?? []) }));
    const peak = Math.max(...bars.map((b) => b.value));
    const groups = Array.from(
      group(expenses, (t) => t.categoryId),
      ([id, items]) => ({ id, value: -deriveBalance(items) }),
    ).sort((a, b) => b.value - a.value);
    return (
      <section className="card fin-report" key={currency}>
        <div className="fin-metrics">
          {(
            [
              ['income', incomeMinor],
              ['expense', expenseMinor ? -expenseMinor : 0],
              ['net', netMinor],
            ] as const
          ).map(([k, n]) => (
            <div key={k}>
              <small>{l(k)}</small>
              <strong className={n > 0 ? 'in' : ''}>{money(n, currency)}</strong>
            </div>
          ))}
        </div>
        <div className="fin-row">
          <h3>
            {l('chart')} · {currency === 'IRR' ? l(unit) : currencyLabel(currency,lang)}
          </h3>
          <small>
            {l('count')} · {num(values.length)}
          </small>
        </div>
        {hidden ? (
          <p>••••</p>
        ) : peak ? (
          <>
            <FinanceChart mode="daily" rtl={lang==='fa'} labels={[l('expense')]} money={n=>formatAmount(n,currency)}
              points={bars.map(({i,value})=>({label:date(addDaysKey(period.start,i-1)),value:value||0}))}/>
            <h3>{l('categories')}</h3>
            {groups.map(({ id, value }) => (
              <div key={id ?? ''}>
                <div className="fin-row">
                  {category(id)}
                  {money(value, currency)}
                </div>
                <Progress aria-label={category(id)} value={Math.min(100,100*value/expenseMinor)}/>
              </div>
            ))}
          </>
        ) : (
          <p>{l('noSpend')}</p>
        )}
      </section>
    );
  }
  function transactionList(items: Transaction[]) {
    return items.map((tx) => (
      <Button key={tx.id} className="fin-row fin-line tx-link" onClick={()=>openTransaction(tx.id)}>
        <div>
          {tx.payee || l(tx.kind)}
          <small>
            {date(tx.date)} · {byId.get(tx.accountId)?.name}
            {tx.categoryId ? ' · ' + category(tx.categoryId) : ''}
          </small>
        </div>
        <strong className={tx.amountMinor > 0 ? 'in' : ''}>
          {money(tx.amountMinor, byId.get(tx.accountId)!.currency)}
        </strong>
      </Button>
    ));
  }
  const allRows = transactions.filter((tx) => ids.has(tx.accountId));
  return (
    <div className="finance">
      <header className="fin-row">
        <h1>{t('nav.finance')}</h1>{newAccount}
        <div className="fin-row fin-links"><Button onClick={()=>debts()}>{t('nav.debts')}</Button><Button onClick={reports}>{words('reports')}</Button><Button onClick={budgetsPage}>{l('budgets')}</Button></div>
      </header>
      <div className="fin-row fin-tools">
        <div className="fin-row">
          <Button aria-label={l('prev')} onClick={() => navigate(addDaysKey(period.start, -1))}>
            <NavigationArrow />
          </Button>
          <strong>{monthName}</strong>
          <Button aria-label={l('next')} onClick={() => navigate(addDaysKey(period.end, 1))}>
            <NavigationArrow next />
          </Button>
        </div>
        <Button onClick={() => navigate(todayKey)}>{l('today')}</Button>
        <FilterSheet title={<> {l('range')} · {num(from)}–{num(endDay)} </>}>
        <NativeSelect
          aria-label={l('calendar')}
          value={jalali ? 'jalali' : 'gregorian'}
          onChange={() => {
            setJalali(!jalali);
            navigate(anchor);
          }}
        >
          {(['gregorian', 'jalali'] as const).map((k) => (
            <option key={k} value={k}>
              {l(k)}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label={l('unit')}
          value={unit}
          onChange={() => run(() => service.setPreference('toman', !prefs.toman))}
        >
          {(['IRR', 'toman'] as const).map((k) => (
            <option key={k} value={k}>
              {l(k)}
            </option>
          ))}
        </NativeSelect>

          <label>
            {l('from')}{' '}
            <NativeSelect
              value={from}
              onChange={(e) => {
                setFrom(+e.target.value);
                setTo(Math.max(+e.target.value, to));
                setHistory(false);
              }}
            >
              {options}
            </NativeSelect>
          </label>{' '}
          <label>
            {l('to')}{' '}
            <NativeSelect
              value={endDay}
              onChange={(e) => {
                setTo(+e.target.value);
                setFrom(Math.min(from, +e.target.value));
                setHistory(false);
              }}
            >
              {options}
            </NativeSelect>
          </label>
        </FilterSheet>
      </div>
      <div className="fin-grid">
        <div className="fin-stack">
          <section className="card fin-total">
            <div className="fin-row">
              <h2>{focus ? focus.name : l('total')}</h2>
              <Button onClick={() => run(() => service.setPreference('private', !hidden))}>
                {l(hidden ? 'show' : 'hide')}
              </Button>
            </div>
            {focus && (
              <small>
                {focus.bankName && focus.bankName + ' · '}
                {l(focus.kind)} · {l('balance')}
              </small>
            )}
            {Array.from(
              group(scope, (a) => a.currency),
              ([currency, items]) => (
                <div className="fin-amount" key={currency}>
                  {money(sumMinor(items.map((a) => balance(a.id))), currency)}
                </div>
              ),
            )}
            {!scope.length && <p>{l('start')}</p>}
            {focus && (
              <div className="fin-row">
                <Button onClick={() => setSelected('')}>{l('overview')}</Button>
                {!archived && (
                  <>
                    <Button onClick={() => setEdit({ kind: 'account', item: focus })}>
                      {l('editAccount')}
                    </Button>
                    {prefs.account !== focus.id && (
                      <Button onClick={() => run(() => service.setPreference('account', focus.id))}>
                        {l('makeDefault')}
                      </Button>
                    )}
                  </>
                )}
                <Button
                  onClick={() =>
                    run(async () => {
                      if (archived) await service.unarchiveAccount(focus.id);
                      else await service.archiveAccount(focus.id);
                      setArchived(false);
                      setSelected('');
                      setHistory(false);
                    }, !archived)
                  }
                >
                  {l(archived ? 'restore' : 'archive')}
                </Button>
              </div>
            )}
          </section>
          {Array.from(group(scope, (a) => a.currency).keys(), (c) => report(c, currencyRows.get(c) ?? []))}
          <section className="card">
            <div className="fin-row">
              <h2>{l(history ? 'history' : 'recent')}</h2>
              {!archived && expense}
            </div>
            {transactionList(history ? allRows : rows.slice(0, 6))}
            {!rows.length && !history && <p>{l('empty')}</p>}
            {!!allRows.length && (
              <Button onClick={() => setHistory(!history)}>{l(history ? 'less' : 'history')}</Button>
            )}
          </section>
        </div>
        <div className="fin-stack">
          <section className="card">
            <div className="fin-row">
              <h2>{l('accounts')}</h2>
              <Button
                aria-pressed={archived}
                onClick={() => {
                  setArchived(!archived);
                  setSelected('');
                  setHistory(false);
                }}
              >
                {l(archived ? 'active' : 'archived')}
              </Button>
            </div>
            {list.map((a) => (
              <Button
                key={a.id}
                className="fin-account"
                aria-pressed={focus?.id === a.id}
                onClick={() => {
                  setSelected(focus?.id === a.id ? '' : a.id);
                  setHistory(false);
                  window.scrollTo(0, 0);
                }}
              >
                <span style={{ background: a.color }}>{a.icon==='¤'?<IconWallet/>:a.icon}</span>
                <div>
                  {a.name}
                  <small>
                    {l(a.kind)}
                    {a.id === prefs.account ? ' · ' + l('default') : ''}
                  </small>
                </div>
                {money(balance(a.id), a.currency)}
              </Button>
            ))}
            {!list.length && <p>{archived ? l('empty') : l('start')}</p>}
          </section>
          <section className="card">
            <div className="fin-row">
              <h2>
                {l('cards')}
                {archived && !focus ? ' · ' + l('archived') : ''}
              </h2>
              {active.length > 0 && !archived && (
                <Button className="btn btn-primary" onClick={() => setEdit({ kind: 'card' })}>
                  + {l('newCard')}
                </Button>
              )}
            </div>
            <div className="fin-deck">
              {visibleCards.map((c) => {
                const expired =
                  c.expiryMonth && c.expiryYear && new Date(c.expiryYear, c.expiryMonth, 1) <= new Date();
                const status = expired ? 'expired' : c.status;
                return (
                  <article key={c.id}>
                    <div className="fin-plastic" style={{ backgroundColor: c.color ?? '#4438ae' }}>
                      <div className="fin-row">
                        <strong>{c.nickname}</strong>
                        <span>{l(c.archivedAt ? 'archived' : status)}</span>
                      </div>
                      <small>{[c.bankName, byId.get(c.accountId)?.name].filter(Boolean).join(' · ')}</small>
                      <i aria-hidden="true" />
                      <div className="fin-row">
                        <bdi dir="ltr">••••　••••　••••　{hidden ? '••••' : (c.last4 ?? '••••')}</bdi>
                        <bdi dir="ltr">
                          {!hidden &&
                            c.expiryYear &&
                            String(c.expiryMonth).padStart(2, '0') + '/' + String(c.expiryYear).slice(-2)}
                        </bdi>
                      </div>
                    </div>
                    {!focus?.archivedAt && (
                      <div className="fin-row">
                        {!c.archivedAt && (
                          <>
                            <Button onClick={() => setEdit({ kind: 'card', item: c })}>{l('edit')}</Button>
                            {status === 'active' &&
                              (prefs.card === c.id ? (
                                <small>★ {l('default')}</small>
                              ) : (
                                <Button onClick={() => run(() => service.setPreference('card', c.id))}>
                                  {l('makeDefault')}
                                </Button>
                              ))}
                          </>
                        )}
                        <Button
                          onClick={() =>
                            run(
                              () =>
                                service.updateCard(c.id, { archivedAt: c.archivedAt ? null : Date.now() }),
                              !c.archivedAt,
                            )
                          }
                        >
                          {l(c.archivedAt ? 'restore' : 'archive')}
                        </Button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
            {!visibleCards.length && <p>{l(archived ? 'empty' : 'noCards')}</p>}
          </section>
          <BudgetPreview open={budgetsPage} anchor={anchor} jalali={jalali}/>
          <section className="card">
            <h2><Button onClick={()=>debts()}>{t('nav.debts')} ↗</Button></h2>
            {due.map((v) => (
              <div className="fin-row fin-line" key={v.installment.id}>
                <div>
                  <Button onClick={()=>debts(v.installment.id)}>{v.debt.name}</Button>
                  <small>{date(v.installment.dueDate)}</small>
                </div>
                {money(v.owedMinor, v.debt.currency)}
              </div>
            ))}
            {!due.length && <p>{l('noDue')}</p>}
          </section>
        </div>
      </div>
      {edit && (
        <Editor
          edit={edit}
          accounts={active}
          selected={focus?.id ?? active[0]?.id}
          service={service}
          toman={!!prefs.toman}
          close={() => setEdit(undefined)}
          done={done}
        />
      )}
      {message && (
        <div role="status" className="fin-toast">
          {message}
        </div>
      )}
    </div>
  );
}
