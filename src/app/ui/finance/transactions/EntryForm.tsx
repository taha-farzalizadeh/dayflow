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
export async function encode(file: File) {
  if (
    file.size > 2 * 1024 * 1024 ||
    !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)
  )
    throw Error('fileError');
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(Error('fileError'));
    r.readAsDataURL(file);
  });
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
    unassigned = text('Unassigned', 'بدون حساب');
  const [kind, setKind] = useState<Entry['kind']>(
    draft.transfer
      ? 'transfer'
      : refund
        ? 'refund'
        : seed?.kind === 'opening'
          ? 'adjustment'
          : (seed?.kind ?? 'expense'),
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
          undefined,
        )?.accountId,
      ].find((x) => (quick && (x === 'cash' || x === 'unassigned')) || active.some((a) => a.id === x)) ??
      active[0]?.id ??
      'unassigned',
  );
  const mapped = (key: string) =>
    active.find(
      (a) =>
        a.kind === 'cash' &&
        a.currency === currencyDefault &&
        a.id ===
          data.quickAccounts.find((x) => x.key === 'finance.quick.' + key + '.' + currencyDefault)?.value,
    );
  const cashAccount = mapped('cash'),
    unassignedAccount = mapped('unassigned');
  const id =
    quick && ['cash', 'unassigned'].includes(requested) ? (mapped(requested)?.id ?? requested) : requested;
  const [dest, setDest] = useState(target?.accountId ?? '');
  const [amount, setAmount] = useState(() =>
    seed ? groupNumber(decimal(Math.abs(seed.amountMinor), data.byId.get(id)?.currency ?? 'IRR', toman)) : '',
  );
  const [charge, setCharge] = useState(
    fee ? groupNumber(decimal(-fee.amountMinor, data.byId.get(id)?.currency ?? 'IRR', toman)) : '',
  );
  const initialCategory = seed?.categoryId ?? refund?.categoryId ?? '';
  const [category, setCategory] = useState(
    !old && data.catMap.get(initialCategory)?.archivedAt ? '' : initialCategory,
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
      c.kind === (kind === 'income' ? 'income' : 'expense') && (!c.archivedAt || c.id === old?.categoryId),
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
  const cards = data.cards.filter(
    (c) =>
      c.accountId === id &&
      ((!c.archivedAt &&
        c.status === 'active' &&
        (!c.expiryYear || new Date(c.expiryYear, c.expiryMonth!, 1) > new Date())) ||
        old?.cardId === c.id),
  );
  const parse = (s: string) => parseDisplayAmount(s, currency, toman);
  const show = (n: number) => groupNumber(decimal(n, currency, toman).replace(/\.0+$/, ''));
  const suggestions = [
    ...new Set(
      data.rows.filter((t) => t.accountId === id && t.kind === kind).map((t) => Math.abs(t.amountMinor)),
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
  function preview() {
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
                    (t) => t.accountId === k && (legs.some((x) => x.id === t.id) || fee?.id === t.id),
                  ),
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
        attachments: file instanceof File && file.size ? [...files, await encode(file)] : files,
        ...(transfer
          ? { destination: dest, fee: parse(charge) }
          : { categoryId: category || undefined, cardId: card || undefined }),
        refundOfTransactionId: refund?.id ?? item?.refundOfTransactionId,
      };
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
          plan?.id,
        );
      else if (virtual) {
        await data.api.quickExpense(
          e,
          currency,
          id === 'cash' ? 'cash' : 'unassigned',
          id === 'cash' ? cash : unassigned,
        );
        saved(again, id);
        return;
      } else await data.api.save(e, old);
      saved(again, id);
    } catch (err) {
      setError(problem(err, l));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  }
  const canRepeat = !virtual && !old && (kind === 'expense' || kind === 'income');
  function accountLabel(a: (typeof active)[number]) {
    if (cashAccount?.id === a.id && ['Cash', 'نقدی'].includes(a.name)) return cash;
    if (unassignedAccount?.id === a.id && ['Unassigned', 'بدون حساب'].includes(a.name)) return unassigned;
    return a.name;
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
  const extra = (
    <>
      {' '}
      <label>
        {l('title')}
        <Input name="title" defaultValue={seed?.payee} />
      </label>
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
          else e.currentTarget.requestSubmit();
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
                data.rows.filter((t) => t.refundOfTransactionId === original.id && t.id !== old?.id),
              ),
            currency,
          )}
        </p>
      )}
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
          {preview()}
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
        {!transfer && cards.length > 0 && (
          <label>
            {l('card')}
            <NativeSelect value={card} onChange={(e) => setCard(e.target.value)}>
              <option value="">{l('none')}</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id === data.prefs.card ? '★ ' : ''}
                  {c.nickname}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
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
              key={String(j)}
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
              type={j ? 'text' : 'date'}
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
        <label>
          {l('attachment')}
          <Input type="file" name="receipt" accept="image/png,image/jpeg,image/webp,application/pdf" />
        </label>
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
                type={j ? 'text' : 'date'}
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
            <Button type="submit" value="again" className="btn btn-subtle" disabled={busy}>
              {l('again')}
            </Button>
          )}
          <Button type="submit" className="btn btn-primary" disabled={busy}>
            {l('save')}
          </Button>
        </div>
      </footer>
    </form>
  );
}
