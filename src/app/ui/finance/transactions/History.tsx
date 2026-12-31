import { Button, Input, NativeSelect } from '../../Controls';
import {CategoryMark} from '../../icons';
import {FilterSheet} from '../../Picker';
import { useRef, useState } from 'react';
import { useApp } from '../../context';
import {
  addDaysKey,
  deriveBalance,
  summarizeTransactions,
  type Transaction,
} from '../../../../modules/finance';
import { parseDisplayAmount } from '../../../../core/domain/money';
import { fmtDualDate } from '../../format';
import { month } from '../periods';
import { readDate, useDisplay, type Data } from './model';

const empty = {
  q: '',
  account: '',
  card: '',
  type: '',
  category: '',
  tags: '',
  min: '',
  max: '',
  period: '',
  from: '',
  to: '',
};
export function History({ data, select }: { data: Data; select: (id: string) => void }) {
  const { todayKey, fctx } = useApp(),
    { l, time, title, money, toman } = useDisplay(data);
  const [filter, set] = useState(empty),
    [sort, order] = useState('newest'),
    [limit, more] = useState(60),
    [j, calendar] = useState(fctx.jalali ?? true);
  const date = (key: string) => fmtDualDate(key, fctx)[j ? 'jalali' : 'gregorian'];
  const touch = useRef(0);
  function field(k: keyof typeof empty) {
    return {
      value: filter[k],
      onChange: (e: { target: { value: string } }) => {
        set({ ...filter, [k]: e.target.value });
        more(60);
      },
    };
  }
  const active = Object.entries(filter).filter(
    ([key, v]) => v && (filter.period === 'custom' || !['from', 'to'].includes(key)),
  ).length;
  const current = month(todayKey, j),
    previous = month(addDaysKey(current.start, -1), j);
  const offset = (new Date(todayKey).getUTCDay() + (j ? 1 : 6)) % 7;
  let start = '',
    end = '',
    error = '';
  switch (filter.period) {
    case 'day':
      start = end = todayKey;
      break;
    case 'yesterday':
      start = end = addDaysKey(todayKey, -1);
      break;
    case 'week':
      start = addDaysKey(todayKey, -offset);
      end = addDaysKey(start, 6);
      break;
    case 'today':
      ({ start, end } = current);
      break;
    case 'previous':
      ({ start, end } = previous);
      break;
    case 'custom':
      try {
        start = readDate(filter.from, j);
        end = readDate(filter.to, j);
        if (start && end && start > end) error = l('badDate');
      } catch {
        error = l('badDate');
      }
  }
  const curr = (t: Transaction) => data.byId.get(t.accountId)!.currency;
  const q = filter.q.trim().toLowerCase();
  const tags = filter.tags
    .toLowerCase()
    .split(/[,،]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bounds = new Map<string, [number, number]>();
  const results = data.rows.filter((t) => {
    const a = data.byId.get(t.accountId),
      c = data.catMap.get(t.categoryId ?? '');
    if (
      !a ||
      (start && t.date < start) ||
      (end && t.date > end) ||
      (filter.account && t.accountId !== filter.account) ||
      (filter.card && t.cardId !== filter.card) ||
      (filter.type && filter.type !== t.kind)
    )
      return false;
    if (
      filter.category &&
      (filter.category === 'none'
        ? !!t.categoryId
        : filter.category !== t.categoryId && filter.category !== c?.parentId)
    )
      return false;
    if (tags.some((tag) => !t.tags.some((x) => x.toLowerCase() === tag))) return false;
    if (
      q &&
      ![title(t), t.note, l(t.kind), a.name, c?.label, data.cardMap.get(t.cardId ?? '')?.nickname, ...t.tags]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
      return false;
    try {
      const n = Math.abs(t.amountMinor);
      if (!bounds.has(a.currency))
        bounds.set(a.currency, [
          parseDisplayAmount(filter.min, a.currency, toman),
          filter.max ? parseDisplayAmount(filter.max, a.currency, toman) : Number.MAX_SAFE_INTEGER,
        ]);
      const [min, max] = bounds.get(a.currency)!;
      if (min < 0 || max < min) throw Error();
      if (n < min || n > max) return false;
    } catch {
      error = l('badRange');
      return false;
    }
    return true;
  });
  if (sort === 'oldest') results.reverse();
  const byAmount = sort === 'largest' || sort === 'smallest';
  const factor = sort === 'largest' ? -1 : 1;
  if (byAmount)
    results.sort(
      (a, b) =>
        curr(a).localeCompare(curr(b)) || factor * (Math.abs(a.amountMinor) - Math.abs(b.amountMinor)),
    );
  const days = new Map<string, Transaction[]>(),
    totals = new Map<string, Transaction[]>();
  for (const t of results) {
    const key = t.date,
      c = curr(t);
    if (!days.has(key)) days.set(key, []);
    if (!totals.has(c)) totals.set(c, []);
    days.get(key)!.push(t);
    totals.get(c)!.push(t);
  }
  const groups = byAmount ? [results.slice(0, limit)] : Array.from(days.values()).slice(0, limit);
  let count = 0;
  const any = <option value="">{l('any')}</option>;
  return (
    <>
      <section className="card tx-tools tx-filters">
        <Input type="search" placeholder={l('search')} aria-label={l('search')} {...field('q')} />
        <div className="fin-row">
          <NativeSelect aria-label={l('when')} {...field('period')}>
            {any}
            {(['day', 'yesterday', 'week', 'today', 'previous', 'custom'] as const).map((k) => (
              <option key={k} value={k}>
                {l(k)}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect aria-label={l('sort')} value={sort} onChange={(e) => order(e.target.value)}>
            {(['newest', 'oldest', 'largest', 'smallest'] as const).map((k) => (
              <option value={k} key={k}>
                {l(k)}
              </option>
            ))}
          </NativeSelect>
          {!!active && (
            <Button onClick={() => set(empty)}>
              {l('clear')} · {active}
            </Button>
          )}
        </div>
        {filter.period === 'custom' && (
          <div className="tx-pair">
            <label>
              {l('startDate')}
              <Input dir="ltr" type={j ? 'text' : 'date'} {...field('from')} />
            </label>
            <label>
              {l('endDate')}
              <Input dir="ltr" type={j ? 'text' : 'date'} {...field('to')} />
            </label>
          </div>
        )}
        <FilterSheet title={<> {l('filters')} {active ? ' · ' + active : ''} </>}>
          <div className="tx-fields">
            <label>
              {l('calendar')}{' '}
              <NativeSelect
                aria-label={l('calendar')}
                value={Number(j)}
                onChange={() => {
                  calendar(!j);
                  set({ ...filter, from: '', to: '' });
                }}
              >
                <option value="0">{l('gregorian')}</option>
                <option value="1">{l('jalali')}</option>
              </NativeSelect>
            </label>
            <label>
              {l('account')}
              <NativeSelect {...field('account')}>
                {any}
                {data.accounts.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.name}
                    {a.archivedAt ? ' · ' + l('archived') : ''}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('card')}
              <NativeSelect {...field('card')}>
                {any}
                {data.cards.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.nickname}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('type')}
              <NativeSelect {...field('type')}>
                {any}
                {(['expense', 'income', 'transfer', 'refund', 'adjustment', 'opening'] as const).map((k) => (
                  <option value={k} key={k}>
                    {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('category')}
              <NativeSelect {...field('category')}>
                {any}
                <option value="none">{l('uncat')}</option>
                {data.cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentId ? data.catMap.get(c.parentId)?.label + ' / ' : ''}
                    {c.label}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label>
              {l('tags')}
              <Input {...field('tags')} />
            </label>
            <label>
              {l('min')}
              <Input inputMode="decimal" {...field('min')} />
            </label>
            <label>
              {l('max')}
              <Input inputMode="decimal" {...field('max')} />
            </label>
          </div>
        </FilterSheet>
      </section>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          {Array.from(totals.values(), (items) => {
            const s = summarizeTransactions(items, ''),
              c = curr(items[0]!);
            return (
              <section key={c} className="card tx-totals">
                {(
                  [
                    ['income', s.incomeMinor],
                    ['expense', s.expenseMinor],
                    ['net', s.netMinor],
                  ] as const
                ).map(([k, n]) => (
                  <div key={k}>
                    <small>{l(k)}</small>
                    <strong className={k === 'expense' || n < 0 ? 'out' : 'in'} dir="ltr">
                      {money(n, c)}
                    </strong>
                  </div>
                ))}
              </section>
            );
          })}
          {!results.length && <p className="card">{l(active ? 'noMatches' : 'empty')}</p>}
          {groups.map((items) => {
            if (!items.length || count >= limit) return null;
            const visible = items.slice(0, limit - count);
            count += visible.length;
            return (
              <section key={items[0]!.date} className="card tx-day">
                {!byAmount && (
                  <div className="fin-row">
                    <h3>{date(items[0]!.date)}</h3>
                    <small>
                      {l('dayNet')}{' '}
                      {Array.from(new Set(items.map(curr)), (c) => (
                        <bdi key={c} dir="ltr">
                          {money(deriveBalance(items.filter((t) => curr(t) === c)), c)}{' '}
                        </bdi>
                      ))}
                    </small>
                  </div>
                )}
                {visible.map((t) => {
                  const c = data.catMap.get(t.categoryId ?? '');
                  return (
                    <Button
                      className="tx-row"
                      key={t.id}
                      onClick={() => select(t.id)}
                      onTouchStart={(e) => (touch.current = e.touches[0]!.clientX)}
                      onTouchEnd={(e) => {
                        if (Math.abs(e.changedTouches[0]!.clientX - touch.current) > 65) select(t.id);
                      }}
                    >
                      <span className="tx-icon" style={{ backgroundColor: c?.color }}>
                        {c&&!c.systemKey?c.icon:<CategoryMark name={c?.systemKey??(t.kind==='transfer'?'transfer':t.amountMinor<0?'outgoing':'incoming')}/>}
                      </span>
                      <span>
                        <strong>{title(t)}</strong>
                        <small>
                          {l(t.kind)} · {data.byId.get(t.accountId)?.name} ·{' '}
                          {byAmount && date(t.date) + ' · '}
                          {time(t.occurredAt)}
                        </small>
                        {t.note && <small>{t.note}</small>}
                      </span>
                      <bdi
                        dir="ltr"
                        className={t.kind === 'transfer' ? '' : t.amountMinor < 0 ? 'out' : 'in'}
                      >
                        {money(t.amountMinor, curr(t))}
                      </bdi>
                    </Button>
                  );
                })}
              </section>
            );
          })}
          {limit < results.length && <Button onClick={() => more(limit + 60)}>{l('nextPage')}</Button>}
        </>
      )}
    </>
  );
}
