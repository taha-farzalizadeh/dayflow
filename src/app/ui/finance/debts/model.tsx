import { Button, Input, NativeSelect } from '../../Controls';
import { useMemo, useState, useRef, type ReactNode, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import { useLiveData } from '../../hooks';
import { useApp } from '../../context';
import { useCal, at } from '../../calendar/data';
import { Sheet } from '../../planner/common';
import { useText } from '../../planner/words';
import { fmtToman, currencyLabel, fmtMoney } from '../../format';
import {
  FinanceEnhancedService,
  obligations,
  buildQuote,
  type Debt,
  type Installment,
  type Transaction,
  type QuoteLine,
  type PaymentQuote,
} from '../../../../modules/finance';
import { sumMinor, parseDisplayAmount, normalizeDigits } from '../../../../core/domain/money';
import { decimal, readDate, displayDate } from '../transactions/model';
import { encode } from '../transactions/EntryForm';
export type C = Debt['currency'];
export const sum = sumMinor;
export type Line = QuoteLine & { part: Installment };
export type RecordView = { d: Debt; q: PaymentQuote; lines: Line[]; tx: Transaction[] };
export const pct = (a: number, b: number) =>
  b ? Number((BigInt(a) * 100n + BigInt(b) / 2n) / BigInt(b)) : 0;
export const category = (d: Debt) => (d.type === 'personal' ? d.direction : d.type);
export function useRecords() {
  const {
    services: { db, finance },
    todayKey,
  } = useApp();
  return useLiveData(
    () =>
      liveQuery(async () => {
        const a = new FinanceEnhancedService(db);
        const [accounts, cards, prefs, debts] = await Promise.all([
          finance.accounts.getAll(),
          a.cards.getAll(),
          a.preferences(),
          finance.debts.getAll(),
        ]);
        const ids = debts.map((d) => d.id);
        const [parts, tx] = await Promise.all([
          db.table<Installment>('installments').where('debtId').anyOf(ids).toArray(),
          db.table<Transaction>('transactions').where('debtId').anyOf(ids).toArray(),
        ]);
        const byId = new Map(parts.map((p) => [p.id, p]));
        const perDebt = new Map<string, Installment[]>(),
          paid = new Map<string, number>();
        for (const i of parts)
          if (!i.deletedAt) {
            const list = perDebt.get(i.debtId) ?? [];
            list.push(i);
            perDebt.set(i.debtId, list);
          }
        for (const t of tx)
          if (!t.deletedAt && t.installmentId)
            paid.set(t.installmentId, sum([paid.get(t.installmentId) ?? 0, Math.abs(t.amountMinor)]));

        const groups = new Map<string, Transaction[]>();
        for (const t of tx)
          if (!t.deletedAt && t.debtId) {
            const list = groups.get(t.debtId) ?? [];
            list.push(t);
            groups.set(t.debtId, list);
          }
        const records: RecordView[] = debts
          .map((d) => {
            const sorted = (perDebt.get(d.id) ?? []).sort(
              (a, b) => a.dueDate.localeCompare(b.dueDate) || a.idx - b.idx,
            );
            const q = buildQuote(d, sorted, paid, todayKey);
            return {
              d,
              q,
              tx: groups.get(d.id) ?? [],
              lines: q.lines.map((line) => ({ ...line, part: byId.get(line.installmentId)! })),
            };
          })
          .sort((a, b) => b.d.createdAt - a.d.createdAt);
        return { records, accounts, cards, prefs };
      }),
    [db, todayKey],
  );
}
export type Data = NonNullable<ReturnType<typeof useRecords>['data']>;
export function useTools(data: Data) {
  const cal = useCal(),
    {
      l,
      db,
      pref: { j },
      name,
    } = cal,
    { fctx } = useApp(),
    w = useText();
  const api = useMemo(() => obligations(db), [db]);
  const toman = !!data.prefs.toman;
  const unit = (c: C) => (c === 'IRR' && toman ? l('Toman', 'تومان') : currencyLabel(c,fctx.lang));
  const money = (n: number, c: C) =>
    data.prefs.private
      ? '••••'
      : c === 'IRR' && toman
        ? fmtToman(n, fctx) + ' ' + unit(c)
        : fmtMoney(n, c, fctx);
  const parse = (s: string, c: C) => parseDisplayAmount(normalizeDigits(s).replace(/[,٬\s]/g, ''), c, toman);
  const label = {
    loan: l('Loans', 'وام‌ها'),
    installment: l('Installments', 'اقساط'),
    i_owe: l('I owe', 'بدهکارم'),
    owed_to_me: l('Owed to me', 'طلب دارم'),
    history: l('History', 'سوابق'),
    people: l('People', 'اشخاص'),
    all: l('Overview', 'نمای کلی'),
    settled: l('Settled', 'تسویه شده'),
    archived: w('archive'),
    active: l('Active', 'فعال'),
  };
  const status = (x: Line, d: Debt) =>
    !x.owedMinor
      ? l('Paid', 'پرداخت شده')
      : x.paidMinor
        ? l('Partially paid', 'پرداخت جزئی')
        : d.noDeadline
          ? l('Open', 'باز')
          : x.dueDate < cal.today
            ? w('overdue')
            : x.dueDate === cal.today
              ? l('Due today', 'سررسید امروز')
              : w('upcoming');
  return {
    ...cal,
    j,
    w,
    api,
    unit,
    money,
    parse,
    label,
    status,
    data,
    format: (s: string) => cal.date(at(s)),
    input: (n: number, c: C) => decimal(n, c, toman),
    dateValue: (s: string) => displayDate(s, j),
    read: (s: string) => readDate(s, j),
  };
}
export type Tools = ReturnType<typeof useTools>;
export function Money({
  u,
  c,
  title,
  value = '',
  change,
  required = false,
  id,
}: {
  u: Tools;
  c: C;
  title: string;
  value?: string;
  change?: (s: string) => void;
  required?: boolean;
  id?: string;
}) {
  return (
    <label>
      {title} · {u.unit(c)}
      <Input
        name={id}
        dir="ltr"
        required={required}
        inputMode="decimal"
        placeholder="0"
        {...(change ? { value, onChange: (e) => change(e.target.value) } : { defaultValue: value })}
      />
    </label>
  );
}
export function DateInput({
  u,
  title,
  value,
  change,
  required = true,
}: {
  u: Tools;
  title: string;
  value: string;
  change: (s: string) => void;
  required?: boolean;
}) {
  return (
    <label>
      {title}
      <Input
        required={required}
        dir="ltr"
        type={u.j ? 'text' : 'date'}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
export function AccountFields({
  u,
  c,
  account,
  select,
  card,
  setCard,
  required = false,
}: {
  u: Tools;
  c: C;
  account: string;
  select: (s: string) => void;
  card: string;
  setCard: (s: string) => void;
  required?: boolean;
}) {
  const list = u.data.cards.filter((a) => a.accountId === account && !a.archivedAt && a.status === 'active');
  return (
    <div className="fields">
      <label>
        {u.l('Account', 'حساب')}
        <NativeSelect
          required={required}
          value={account}
          onChange={(e) => {
            select(e.target.value);
            setCard('');
          }}
        >
          <option value="">—</option>
          {u.data.accounts
            .filter((a) => !a.archivedAt && a.currency === c)
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
        </NativeSelect>
      </label>
      {!!list.length && (
        <label>
          {u.l('Card', 'کارت')}
          <NativeSelect value={card} onChange={(e) => setCard(e.target.value)}>
            <option value="">—</option>
            {list.map((a) => (
              <option key={a.id} value={a.id}>
                {a.nickname} {a.last4}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
    </div>
  );
}
export function Editor({
  u,
  title,
  children,
  save,
  close,
  action,
  disabled,
}: {
  u: Tools;
  title: string;
  children: ReactNode;
  save: (f: FormData) => Promise<unknown>;
  close: () => void;
  action?: string;
  disabled?: boolean;
}) {
  const [error, fail] = useState(''),
    [busy, wait] = useState(false),
    lock = useRef(false),
    { l } = u;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current) return;
    lock.current = true;
    wait(true);
    try {
      await save(new FormData(e.currentTarget));
    } catch (err) {
      const k = err instanceof Error ? err.message : '';
      fail(
        k === 'latest'
          ? l('Reverse the newest payment first.', 'ابتدا آخرین پرداخت را برگردانید.')
          : k === 'changed'
            ? l('Data changed. Reopen to review the balance.', 'داده‌ها تغییر کرده‌اند. دوباره باز کنید.')
            : k === 'fileError'
              ? l('Choose a PDF or image up to 2 MB.', 'تصویر یا PDF تا ۲ مگابایت انتخاب کنید.')
              : k === 'schedule'
                ? l(
                    'Check dates and match the scheduled total to the contract.',
                    'تاریخ و مجموع اقساط را با قرارداد تطبیق دهید.',
                  )
                : k === 'date'
                  ? l(
                      'Use a date on or after the latest payment and contract start.',
                      'تاریخ نباید قبل از قرارداد و آخرین پرداخت باشد.',
                    )
                  : l(
                      'Check amounts, dates and account. Nothing was posted.',
                      'مبلغ، تاریخ و حساب را بررسی کنید. ثبت انجام نشد.',
                    ),
      );
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <Sheet close={close} title={title}>
      <form className="ob-form" onSubmit={submit}>
        {children}
        <footer>
          {error && <p role="alert">{error}</p>}
          <Button className="primary" disabled={busy || disabled}>
            {busy ? '…' : (action ?? u.w('save'))}
          </Button>
        </footer>
      </form>
    </Sheet>
  );
}
export function Receipt({ u }: { u: Tools }) {
  return (
    <label>
      {u.l('Attachment · up to 2 MB', 'پیوست · تا ۲ مگابایت')}
      <Input type="file" name="receipt" accept="image/png,image/jpeg,image/webp,application/pdf" />
    </label>
  );
}
export async function attachment(f: FormData) {
  const file = f.get('receipt');
  return file instanceof File && file.size ? encode(file) : undefined;
}
export function Files({ u, files }: { u: Tools; files?: string[] }) {
  return (
    <>
      {files?.map((s, i) =>
        /^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(s) ? (
          <a key={i} href={s} download={'dayflow-' + i + '.' + s.split('/')[1]!.split(';')[0]}>
            {u.l('Download attachment', 'دریافت پیوست')} {u.num(i + 1)}
          </a>
        ) : null,
      )}
    </>
  );
}
export function Pair({ a, b }: { a: ReactNode; b: ReactNode }) {
  return (
    <div className="ob-pair">
      <span>{a}</span>
      <strong>{b}</strong>
    </div>
  );
}
