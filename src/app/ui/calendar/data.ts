import { failedFeedback, reportSave } from '../Feedback';
import { digits } from '../format';
import { liveQuery } from 'dexie';
import { useMemo } from 'react';
import { useApp } from '../context';
import { useLiveData } from '../hooks';
import { createCalendarService, type ExpandedInstance } from '../../../modules/calendar';
import { addDays, type Task } from '../../../modules/planning';
import { expandOccurrences, type Medication, type DoseLog } from '../../../modules/medications';
import {
  createDebtService,
  type Debt,
  type Installment,
  type Schedule,
  type Book,
  saved,
} from '../../../modules/finance';
import { expandRecurrence } from '../../../core/calendar/expander';
import { deviceTimeZone } from '../../../core/calendar/timezone';
import type { DayflowDB } from '../../../core/db/database';
import { keyOf } from '../planner/common';
import { fmtPlainNumber } from '../format';
export const sources = {
  event: ['Event', 'رویداد', '●', '#5464cf'],
  appointment: ['Appointment', 'قرار', '◷', '#ad538a'],
  block: ['Time block', 'بازه تمرکز', '▰', '#137d79'],
  task: ['Task', 'کار', '✓', '#b46718'],
  payment: ['Installment', 'قسط', '◈', '#b75042'],
  debt: ['Debt', 'بدهی', '◇', '#bc5633'],
  plan: ['Scheduled transaction', 'تراکنش زمان‌بندی شده', '↻', '#3370af'],
  med: ['Medication', 'دارو', '✚', '#187969'],
  goal: ['Savings', 'پس‌انداز', '◎', '#558034'],
  budget: ['Budget', 'بودجه', '◔', '#925db9'],
} as const;
export type Kind = keyof typeof sources;
export const kinds = Object.keys(sources) as Kind[];
export type Item = {
  id: string;
  key: string;
  kind: Kind;
  title: string;
  start: number;
  end: number;
  all?: boolean;
  alerts: number[];
  instance?: ExpandedInstance;
  task?: Task;
  med?: Medication;
  done?: boolean;
  detail?: string;
  money?: [number, Debt['currency']];
  goal?: Book['goals'][number];
  installment?: Installment;
  plan?: Schedule;
  debt?: Debt;
};
export const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (ms: number) => pad(new Date(ms).getHours()) + ':' + pad(new Date(ms).getMinutes());
export const at = (d: string, t = '00:00') => new Date(d + 'T' + t).getTime();
export const overlaps = (a: Item, b: Pick<Item, 'start' | 'end'> & Partial<Pick<Item, 'all' | 'key'>>) =>
  !a.all && !b.all && a.start < b.end && a.end > b.start && a.key !== b.key;
export type Pref = {
  view: string;
  j: boolean;
  first: number;
  h12: boolean;
  hidden: Kind[];
  hideHolidays?: boolean;
  hideOccasions?: boolean;
  off: Kind[];
  lead: number;
  browser: boolean;
  banner: boolean;
};
export function useCal() {
  const {
      lang, prefs, updatePrefs,
      fctx,
      services: { db },
      todayKey: today,
    } = useApp(),
    fa = lang === 'fa';
  const l = (en: string, ir: string) => (fa ? ir : en);
  const { data } = useLiveData(
    () =>
      liveQuery(() =>
        db
          .table('settings')
          .get('calendar.preferences')
          .then((r) => r?.value ?? {}),
      ),
    [db],
  );
  const pref: Pref = {
    view: matchMedia('(max-width:680px)').matches ? 'agenda' : 'month',
    j: prefs.jalali,
    first: fa ? 6 : 1,
    h12: prefs.h12,
    hidden: [],
    off: [],
    lead: 10,
    browser: false,
    banner: true,
    ...data,
  };
  function save(changes: Partial<Pref>, silent = false) {
    const operation = Promise.all([
      db.table('settings').put({ key: 'calendar.preferences', value: { ...pref, ...changes } }),
      changes.j !== undefined || changes.h12 !== undefined
        ? updatePrefs({jalali: changes.j ?? pref.j, h12: changes.h12 ?? pref.h12})
        : undefined,
    ]);
    if (silent) return operation;
    if (changes.view) return operation.catch(failedFeedback);
    return reportSave(operation);
  }
  const { j, h12 } = pref;
  const fmt = useMemo(() => {
    function format(options: Intl.DateTimeFormatOptions) {
      return new Intl.DateTimeFormat(lang, {
        calendar: j ? 'persian' : 'gregory',
        numberingSystem: fctx.numerals,
        ...options,
      }).format;
    }
    return {
      date: format({ day: 'numeric', month: 'short', year: 'numeric' }),
      heading: format({ month: 'long', year: 'numeric' }),
      time: format({ hour: '2-digit', minute: '2-digit', hour12: h12 }),
      weekday: format({ weekday: 'short' }),
    };
  }, [lang, j, h12, fctx.numerals]);
  const name = (k: Kind) => sources[k][fa ? 1 : 0];
  return {
    db,
    today,
    l,
    name,
    pref,
    save,
    ...fmt,
    yearLabel: (year: number) => digits(year, fctx),
    dateInput: (value:string) => j && fctx.numerals==='arabext' ? value.replace(/[0-9]/g, d=>'۰۱۲۳۴۵۶۷۸۹'[+d]!) : value,
    num: (n: number) => fmtPlainNumber(n, fctx),
    fa,
    ready: !!data,
  };
}
export type Cal = ReturnType<typeof useCal>;
export function useRange(db: DayflowDB, from: string, to: string, reminders = false) {
  return useLiveData(() => liveQuery(() => range(db, from, to, reminders)), [db, from, to, reminders]);
}
export async function range(db: DayflowDB, from: string, to: string, reminders = false) {
  const rows: Item[] = [],
    tz = deviceTimeZone(),
    start = at(from),
    end = at(addDays(to, 1));
  const between = (s?: string | null) => !!s && s >= from && s <= to;
  const [events, tasks, meds, logs, debts, dues, plans, book] = await Promise.all([
    createCalendarService(db).expandRange(from, to, { maxInstances: 50000, remindersOnly: reminders }),
    db.table<Task>('tasks').toArray(),
    db.table<Medication>('medications').toArray(),
    db.table<DoseLog>('doseLogs').where('scheduledAt').between(start, end).toArray(),
    db.table<Debt>('debts').where('status').equals('active').toArray(),
    db.table<Installment>('installments').where('dueDate').between(from, to, true, true).toArray(),
    db.table<{ value: Schedule }>('settings').where('key').startsWith('finance.plan.').toArray(),
    db.table<{ value: Book }>('settings').get('finance.budgetBook'),
  ]);
  for (const x of events) {
    if (reminders && !(x.patch?.reminders ?? x.event.reminders).length) continue;
    const e = x.event,
      s = e.allDay ? at(x.patch?.start ? keyOf(x.patch.start) : x.instanceKey) : x.start;
    rows.push({
      id: e.id,
      key: e.id + '@' + x.instanceKey,
      kind: e.kind ?? 'event',
      title: x.patch?.title ?? e.title,
      instance: x,
      start: s,
      end: e.allDay ? at(addDays(keyOf(s), Math.max(1, Math.round((x.end - x.start) / 86400000)))) : x.end,
      all: e.allDay,
      alerts: (x.patch?.reminders ?? e.reminders).map((m) => s - m * 60000),
    });
  }
  for (const t of tasks) {
    if (reminders && !t.reminders?.length && !t.customReminder) continue;
    if (!reminders && !between(t.dueDate) && !between(t.planDate) && !between(t.customReminder?.slice(0, 10)))
      continue;
    if (t.deletedAt || t.archived || t.skipped || t.paused) continue;
    const alerts =
      t.dueDate && t.dueTime ? (t.reminders ?? []).map((m) => at(t.dueDate!, t.dueTime) - m * 60000) : [];
    if (t.customReminder) alerts.push(Date.parse(t.customReminder));
    const dates = new Set([t.dueDate, t.planDate].filter(Boolean) as string[]);
    if (!dates.size && t.customReminder) dates.add(t.customReminder.slice(0, 10));
    for (const d of dates) {
      const primary = d === (t.dueDate || t.planDate || t.customReminder?.slice(0, 10)),
        time =
          d === t.dueDate ? t.dueTime : !t.dueDate && !t.planDate ? t.customReminder?.slice(11) : undefined;
      if (!between(d) && !(primary && alerts.some((a) => a >= start && a < end))) continue;
      const s = at(d, time);
      rows.push({
        id: t.id,
        key: t.id + '@' + d,
        task: t,
        kind: 'task',
        title: t.title,
        start: s,
        end: s + (time ? (t.estimate ?? 1) : 0) * 60000,
        all: !time,
        alerts: primary ? alerts : [],
        done: t.status === 'done',
      });
    }
  }
  const taken = new Set(logs.filter((x) => !x.deletedAt).map((x) => x.medicationId + x.scheduledAt));
  for (const m of meds)
    if (m.active && !m.deletedAt && (!reminders || m.remindersEnabled))
      for (const o of expandOccurrences(m, { fromKey: from, toKey: to }, tz)) {
        rows.push({
          id: m.id,
          key: o.key,
          kind: 'med',
          title: m.name,
          med: m,
          detail: [m.amounts?.[o.timeLabel]||m.dose,m.unit,m.instructions].filter(Boolean).join(' '),
          start: o.epoch,
          end: o.epoch + 60000,
          alerts: m.remindersEnabled ? [o.epoch-(m.lead??0)*60000] : [],
          done: taken.has(m.id + o.epoch),
        });
      }
  const byId = new Map(debts.filter((d) => !d.deletedAt).map((d) => [d.id, d]));
  const debtApi = createDebtService(db);
  const quotes = await Promise.all(
    [...new Set(dues.filter((i) => !i.deletedAt && byId.has(i.debtId)).map((i) => i.debtId))].map((id) =>
      debtApi.quote(id, keyOf(Date.now())),
    ),
  );
  const lines = new Map(quotes.flatMap((q) => q.lines.map((line) => [line.installmentId, line] as const)));

  for (const i of dues) {
    const d = byId.get(i.debtId);
    if (!d || d.noDeadline || i.deletedAt) continue;
    rows.push({
      id: i.id,
      key: i.id,
      kind: d.type === 'personal' ? 'debt' : 'payment',
      debt: d,
      installment: i,
      title: d.name,
      money: [lines.get(i.id)?.owedMinor??i.amountMinor, d.currency],
      start: at(i.dueDate),
      end: at(i.dueDate),
      all: true,
      done: lines.get(i.id)?.owedMinor === 0,
      alerts:
        d.reminders?.enabled === false
          ? []
          : (d.reminders?.beforeDays ?? [0]).map((n) => at(addDays(i.dueDate, -n), d.reminderTime||'09:00')),
    });
  }
  for (const { value: p } of plans)
    if (!p.paused && p.entry.date <= to) {
      const e = p.entry;
      for (const d of expandRecurrence(
        p.rule,
        e.date,
        { startKey: from > e.date ? from : e.date, endKey: to },
        p.posted,
      )) {
        const s = at(d, e.time || '09:00');
        rows.push({
          id: p.id,
          key: p.id + '@' + d,
          kind: 'plan',
          plan: p,
          title: e.payee || e.note || '',
          start: s,
          end: s + 60000,
          alerts: [s],
        });
      }
    }
  if (book)
    for (const g of book.value.goals)
      if (!g.archived && saved(g) < g.target) {
        const { enabled, interval, lead } = book.value.options;
        const recent =
          g.history
            .filter((x) => x.amount > 0)
            .map((x) => x.date)
            .sort()
            .at(-1) ?? g.created;
        for (const [k, d, a] of [
          ['deadline', g.deadline, addDays(g.deadline, -lead)],
          ['contribute', addDays(recent, interval), addDays(recent, interval)],
        ] as const)
          if (between(d) && enabled.includes(k))
            rows.push({
              id: g.id,
              key: g.id + k + d,
              kind: 'goal',
              goal: g,
              title: g.name,
              start: at(d),
              end: at(d),
              all: true,
              alerts: [at(a, '09:00')],
            });
      }
  return rows.sort((a, b) => a.start - b.start);
}
export function group(rows: Item[], from: string, to: string) {
  const map = new Map<string, Item[]>();
  for (const r of rows) {
    let d = keyOf(r.start);
    if (d < from) d = from;
    for (const last = keyOf(Math.max(r.start, r.end - 1)); d <= last && d <= to; d = addDays(d, 1)) {
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(r);
    }
  }
  return map;
}
