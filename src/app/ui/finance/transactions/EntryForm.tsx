import {ReceiptInput,encode} from '../Receipt';
import { ask } from '../../Confirm';
import { describeExpense, suggestCategory, type Scale } from './semantic';
import { feedback } from '../../Feedback';
import { allocate, type Split } from '../../../../modules/finance/services/split';
import { Button, Input, NativeSelect, Textarea } from '../../Controls';
import { useState, useRef, type FormEvent } from 'react';
import { deriveBalance, type Entry, type Transaction } from '../../../../modules/finance';
import {
  normalizeDigits,
  parseDisplayAmount,
  sumMinor,
  assertSafeMinor,
} from '../../../../core/domain/money';
import type { RecurrenceRule } from '../../../../core/calendar/recurrence';
import { useApp } from '../../context';
import { CategoryMark } from '../../icons';
import {
  precision,
  decimal,
  displayDate,
  problem,
  readDate,
  useDisplay,
  type Data,
  type Draft,
} from './model';

function groupNumber(value: string) {
  const [whole, frac] = normalizeDigits(value).replace('٫', '.').split('.');
  return whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac === undefined ? '' : '.' + frac);
}
function localTime(n: number) {
  const d = new Date(n);
  return [d.getHours(), d.getMinutes()].map((x) => String(x).padStart(2, '0')).join(':');
}
export function EntryForm({
  data,
  draft = {},
  close,
  saved,
}: {
  data: Data;
  draft?: Draft;
  close: () => void;
  saved: (again: boolean, account: string) => void;
}) {
  const { todayKey, fctx } = useApp(),
    { l, money, unit, toman, lang, title } = useDisplay(data);
  const { item, plan, copy, refund } = draft,
    old = copy ? undefined : item;
  const seed = plan?.entry ?? item;
  const legs = item?.transferId ? data.rows.filter((t) => t.transferId === item.transferId) : [];
  const source = legs.find((t) => t.amountMinor < 0),
    target = legs.find((t) => t.amountMinor > 0),
    fee = source ? data.rows.find((t) => t.feeFor === source.transferId) : undefined;
  const active = data.accounts.filter((a) => !a.archivedAt && (a.currency === 'IRR' || !!seed || !!refund));
  const text = (en: string, fa: string) => (lang === 'fa' ? fa : en);
  const currencyDefault = 'IRR';
  const cash = text('Cash', 'نقدی'),
    unassigned = text('Unassigned', 'بدون کارت');
  const [kind, setKind] = useState<Entry['kind']>(
    draft.transfer
      ? 'transfer'
      : refund
      ? 'refund'
      : seed?.kind === 'opening'
      ? 'adjustment'
      : seed?.kind ?? 'expense'
  );
  const quick = kind === 'expense' && !seed && !refund;
  const [requested, setId] = useState(
    () =>
      [
        source?.accountId,
        refund?.accountId,
        seed?.accountId,
        draft.account,
        data.prefs.account,
        data.rows.reduce<Transaction | undefined>(
          (last, row) =>
            !data.byId.get(row.accountId)?.archivedAt && (!last || row.createdAt > last.createdAt)
              ? row
              : last,
          undefined
        )?.accountId,
      ].find((x) => (quick && (x === 'cash' || x === 'unassigned')) || active.some((a) => a.id === x)) ??
      active[0]?.id ??
      'unassigned'
  );
  const mapped = (key: string) =>
    active.find(
      (a) =>
        a.kind === 'cash' &&
        a.currency === currencyDefault &&
        a.id ===
          data.quickAccounts.find((x) => x.key === 'finance.quick.' + key + '.' + currencyDefault)?.value
    );
  const cashAccount = mapped('cash'),
    unassignedAccount = mapped('unassigned');
  const id =
    quick && ['cash', 'unassigned'].includes(requested) ? mapped(requested)?.id ?? requested : requested;
  const [dest, setDest] = useState(target?.accountId ?? '');
  const [amount, setAmount] = useState(() =>
    seed ? groupNumber(decimal(Math.abs(seed.amountMinor), data.byId.get(id)?.currency ?? 'IRR', toman)) : ''
  );
  const [phraseSource, chooseSource] = useState('');
  const [dateVersion, refreshDate] = useState(0);
  const [phrase, setPhrase] = useState<string>();
  const [scale, setScale] = useState<Scale>();
  const [payee, setPayee] = useState(seed?.payee ?? '');
  const [applied, setApplied] = useState('');
  const [charge, setCharge] = useState(
    fee ? groupNumber(decimal(-fee.amountMinor, data.byId.get(id)?.currency ?? 'IRR', toman)) : ''
  );
  const initialCategory = seed?.categoryId ?? refund?.categoryId ?? '';
  const [category, setCategory] = useState(
    !old && data.catMap.get(initialCategory)?.archivedAt ? '' : initialCategory
  );
  const [card, setCard] = useState(seed?.cardId ?? '');
  const [repeat, setRepeat] = useState(!!plan),
    [freq, setFreq] = useState<RecurrenceRule['freq']>(plan?.rule.freq ?? 'monthly');
  const [j, setJ] = useState(plan ? plan.rule.calendar === 'jalali' : !!fctx.jalali);
  const openedAt = useRef(Date.now());
  const [date, setDate] = useState(!copy && seed ? seed.date : todayKey),
    [until, setUntil] = useState(plan?.rule.until ?? '');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    guard = useRef(false);
  const [files, setFiles] = useState(seed?.attachments ?? []);
  const [operation, setOperation] = useState('＋'),
    [operand, setOperand] = useState('');
  const [sharing, toggleSharing] = useState(false);
  const [mode, changeMode] = useState<Split['mode']>('equal');
  const [people, setPeople] = useState([{ name: '', value: '' }]);
  const splitting = quick && sharing;
  const virtual = quick && (id === 'cash' || id === 'unassigned');
  const account = active.find((a) => a.id === id) ?? (virtual ? { currency: currencyDefault } : undefined);
  if (!account)
    return (
      <>
        <p>{l(active.length ? 'unavailable' : 'start')}</p>
        <Button className="btn btn-ghost" onClick={close}>
          {l('close')}
        </Button>
      </>
    );
  const currency = account.currency,
    transfer = kind === 'transfer',
    destination = data.byId.get(dest);
  const categories = data.cats.filter(
    (c) =>
      c.kind === (kind === 'income' ? 'income' : 'expense') && (!c.archivedAt || c.id === old?.categoryId)
  );
  const recent = [
    ...new Set([
      ...categories.filter((c) => c.favorite).map((c) => c.id),
      ...data.rows.map((t) => t.categoryId),
    ]),
  ]
    .map((k) => categories.find((c) => c.id === k))
    .filter((c) => !!c)
    .slice(0, 4);
  const parse = (s: string) => parseDisplayAmount(s, currency, toman);
  const show = (n: number) => groupNumber(decimal(n, currency, toman).replace(/\.0+$/, ''));
  function buildSplit(): Split {
    return {
      calendar: j ? 'jalali' : 'gregorian',
      mode,
      people: people.map(({ name, value }) => {
        if (mode === 'percent') {
          const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalizeDigits(value).replace('٫', '.'));
          if (!match) throw Error('invalidExpense');
          return { name, value: Number(match[1] + (match[2] ?? '').padEnd(2, '0')) };
        }
        return { name, value: mode === 'amount' ? parse(value) : 0 };
      }),
    };
  }
  let preview: ReturnType<typeof allocate> | undefined;
  if (splitting) {
    try {
      preview = allocate(parse(amount), buildSplit());
    } catch {
      /* incomplete input */
    }
  }
  const smart = quick && phrase !== undefined;
  const parsed = smart ? describeExpense(phrase, todayKey, active, scale) : undefined;
  const candidates = parsed?.matches;
  const needsChoice = candidates !== undefined && candidates.length !== 1;
  const sourceId = !candidates ? id : needsChoice ? phraseSource : candidates[0]!;
  const sourceAccount = active.find((a) => a.id === sourceId);
  const sourceReady = !!sourceAccount || sourceId === 'cash' || sourceId === 'unassigned';
  const sourceLabel = sourceAccount ? accountLabel(sourceAccount) : sourceId === 'cash' ? cash : unassigned;
  const suggested = parsed ? suggestCategory(parsed.title, categories, data.rows) : undefined;
  function applyPhrase() {
    if (!parsed || !sourceReady) return;
    if (candidates) {
      setId(sourceId);
      setCard('');
      if (sourceId === 'cash' || sourceId === 'unassigned') setRepeat(false);
    }
    if (parsed.date) {
      setDate(parsed.date);
      refreshDate((v) => v + 1);
    }
    if (parsed.split) {
      setRepeat(false);
      toggleSharing(true);
      changeMode('amount');
      setPeople(parsed.split.shares.map(({ name, amountMinor }) => ({ name, value: show(amountMinor) })));
    } else if (applied && sharing) {
      toggleSharing(false);
    }
    setAmount(show(parsed.amount));
    setCategory(suggested?.id ?? '');
    setPayee(parsed.title);
    setApplied(phrase?.trim() ?? '');
    setPhrase(undefined);
    setScale(undefined);
    setError('');
  }
  const suggestions = [
    ...new Set(
      data.rows.filter((t) => t.accountId === id && t.kind === kind).map((t) => Math.abs(t.amountMinor))
    ),
  ].slice(0, 3);
  function calc() {
    try {
      const x = BigInt(parse(amount)),
        y = BigInt(parse(operand));
      const scale = BigInt(parse('1'));
      const numerator = operation === '×' ? x * y : x * scale;
      const denominator = operation === '×' ? scale : y;
      if ((operation === '×' || operation === '÷') && (!denominator || numerator % denominator !== 0n))
        throw Error();
      const n = Number(operation === '＋' ? x + y : operation === '−' ? x - y : numerator / denominator);
      assertSafeMinor(n);
      if (n < 0 || !operand) throw Error();
      setAmount(show(n));
      setOperand('');
      setError('');
    } catch {
      setError(l('invalidExpense'));
    }
  }
  function transferPreview() {
    if (!destination) return null;
    if (destination.currency !== currency || dest === id) return <p role="alert">{l('fx')}</p>;
    try {
      const n = parse(amount),
        f = parse(charge);
      return (
        <section className="tx-preview">
          <strong>{l('preview')}</strong>
          {[id, dest].map((k) => {
            const before = deriveBalance(data.rows.filter((t) => t.accountId === k));
            const original = old
              ? deriveBalance(
                  data.rows.filter(
                    (t) => t.accountId === k && (legs.some((x) => x.id === t.id) || fee?.id === t.id)
                  )
                )
              : 0;
            return (
              <p key={k}>
                {data.byId.get(k)?.name}{' '}
                <bdi dir="ltr">
                  {money(before, currency)} →{' '}
                  {money(sumMinor([before, -original, k === id ? -n : n, k === id ? -f : 0]), currency)}
                </bdi>
              </p>
            );
          })}
        </section>
      );
    } catch {
      return <p role="alert">{l('invalidExpense')}</p>;
    }
  }
  async function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (smart) {
      applyPhrase();
      return;
    }
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError('');
    const form = new FormData(ev.currentTarget);
    const val = (k: string) => String(form.get(k) ?? '').trim();
    const again = (ev.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'again';
    try {
      const n = parse(amount);
      if (n <= 0) throw Error('invalidExpense');
      if (transfer && (!destination || dest === id || destination.currency !== currency)) throw Error('fx');
      const start = readDate(val('date'), j);
      if (!start) throw Error('badDate');
      const file = form.get('receipt');
      const time = val('time');
      const baseline = new Date(old?.occurredAt ?? openedAt.current);
      const seconds =
        localTime(baseline.getTime()) === time
          ? ':' +
            String(baseline.getSeconds()).padStart(2, '0') +
            '.' +
            String(baseline.getMilliseconds()).padStart(3, '0')
          : '';
      const e: Entry = {
        kind,
        accountId: id,
        amountMinor: kind === 'adjustment' && form.has('negative') ? -n : n,
        date: start,
        time: repeat ? time : time + seconds,
        tags: val('tags')
          .split(/[,،]/)
          .map((s) => s.trim())
          .filter(Boolean),
        payee: val('title') || undefined,
        note: val('note') || undefined,
        attachments: file instanceof File && file.size ? [...files, await encode(file,form.has('compactReceipt'))] : files,
        ...(transfer
          ? { destination: dest, fee: parse(charge) }
          : { categoryId: category || undefined, cardId: card || undefined }),
        refundOfTransactionId: refund?.id ?? item?.refundOfTransactionId,
      };
      const split = splitting ? buildSplit() : undefined;
      if (applied && quick) {
        const source = active.find((a) => a.id === id);
        const rows: [string, string][] = [
          [l('amount'), digits(show(n)) + ' ' + unit(currency)],
          [text('You typed', 'متن شما'), applied],
          [l('title'), e.payee || '—'],
          [l('category'), data.catMap.get(category)?.label ?? l('uncat')],
          [l('account'), source ? accountLabel(source) : id === 'cash' ? cash : unassigned],
          [l('when'), digits(displayDate(start, j) + ' · ' + time)],
        ];
        if (repeat) rows.push([l('repeat'), l(freq)]);
        if (split) {
          const allocation = allocate(n, split);
          rows.push([text('Your share', 'سهم شما'), digits(show(allocation.own)) + ' ' + unit(currency)]);
          for (const share of allocation.shares)
            rows.push([
              text('Due from ', 'طلب از ') + share.name,
              digits(show(share.amountMinor)) + ' ' + unit(currency),
            ]);
        }
        if (
          !(await ask(text('Review expense', 'بررسی هزینه'), false, {
            rows,
            back: text('Edit', 'ویرایش'),
            confirm: repeat
              ? text('Confirm schedule', 'تأیید برنامه')
              : text('Confirm & save', 'تأیید و ثبت'),
          }))
        )
          return;
      }
      if (repeat && ['expense', 'income'].includes(kind))
        await data.api.schedule(
          e,
          {
            freq,
            interval: Number(val('interval')),
            calendar: j ? 'jalali' : 'gregorian',
            until: readDate(val('until'), j) || undefined,
            byWeekday: freq === 'weekly' ? form.getAll('days').map(Number) : undefined,
          },
          plan?.id
        );
      else if (virtual) {
        await data.api.quickExpense(
          e,
          currency,
          id === 'cash' ? 'cash' : 'unassigned',
          id === 'cash' ? cash : unassigned,
          split
        );
      } else if (split) await data.api.splitExpense(e, split);
      else await data.api.save(e, old);
      feedback(
        repeat || old
          ? l('saved')
          : split
          ? text('Expense split recorded', 'تقسیم هزینه ثبت شد')
          : kind === 'expense'
          ? text('Expense recorded', 'هزینه ثبت شد')
          : kind === 'income'
          ? text('Income recorded', 'درآمد ثبت شد')
          : kind === 'transfer'
          ? text('Transfer recorded', 'انتقال ثبت شد')
          : l('saved')
      );
      saved(again, id);
    } catch (err) {
      feedback(problem(err, l), true);
      setError(problem(err, l));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  const canRepeat = !splitting && !virtual && !old && (kind === 'expense' || kind === 'income');
  function accountLabel(a: (typeof active)[number]) {
    if (cashAccount?.id === a.id && ['Cash', 'نقدی'].includes(a.name)) return cash;
    if (unassignedAccount?.id === a.id && ['Unassigned', 'بدون حساب', 'بدون کارت'].includes(a.name))
      return unassigned;
    return a.last4 ? a.name + ' · ' + a.last4 : a.name;
  }
  const choices = active
    .filter((a) => !old || transfer || a.currency === currency)
    .map((a) => (
      <option key={a.id} value={a.id}>
        {accountLabel(a)} · {unit(a.currency)}
      </option>
    ));
  const digits = (v: string) =>
    fctx.numerals === 'arabext'
      ? v
          .replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[+d]!)
          .replaceAll(',', '٬')
          .replace('.', '٫')
      : v;
  const titleField = (
    <label>
      {l('title')}
      <Input name="title" dir="auto" value={payee} onChange={(e) => setPayee(e.target.value)} />
    </label>
  );
  const extra = (
    <>
      {' '}
      {!(quick && applied) && titleField}
      <details>
        <summary>{l('calculate')}</summary>
        <div className="tx-calc">
          <NativeSelect
            aria-label={l('calculate')}
            value={operation}
            onChange={(e) => setOperation(e.target.value)}
          >
            <option>＋</option>
            <option>−</option>
            <option>×</option>
            <option>÷</option>
          </NativeSelect>
          <Input
            dir="ltr"
            aria-label={l('amount')}
            inputMode="decimal"
            value={operand}
            onChange={(e) => setOperand(e.target.value)}
          />
          <Button type="button" onClick={calc}>
            =
          </Button>
        </div>
      </details>
    </>
  );
  const original =
    refund ??
    (item?.refundOfTransactionId ? data.rows.find((t) => t.id === item.refundOfTransactionId) : undefined);
  return (
    <form
      className={quick ? 'tx-form express' : 'tx-form'}
      onSubmit={submit}
      onKeyDown={(e) => {
        if (
          e.key === 'Enter' &&
          !e.nativeEvent.isComposing &&
          e.target instanceof HTMLInputElement &&
          (e.target.inputMode === 'decimal' || e.target.id === 'qa-amount')
        ) {
          e.preventDefault();
          if (e.target.closest('.tx-calc')) calc();
          else if (!splitting) e.currentTarget.requestSubmit();
        }
      }}
    >
      {quick && !active.length ? null : seed || refund || !active.length ? (
        <strong>{l(kind)}</strong>
      ) : (
        <div className="tx-types">
          {(['expense', 'income', 'transfer', 'adjustment'] as const).map((k) => (
            <Button
              type="button"
              key={k}
              aria-pressed={kind === k}
              onClick={() => {
                if (k === kind) return;
                if (virtual) {
                  if (active[0]!.currency !== currency) setAmount('');
                  setId(active[0]!.id);
                } else if (requested !== id) setId(id);
                setPhrase(undefined);
                setScale(undefined);
                setKind(k);
                setCategory('');
                setRepeat(false);
              }}
            >
              {l(k)}
            </Button>
          ))}
        </div>
      )}
      {original && (
        <p>
          {l('original')} · {title(original)} · {l('remaining')}{' '}
          {money(
            -original.amountMinor -
              deriveBalance(
                data.rows.filter((t) => t.refundOfTransactionId === original.id && t.id !== old?.id)
              ),
            currency
          )}
        </p>
      )}
      {quick && (
        <section className="phrase-entry" data-open={smart}>
          <Button
            type="button"
            size="sm"
            aria-expanded={smart}
            onClick={() => {
              chooseSource('');
              setPhrase(smart ? undefined : '');
              setScale(undefined);
            }}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2V9M15.5 5.5H22" />
            </svg>
            {smart ? text('Manual entry', 'ورود دستی') : text('Describe expense', 'ثبت با یک جمله')}
          </Button>
          {smart && (
            <>
              <Input
                autoFocus
                dir="auto"
                maxLength={180}
                aria-label={text('Expense description', 'جمله هزینه')}
                placeholder={text(
                  'Yesterday with card Mellat 200 pizza',
                  'دیروز با کارت ملت ۲۰۰ تومن پیتزا خریدم'
                )}
                value={phrase}
                onChange={(e) => {
                  chooseSource('');
                  setPhrase(e.target.value);
                  setScale(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    applyPhrase();
                  }
                }}
              />
              {parsed ? (
                <>
                  <strong>
                    {digits(show(parsed.amount))} {unit(currency)}
                  </strong>
                  <span>
                    <bdi>{parsed.title}</bdi> · {suggested?.label ?? l('uncat')}
                  </span>
                  <small>
                    <bdi dir="ltr">{digits(displayDate(parsed.date ?? date, j))}</bdi>
                    {sourceReady && (
                      <>
                        {' '}
                        · <bdi>{sourceLabel}</bdi>
                      </>
                    )}
                  </small>
                  {parsed.split && (
                    <dl className="phrase-shares">
                      <div>
                        <dt>{text('Your share', 'سهم شما')}</dt>
                        <dd>
                          {digits(show(parsed.split.own))} {unit(currency)}
                        </dd>
                      </div>
                      {parsed.split.shares.map((share) => (
                        <div key={share.name}>
                          <dt>
                            {text('Due from', 'طلب از')} <bdi>{share.name}</bdi>
                          </dt>
                          <dd>
                            {digits(show(share.amountMinor))} {unit(currency)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {needsChoice && (
                    <label>
                      {candidates.length
                        ? text('Several cards match. Choose one.', 'چند کارت پیدا شد. یکی را انتخاب کنید.')
                        : text(
                            'Card not found. Choose a payment source.',
                            'کارت پیدا نشد. روش پرداخت را انتخاب کنید.'
                          )}
                      <NativeSelect value={phraseSource} onChange={(e) => chooseSource(e.target.value)}>
                        <option value="" disabled>
                          {text('Choose a card', 'انتخاب کارت')}
                        </option>
                        {choices}
                        {!cashAccount && <option value="cash">{cash}</option>}
                        {!unassignedAccount && <option value="unassigned">{unassigned}</option>}
                      </NativeSelect>
                    </label>
                  )}
                  {parsed.flexible && (
                    <div className="tx-chips">
                      {(['exact', 'thousand', 'million'] as const).map((value, i) => (
                        <Button
                          type="button"
                          key={value}
                          aria-pressed={parsed.scale === value}
                          onClick={() => setScale(value)}
                        >
                          {[text('Toman', 'تومان'), text('Thousand', 'هزار'), text('Million', 'میلیون')][i]}
                        </Button>
                      ))}
                    </div>
                  )}
                  <Button type="button" variant="secondary" disabled={!sourceReady} onClick={applyPhrase}>
                    {text('Apply to expense', 'اعمال در فرم هزینه')}
                  </Button>
                </>
              ) : (
                <small>
                  {phrase.includes('سهم')
                    ? text(
                        'Use a name and amount for each share. Shares cannot exceed the total.',
                        'برای هر سهم نام و مبلغ بنویسید، مثل «۲۰۰ تومنش سهم علی بود». مجموع سهم‌ها نباید از کل بیشتر باشد.'
                      )
                    : text(
                        'Use one amount and a title, e.g. 2 million groceries. Defaults to Toman.',
                        'یک مبلغ و عنوان بنویسید، مثل «۲ میلیون خرید خونه». پیش‌فرض تومان است.'
                      )}
                </small>
              )}
            </>
          )}
        </section>
      )}
      {!smart && (
        <>
          <label className="entry-value">
            {l('amount')} · {unit(currency)}
            <Input
              className="tx-amount"
              id="qa-amount"
              style={quick && amount.length > 12 ? { fontSize: 'clamp(17px,5vw,24px)' } : undefined}
              dir="ltr"
              required
              autoFocus
              inputMode={precision(currency, toman) ? 'decimal' : 'numeric'}
              value={quick ? digits(amount) : amount}
              placeholder={digits('0')}
              onChange={(e) => {
                const v = normalizeDigits(e.target.value).replace('٫', '.');
                if (/^\d*\.?\d*$/.test(v)) {
                  setAmount(groupNumber(v));
                  setError('');
                }
              }}
            />
          </label>
          <div className="tx-chips tx-suggestions">
            {(suggestions.length && !data.prefs.private
              ? suggestions
              : (currency === 'IRR' ? [10000, 100000, 1000000] : [5, 10, 25]).map((n) => parse(String(n)))
            ).map((n) => (
              <Button type="button" key={n} onClick={() => setAmount(show(n))}>
                {digits(show(n))}
              </Button>
            ))}
          </div>
          {quick && applied && titleField}
        </>
      )}
      <label className="funding">
        {l(transfer ? 'transferFrom' : 'account')}
        <NativeSelect
          id="qa-account"
          value={id}
          disabled={!!original || (!!old && transfer)}
          onChange={(e) => {
            if ((data.byId.get(e.target.value)?.currency ?? currencyDefault) !== currency) {
              setAmount('');
              setCharge('');
            }
            if (['cash', 'unassigned'].includes(e.target.value)) setRepeat(false);
            setId(e.target.value);
            setCard('');
            setDest('');
          }}
        >
          {choices}
          {quick && (
            <>
              {!cashAccount && (
                <option value="cash">
                  {cash} · {unit(currencyDefault)}
                </option>
              )}
              {!unassignedAccount && (
                <option value="unassigned">
                  {unassigned} · {unit(currencyDefault)}
                </option>
              )}
            </>
          )}
        </NativeSelect>
      </label>
      {transfer ? (
        <>
          <label>
            {l('destination')}
            <NativeSelect required value={dest} disabled={!!old} onChange={(e) => setDest(e.target.value)}>
              <option value="">{l('destination')}</option>
              {choices.filter((x) => x.key !== id)}
            </NativeSelect>
          </label>
          <label>
            {l('fee')}
            <Input
              dir="ltr"
              inputMode="decimal"
              value={charge}
              onChange={(e) => {
                const v = normalizeDigits(e.target.value).replace('٫', '.');
                if (/^\d*\.?\d*$/.test(v)) setCharge(groupNumber(v));
              }}
            />
          </label>
          {transferPreview()}
        </>
      ) : (
        <>
          {kind === 'adjustment' && (
            <label>
              <Input type="checkbox" name="negative" defaultChecked={!!seed && seed.amountMinor < 0} />
              {l('decrease')}
            </label>
          )}
          <label className="entry-category">
            {l('category')}
            <NativeSelect value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{l('uncat')}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.parentId ? data.catMap.get(c.parentId)?.label + ' / ' : ''}
                  {c.label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <div className="category-rail" aria-label={l('recentCats')}>
            {[...new Set([...recent, ...categories])].map((c) => (
              <Button
                key={c.id}
                type="button"
                aria-pressed={category === c.id}
                onClick={() => setCategory(category === c.id ? '' : c.id)}
              >
                <span style={{ color: c.color }}>
                  {c.systemKey ? <CategoryMark name={c.systemKey} /> : c.icon}
                </span>
                <small>
                  {c.systemKey === 'dayflow.Transportation' && lang === 'en' && c.name === 'Transportation'
                    ? 'Transport'
                    : c.label}
                </small>
              </Button>
            ))}
          </div>
        </>
      )}
      {quick && !repeat && (
        <section className="expense-split">
          <Button
            type="button"
            variant="ghost"
            aria-expanded={sharing}
            onClick={() => toggleSharing(!sharing)}
          >
            {text('Split expense', 'تقسیم هزینه')} <span>{sharing ? '−' : '+'}</span>
          </Button>
          {sharing && (
            <>
              <div className="tx-chips">
                {(['equal', 'amount', 'percent'] as const).map((m, i) => (
                  <Button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => {
                      if (mode === m) return;
                      changeMode(m);
                      setPeople(people.map((p) => ({ ...p, value: '' })));
                    }}
                  >
                    {[text('Equal', 'مساوی'), text('Amounts', 'مبلغ دلخواه'), text('Percent', 'درصد')][i]}
                  </Button>
                ))}
              </div>
              <small>
                {text(
                  'Enter the others’ shares. They’ll appear in Receivables. Only your share counts as spending.',
                  'سهم دیگران به طلب‌ها اضافه می‌شود. فقط سهم شما هزینه محسوب می‌شود.'
                )}
              </small>
              {people.map((p, i) => {
                const update = (patch: Partial<typeof p>) =>
                  setPeople(people.map((row, k) => (i === k ? { ...row, ...patch } : row)));
                const label = text('Person', 'نام شخص') + ' ' + digits(String(i + 1));
                return (
                  <div key={i} className="share-row">
                    <Input
                      required
                      aria-label={label}
                      placeholder={label}
                      value={p.name}
                      onChange={(ev) => update({ name: ev.target.value })}
                    />
                    {mode !== 'equal' && (
                      <Input
                        required
                        inputMode="decimal"
                        aria-label={label + ' ' + (mode === 'percent' ? '%' : unit(currency))}
                        placeholder={mode === 'percent' ? '%' : unit(currency)}
                        value={digits(p.value)}
                        onChange={(ev) => update({ value: groupNumber(ev.target.value) })}
                      />
                    )}
                    {mode !== 'amount' && preview && (
                      <small>{money(preview.shares[i]!.amountMinor, currency)}</small>
                    )}
                    {people.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        aria-label={text('Remove', 'حذف') + ' ' + label}
                        onClick={() => setPeople(people.filter((_, k) => k !== i))}
                      >
                        ×
                      </Button>
                    )}
                  </div>
                );
              })}
              <Button
                type="button"
                variant="outline"
                onClick={() => setPeople([...people, { name: '', value: '' }])}
              >
                {text('+ Add person', '+ افزودن شخص')}
              </Button>
              {preview ? (
                <strong>
                  {text('Your share', 'سهم شما')} · {money(preview.own, currency)}
                </strong>
              ) : (
                <small>
                  {text(
                    'Enter a total and positive shares within the total.',
                    'مبلغ کل و سهم‌های مثبت را وارد کنید. مجموع سهم‌ها نباید از کل بیشتر باشد.'
                  )}
                </small>
              )}
            </>
          )}
        </section>
      )}
      {!quick && extra}
      <details open={!!old || transfer || !!plan}>
        <summary>
          {l('advanced')} · {date === todayKey ? text('Today', 'امروز') : digits(displayDate(date, j))}
        </summary>
        {quick && extra}
        <label>
          {l('description')}
          <Textarea name="note" defaultValue={seed?.note} />
        </label>
        <label>
          {l('tags')}
          <Input name="tags" defaultValue={seed?.tags.join(', ')} />
        </label>
        <label>
          {l('calendar')}
          <NativeSelect
            value={Number(j)}
            onChange={(e) => {
              try {
                const form = new FormData(e.target.form!);
                setDate(readDate(String(form.get('date')), j));
                setUntil(readDate(String(form.get('until') ?? ''), j));
                setJ(!j);
              } catch {
                setError(l('badDate'));
              }
            }}
          >
            <option value="0">{l('gregorian')}</option>
            <option value="1">{l('jalali')}</option>
          </NativeSelect>
        </label>
        <div className="tx-pair">
          <label>
            {l(repeat ? 'startDate' : 'when')}
            <Input
              key={String(j) + dateVersion}
              name="date"
              onBlur={(e) => {
                try {
                  const d = readDate(e.target.value, j);
                  if (d) setDate(d);
                } catch {
                  /* validated on submit */
                }
              }}
              dir="ltr"
              required
              calendar={j}
              defaultValue={displayDate(date, j)}
            />
          </label>
          <label>
            {l('time')}
            <Input
              type="time"
              name="time"
              required
              defaultValue={plan?.entry.time ?? localTime(old?.occurredAt ?? openedAt.current)}
            />
          </label>
        </div>
        <ReceiptInput label={l('attachment')}/>
        {files.map((_, i) => (
          <Button key={i} type="button" onClick={() => setFiles(files.filter((_, k) => k !== i))}>
            {l('remove')} · {i + 1}
          </Button>
        ))}
        {canRepeat && (
          <label>
            <Input
              disabled={!!plan}
              type="checkbox"
              checked={repeat}
              onChange={(e) => setRepeat(e.target.checked)}
            />
            {l('repeat')}
          </label>
        )}
        {repeat && (
          <>
            <p>{l('manual')}</p>
            <label>
              {l('frequency')}
              <NativeSelect value={freq} onChange={(e) => setFreq(e.target.value as typeof freq)}>
                {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((k) => (
                  <option key={k} value={k}>
                    {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('interval')}
              <Input
                type="number"
                required
                min="1"
                max="365"
                name="interval"
                defaultValue={plan?.rule.interval ?? 1}
              />
            </label>
            {freq === 'weekly' && (
              <div className="tx-chips">
                {Array.from({ length: 7 }, (_, i) => (
                  <label key={i}>
                    <Input
                      type="checkbox"
                      name="days"
                      value={i}
                      defaultChecked={plan?.rule.byWeekday?.includes(i)}
                    />
                    {new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(new Date(2023, 0, i + 1))}
                  </label>
                ))}
              </div>
            )}
            <label>
              {l('endDate')}
              <Input
                key={String(j)}
                name="until"
                dir="ltr"
                calendar={j}
                defaultValue={displayDate(until, j)}
              />
            </label>
          </>
        )}
      </details>
      <footer>
        {error && <p role="alert">{error}</p>}
        <div className="fin-row">
          <Button type="button" className="btn btn-ghost" disabled={busy} onClick={close}>
            {l('cancel')}
          </Button>
          {!old && !plan && !refund && (
            <Button
              type="submit"
              value="again"
              className="btn btn-subtle"
              disabled={smart || busy || (splitting && (!preview || people.some((p) => !p.name.trim())))}
            >
              {l('again')}
            </Button>
          )}
          <Button
            type="submit"
            className="btn btn-primary"
            disabled={smart || busy || (splitting && (!preview || people.some((p) => !p.name.trim())))}
          >
            {quick && applied ? text('Review', 'بررسی') : l('save')}
          </Button>
        </div>
      </footer>
    </form>
  );
}
