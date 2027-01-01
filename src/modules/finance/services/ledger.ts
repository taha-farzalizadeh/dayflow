import { storeReceipts } from '../../../core/db/receipts';
import { obligations } from './obligations';
import { allocate, type Split } from './split';
import type { DayflowDB } from '../../../core/db/database';
import { rwTransaction } from '../../../core/db/transaction';
import { toDelta, sumMinor, assertSafeMinor } from '../../../core/domain/money';
import { uuidv7 } from '../../../core/domain/ids';
import { expandRecurrence } from '../../../core/calendar/expander';
import { recurrenceSchema, type RecurrenceRule } from '../../../core/calendar/recurrence';
import type { Category, Transaction, Card } from '../domain/schemas';
import { validateRefund } from '../domain/rules';
import { addDaysKey } from '../domain/debt-rules';
import { createFinanceService } from './finance.service';
import { isLive } from '../../../core/sync/meta';

export interface Entry {
  kind: Exclude<Transaction['kind'], 'opening'>;
  accountId: string;
  amountMinor: number;
  date: string;
  time: string;
  tags: string[];
  cardId?: string;
  categoryId?: string;
  note?: string;
  payee?: string;
  attachments?: string[];
  destination?: string;
  fee?: number;
  refundOfTransactionId?: string;
}
export interface Schedule {
  id: string;
  entry: Entry;
  rule: RecurrenceRule;
  posted: string[];
  paused: boolean;
}
export function occurrences(s: Schedule, today: string) {
  const startKey = s.entry.date;
  const until = addDaysKey(today > startKey ? today : startKey, 1461);
  // Daily and weekday rules use the same civil days in both calendars.
  const rule =
    s.rule.freq === 'daily' || s.rule.freq === 'weekly'
      ? { ...s.rule, calendar: 'gregorian' as const }
      : s.rule;
  return expandRecurrence(rule, startKey, { startKey, endKey: until }, s.posted)
    .filter((key) => key >= startKey && (!s.rule.until || key <= s.rule.until))
    .slice(0, 5);
}
export function locked(t: Transaction) {
  return !!(t.splitId || t.kind === 'opening' || t.installmentId || t.debtId || t.shoppingItemId || t.feeFor);
}
export function ledger(db: DayflowDB) {
  const api = createFinanceService(db),
    tx = api.transactions,
    cats = api.categories;
  const settings = db.table<{ key: string; value: Schedule }, string>('settings');
  const tables = ['receipts', 'accounts', 'transactions', 'categories', 'cards', 'settings', 'installments'];
  const key = (id: string) => 'finance.plan.' + id;
  async function usable(id: string) {
    const a = await api.accounts.get(id);
    if (!a || a.archivedAt) throw Error('unavailable');
    return a;
  }
  async function linked(t: Transaction) {
    const legs = await db
      .table<Transaction, string>('transactions')
      .where('transferId')
      .equals(t.transferId!)
      .filter(isLive)
      .toArray();
    const out = legs.find((x) => x.amountMinor < 0),
      inc = legs.find((x) => x.amountMinor > 0);
    if (!out || !inc || legs.length !== 2 || out.amountMinor !== -inc.amountMinor) throw Error('linked');
    const fee = await db
      .table<Transaction, string>('transactions')
      .filter((x) => isLive(x) && x.feeFor === t.transferId)
      .first();
    return { out, inc, fee };
  }
  async function refunds(id: string) {
    return db
      .table<Transaction, string>('transactions')
      .where('refundOfTransactionId')
      .equals(id)
      .filter(isLive)
      .toArray();
  }
  async function write(e: Entry, old?: Transaction, schedule?: Schedule, splitId?: string) {
    const a = await usable(e.accountId);
    if (old && (locked(old) || old.kind !== e.kind || (await tx.get(old.id))?.rev !== old.rev))
      throw Error('linked');
    if (old) {
      const priorAccount = await usable(old.accountId);
      if (priorAccount.currency !== a.currency) throw Error('fx');
    }
    assertSafeMinor(e.amountMinor);
    if (!e.amountMinor || (e.kind !== 'adjustment' && e.amountMinor < 0)) throw Error('invalidExpense');
    const occurredAt = new Date(e.date + 'T' + e.time).getTime();
    if (!Number.isFinite(occurredAt)) throw Error('badDate');
    const base = {
      date: e.date,
      occurredAt,
      note: e.note,
      payee: e.payee,
      tags: e.tags,
      attachments: await storeReceipts(db,e.attachments),
    };
    if (e.kind === 'transfer') {
      const b = await usable(e.destination!);
      if (a.id === b.id || a.currency !== b.currency) throw Error('fx');
      const fee = e.fee ?? 0;
      assertSafeMinor(fee);
      if (fee < 0) throw Error('invalidExpense');
      let transferId: string, prior: Transaction | undefined;
      if (old) {
        const pair = await linked(old);
        if (pair.out.accountId !== a.id || pair.inc.accountId !== b.id) throw Error('linked');
        transferId = old.transferId!;
        prior = pair.fee;
        await tx.update(pair.out.id, { ...base, amountMinor: -e.amountMinor });
        await tx.update(pair.inc.id, { ...base, amountMinor: e.amountMinor });
      } else {
        const pair = await api.transfer({
          ...base,
          fromAccountId: a.id,
          toAccountId: b.id,
          amountMinor: e.amountMinor,
        });
        transferId = pair.transferId;
        for (const leg of pair.legs) await tx.update(leg.id, base);
      }
      const fields = {
        ...base,
        accountId: a.id,
        kind: 'expense' as const,
        amountMinor: -fee,
        feeFor: transferId,
      };
      if (prior) {
        if (fee) await tx.update(prior.id, fields);
        else await tx.softDelete(prior.id);
      } else if (fee) await tx.create(fields);
      return;
    }
    if (e.cardId) {
      const c = await db.table<Card, string>('cards').get(e.cardId);
      if (
        !c ||
        !isLive(c) ||
        c.accountId !== a.id ||
        ((c.archivedAt ||
          c.status !== 'active' ||
          (c.expiryYear && new Date(c.expiryYear, c.expiryMonth!, 1).getTime() <= Date.now())) &&
          old?.cardId !== c.id)
      )
        throw Error('unavailable');
    }
    if (e.categoryId) {
      const cat = await cats.get(e.categoryId);
      if (
        !cat ||
        (cat.archivedAt && old?.categoryId !== cat.id) ||
        cat.kind !== (e.kind === 'income' ? 'income' : 'expense')
      )
        throw Error('unavailable');
    }
    if (old) {
      const children = await refunds(old.id);
      if (
        children.length &&
        (old.accountId !== a.id || sumMinor(children.map((t) => t.amountMinor)) > e.amountMinor)
      )
        throw Error('linked');
    }
    if (e.kind === 'refund') {
      const original = await tx.get(e.refundOfTransactionId!);
      if (!original || original.kind !== 'expense' || locked(original) || original.accountId !== a.id)
        throw Error('linked');
      const existing = (await refunds(original.id)).filter((x) => x.id !== old?.id);
      validateRefund(original, sumMinor([...existing.map((r) => r.amountMinor), e.amountMinor]));
    }
    const fields = {
      ...base,
      kind: e.kind,
      accountId: a.id,
      cardId: e.cardId,
      categoryId: e.categoryId,
      refundOfTransactionId: e.refundOfTransactionId,
      amountMinor:
        e.kind === 'income' || e.kind === 'expense' ? toDelta(e.kind, e.amountMinor) : e.amountMinor,
    };
    if (old) await tx.update(old.id, fields);
    else
      await tx.create({
        ...fields,
        splitId,
        ...(schedule
          ? {
              isRecurring: true,
              recurrenceRule: JSON.stringify(schedule.rule),
              clientRequestId: schedule.id + '/' + e.date,
            }
          : {}),
      });
  }
  async function postSplit(e: Entry, split: Split) {
    if (e.kind !== 'expense' || e.refundOfTransactionId) throw Error('linked');
    const { own, shares } = allocate(e.amountMinor, split);
    const account = await usable(e.accountId);
    const splitId = uuidv7();
    const occurredAt = new Date(e.date + 'T' + e.time).getTime();
    if (!Number.isFinite(occurredAt)) throw Error('badDate');
    if (own) await write({ ...e, amountMinor: own }, undefined, undefined, splitId);
    const service = obligations(db);
    for (const [i, { name, amountMinor }] of shares.entries()) {
      if (!name) throw Error('invalidExpense');
      await service.create(
        {
          request: splitId + '.' + i,
          type: 'personal',
          direction: 'owed_to_me',
          name: e.payee ? name + ' · ' + e.payee : name,
          counterparty: name,
          description: e.note,
          principalMinor: amountMinor,
          currency: account.currency,
          accountId: e.accountId,
          cardId: e.cardId,
          startDate: e.date,
          calendar: split.calendar,
          noDeadline: true,
          fund: true,
          reminders: { enabled: false, beforeDays: [] },
          parts: [
            {
              dueDate: e.date,
              amountMinor,
              principalComponentMinor: amountMinor,
              interestComponentMinor: 0,
              financingMinor: 0,
            },
          ],
        },
        {
          splitId,
          occurredAt,
          note: e.note,
          tags: e.tags,
          attachments: !own && !i ? await storeReceipts(db,e.attachments) : undefined,
        }
      );
    }
  }
  return {
    splitExpense: (e: Entry, split: Split) =>
      rwTransaction(db, [...tables, 'debts'], async () => {
        await postSplit(e, split);
      }),
    quickExpense: (
      e: Entry,
      currency: import('../../../core/domain/types').CurrencyCode,
      kind: 'cash' | 'unassigned',
      name: string,
      split?: Split
    ) =>
      rwTransaction(db, split ? [...tables, 'debts'] : tables, async () => {
        if (e.kind !== 'expense' || e.cardId || e.refundOfTransactionId) throw Error('linked');
        const refs = db.table<{ key: string; value: string }, string>('settings');
        const key = 'finance.quick.' + kind + '.' + currency;
        const previous = await refs.get(key);
        let account = previous && (await api.accounts.get(previous.value));
        if (!account || account.archivedAt || account.currency !== currency || account.kind !== 'cash') {
          account = await api.accounts.create({
            name,
            currency,
            kind: 'cash',
            archivedAt: null,
            includeInNetWorth: kind === 'cash',
            sortOrder: (await api.accounts.getAll()).length,
            color: kind === 'cash' ? '#358a77' : '#70679c',
            icon: '¤',
          });
          await refs.put({ key, value: account.id });
        }
        if (split) await postSplit({ ...e, accountId: account.id }, split);
        else await write({ ...e, accountId: account.id });
        return account.id;
      }),
    save: (e: Entry, old?: Transaction) =>
      rwTransaction(db, tables, async () => {
        await write(e, old);
      }),
    reverse: (t: Transaction) =>
      rwTransaction(db, tables, async () => {
        if (locked(t) || (await tx.get(t.id))?.rev !== t.rev || (await refunds(t.id)).length)
          throw Error('linked');
        await usable(t.accountId);
        if (t.transferId) {
          const { inc, out, fee } = await linked(t);
          await usable(inc.accountId);
          await usable(out.accountId);
          if (fee) await tx.softDelete(fee.id);
        }
        await api.deleteTransaction(t.id);
      }),
    plans: async () =>
      (await settings.where('key').startsWith('finance.plan.').toArray()).map((r) => r.value),
    schedule: (entry: Entry, rule: RecurrenceRule, id = uuidv7()) =>
      rwTransaction(db, tables, async () => {
        await usable(entry.accountId);
        if (!['income', 'expense'].includes(entry.kind) || entry.amountMinor <= 0)
          throw Error('invalidExpense');
        if (rule.until && rule.until < entry.date) throw Error('badDate');
        const old = await settings.get(key(id));
        await settings.put({
          key: key(id),
          value: {
            id,
            entry: {...entry,attachments:await storeReceipts(db,entry.attachments)},
            rule: recurrenceSchema.parse(rule),
            paused: old?.value.paused ?? false,
            posted: old?.value.posted ?? [],
          },
        });
      }),
    change: (id: string, action: 'cancel' | 'pause' | 'post', day?: string) =>
      rwTransaction(db, tables, async () => {
        const row = await settings.get(key(id));
        if (!row) throw Error('linked');
        const s = row.value;
        if (action === 'cancel') return settings.delete(row.key);
        if (action === 'pause') s.paused = !s.paused;
        else {
          const today = new Date().toISOString().slice(0, 10);
          if (!day || day > today || s.paused || occurrences(s, today)[0] !== day) throw Error('linked');
          await write({ ...s.entry, date: day }, undefined, s);
          s.posted.push(day);
        }
        await settings.put(row);
      }),
    defaults: (
      items: { kind: Category['kind']; names: string[]; icon: string; color: string; systemKey: string }[]
    ) =>
      rwTransaction(db, ['categories'], async () => {
        const all = await cats.getAll();
        for (const item of items) {
          if (
            all.some(
              (c) =>
                c.kind === item.kind &&
                (c.systemKey === item.systemKey ||
                  item.names.some((n) => n.toLowerCase() === c.name.trim().toLowerCase()))
            )
          )
            continue;
          const { names, ...fields } = item;
          all.push(await cats.create({ ...fields, name: names[0]!, parentId: null, sortOrder: all.length }));
        }
      }),
    category: (
      kind: Category['kind'],
      name: string,
      icon: string,
      color: string,
      parentId: string | null,
      old?: Category
    ) =>
      rwTransaction(db, ['categories'], async () => {
        const all = await cats.getAll();
        if (
          !name ||
          all.some(
            (c) =>
              c.id !== old?.id &&
              c.kind === kind &&
              c.parentId === parentId &&
              c.name.toLowerCase() === name.toLowerCase()
          )
        )
          throw Error('duplicateName');
        if (
          parentId &&
          (parentId === old?.id ||
            !all.some((c) => c.id === parentId && !c.archivedAt && !c.parentId && c.kind === kind) ||
            all.some((c) => c.parentId === old?.id))
        )
          throw Error('linked');
        const fields = { name, icon, color, parentId, kind };
        if (old) await cats.update(old.id, { ...fields, systemKey: old.systemKey });
        else await cats.create({ ...fields, sortOrder: all.length });
      }),
    changeCategory: (c: Category, action: 'favorite' | 'archive' | 'move' | 'reassign', target?: string) =>
      rwTransaction(db, tables, async () => {
        if (action === 'favorite') return cats.update(c.id, { favorite: !c.favorite });
        if (action === 'archive') {
          const all = await cats.getAll();
          if (!c.archivedAt && all.some((x) => x.parentId === c.id && !x.archivedAt)) throw Error('children');
          if (c.archivedAt && all.some((x) => x.id === c.parentId && x.archivedAt)) throw Error('children');
          return cats.update(c.id, { archivedAt: c.archivedAt ? null : Date.now() });
        }
        const other = target ? await cats.get(target) : undefined;
        if (!other || other.id === c.id || other.kind !== c.kind || other.archivedAt) throw Error('linked');
        if (action === 'move') {
          await cats.update(c.id, { sortOrder: other.sortOrder });
          await cats.update(other.id, { sortOrder: c.sortOrder });
          return;
        }
        for (const row of await db
          .table<Transaction, string>('transactions')
          .where('categoryId')
          .equals(c.id)
          .filter(isLive)
          .toArray())
          await tx.update(row.id, { categoryId: other.id });
        for (const row of await settings.where('key').startsWith('finance.plan.').toArray()) {
          if (row.value.entry.categoryId === c.id) {
            row.value.entry.categoryId = other.id;
            await settings.put(row);
          }
        }
      }),
  };
}
