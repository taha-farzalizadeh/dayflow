import { normalizeDigits } from '../../../../core/domain/money';
import { Button, Input, NativeSelect, Textarea } from '../../Controls';
import { useState } from 'react';

import { uuidv7 } from '../../../../core/domain/ids';

import {
  monthlyLoanParts,
  repaymentPlan,
  type Debt,
  type Part,
  type ScheduleSpec,
} from '../../../../modules/finance';
import {
  AccountFields,
  Money,
  DateInput,
  Editor,
  Receipt,
  attachment,
  Pair,
  category,
  sum,
  type Tools,
  type C,
  type RecordView,
} from './model';
type Row = {
  id?: string;
  date: string;
  amount: string;
  interest: string;
  fee: number;
  locked?: boolean;
  partial?: boolean;
  penalty?: string;
};
function rowsOf(parts: Row[], u: Tools, c: C) {
  return parts.map((p) => {
    const amountMinor = u.parse(p.amount, c),
      interestComponentMinor = u.parse(p.interest, c);
    return {
      id: p.id,
      penaltyMinor: p.penalty ? u.parse(p.penalty, c) : undefined,
      dueDate: u.read(p.date),
      amountMinor,
      principalComponentMinor: amountMinor - interestComponentMinor - p.fee,
      interestComponentMinor,
      financingMinor: p.fee,
    };
  });
}
function Rows({
  u,
  c,
  rows,
  set,
  simple = false,
}: {
  simple?: boolean;
  u: Tools;
  c: C;
  rows: Row[];
  set: (r: Row[]) => void;
}) {
  const { l, w } = u;
  return (
    <div>
      {rows.map((r, i) => {
        const patch = (change: Partial<Row>) => set(rows.map((x) => (x === r ? { ...x, ...change } : x)));
        return (
          <fieldset disabled={r.locked} key={r.id ?? i}>
            <legend>
              {u.num(i + 1)} {r.locked ? '✓' : ''}
            </legend>
            <DateInput u={u} title={w('due')} value={r.date} change={(date) => patch({ date })} />
            <fieldset disabled={r.partial} style={{ padding: 0, border: 0, margin: 0 }}>
              <div className="fields">
                <Money
                  u={u}
                  c={c}
                  title={l('Total', 'مجموع')}
                  value={r.amount}
                  change={(amount) => patch({ amount })}
                />
                {!simple && (
                  <Money
                    u={u}
                    c={c}
                    title={l('Included interest', 'سود لحاظ شده')}
                    value={r.interest}
                    change={(interest) => patch({ interest })}
                  />
                )}
              </div>
              {!simple && r.penalty !== undefined && !r.locked && !r.partial && (
                <Money
                  u={u}
                  c={c}
                  title={l(
                    'Late charge · blank for automatic, 0 to waive',
                    'جریمه · خالی برای خودکار، صفر برای بخشش',
                  )}
                  value={r.penalty}
                  change={(penalty) => patch({ penalty })}
                />
              )}
              {!!r.fee && (
                <small>
                  {l('Included cost', 'هزینه لحاظ شده')} · {u.money(r.fee, c)}
                </small>
              )}
              {!r.locked && !r.fee && (
                <Button type="button" onClick={() => set(rows.filter((x) => x !== r))}>
                  {w('remove')}
                </Button>
              )}
            </fieldset>
          </fieldset>
        );
      })}
      <Button
        type="button"
        onClick={() => set([...rows, { date: u.dateValue(u.today), amount: '', interest: '', fee: 0 }])}
      >
        + {l('Add installment', 'افزودن قسط')}
      </Button>
    </div>
  );
}
export function Schedule({
  only,
  u,
  r,
  close,
  saved,
}: {
  only?: string;
  u: Tools;
  r: RecordView;
  close: () => void;
  saved: () => void;
}) {
  const { d, lines } = r,
    c = d.currency,
    [rows, set] = useState<Row[]>(() =>
      lines.map((x) => ({
        id: x.installmentId,
        date: u.dateValue(x.dueDate),
        amount: u.input(x.amountMinor, c),
        interest: u.input(x.part.interestComponentMinor ?? 0, c),
        fee: x.part.financingMinor ?? 0,
        locked: !x.owedMinor,
        partial: !!x.paidMinor,
        penalty:
          x.dueDate <= u.today
            ? x.part.penaltyMinor !== undefined
              ? u.input(x.part.penaltyMinor, c)
              : ''
            : undefined,
      })),
    );
  const single = rows.find((x) => x.id === only);
  let diff;
  try {
    diff = r.q.scheduledTotalMinor - sum(rows.map((x) => u.parse(x.amount, c)));
  } catch {}
  return (
    <Editor
      title={u.l('Adjust schedule', 'تغییر برنامه پرداخت')}
      u={u}
      close={close}
      save={async () => {
        await u.api.schedule(d, rowsOf(rows, u, c), u.today);
        saved();
      }}
    >
      <Pair a={u.l('Contract total', 'جمع قرارداد')} b={u.money(r.q.scheduledTotalMinor, c)} />
      <Pair
        a={
          d.manualInstallments
            ? u.l('Updated total', 'جمع جدید')
            : u.l('Difference · must be zero', 'اختلاف · باید صفر باشد')
        }
        b={
          diff === undefined ? '—' : u.money(d.manualInstallments ? r.q.scheduledTotalMinor - diff : diff, c)
        }
      />
      {single ? (
        <Money
          u={u}
          c={c}
          required
          title={u.l('Amount due', 'مبلغ این قسط') + ' · ' + single.date}
          value={single.amount}
          change={(amount) => set(rows.map((row) => (row === single ? { ...row, amount } : row)))}
        />
      ) : (
        <Rows simple={d.manualInstallments} u={u} rows={rows} set={set} c={c} />
      )}
    </Editor>
  );
}
export function Contract({
  u,
  current,
  close,
  saved,
  startKind,
}: {
  u: Tools;
  startKind: ReturnType<typeof category>;
  current?: Debt;
  close: () => void;
  saved: (id: string, c: C) => void;
}) {
  const { l, w, label, data } = u,
    d = current;
  const [kind, choose] = useState<ReturnType<typeof category>>(d ? category(d) : startKind),
    c: C = d?.currency ?? 'IRR';
  const [account, select] = useState(d?.accountId ?? ''),
    [card, setCard] = useState(d?.cardId ?? ''),
    [start, begin] = useState(u.dateValue(d?.startDate ?? u.today)),
    [first, due] = useState('');
  const [total, amount] = useState(''),
    [down, advance] = useState(''),
    [count, n] = useState('1'), [prior, setPrior] = useState(''),
    [frequency, period] = useState<ScheduleSpec['frequency']>('monthly'),
    [mode, interest] = useState<'flat' | 'none' | 'declining'>('none'),
    [rate, apr] = useState(''),
    [fee, cost] = useState(''),
    [rows, set] = useState<Row[] | null>(null);
  const [request] = useState(() => uuidv7()),
    [party, person] = useState(d?.partyId ?? ''),
    [remind, alarm] = useState(d?.reminders?.enabled ?? true);
  const loan = kind === 'loan',
    purchase = kind === 'installment',
    personal = kind === 'i_owe' || kind === 'owed_to_me';
  const contacts = new Map(
    data.records.filter((r) => r.d.counterparty).map((r) => [r.d.partyId ?? r.d.id, r.d]),
  );
  function plan() {
    const startDate = u.read(start),
      calendar = u.j ? ('jalali' as const) : ('gregorian' as const);
    const custom = rows
      ? rowsOf(rows, u, c)
      : loan
        ? monthlyLoanParts(u.parse(total, c), +count, u.read(first), calendar)
        : undefined;
    const principalMinor = loan
      ? sum(custom!.map((x) => x.amountMinor))
      : sum([u.parse(total, c), -(purchase ? u.parse(down, c) : 0)]);
    const firstDate = first ? u.read(first) : personal ? startDate : undefined;
    const annualRateBps = mode === 'none' || rows ? 0 : u.parse(rate, 'USD');
    const spec = {
      startDate,
      principalMinor,
      calendar,
      count: rows ? rows.length : +count,
      frequency,
      firstDate,
      interest: { mode: rows ? ('none' as const) : mode, annualRateBps },
    };
    const feeMinor = u.parse(fee, c),
      downMinor = purchase ? u.parse(down, c) : 0;
    if (downMinor < 0 || principalMinor <= 0 || !startDate || annualRateBps < 0 || annualRateBps > 1000000)
      throw Error('schedule');
    const parts = repaymentPlan(spec, feeMinor, custom);
    if (loan && (!Number.isInteger(+prior) || +prior < 0 || +prior >= parts.length)) throw Error('schedule');
    return { spec, parts, feeMinor, downMinor, noDeadline: personal && !first && !rows && +count === 1 };
  }
  let preview: ReturnType<typeof plan> | undefined;
  if (!d && total)
    try {
      preview = plan();
    } catch {}
  async function save(f: FormData) {
    const v = (k: string) => String(f.get(k) ?? '').trim(),
      file = await attachment(f);
    const name = v('title') || v('party');
    const beforeDays = [...new Set(f.getAll('before').map(Number))];
    if (!name || (personal && !v('party')) || (remind && !beforeDays.length)) throw Error();
    const terms = {
      name,
      partyId: party || uuidv7(),
      counterparty: v('party'),
      notes: v('notes'),
      description: v('description'),
      cardId: card || undefined,
      accountId: account || undefined,
      attachments: [...(d?.attachments ?? []), ...(file ? [file] : [])],
      reminderTime: v('time'),
      reminders: { enabled: remind, beforeDays },
    };
    if (d) {
      await u.api.revise(d, terms);
      saved(d.id, c);
      return;
    }
    const { parts, spec, downMinor, feeMinor, noDeadline } = plan();
    const late = u.parse(v('late'), c);
    if (late < 0 || (late && noDeadline)) throw Error();
    const id = await u.api.create({
      ...terms,
      ...spec,
      parts,
      downMinor,
      feeMinor,
      noDeadline,
      request,
      type: personal ? 'personal' : purchase ? 'installment' : 'loan',
      direction: kind === 'owed_to_me' ? 'owed_to_me' : 'i_owe',
      currency: c,
      schedule: rows || noDeadline ? undefined : { count: spec.count, frequency },
      lateFee: late ? { flatMinor: late, graceDays: +v('grace') } : undefined,
      priorCount: loan ? +prior : 0,
      manualInstallments: loan || undefined,
      fund: !loan && f.has('fund'),
    });
    saved(id, c);
  }
  return (
    <Editor
      title={d ? l('Edit agreement', 'ویرایش قرارداد') : l('New agreement', 'قرارداد جدید')}
      u={u}
      save={save}
      close={close}
    >
      {!d && (
        <div className="ob-switch">
          {(['installment', 'loan', 'i_owe', 'owed_to_me'] as const).map((k) => (
            <Button
              type="button"
              key={k}
              aria-pressed={k === kind}
              onClick={() => {
                if (k === kind) return;
                if (loan || k === 'loan') {
                  amount('');
                  period('monthly');
                }
                choose(k);
                set(null);
                n('1');setPrior('');
                interest('none');
                cost('');
                due('');
              }}
            >
              {label[k]}
            </Button>
          ))}
        </div>
      )}
      <label>
        {l('Title', 'عنوان')}
        <Input name="title" required={!personal} defaultValue={d?.name} />
      </label>
      {contacts.size > 0 && (
        <label>
          {l('Reuse counterparty', 'انتخاب طرف حساب')}
          <NativeSelect value={party} onChange={(e) => person(e.target.value)}>
            <option value="">{l('New contact', 'طرف حساب جدید')}</option>
            {[...contacts].map(([id, x]) => (
              <option key={id} value={id}>
                {x.counterparty} · {x.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      <label>
        {personal
          ? l('Person or organization', 'شخص یا سازمان')
          : purchase
            ? l('Seller', 'فروشنده')
            : l('Lender', 'وام‌دهنده')}
        <Input
          key={party}
          required={personal}
          name="party"
          defaultValue={
            contacts.get(party)?.counterparty ?? (party === d?.partyId ? d?.counterparty : undefined)
          }
        />
      </label>
      {!d && (
        <>
          {(!loan || !rows) && (
            <div className="fields">
              <Money
                u={u}
                c={c}
                required
                title={
                  loan
                    ? l('Monthly payment', 'مبلغ قسط ماهانه')
                    : purchase
                      ? l('Purchase price', 'قیمت خرید')
                      : l('Principal', 'اصل مبلغ')
                }
                value={total}
                change={amount}
              />
            </div>
          )}
          {purchase && (
            <Money u={u} c={c} title={l('Down payment', 'پیش‌پرداخت')} value={down} change={advance} />
          )}
          <DateInput u={u} title={w('start')} value={start} change={begin} />
          {!rows && (
            <>
              <div className="fields">
                <label>
                  {l('Total installments', 'تعداد کل اقساط')}
                  <Input
                    required
                    inputMode="numeric"
                    value={count}
                    onChange={(e) => n(normalizeDigits(e.target.value))}
                  />
                </label>
                {loan && <label>{l('Already paid', 'تعداد اقساط پرداخت‌شده')}
                  <Input inputMode="numeric" placeholder="0" value={prior} onChange={e=>setPrior(normalizeDigits(e.target.value))}/>
                </label>}
                {!loan && (
                  <label>
                    {l('Frequency', 'دوره پرداخت')}
                    <NativeSelect
                      value={frequency}
                      onChange={(e) => period(e.target.value as typeof frequency)}
                    >
                      <option value="monthly">{w('monthly')}</option>
                      <option value="weekly">{w('weekly')}</option>
                      <option value="biweekly">{l('Every two weeks', 'هر دو هفته')}</option>
                    </NativeSelect>
                  </label>
                )}
              </div>
              <DateInput
                u={u}
                required={loan || (personal && +count > 1)}
                title={
                  loan
                    ? l('First due date', 'سررسید اولین قسط')
                    : personal
                      ? l('Due date · optional for one payment', 'سررسید · اختیاری برای یک پرداخت')
                      : l('First due date · defaults to one period later', 'سررسید اول · پیش‌فرض یک دوره بعد')
                }
                value={first}
                change={value=>{due(value);if(loan)try{if(value && (start===first || u.read(value)<u.read(start)))begin(value)}catch{}}}
              />
            </>
          )}
          {loan && !rows && prior && (!Number.isInteger(+prior)||+prior < 0||+prior >= +count) && <p role="alert">{l('Already paid must be less than the total number of installments.', 'تعداد اقساط پرداخت‌شده باید کمتر از تعداد کل اقساط باشد.')}</p>}
          {loan && +prior > 0 && <div className="ob-preview">
            <small>{l('Use the original first due date. Earlier payments do not change card balances.', 'سررسید اولین قسط وام را وارد کنید. پرداخت‌های قبلی از کارت کسر نمی‌شوند.')}</small>
            {preview && <><Pair a={l('Next unpaid installment','اولین قسط پرداخت‌نشده')} b={u.format(preview.parts[+prior]!.dueDate)}/>
            <Pair a={l('Remaining','مانده وام')} b={u.money(sum(preview.parts.slice(+prior).map(x=>x.amountMinor)),c)}/></>}
          </div>}
          {!loan && (
            <details>
              <summary>{l('Interest & fees', 'سود و کارمزد')}</summary>
              {!rows && (
                <>
                  <label>
                    {l('Interest method', 'روش سود')}
                    <NativeSelect value={mode} onChange={(e) => interest(e.target.value as typeof mode)}>
                      <option value="none">{l('Interest free', 'بدون سود')}</option>
                      <option value="flat">{l('Flat', 'ثابت')}</option>
                      <option value="declining">{l('Declining balance', 'مانده نزولی')}</option>
                    </NativeSelect>
                  </label>
                  {mode !== 'none' && (
                    <label>
                      {l('Annual rate (%)', 'نرخ سالانه (٪)')}
                      <Input
                        inputMode="decimal"
                        required
                        value={rate}
                        onChange={(e) => apr(e.target.value)}
                      />
                    </label>
                  )}
                  <Money
                    u={u}
                    c={c}
                    title={l('Financing fee · first installment', 'کارمزد تأمین مالی · قسط اول')}
                    value={fee}
                    change={cost}
                  />
                </>
              )}
              <Money u={u} c={c} title={l('Fixed late fee per installment', 'جریمه ثابت هر قسط')} id="late" />
              <label>
                {l('Grace days', 'روزهای مهلت')}
                <Input name="grace" type="number" min="0" defaultValue="0" />
              </label>
            </details>
          )}
          <Button
            type="button"
            disabled={loan && !rows && !preview}
            onClick={() =>
              set(
                rows
                  ? null
                  : (preview?.parts.map((p) => ({
                      date: u.dateValue(p.dueDate),
                      amount: u.input(p.amountMinor, c),
                      interest: u.input(p.interestComponentMinor, c),
                      fee: p.financingMinor,
                    })) ?? []),
              )
            }
          >
            {rows ? l('Use equal installments', 'اقساط مساوی') : l('Customize schedule', 'برنامه سفارشی')}
          </Button>
          {rows && <Rows simple={loan} u={u} c={c} rows={rows} set={set} />}
          {preview ? (
            <div className="ob-preview">
              {!loan && (
                <Pair a={l('Financed', 'مبلغ تأمین شده')} b={u.money(preview.spec.principalMinor, c)} />
              )}
              <Pair
                a={l('Total repayment', 'کل بازپرداخت')}
                b={u.money(sum(preview.parts.map((p) => p.amountMinor)), c)}
              />
              <details>
                <summary>
                  {label.installment} · {u.num(preview.parts.length)}{' '}
                  {preview.parts.some((p) => p.amountMinor !== preview!.parts[0]!.amountMinor)
                    ? l('· First payment', '· اولین قسط')
                    : '×'}{' '}
                  {u.money(preview.parts[0]!.amountMinor, c)}
                </summary>
                {preview.parts.map((p, i) => (
                  <Pair
                    key={i}
                    a={preview.noDeadline ? w('noDate') : u.format(p.dueDate)}
                    b={u.money(p.amountMinor, c)}
                  />
                ))}
              </details>
            </div>
          ) : (
            total &&
            (!loan || first || rows) && (
              <p role="alert">
                {l(
                  'Check the amount, dates and installment total.',
                  'مبلغ، تاریخ و جمع اقساط را بررسی کنید.',
                )}
              </p>
            )
          )}
        </>
      )}
      <AccountFields {...{ u, c, account, select, card, setCard }} />
      {!d && !loan && account && (!purchase || !!preview?.downMinor) && (
        <label>
          <Input type="checkbox" name="fund" />
          {purchase
            ? l('Post down payment as spending', 'ثبت پیش‌پرداخت به عنوان هزینه')
            : kind === 'owed_to_me'
              ? l('Deduct the amount lent', 'کسر مبلغ پرداختی از کارت')
              : l('Deposit borrowed funds', 'واریز اصل مبلغ به کارت')}
        </label>
      )}
      <details>
        <summary>
          {w('reminder')} · {w('notes')}
        </summary>
        <label>
          <Input type="checkbox" checked={remind} onChange={(e) => alarm(e.target.checked)} />
          {w('reminder')}
        </label>
        <div className="cluster">
          {[0, 1, 3, 7].map((a) => (
            <label key={a}>
              <Input
                type="checkbox"
                name="before"
                value={a}
                defaultChecked={(d?.reminders?.beforeDays ?? [0]).includes(a)}
              />
              {a ? u.num(a) + ' ' + l('days before', 'روز قبل') : w('due')}
            </label>
          ))}
        </div>
        <label>
          {w('time')}
          <Input type="time" name="time" required defaultValue={d?.reminderTime ?? '09:00'} />
        </label>
        <label>
          {w('notes')}
          <Textarea name="description" defaultValue={d?.description} />
        </label>
        <label>
          {l('Notes', 'یادداشت‌ها')}
          <Textarea name="notes" defaultValue={d?.notes} />
        </label>
        <Receipt u={u} />
      </details>
    </Editor>
  );
}
