import {ask} from '../../Confirm';
import { Button, Dialog } from '../../Controls';
import {Loading} from '../../Primitives';
import { useState, useEffect, type ReactNode } from 'react';
import { locked, occurrences, deriveBalance, type Transaction } from '../../../../modules/finance';
import { useApp } from '../../context';
import { useLabels } from '../labels';
import { EntryForm } from './EntryForm';
import { History } from './History';
import { Categories } from './Categories';
import { useLedger, useDisplay, problem, type Data, type Draft } from './model';
import './transactions.css';
export function QuickEntry({ account, close }: { account?: string; close: () => void }) {
  const { data, error } = useLedger(),
    l = useLabels();
  const [next, set] = useState({ account, n: 0 });
  if (!data)
    return (
      <>
        <Loading failed={!!error} label={l(error ? 'failed' : 'load')}/>
        <Button className="btn btn-ghost" onClick={close}>
          {l('close')}
        </Button>
      </>
    );
  return (
    <div className="tx">
      {!!next.n && <p role="status">{l('saved')}</p>}
      <EntryForm
        key={next.n}
        data={data}
        draft={{ account: next.account }}
        close={close}
        saved={(again, account) => (again ? set({ account, n: next.n + 1 }) : close())}
      />
    </div>
  );
}
export function Modal({
  title,
  children,
  close,
  panel = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  panel?: boolean;
}) {
  const l = useLabels();

  return (
    <Dialog
      
      title={title}
      className={'tx tx-modal ' + (panel ? 'tx-panel' : '')}
      close={close}
    >
      <header className="fin-row">
        <h2>{title}</h2>
        <Button aria-label={l('close')} onClick={close}>
          ×
        </Button>
      </header>
      {children}
    </Dialog>
  );
}
function Detail({
  data,
  t,
  select,
  edit,
  reverse,
}: {
  data: Data;
  t: Transaction;
  select: (id: string) => void;
  edit: (d: Draft) => void;
  reverse: () => void;
}) {
  const { l, lang, money, date, time, title } = useDisplay(data);
  const a = data.byId.get(t.accountId)!,
    cat = data.catMap.get(t.categoryId ?? ''),
    card = data.cardMap.get(t.cardId ?? '');
  const pair = t.transferId ?? t.feeFor;
  const related = data.rows.filter(
    (x) =>
      x.id !== t.id &&
      ((pair && (x.transferId === pair || x.feeFor === pair)) ||
        x.id === t.refundOfTransactionId ||
        x.refundOfTransactionId === t.id ||
        (t.installmentId && x.installmentId === t.installmentId)),
  );
  const inst = data.installments.find((x) => x.id === t.installmentId),
    debt = data.debts.find((d) => d.id === t.debtId);
  const editable =
    !locked(t) && !a.archivedAt && !(pair && related.some((r) => data.byId.get(r.accountId)?.archivedAt));
  const recurrence = (() => {
    try {
      const rule = JSON.parse(t.recurrenceRule ?? '{}');
      if (['daily', 'weekly', 'monthly', 'yearly'].includes(rule.freq))
        return l(rule.freq) + ' × ' + rule.interval;
    } catch {}
    return t.recurrenceRule;
  })();
  return (
    <div className="tx-tools">
      <h3>
        {title(t)} · <bdi dir="ltr">{money(t.amountMinor, a.currency)}</bdi>
      </h3>
      <dl>
        {(
          [
            [l('type'), t.feeFor ? l('fee') : l(t.kind)],
            [l('when'), date(t.date) + ' · ' + time(t.occurredAt)],
            [l('account'), [a.name,card?.nickname].filter(Boolean).join(' · ')],
            [
              l('category'),
              cat?.parentId
                ? [data.catMap.get(cat.parentId)?.label, cat.label].join(' / ')
                : (cat?.label ?? l('uncat')),
            ],
            [l('description'), t.note],
            [l('tags'), t.tags.join(', ')],
            [l('installment'), inst ? debt?.name + ' · ' + date(inst.dueDate) : debt?.name],
            [l('created'), new Date(t.createdAt).toLocaleString(lang)],
            [l('modified'), new Date(t.updatedAt).toLocaleString(lang)],
            [l('plans'), recurrence],
          ] as const
        ).map(
          ([k, v]) =>
            v && (
              <div className="fin-row fin-line" key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ),
        )}
      </dl>
      {t.attachments?.map((url, i) =>
        /^data:(image\/(png|webp|jpeg)|application\/pdf);base64,/.test(url) ? (
          <a
            className="btn btn-ghost"
            key={i}
            href={url}
            download={'receipt-' + (i + 1) + '.' + url.split(';')[0]!.split('/')[1]}
          >
            {l('download')} {i + 1}
          </a>
        ) : (
          <p key={i}>{url}</p>
        ),
      )}
      {t.kind === 'expense' && related.some((r) => r.refundOfTransactionId === t.id) && (
        <p>{l('reverseRefunds')}</p>
      )}
      {!!related.length && <h3>{l('related')}</h3>}
      {related.map((r) => (
        <Button key={r.id} onClick={() => select(r.id)}>
          {title(r)} · {data.byId.get(r.accountId)?.name} · {money(r.amountMinor, a.currency)}
        </Button>
      ))}
      {editable ? (
        <div className="tx-chips">
          <Button onClick={() => edit({ item: t })}>{l('edit')}</Button>
          {t.kind !== 'refund' && (
            <Button onClick={() => edit({ item: t, copy: true })}>{l('duplicate')}</Button>
          )}
          {t.kind === 'expense' && deriveBalance(related) < -t.amountMinor && (
            <Button onClick={() => edit({ refund: t })}>{l('refund')}</Button>
          )}
          <Button
            className="btn btn-danger"
            disabled={t.kind === 'expense' && related.some((r) => r.refundOfTransactionId === t.id)}
            onClick={async () => {
              if (await ask(l('askReverse'))) reverse();
            }}
          >
            {l('reverse')}
          </Button>
        </div>
      ) : (
        <p>{l('sourceModule')}</p>
      )}
    </div>
  );
}
export function Transactions({ initial, goFinance,transfer }: { transfer?:boolean;initial?: string; goFinance: () => void }) {
  const { data, error } = useLedger(),
    l = useLabels();
  if (!data) return <Loading failed={!!error} label={l(error ? 'failed' : 'load')}/>;
  return <Page data={data} transfer={transfer} initial={initial} goFinance={goFinance} />;
}
function Page({ data, initial, goFinance,transfer }: { transfer?:boolean;data: Data; initial?: string; goFinance: () => void }) {
  const { todayKey } = useApp(),
    { l, money, date } = useDisplay(data);
  const [tab, setTab] = useState<'posted' | 'plans' | 'manage'>('posted'),
    [id, select] = useState(initial?.startsWith('plan:')?undefined:initial),
    [draft, edit] = useState<Draft|undefined>(transfer?{transfer:true}:initial?.startsWith('plan:')?{plan:data.plans.find(p=>p.id===initial.slice(5))}:undefined),
    [message, set] = useState(''),
    [nonce, reset] = useState(0);
  const current = data.rows.find((x) => x.id === id);
  function close() {
    edit(undefined);
    select(undefined);
  }
  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      close();
      set(l('saved'));
    } catch (e) {
      set(problem(e, l));
    }
  }
  useEffect(() => {
    if (message) {
      const timeout = setTimeout(() => set(''), 3500);
      return () => clearTimeout(timeout);
    }
  }, [message]);
  const has = data.accounts.some((a) => !a.archivedAt);
  return (
    <div className="finance tx">
      <header className="fin-row">
        <h1>{l('transactions')}</h1>
        <Button className="btn btn-primary" onClick={() => edit({})}>
          + {l('newEntry')}
        </Button>
      </header>
      <div className="tx-chips tx-tabs">
        {!has&&<Button onClick={goFinance}>+ {l('newAccount')}</Button>}
        {(['posted', 'plans', 'manage'] as const).map((k) => (
          <Button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
            {l(k)}
          </Button>
        ))}
      </div>
      {tab === 'posted' ? (
        <History data={data} select={select} />
      ) : tab === 'manage' ? (
        <Categories data={data} />
      ) : (
        <>
          <p>{l('manual')}</p>
          {!data.plans.length && <p className="card">{l('noPlans')}</p>}
          {data.plans.map((s) => {
            const keys = occurrences(s, todayKey),
              a = data.byId.get(s.entry.accountId);
            return (
              <section key={s.id} className="card tx-tools">
                <div className="fin-row">
                  <h2>
                    {s.entry.payee || l(s.entry.kind)} · {a?.name}
                  </h2>
                  {a && money(s.entry.amountMinor, a.currency)}
                </div>
                <p>
                  {l(s.rule.freq)} × {s.rule.interval} · {s.entry.time} · {l('upcoming')}
                </p>
                <div className="tx-chips">
                  {keys.map((k) => (
                    <span key={k}>{date(k)}</span>
                  ))}
                  {!keys.length && l('complete')}
                </div>
                <div className="tx-chips">
                  {keys[0] && keys[0] <= todayKey && !s.paused && (
                    <Button
                      className="btn btn-primary"
                      onClick={() => run(() => data.api.change(s.id, 'post', keys[0]))}
                    >
                      {l('post')} · {date(keys[0])}
                    </Button>
                  )}
                  <Button onClick={() => edit({ plan: s })}>{l('edit')}</Button>
                  <Button onClick={() => run(() => data.api.change(s.id, 'pause'))}>
                    {l(s.paused ? 'resume' : 'pause')}
                  </Button>
                  <Button
                    onClick={async () => {
                      if (await ask(l('confirmCancel'))) void run(() => data.api.change(s.id, 'cancel'));
                    }}
                  >
                    {l('cancelPlan')}
                  </Button>
                </div>
              </section>
            );
          })}
        </>
      )}
      {draft ? (
        <Modal
          title={l(draft.copy ? 'duplicate' : draft.item || draft.plan ? 'edit' : 'newEntry')}
          close={close}
        >
          <EntryForm
            data={data}
            draft={draft}
            key={nonce}
            close={close}
            saved={(again, account) => {
              close();
              set(l('saved'));
              if (again) {
                edit({ account });
                reset(nonce + 1);
              }
            }}
          />
          {message && <p role="status">{message}</p>}
        </Modal>
      ) : current ? (
        <Modal panel title={l('details')} close={close}>
          <Detail
            data={data}
            t={current}
            edit={edit}
            select={select}
            reverse={() => run(() => data.api.reverse(current))}
          />
          {message && <p role="status">{message}</p>}
        </Modal>
      ) : null}
      {message && !draft && !current && (
        <div role="status" className="fin-toast">
          {message}
        </div>
      )}
    </div>
  );
}
