import { NavigationArrow } from '../../icons';
import { ask, askText } from '../../Confirm';
import { Button, Input, NativeSelect } from '../../Controls';
import { Loading } from '../../Primitives';
import { FilterSheet } from '../../Picker';
import { useState, useMemo, useEffect, type CSSProperties } from 'react';
import { currencyCodes } from '../../../../core/domain/types';
import {
  addDaysKey,
  month,
  createDebtService,
  daysBetween,
  type Transaction,
} from '../../../../modules/finance';

import { useText } from '../../planner/words';
import { at } from '../../calendar/data';
import { Contract, Schedule } from './Contract';
import { Payment } from './Payment';
import {
  Pair,
  Files,
  DateInput,
  useRecords,
  useTools,
  pct,
  category,
  sum,
  type Data,
  type RecordView,
  type Tools,
  type C,
  type Line,
} from './model';
import './debts.css';
type Props = {
  back: () => void;
  initial?: string;
  transaction: (id: string) => void;
};
type Tab = keyof Pick<Tools['label'], 'all' | 'loan' | 'installment' | 'i_owe' | 'owed_to_me'>;
type Modal = 'new' | 'edit' | 'month' | 'schedule' | 'pay';
export function Debts(props: Props) {
  const { data, error } = useRecords(),
    w = useText();
  return data ? (
    <Page data={data} {...props} />
  ) : (
    <Loading failed={!!error} label={w(error ? 'error' : 'load')} />
  );
}
function progress(r: RecordView) {
  const paid = sum(
    r.lines.map((x) =>
      Math.min(x.amountMinor, Math.max(0, x.paidMinor - x.lateFeeMinor) + (x.part.discountMinor ?? 0)),
    ),
  );
  return pct(paid, r.q.scheduledTotalMinor);
}
function principal(r: RecordView) {
  return sum(
    r.lines.map((x) =>
      Math.min(
        x.part.principalComponentMinor ?? x.amountMinor,
        Math.max(
          0,
          x.paidMinor - x.lateFeeMinor - (x.part.interestComponentMinor ?? 0) - (x.part.financingMinor ?? 0),
        ),
      ),
    ),
  );
}
function Page({ data, initial, back, transaction }: Props & { data: Data }) {
  const u = useTools(data),
    { l, w, label, today, num, db } = u;
  const source = data.records.find((r) => r.lines.some((x) => x.installmentId === initial));
  const [c, currency] = useState<C>(source?.d.currency ?? 'IRR');
  const [tab, view] = useState<Tab>('all'),
    [id, select] = useState(source?.d.id ?? ''),
    [modal, show] = useState<Modal>(),
    [target, apply] = useState(initial ?? ''),
    [anchor, go] = useState(today),
    [msg, notify] = useState(''),
    [limit, more] = useState(5);
  const records = useMemo(() => data.records.filter((r) => r.d.currency === c), [data, c]);
  const r = records.find((a) => a.d.id === id),
    active = records.filter((x) => x.d.status === 'active');
  const outgoing = active.filter((x) => x.d.direction === 'i_owe'),
    incoming = active.filter((x) => x.d.direction === 'owed_to_me');
  const m = month(anchor, u.j),
    inMonth = (d: string) => d >= m.start && d <= m.end;
  const dated = active
    .flatMap((r) => (r.d.noDeadline ? [] : r.lines.filter((x) => x.owedMinor).map((x) => ({ r, x }))))
    .sort((a, b) => a.x.dueDate.localeCompare(b.x.dueDate));
  const due = dated.filter(({ x, r }) => inMonth(x.dueDate) && r.d.direction === 'i_owe'),
    expected = dated.filter(({ x, r }) => inMonth(x.dueDate) && r.d.direction === 'owed_to_me');
  const posted = records
    .flatMap((r) => r.tx)
    .filter((t) => inMonth(t.date) && (t.installmentId || t.paymentPart === 'fee'));
  const paid = -sum(posted.filter((t) => t.amountMinor < 0 && t.installmentId).map((t) => t.amountMinor));
  const cash = (n: number) => u.money(n, c),
    out = (rs: RecordView[]) => sum(rs.map((r) => r.q.outstandingMinor));
  const agreements = records.filter((a) => a.d.status !== 'archived' && a.d.direction === 'i_owe');
  const cleared = sum(
    agreements.map((a) => a.q.paidTotalMinor + sum(a.lines.map((x) => x.part.discountMinor ?? 0))),
  );
  const overall = pct(cleared, sum([cleared, out(agreements)]));
  const recent = useMemo(() => paymentActivity(records).slice(0, 3), [records]);
  const matching = records.filter(({ d }) => tab === 'all' || category(d) === tab || d.direction === tab);
  const filtered = matching.filter(({ d }) => d.status !== 'archived');
  const archived = matching.filter(({ d }) => d.status === 'archived');
  function reset(next: Tab) {
    view(next);
    select('');
    more(5);
  }
  function saved(key?: string, next?: C) {
    if (next) currency(next);
    if (key) {
      select(key);
      view('all');
    }
    show(undefined);
    notify(w('saved'));
  }
  function pay(a: RecordView, t?: string) {
    select(a.d.id);
    apply(t ?? a.lines.find((x) => x.owedMinor)?.installmentId ?? 'all');
    show('pay');
  }
  useEffect(() => {
    if (msg) {
      const timer = setTimeout(() => notify(''), 2800);
      return () => clearTimeout(timer);
    }
  }, [msg]);
  async function archive(a: RecordView) {
    const api = createDebtService(db);
    try {
      if (a.d.status === 'archived')
        await api.debts.update(a.d.id, {
          status: a.q.outstandingMinor ? 'active' : 'settled',
        });
      else if (
        await ask(
          a.q.outstandingMinor
            ? l(
                'Archive this unpaid agreement? It will leave active totals and reminders. No payment will be recorded.',
                'این قرارداد تسویه‌نشده بایگانی شود؟ از مجموع قراردادهای فعال و یادآوری‌ها حذف می‌شود و پرداختی ثبت نخواهد شد.',
              )
            : w('confirmArchive'),
        )
      )
        await api.archive(a.d.id);
      else return;
      reset('all');
      saved();
    } catch {
      notify(w('error'));
    }
  }
  function line(a: RecordView, x: Line, detail = false) {
    const overdue = !a.d.noDeadline && x.dueDate < today && x.owedMinor > 0;
    return (
      <div className="ob-line" key={x.installmentId} data-urgent={overdue} data-paid={!x.owedMinor}>
        <Button
          className="ob-hit"
          onClick={() => {
            if (detail) apply(x.installmentId === target ? '' : x.installmentId);
            else {
              select(a.d.id);
              apply(x.installmentId);
            }
          }}
        >
          <b>{!x.owedMinor ? '✓' : num(x.idx + 1)}</b>
          <span>
            <strong>{detail ? (a.d.noDeadline ? w('noDate') : u.format(x.dueDate)) : a.d.name}</strong>
            <small>
              {!detail && u.format(x.dueDate) + ' · '}
              {!detail &&
                (a.d.direction === 'owed_to_me' ? l('Incoming', 'دریافتی') : l('Outgoing', 'پرداختی')) +
                  ' · '}
              {x.part.paidBeforeTracking ? l('Paid before tracking','پرداخت پیش از ثبت وام') : u.status(x, a.d)}{' '}
              {overdue && ' · ' + num(daysBetween(x.dueDate, today)) + ' ' + l('days late', 'روز تأخیر')}
            </small>
          </span>
          <span>
            <strong>{cash(x.amountMinor)}</strong>
            <small>
              {x.paidMinor > 0 && (
                <>
                  {l('Paid', 'پرداخت شده')} {cash(x.paidMinor)} ·{' '}
                </>
              )}
              {w('remaining')} {cash(x.owedMinor)}
            </small>
          </span>
        </Button>
        {x.owedMinor > 0 && a.d.status === 'active' && (
          <div
            style={
              detail && a.d.manualInstallments
                ? { display: 'flex', flexBasis: '100%', justifyContent: 'flex-end', gap: 8, paddingBottom: 8 }
                : undefined
            }
          >
            {detail && a.d.manualInstallments && !x.paidMinor && (
              <Button
                onClick={() => {
                  apply(x.installmentId);
                  show('month');
                }}
              >
                {l('Edit due amount', 'تغییر مبلغ قسط')}
              </Button>
            )}
            <Button className="ob-pay" onClick={() => pay(a, x.installmentId)}>
              {a.d.direction === 'i_owe' ? l('Pay', 'پرداخت') : l('Receive', 'دریافت')}
            </Button>
          </div>
        )}
        {detail && target === x.installmentId && (
          <div className="ob-break">
            {!a.d.manualInstallments && (
              <>
                {' '}
                <Pair
                  a={l('Principal', 'اصل مبلغ')}
                  b={cash(x.part.principalComponentMinor ?? x.amountMinor)}
                />
                <Pair a={l('Interest', 'سود')} b={cash(x.part.interestComponentMinor ?? 0)} />
                <Pair a={l('Financing fee', 'کارمزد تأمین مالی')} b={cash(x.part.financingMinor ?? 0)} />
                <Pair a={l('Late fee', 'جریمه دیرکرد')} b={cash(x.lateFeeMinor)} />
                <Pair a={l('Discount', 'تخفیف')} b={cash(x.part.discountMinor ?? 0)} />
              </>
            )}{' '}
            <Pair a={l('Paid', 'پرداخت شده')} b={cash(x.paidMinor)} />
          </div>
        )}
      </div>
    );
  }
  function summary(a: RecordView) {
    const next = a.lines.find((x) => x.owedMinor);
    return (
      <Button
        key={a.d.id}
        className="ob-summary"
        onClick={() => {
          select(a.d.id);
          apply('');
        }}
      >
        <span>
          <strong>{a.d.name}</strong>
          <small>
            {label[category(a.d)]} · {a.d.counterparty}{' '}
            {next && !a.d.noDeadline ? ' · ' + u.format(next.dueDate) : ''}
          </small>
        </span>
        <span>
          <strong>{cash(a.q.outstandingMinor)}</strong>
          <small>
            {label[a.d.status]} · {num(progress(a))}%
          </small>
        </span>
        <i>
          <i style={{ width: progress(a) + '%' }} />
        </i>
      </Button>
    );
  }
  const calendar = Array.from({ length: 6 }, (_, i) => {
    let p = m;
    for (let n = 0; n < i; n++) p = month(addDaysKey(p.end, 1), u.j);
    const list = dated.filter(({ x }) => x.dueDate >= p.start && x.dueDate <= p.end);
    return {
      p,
      paid: sum(
        records.flatMap((r) =>
          r.tx
            .filter((t) => t.installmentId && t.amountMinor < 0 && t.date >= p.start && t.date <= p.end)
            .map((t) => -t.amountMinor),
        ),
      ),
      owe: sum(list.filter((a) => a.r.d.direction === 'i_owe').map((a) => a.x.owedMinor)),
      get: sum(list.filter((a) => a.r.d.direction === 'owed_to_me').map((a) => a.x.owedMinor)),
    };
  });
  const max = Math.max(1, ...calendar.flatMap((x) => [x.owe, x.get, x.paid]));
  const header = l('Installments & debts', 'اقساط و بدهی‌ها');
  const monthFormat = new Intl.DateTimeFormat(u.fa ? 'fa' : 'en', {
    calendar: u.j ? 'persian' : 'gregory',
    month: 'short',
  });
  const late = dated.filter((v) => v.x.dueDate < today);
  const past = dated.filter((v) => v.x.dueDate >= today && v.x.dueDate < m.start);
  const current = dated.filter((v) => inMonth(v.x.dueDate) && v.x.dueDate >= today);
  const later = dated.filter((v) => v.x.dueDate > m.end && v.x.dueDate >= today);
  const groups = [
    { title: w('overdue'), list: late },
    { title: l('Before this month', 'پیش از این ماه'), list: past },
    { title: u.heading(at(anchor)), list: current },
    { title: w('upcoming'), list: later },
  ];
  const listPanel = (
    <section className="ob-book">
      <h2>
        {tab === 'all' ? l('Agreements', 'قراردادها') : label[tab]} · {num(filtered.length)}
      </h2>
      {filtered.slice(0, limit).map(summary)}
      {filtered.length > limit && <Button onClick={() => more(limit + 24)}>{w('show')}</Button>}
      {tab !== 'all' && archived.length > 0 && (
        <details>
          <summary>
            {l('Restore agreements', 'بازیابی قراردادها')} · {num(archived.length)}
          </summary>
          {archived.map(summary)}
        </details>
      )}
      {!filtered.length && (
        <Button onClick={() => show('new')}>
          + {l('Add an agreement to track repayments', 'برای پیگیری بازپرداخت، قرارداد اضافه کنید')}
        </Button>
      )}
    </section>
  );
  return (
    <div className="ob planner">
      <header>
        <Button onClick={() => (r ? select('') : back())}>
          {u.fa ? '→' : '←'} {r ? header : l('Finance', 'امور مالی')}
        </Button>
        <div className="cluster">
          <NativeSelect value={+u.j} onChange={() => u.save({ j: !u.j })}>
            <option value="0">{w('gregorian')}</option>
            <option value="1">{w('jalali')}</option>
          </NativeSelect>
          {!r && data.records.some((x) => x.d.currency !== 'IRR') && (
            <NativeSelect
              value={c}
              onChange={(e) => {
                currency(e.target.value as C);
                reset('all');
              }}
            >
              {currencyCodes
                .filter((code) => code === 'IRR' || data.records.some((x) => x.d.currency === code))
                .map((x) => (
                  <option key={x} value={x}>
                    {u.unit(x)}
                  </option>
                ))}
            </NativeSelect>
          )}
        </div>
      </header>
      <header>
        <h1>{r?.d.name ?? header}</h1>
        {r ? (
          <div className="cluster">
            {r.d.type === 'loan' && <Button className="money-out" onClick={async()=>{
              if(!await ask(l('Delete this loan and its schedule? Recorded transactions will remain.', 'وام و تمام اقساط آن حذف شوند؟ تراکنش‌های ثبت‌شده در کارت باقی می‌مانند.')))return;
              try{await u.api.removeLoan(r.d);reset('all');saved()}catch{notify(w('error'))}
            }}>{l('Delete loan','حذف وام')}</Button>}
            <Button onClick={() => show('edit')}>{l('Edit', 'ویرایش')}</Button>
            {r.d.status === 'active' && r.q.outstandingMinor > 0 ? (
              <>
                <Button onClick={() => archive(r)}>{w('archive')}</Button>
                <Button className="primary" onClick={() => pay(r)}>
                  {r.d.direction === 'i_owe'
                    ? l('Record payment', 'ثبت پرداخت')
                    : l('Record receipt', 'ثبت دریافت')}
                </Button>
              </>
            ) : (
              <Button onClick={() => archive(r)}>
                {w(r.d.status === 'archived' ? 'restore' : 'archive')}
              </Button>
            )}
          </div>
        ) : (
          <Button className="primary" onClick={() => show('new')}>
            + {l('New agreement', 'قرارداد جدید')}
          </Button>
        )}
      </header>
      {!r && (
        <div className="ob-switch">
          {(['all', 'installment', 'loan', 'i_owe', 'owed_to_me'] as const).map((k) => (
            <Button key={k} aria-pressed={tab === k} onClick={() => reset(k)}>
              {label[k]}
            </Button>
          ))}
        </div>
      )}
      <div key={(r?.d.id ?? tab) + c} className="ob-enter">
        {r ? (
          <>
            <div className="ob-layout">
              <div>
                <Hero
                  u={u}
                  amount={cash(r.q.outstandingMinor)}
                  title={r.d.direction === 'i_owe' ? l('Outstanding', 'مانده بدهی') : label.owed_to_me}
                  progress={progress(r)}
                  subtitle={label[category(r.d)] + ' · ' + (r.d.counterparty || label[r.d.status])}
                />
                <div className="ob-book">
                  {r.d.type === 'installment' && (
                    <>
                      <Pair
                        a={l('Purchase price', 'قیمت خرید')}
                        b={cash(r.d.principalMinor + (r.d.downMinor ?? 0))}
                      />
                      <Pair a={l('Down payment', 'پیش‌پرداخت')} b={cash(r.d.downMinor ?? 0)} />
                    </>
                  )}
                  <Pair a={w('start')} b={u.format(r.d.startDate)} />
                  {r.d.schedule?.frequency && !r.d.noDeadline && (
                    <Pair
                      a={l('Frequency', 'دوره پرداخت')}
                      b={
                        r.d.schedule.frequency === 'biweekly'
                          ? l('Every two weeks', 'هر دو هفته')
                          : w(r.d.schedule.frequency)
                      }
                    />
                  )}
                  {r.d.interest && r.d.interest.mode !== 'none' && (
                    <Pair
                      a={
                        r.d.interest.mode === 'flat'
                          ? l('Flat annual rate', 'نرخ ثابت سالانه')
                          : l('Declining annual rate', 'نرخ نزولی سالانه')
                      }
                      b={u.input(r.d.interest.annualRateBps, 'USD') + '%'}
                    />
                  )}
                  {r.d.accountId && (
                    <Pair
                      a={l('Card', 'کارت')}
                      b={data.accounts.find((x) => x.id === r.d.accountId)?.name}
                    />
                  )}
                  {!r.d.noDeadline && r.lines.some((x) => x.owedMinor) && (
                    <Pair
                      a={l('Next due', 'سررسید بعدی')}
                      b={u.format(r.lines.find((x) => x.owedMinor)!.dueDate)}
                    />
                  )}
                  {!r.d.manualInstallments && (
                    <>
                      {' '}
                      <Pair a={l('Original principal', 'اصل اولیه')} b={cash(r.d.principalMinor)} />
                      <Pair a={l('Principal repaid', 'اصل بازپرداخت شده')} b={cash(principal(r))} />
                      <Pair
                        a={l('Principal outstanding', 'مانده اصل')}
                        b={cash(Math.min(r.q.outstandingMinor, r.d.principalMinor - principal(r)))}
                      />
                      <Pair
                        a={l('Contract interest', 'سود قرارداد')}
                        b={cash(sum(r.lines.map((x) => x.part.interestComponentMinor ?? 0)))}
                      />
                    </>
                  )}{' '}
                  <Pair a={l('Total scheduled', 'جمع قرارداد')} b={cash(r.q.scheduledTotalMinor)} />
                  <Pair a={l('Total paid', 'جمع پرداختی')} b={cash(r.q.paidTotalMinor)} />
                  {!r.d.manualInstallments && (
                    <>
                      {' '}
                      <Pair
                        a={l('Interest paid', 'سود پرداختی')}
                        b={cash(
                          sum(
                            r.tx
                              .filter((t) => t.paymentPart === 'interest')
                              .map((t) => Math.abs(t.amountMinor)),
                          ),
                        )}
                      />
                      <Pair
                        a={l('Fees paid', 'کارمزد پرداختی')}
                        b={cash(
                          sum(
                            r.tx
                              .filter((t) => ['late', 'advance', 'fee'].includes(t.paymentPart ?? ''))
                              .map((t) => Math.abs(t.amountMinor)),
                          ),
                        )}
                      />
                    </>
                  )}{' '}
                  <Pair
                    a={l('Remaining installments', 'اقساط باقی‌مانده')}
                    b={num(r.lines.filter((x) => x.owedMinor).length) + ' / ' + num(r.lines.length)}
                  />
                  {r.lines.some((x) => x.part.discountMinor) && (
                    <Pair
                      a={l('Settlement discount', 'تخفیف تسویه')}
                      b={cash(sum(r.lines.map((x) => x.part.discountMinor ?? 0)))}
                    />
                  )}
                  {r.d.description && <p>{r.d.description}</p>}
                  <p>{r.d.notes}</p>
                  <Files u={u} files={r.d.attachments} />
                  {r.d.status === 'active' && (
                    <div className="cluster">
                      <Button className="ob-pay" onClick={() => pay(r, 'settle')}>
                        {l('Settle early', 'تسویه زودهنگام')}
                      </Button>
                      <Button onClick={() => pay(r, 'all')}>{l('Pay multiple', 'پرداخت چند قسط')}</Button>
                    </div>
                  )}
                </div>
              </div>
              <section className="ob-book">
                <header>
                  <h2>{l('Repayment schedule', 'برنامه بازپرداخت')}</h2>
                  {r.d.status === 'active' && (
                    <Button onClick={() => show('schedule')}>{l('Adjust', 'تغییر')}</Button>
                  )}
                </header>
                <div className="ob-timeline">{r.lines.map((x) => line(r, x, true))}</div>
              </section>
            </div>
            <History u={u} records={[r]} transaction={transaction} done={() => saved()} />
          </>
        ) : (
          <>
            {tab === 'all' && (
              <>
                <div className="ob-layout">
                  <div>
                    <Hero
                      u={u}
                      title={l('Outstanding liabilities', 'مانده بدهی‌ها')}
                      amount={cash(out(outgoing))}
                      progress={overall}
                      subtitle={label.owed_to_me + ' · ' + cash(out(incoming))}
                    />
                    <div className="ob-counts">
                      {(['loan', 'installment'] as const).map((kind) => (
                        <Button key={kind} onClick={() => reset(kind)}>
                          <span>
                            {kind === 'loan'
                              ? l('Active loans', 'وام‌های فعال')
                              : l('Active purchases', 'خریدهای اقساطی فعال')}
                          </span>
                          <strong>{num(active.filter((a) => a.d.type === kind).length)}</strong>
                        </Button>
                      ))}
                    </div>
                    <div className="ob-book">
                      <header>
                        <Button aria-label={l('Previous month', 'ماه قبل')} onClick={() => go(addDaysKey(m.start, -1))}><NavigationArrow /></Button>
                        <Button onClick={() => go(today)}>{u.heading(at(anchor))}</Button>
                        <Button aria-label={l('Next month', 'ماه بعد')} onClick={() => go(addDaysKey(m.end, 1))}><NavigationArrow next /></Button>
                      </header>
                      <div className="ob-legend">
                        <small>{label.i_owe}</small>
                        <small>{label.owed_to_me}</small>
                        <small>{l('Paid', 'پرداخت شده')}</small>
                      </div>
                      <div className="ob-bars" key={anchor}>
                        {calendar.map(({ p, owe, get, paid }, i) => (
                          <Button
                            key={p.key}
                            onClick={() => go(p.start)}
                            title={cash(owe) + ' / ' + cash(get) + ' / ' + cash(paid)}
                            style={{ '--delay': i * 45 + 'ms' } as CSSProperties}
                          >
                            <span>
                              <i style={{ height: pct(owe, max) + '%' }} />
                              <i style={{ height: pct(get, max) + '%' }} />
                              <i style={{ height: pct(paid, max) + '%' }} />
                            </span>
                            {monthFormat.format(at(p.start))}
                          </Button>
                        ))}
                      </div>
                      <Pair
                        a={l('Due this month', 'سررسید این ماه')}
                        b={cash(sum(due.map((a) => a.x.owedMinor)))}
                      />
                      <Pair a={l('Payments made', 'پرداخت‌های انجام شده')} b={cash(paid)} />
                      <Pair
                        a={l('Expected receipts', 'دریافتی پیش‌بینی شده')}
                        b={cash(sum(expected.map((a) => a.x.owedMinor)))}
                      />
                      <Pair
                        a={l('Repayment cash flow', 'جریان نقدی بازپرداخت')}
                        b={cash(sum(posted.map((t) => t.amountMinor)))}
                      />
                      <details>
                        <summary>{l('Payment breakdown', 'جزئیات پرداخت')}</summary>
                        {(['principal', 'interest', 'fees'] as const).map((k, i) => (
                          <Pair
                            key={k}
                            a={
                              [
                                l('Principal', 'اصل'),
                                l('Interest', 'سود'),
                                l('Fees & penalties', 'کارمزد و جریمه'),
                              ][i]
                            }
                            b={cash(
                              -sum(
                                posted
                                  .filter(
                                    (t) =>
                                      t.amountMinor < 0 &&
                                      (k === 'fees'
                                        ? ['fee', 'late', 'advance'].includes(t.paymentPart ?? '')
                                        : t.paymentPart === k),
                                  )
                                  .map((t) => t.amountMinor),
                              ),
                            )}
                          />
                        ))}
                      </details>
                    </div>
                  </div>
                  <div>
                    <section className="ob-book">
                      <header>
                        <h2>{l('Payment calendar', 'تقویم پرداخت')}</h2>
                        <small>{num(dated.length)}</small>
                      </header>
                      {groups
                        .filter((g) => g.list.length)
                        .map((g) => (
                          <div key={g.title}>
                            <h3>
                              {g.title} · {num(g.list.length)}
                            </h3>
                            {g.list.slice(0, limit).map((a) => line(a.r, a.x))}
                          </div>
                        ))}
                      {!dated.length && (
                        <div className="ob-clear">
                          <svg viewBox="0 0 112 80" fill="none" strokeWidth="2" stroke="currentColor">
                            <rect
                              x="18"
                              y="11"
                              width="68"
                              height="58"
                              rx="11"
                              fill="var(--primary-soft)"
                              transform="rotate(-9 52 40)"
                            />
                            <rect x="26" y="10" width="68" height="58" rx="11" fill="var(--card)" />
                            <path d="M26 28H94M42 5V16M78 5V16M39 42H56M39 52H50" strokeLinecap="round" />
                            <circle cx="84" cy="56" r="18" fill="var(--primary)" />
                            <path
                              d="M76 56L82 62L93 50"
                              stroke="var(--on-primary)"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                          <p>{l('No scheduled payments.', 'پرداخت زمان‌بندی شده‌ای ندارید.')}</p>
                        </div>
                      )}
                      {groups.some((g) => g.list.length > limit) && (
                        <Button onClick={() => more(limit + 6)}>{w('show')}</Button>
                      )}
                    </section>
                    {recent.length > 0 && (
                      <section className="ob-book ob-recent">
                        <header>
                          <h2>{l('Recent payments', 'آخرین پرداخت‌ها و دریافت‌ها')}</h2>
                        </header>
                        {recent.map(({ r, t, key, rows }) => {
                          const amount = sum(rows.map((entry) => entry.amountMinor));
                          return (
                            <Button key={key} onClick={() => select(r.d.id)}>
                              <span>
                                {r.d.name}
                                <small>
                                  {u.format(t.date)} · {u.time(t.occurredAt)}
                                </small>
                              </span>
                              <bdi className={amount < 0 ? 'money-out' : 'money-in'}>{cash(amount)}</bdi>
                            </Button>
                          );
                        })}
                      </section>
                    )}
                    {listPanel}
                  </div>
                </div>
              </>
            )}
            {tab !== 'all' && listPanel}
          </>
        )}
      </div>
      {modal === 'new' || modal === 'edit' ? (
        <Contract
          u={u}
          startKind={tab === 'i_owe' || tab === 'owed_to_me' || tab === 'loan' ? tab : 'installment'}
          current={modal === 'edit' ? r?.d : undefined}
          close={() => show(undefined)}
          saved={saved}
        />
      ) : (modal === 'schedule' || modal === 'month') && r ? (
        <Schedule
          only={modal === 'month' ? target : undefined}
          u={u}
          r={r}
          saved={() => saved()}
          close={() => show(undefined)}
        />
      ) : modal === 'pay' && r ? (
        <Payment u={u} r={r} initial={target} close={() => show(undefined)} saved={() => saved()} />
      ) : null}
      {msg && (
        <div className="task-toast" role="status">
          ✓ {msg}
        </div>
      )}
    </div>
  );
}
function Hero({
  u,
  title,
  amount,
  subtitle,
  progress,
}: {
  u: Tools;
  title: string;
  amount: string;
  subtitle: string;
  progress: number;
}) {
  return (
    <section className="ob-hero">
      <div>
        <span>{title}</span>
        <strong key={amount}>{amount}</strong>
        <p>{subtitle}</p>
      </div>
      <div className="ob-ring">
        <svg viewBox="0 0 100 100" fill="none" strokeWidth="6">
          <circle cx="50" cy="50" r="43" stroke="#ffffff30" />
          <circle
            cx="50"
            cy="50"
            r="43"
            stroke="#a5f3df"
            pathLength="100"
            strokeDasharray="100"
            strokeDashoffset={100 - progress}
            strokeLinecap="round"
          />
        </svg>
        <b>
          {u.num(progress)}%<small>{u.l('Repaid', 'بازپرداخت')}</small>
        </b>
      </div>
    </section>
  );
}
function paymentActivity(records: RecordView[]) {
  return records
    .flatMap((r) => {
      const groups = new Map<string, Transaction[]>();
      for (const t of r.tx)
        if (t.installmentId || t.paymentPart === 'fee') {
          const key = t.clientRequestId ?? t.id,
            rows = groups.get(key) ?? [];
          rows.push(t);
          groups.set(key, rows);
        }
      return [...groups].map(([key, rows]) => ({ r, key, rows, t: rows[0]! }));
    })
    .sort((a, b) => b.t.occurredAt - a.t.occurredAt || b.t.createdAt - a.t.createdAt);
}
function History({
  u,
  records,
  transaction,
  done,
}: {
  u: Tools;
  records: RecordView[];
  transaction: (id: string) => void;
  done: () => void;
}) {
  const { l, w, data } = u,
    [search, find] = useState(''),
    [account, choose] = useState(''),
    [debt, set] = useState(''),
    [from, start] = useState(''),
    [to, finish] = useState(''),
    [limit, more] = useState(30),
    [error, fail] = useState('');
  const list = useMemo(() => paymentActivity(records), [records]);
  const filtered = list.filter(({ r, t }) => {
    try {
      return (
        (!account || t.accountId === account) &&
        (!debt || debt === r.d.id) &&
        (!from || t.date >= u.read(from)) &&
        (!to || t.date <= u.read(to)) &&
        [r.d.name, r.d.counterparty, t.note].join(' ').toLowerCase().includes(search.toLowerCase())
      );
    } catch {
      return false;
    }
  });
  async function run(p: Promise<unknown>) {
    try {
      await p;
      fail('');
      done();
    } catch {
      fail(l('Reverse the newest payment first.', 'ابتدا جدیدترین پرداخت را برگردانید.'));
    }
  }
  return (
    <section className="ob-book">
      <h2>{u.label.history}</h2>
      <Input
        type="search"
        placeholder={l('Search payments…', 'جستجوی پرداخت‌ها…')}
        value={search}
        onChange={(e) => find(e.target.value)}
      />
      <FilterSheet title={<> {w('filters')} </>}>
        <div className="fields">
          <NativeSelect value={account} onChange={(e) => choose(e.target.value)}>
            <option value="">{l('All cards', 'همه کارت‌ها')}</option>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect value={debt} onChange={(e) => set(e.target.value)}>
            <option value="">{l('All agreements', 'همه قراردادها')}</option>
            {records.map((r) => (
              <option key={r.d.id} value={r.d.id}>
                {r.d.name}
              </option>
            ))}
          </NativeSelect>
          <DateInput u={u} title={l('From', 'از')} required={false} value={from} change={start} />
          <DateInput u={u} title={l('Through', 'تا')} required={false} value={to} change={finish} />
        </div>
      </FilterSheet>
      {error && <p role="alert">{error}</p>}
      {filtered.slice(0, limit).map(({ r, t, key, rows }) => (
        <details className="ob-history" key={key}>
          <summary>
            {r.d.name} · {u.format(t.date)} · {u.money(sum(rows.map((t) => t.amountMinor)), r.d.currency)}
          </summary>
          <small>
            {data.accounts.find((a) => a.id === t.accountId)?.name} · {u.time(t.occurredAt)} · {t.note}
          </small>
          {rows.map((a) => (
            <div key={a.id}>
              <Button onClick={() => transaction(a.id)}>
                ↗{' '}
                {a.installmentId
                  ? '#' + u.num(1 + (r.lines.find((x) => x.installmentId === a.installmentId)?.idx ?? 0))
                  : ''}{' '}
                {a.paymentPart === 'principal'
                  ? l('Principal', 'اصل مبلغ')
                  : a.paymentPart === 'interest'
                    ? l('Interest', 'سود')
                    : a.paymentPart === 'late'
                      ? l('Late fee', 'جریمه')
                      : a.paymentPart
                        ? l('Fee', 'کارمزد')
                        : l('Payment', 'پرداخت')}{' '}
                · {u.money(a.amountMinor, r.d.currency)}
              </Button>
              <Files files={a.attachments} u={u} />
            </div>
          ))}
          {t.paymentBalance !== undefined && (
            <Pair a={w('remaining')} b={u.money(t.paymentBalance, r.d.currency)} />
          )}
          {t.paymentPart && t.clientRequestId && (
            <div className="cluster">
              <Button
                onClick={async () => {
                  const note = await askText(w('notes'), t.note);
                  if (note !== null) run(u.api.note(r.d.id, key, note));
                }}
              >
                {l('Edit notes', 'ویرایش یادداشت')}
              </Button>
              <Button
                onClick={async () => {
                  if (
                    await ask(
                      l(
                        'Reverse this payment and all linked entries?',
                        'پرداخت و همه تراکنش‌های مرتبط برگردانده شوند؟',
                      ),
                    )
                  )
                    run(u.api.reverse(r.d, key));
                }}
              >
                {l('Reverse payment', 'برگشت پرداخت')}
              </Button>
            </div>
          )}
        </details>
      ))}
      {!filtered.length && <p>{l('No payments here yet.', 'هنوز پرداختی وجود ندارد.')}</p>}
      {filtered.length > limit && <Button onClick={() => more(limit + 30)}>{w('show')}</Button>}
    </section>
  );
}
