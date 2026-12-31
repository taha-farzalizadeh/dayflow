import {ask} from '../../Confirm';
import { Button, Input, NativeSelect, Textarea } from '../../Controls';
import { useState } from 'react';
import {
  available,
  daysBetween,
  saved,
  percent,
  addDaysKey,
  month,
  type Goal,
  type Contribution,
} from '../../../../modules/finance';
import { type CurrencyCode } from '../../../../core/domain/types';
import { sumMinor } from '../../../../core/domain/money';
import { useApp } from '../../context';
import { useBudgetText, Meter, type Snapshot } from './shared';
import { Amount, DateField, fields, Form, errorText } from './Forms';

export function Goals({source,
  data,
  j,
  transfer,
  compact = false,
  currency,
}: {
  data: Snapshot;
  j: boolean;
  transfer: () => void;
  compact?: boolean;source?:string;
  currency: CurrencyCode;
}) {
  const { todayKey } = useApp(),
    { l, unit, date, money, num, toman } = useBudgetText(data),
    { book, api } = data;
  const [editing, setEdit] = useState<Goal | null>(),
    [archived, setArchived] = useState(false),
    [modal, setModal] = useState<{ goal: Goal; item?: Contribution }>(),
    [msg, set] = useState('');
  const [c, choose] = useState<CurrencyCode>(currency),
    [account, link] = useState('');
  const list = book.goals.filter((g) => g.archived === archived).sort((a,b)=>Number(b.id===source)-Number(a.id===source)||a.priority-b.priority);
  function edit(g: Goal | null) {
    setEdit(g);
    choose(g?.currency ?? 'IRR');
    link(g?.accountId ?? '');
    set('');
  }
  function close() {
    setEdit(undefined);
    setModal(undefined);
  }
  async function action(p: Promise<unknown>) {
    await p;
    close();
    set(l('saved'));
  }
  function run(p: Promise<unknown>) {
    void action(p).catch((err) => set(errorText(err, l)));
  }
  const free = available(data, book.goals, c, account || undefined);
  const priorities = ['high', 'normal', 'low'] as const;
  return (
    <section className="bud-stack">
      <div className="fin-row">
        <h2>{l('goals')}</h2>
        <Button className="btn btn-primary" onClick={() => edit(null)}>
          + {l('addGoal')}
        </Button>
      </div>
      {!compact && (
        <div className="fin-row">
          <Button onClick={() => setArchived(!archived)}>{l(archived ? 'active' : 'archived')}</Button>
          <Button onClick={transfer}>{l('realTransfer')} ›</Button>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      {!list.length && <p className="card">{l('noGoals')}</p>}
      <div className={compact ? 'bud-stack' : 'bud-cards'}>
        {list.map((g) => {
          const current = saved(g),
            left = Math.max(0, g.target - current),
            pc = percent(current, g.target),
            days = daysBetween(todayKey, g.deadline);
          const origin = month(todayKey, j).key.split(':')[1]!.split('-').map(Number);
          const finish = month(g.deadline, j).key.split(':')[1]!.split('-').map(Number);
          const months = Math.max(
            1,
            (finish[0]! - origin[0]!) * 12 +
              finish[1]! -
              origin[1]! -
              Number(
                daysBetween(month(g.deadline, j).start, g.deadline) <
                  daysBetween(month(todayKey, j).start, todayKey),
              ),
          );
          const monthly = Number((BigInt(left) + BigInt(months) - 1n) / BigInt(months));
          const history = [...g.history].sort((a, b) => a.date.localeCompare(b.date));
          const span = daysBetween(history[0]?.date ?? todayKey, todayKey);
          const pace = sumMinor(history.slice(1).map((x) => x.amount));
          const forecast =
            span >= 30 && pace > 0 && history.some((h) => h.amount > 0 && daysBetween(h.date, todayKey) <= 90)
              ? Number((BigInt(left) * BigInt(span) + BigInt(pace) - 1n) / BigInt(pace))
              : 0;
          return (
            <article key={g.id} className="card bud-stack">
              <div className="fin-row">
                <span className="tx-icon" style={{ backgroundColor: g.color }}>
                  {g.icon}
                </span>
                <h3>{g.name}</h3>
                <strong>{left ? l(priorities[g.priority]!) : l('achieved')}</strong>
              </div>
              {g.description && <p>{g.description}</p>}
              <div className="fin-row">
                <strong dir="ltr">{money(current, g.currency)}</strong>
                <strong>{num(pc)}%</strong>
              </div>
              <Meter name={g.name} value={pc} />
              <div className="fin-row">
                {l('target')}
                <bdi>{money(g.target, g.currency)}</bdi>
              </div>
              <div className="fin-row">
                {l('left')}
                <bdi>{money(left, g.currency)}</bdi>
              </div>
              {g.accountId && (
                <small>
                  {l('account')} · {data.accounts.find((a) => a.id === g.accountId)?.name}
                </small>
              )}
              <small>
                {date(g.deadline, j)} ·{' '}
                {days < 0 && left ? l('pastDue') : l('days') + ' ' + num(Math.max(0, days))}
              </small>
              {!!left && (
                <>
                  <div className="fin-row">
                    {l('needed')}
                    <bdi>{days < 0 ? '—' : money(monthly, g.currency)}</bdi>
                  </div>
                  <small>
                    {l('estimate')} ·{' '}
                    {forecast && forecast < 36500
                      ? date(addDaysKey(todayKey, forecast), j)
                      : l('insufficientData')}
                  </small>
                </>
              )}
              {!archived && (
                <div className="fin-row">
                  <Button onClick={() => edit(g)}>{l('edit')}</Button>
                  <Button className="btn btn-primary" onClick={() => setModal({ goal: g })}>
                    {l('addFunds')}
                  </Button>
                </div>
              )}
              <details>
                <summary>
                  {l('contributions')} · {num(history.length)}
                </summary>
                <p>{l('virtual')}</p>
                {history.map((h) => (
                  <div className="fin-line" key={h.id}>
                    <strong dir="ltr">{money(h.amount, g.currency)}</strong>
                    <small>
                      {date(h.date, j)} · {h.note}
                    </small>
                    {!archived && (
                      <div className="fin-row">
                        <Button onClick={() => setModal({ goal: g, item: h })}>{l('edit')}</Button>
                        <Button
                          onClick={async () => {
                            if (await ask(l('reverseSaving'))) run(api.contribute(g.id, null, h.id));
                          }}
                        >
                          {l('reverse')}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
                {!compact && (
                  <Button
                    onClick={async () => {
                      if (archived || await ask(l('confirm'))) run(api.archiveGoal(g.id));
                    }}
                  >
                    {l(archived ? 'restore' : 'archive')}
                  </Button>
                )}
              </details>
            </article>
          );
        })}
      </div>
      {editing !== undefined && (
        <Form
          title={l(editing ? 'editGoal' : 'addGoal')}
          close={close}
          save={(f) => {
            const { get, date, amount } = fields(f, c, toman, j);
            return action(
              api.goal(
                {
                  name: get('name'),
                  description: get('description'),
                  target: amount('target'),
                  currency: c,
                  deadline: date('deadline'),
                  icon: get('icon'),
                  color: get('color'),
                  priority: Number(get('priority')),
                  accountId: account || undefined,
                  created: editing?.created ?? todayKey,
                },
                amount('initial'),
                editing?.id,
              ),
            ).then(() => setArchived(false));
          }}
        >
          <label>
            {l('title')}
            <Input required name="name" defaultValue={editing?.name} maxLength={80} />
          </label>
          <Amount
            required
            label={l('target')}
            name="target"
            currency={c}
            toman={toman}
            value={editing?.target}
          />
          <DateField
            label={l('deadline')}
            name="deadline"
            value={editing?.deadline ?? addDaysKey(todayKey, 365)}
            j={j}
          />
          <label>
            {l('account')}
            <NativeSelect value={account} onChange={(e) => link(e.target.value)}>
              <option value="">{l('none')}</option>
              {data.accounts
                .filter((a) => a.currency === c && !a.archivedAt)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
            </NativeSelect>
          </label>
          {!editing && <Amount label={l('initial')} name="initial" currency={c} toman={toman} />}
          <small>
            {l('funds')} · {money(Math.max(0, free), c)}. {l('virtual')}
          </small>
          <label>
            {l('description')}
            <Textarea name="description" defaultValue={editing?.description} />
          </label>
          <div className="tx-pair">
            <label>
              {l('icon')}
              <Input name="icon" maxLength={6} required defaultValue={editing?.icon ?? '◆'} />
            </label>
            <label>
              {l('color')}
              <Input type="color" name="color" defaultValue={editing?.color ?? '#4f46e5'} />
            </label>
          </div>
          <label>
            {l('priority')}
            <NativeSelect name="priority" defaultValue={editing?.priority ?? 1}>
              {priorities.map((k, i) => (
                <option key={k} value={i}>
                  {l(k)}
                </option>
              ))}
            </NativeSelect>
          </label>
        </Form>
      )}
      {modal && (
        <Form
          title={l('addFunds')}
          close={close}
          save={(f) => {
            const { get, date, amount } = fields(f, modal.goal.currency, toman, j);
            const n = amount('amount');
            if (n <= 0) throw Error();
            return action(
              api.contribute(
                modal.goal.id,
                { amount: get('kind') === 'withdraw' ? -n : n, date: date('date'), note: get('note') },
                modal.item?.id,
              ),
            );
          }}
        >
          <strong>{modal.goal.name}</strong>
          <p>{l('virtual')}</p>
          <small>
            {l('funds')} ·{' '}
            {money(
              Math.max(0, available(data, book.goals, modal.goal.currency, modal.goal.accountId)),
              modal.goal.currency,
            )}
          </small>
          <label>
            {l('type')}
            <NativeSelect name="kind" defaultValue={(modal.item?.amount ?? 0) < 0 ? 'withdraw' : 'contribute'}>
              <option value="contribute">{l('contribute')}</option>
              <option value="withdraw">{l('withdraw')}</option>
            </NativeSelect>
          </label>
          <Amount
            required
            label={l('amount')}
            name="amount"
            value={modal.item ? Math.abs(modal.item.amount) : undefined}
            currency={modal.goal.currency}
            toman={toman}
          />
          <DateField label={l('when')} name="date" value={modal.item?.date ?? todayKey} j={j} />
          <label>
            {l('description')}
            <Textarea name="note" defaultValue={modal.item?.note} />
          </label>
        </Form>
      )}
    </section>
  );
}
