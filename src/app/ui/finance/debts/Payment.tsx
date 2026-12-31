import { ask } from '../../Confirm';
import { Input, NativeSelect, Textarea } from '../../Controls';
import { useState, useEffect } from 'react';
import { liveQuery } from 'dexie';
import { useLiveData } from '../../hooks';
import { uuidv7 } from '../../../../core/domain/ids';
import { accountBalance, createDebtService, allocatePayment } from '../../../../modules/finance';
import { clock, at } from '../../calendar/data';
import {
  AccountFields,
  Money,
  DateInput,
  Editor,
  Receipt,
  attachment,
  Pair,
  sum,
  type Tools,
  type RecordView,
} from './model';
export function Payment({
  u,
  r,
  initial,
  close,
  saved,
}: {
  u: Tools;
  r: RecordView;
  initial: string;
  close: () => void;
  saved: () => void;
}) {
  const { d, q } = r,
    c = d.currency,
    { l, w, db, data } = u,
    incoming = d.direction === 'owed_to_me';
  const accounts = data.accounts.filter((a) => !a.archivedAt && a.currency === c);
  const [account, select] = useState(
      accounts.find((a) => a.id === d.accountId)?.id ??
        accounts.find((a) => a.id === data.prefs.account)?.id ??
        accounts[0]?.id ??
        '',
    ),
    [card, setCard] = useState(
      data.cards.find(
        (a) => a.id === d.cardId && a.accountId === account && a.status === 'active' && !a.archivedAt,
      )?.id ?? '',
    );
  const [submitted, posted] = useState(false);
  useEffect(() => {
    if (submitted && r.tx.some((t) => t.clientRequestId === request)) saved();
  }, [submitted, r]);
  const [request] = useState(() => uuidv7()),
    [date, change] = useState(u.dateValue(u.today)),
    [target, choose] = useState(initial),
    [value, enter] = useState<string>(),
    [fee, cost] = useState(''),
    [discount, reduce] = useState('');
  let day = '';
  try {
    day = u.read(date);
  } catch {}
  const { data: preview } = useLiveData(
    () =>
      liveQuery(async () => ({
        day,
        account,
        q: await createDebtService(db).quote(d.id, day || u.today),
        balance: account ? await accountBalance(db, account) : 0,
      })),
    [db, d.id, day, account],
  );
  const quote = preview?.q ?? q,
    all = target === 'all',
    settle = target === 'settle',
    targetId = all || settle ? undefined : target;
  const rows = quote.lines.filter((x) => x.owedMinor && (!targetId || x.installmentId === targetId));
  const cash = (n: number) => u.money(n, c);
  let amount = 0,
    feeMinor = 0,
    discountMinor = 0,
    valid = false,
    allocations: ReturnType<typeof allocatePayment> = [];
  try {
    feeMinor = u.parse(fee, c);
    discountMinor = settle ? u.parse(discount, c) : 0;
    amount =
      value !== undefined
        ? u.parse(value, c)
        : settle || all
          ? quote.outstandingMinor - discountMinor
          : (rows[0]?.owedMinor ?? 0);
    allocations = allocatePayment(
      rows.map((x) => ({ ...x, id: x.installmentId })),
      amount,
    );
    sum([preview?.balance ?? 0, incoming ? amount : -amount, -feeMinor]);
    valid =
      !!account &&
      preview?.account === account &&
      !!day &&
      day === preview.day &&
      day <= u.today &&
      day >= d.startDate &&
      discountMinor >= 0 &&
      feeMinor >= 0 &&
      (!settle || amount + discountMinor === quote.outstandingMinor);
  } catch {}
  const action = incoming ? l('Record receipt', 'ثبت دریافت') : l('Record payment', 'ثبت پرداخت');
  return (
    <Editor
      u={u}
      title={action}
      action={action}
      close={close}
      disabled={!valid || submitted}
      save={async (f) => {
        if (!valid || !preview) throw Error();
        if (settle && !(await ask(l('Settle this agreement?', 'تسویه کامل انجام شود؟')))) return;
        await u.api.pay({
          clientRequestId: request,
          accountId: account,
          cardId: card || undefined,
          debtId: d.id,
          date: day,
          occurredAt: at(day, String(f.get('time'))),
          targetId,
          note: String(f.get('note') ?? ''),
          amountMinor: amount,
          fee: feeMinor,
          discount: discountMinor,
          receipt: await attachment(f),
          balance: preview.balance,
          expected: quote.outstandingMinor,
        });
        posted(true);
      }}
    >
      <h2>{d.name}</h2>
      <label>
        {l('Apply to', 'تخصیص به')}
        <NativeSelect
          value={target}
          onChange={(e) => {
            choose(e.target.value);
            enter(undefined);
            reduce('');
          }}
        >
          <option value="all">{l('Multiple · oldest first', 'چند قسط · از قدیمی‌ترین')}</option>
          <option value="settle">{l('Full settlement', 'تسویه کامل')}</option>
          {r.lines
            .filter((x) => x.owedMinor)
            .map((x) => (
              <option key={x.installmentId} value={x.installmentId}>
                {u.num(x.idx + 1)} · {d.noDeadline ? w('noDate') : u.format(x.dueDate)} · {cash(x.owedMinor)}
              </option>
            ))}
        </NativeSelect>
      </label>
      {settle && (
        <>
          <Pair
            a={l('Scheduled balance', 'مانده قرارداد')}
            b={cash(
              sum(
                quote.lines.map((x) =>
                  Math.max(0, x.amountMinor - Math.max(0, x.paidMinor - x.lateFeeMinor)),
                ),
              ),
            )}
          />
          <Pair
            a={l('Outstanding principal', 'مانده اصل')}
            b={cash(
              sum(
                quote.lines.map((x) =>
                  Math.min(
                    x.owedMinor,
                    r.lines.find((y) => y.installmentId === x.installmentId)?.part.principalComponentMinor ??
                      x.amountMinor,
                  ),
                ),
              ),
            )}
          />
          <Pair a={w('remaining')} b={cash(quote.outstandingMinor)} />
          <Money
            u={u}
            c={c}
            title={l('Agreed discount', 'تخفیف توافقی')}
            value={discount}
            change={(s) => {
              reduce(s);
              enter(undefined);
            }}
          />
        </>
      )}
      {targetId && rows[0] && <Pair a={l('Due now', 'مانده این قسط')} b={cash(rows[0].owedMinor)} />}
      <div className="ob-amount">
        <Money
          u={u}
          c={c}
          title={incoming ? l('Received', 'دریافتی') : l('Amount paid', 'مبلغ پرداخت‌شده')}
          required
          value={value ?? u.input(amount, c)}
          change={enter}
        />
      </div>
      <AccountFields {...{ u, c, account, select, card, setCard }} required />
      <div className="fields">
        <DateInput u={u} title={l('Payment date', 'تاریخ پرداخت')} value={date} change={change} />
        <label>
          {l('Time', 'ساعت')}
          <Input name="time" required type="time" defaultValue={clock(Date.now())} />
        </label>
      </div>
      <details>
        <summary>
          {d.type === 'loan'
            ? l('Notes & receipt', 'یادداشت و رسید')
            : l('Fees, notes & receipt', 'کارمزد، یادداشت و رسید')}
        </summary>
        {d.type !== 'loan' && (
          <Money
            u={u}
            c={c}
            title={l('Additional fee paid', 'کارمزد پرداختی اضافه')}
            value={fee}
            change={cost}
          />
        )}
        <label>
          {w('notes')}
          <Textarea name="note" />
        </label>
        <Receipt u={u} />
      </details>
      {!account ? (
        <p role="alert">
          {l('Create an active account in this currency first.', 'ابتدا یک حساب فعال با این ارز ایجاد کنید.')}
        </p>
      ) : !valid ? (
        <p role="alert">
          {l(
            'Check the date and amount. Payments cannot exceed the balance due.',
            'تاریخ و مبلغ را بررسی کنید. پرداخت بیش از مانده مجاز نیست.',
          )}
        </p>
      ) : (
        preview && (
          <div className="ob-preview">
            <Pair a={l('Account before', 'موجودی قبل')} b={cash(preview.balance)} />
            <Pair
              a={l('Account after', 'موجودی بعد')}
              b={cash(preview.balance + (incoming ? amount : -amount) - feeMinor)}
            />
            <Pair
              a={l('Outstanding after', 'مانده بدهی بعد')}
              b={cash(quote.outstandingMinor - amount - discountMinor)}
            />
            {!settle &&
              allocations.map((a) => (
                <Pair
                  key={a.id}
                  a={u.num(rows.find((x) => x.installmentId === a.id)!.idx + 1) + ' · ' + w('remaining')}
                  b={cash(rows.find((x) => x.installmentId === a.id)!.owedMinor - a.appliedMinor)}
                />
              ))}
          </div>
        )
      )}
    </Editor>
  );
}
