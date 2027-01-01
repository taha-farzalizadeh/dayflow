import { feedback } from '../Feedback';
import { Button, Input, NativeSelect } from '../Controls';
import { IconBell, IconClock } from '../icons';
import {Loading} from '../Primitives';
import {FilterSheet} from '../Picker';
import { rwTransaction } from '../../../core/db/transaction';
import { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { snoozeReminder, type ReminderState, type DueReminderResult } from '../../../modules/medications';
import { addDays } from '../../../modules/planning';
import {
  notificationPermissionState,
  requestNotificationPermission,
  showLocalNotification,
} from '../../../core/notifications/web-notification';
import { useLiveData } from '../hooks';
import { useApp } from '../context';
import { useText } from '../planner/words';
import { Sheet, Dates, keyOf } from '../planner/common';
import { useBudgetItems } from '../planner/Alerts';
import { at, useCal, useRange, kinds, type Item } from '../calendar/data';
import { Options } from '../calendar/Calendar';
import { displayDate, readDate } from '../finance/transactions/model';
import type { Open } from '../calendar/Editor';
export function countActionableReminders(results: readonly DueReminderResult[]) {
  return results.filter((r) => r.action === 'notify' || r.action === 'in_app').length;
}
type Mark = { shown?: number; read?: boolean; dismissed?: boolean; sent?: number };
export function NotificationOptions() {
  const c = useCal(),
    { t } = useApp(),
    [permission, set] = useState(notificationPermissionState);
  return (
    <div className="planner reminder-settings">
      <small>{t('reminders.permission.' + permission)}</small>{' '}
      {permission === 'default' && (
        <Button onClick={async () => {
          const result = await requestNotificationPermission();
          set(result);
          if (result !== 'default') feedback(t('reminders.permission.' + result), result !== 'granted');
        }}>
          {t('reminders.enable')}
        </Button>
      )}
      <Options c={c} notifications />
      <p className="muted">
        {c.l(
          'Closed-app delivery depends on your device and browser.',
          'دریافت اعلان در حالت بسته به دستگاه و مرورگر بستگی دارد.',
        )}
      </p>
    </div>
  );
}
export function ReminderPanel({
  open,
  onClose,
  onCountChange,
  inspect,
}: {
  open: boolean;
  onClose: () => void;
  onCountChange: (n: number) => void;
  inspect: Open;
}) {
  const c = useCal(),
    { db, pref, l, name, today, time, date, num } = c,
    w = useText(),
    { services, t } = useApp();
  const [now, tick] = useState(Date.now),
    [filter, set] = useState(''),
    [status, pick] = useState(''),
    [day, go] = useState(''),
    [error, fail] = useState(''),
    [limit, more] = useState(30);
  const [history, showHistory] = useState(false);
  const [toast, banner] = useState(false),
    seen = useRef('');
  const budget = useBudgetItems(),
    from = addDays(today, -30),
    to = addDays(today, 60);
  const { data, loading, error: problem } = useRange(db, from, to, true);
  const { data: states } = useLiveData(
    () =>
      liveQuery(async () => {
        const [snoozes, marks] = await Promise.all([
          db.table<ReminderState>('reminderStates').toArray(),
          db.table<{ key: string; value: Mark }>('settings').where('key').startsWith('alert.').toArray(),
        ]);
        return {
          states: new Map(
            snoozes.filter((s) => !s.deletedAt).map((s) => [s.medicationId + '|' + s.occurrenceKey, s]),
          ),
          marks: new Map(marks.map((m) => [m.key.slice(6), m.value])),
        };
      }),
    [db],
  );
  useEffect(() => {
    const refresh = () => tick(Date.now()),
      id = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const groups = {
    due: l('Due now', 'اکنون'),
    late: w('overdue'),
    today: w('today'),
    next: w('upcoming'),
    sleep: l('Snoozed', 'به تعویق افتاده'),
    past: l('History', 'سابقه'),
  };
  const rows = useMemo(() => {
    const list = [];
    if (states && data)
      for (const r of [...data, ...budget]) {
        if (pref.off.includes(r.kind)) continue;
        for (const original of new Set(r.alerts)) {
          if (!Number.isFinite(original)) continue;
          const occurrence = r.med ? r.key : r.task ? 'task:' + original : r.key + ':' + original,
            key = r.id + '|' + occurrence;
          const state = states.states.get(key),
            mark = states.marks.get(key) ?? {};
          const when = state?.snoozedUntil ?? original;
          const group =
            r.done || mark.dismissed || r.task?.dismissed?.includes(occurrence)
              ? 'past'
              : when <= now
                ? now - when < 3600000
                  ? 'due'
                  : 'late'
                : state?.snoozedUntil
                  ? 'sleep'
                  : keyOf(when) === today
                    ? 'today'
                    : 'next';
          list.push({ r, occurrence, key, when, group, mark, state });
        }
      }
    return list.sort((a, b) => a.when - b.when);
  }, [states, data, budget, pref.off, now, today]);
  type Row = (typeof rows)[number];
  const pending = rows.filter((x) => (x.group === 'due' || x.group === 'late') && !x.mark.read);
  const latest = pending.at(-1);
  function run(p: Promise<unknown>, silent = false) {
    fail('');
    p.then(() => {
      if (!silent) feedback(w('saved'));
    }, () => {
      fail(w('error'));
      if (!silent) feedback(w('error'), true);
    });
  }
  function mark(x: Row, patch: Mark) {
    return rwTransaction(db, ['settings'], async () => {
      const key = 'alert.' + x.key,
        table = db.table('settings');
      await table.put({ key, value: { ...(await table.get(key))?.value, ...patch } });
    });
  }
  function snooze(x: Row, minutes: number) {
    if (!(minutes > 0)) {
      feedback(l('Choose a future time', 'زمانی در آینده انتخاب کنید'), true);
      fail(l('Choose a future time', 'زمانی در آینده انتخاب کنید'));
      return;
    }
    run(
      snoozeReminder(db, { medicationId: x.r.id, occurrenceKey: x.occurrence, minutes }).then(() =>
        mark(x, { read: false, sent: undefined }),
      ),
    );
  }
  useEffect(() => onCountChange(pending.length), [pending.length, onCountChange]);
  useEffect(() => {
    if (!latest || !c.ready || open || seen.current === latest.key + latest.when) return;
    seen.current = latest.key + latest.when;
    const changes: Mark = {};
    if (pref.banner && latest.mark.shown !== latest.when) {
      banner(true);
      setTimeout(() => banner(false), 6000);
      changes.shown = latest.when;
    }
    if (
      pref.browser &&
      latest.mark.sent !== latest.when &&
      latest.state?.status !== 'delivered' &&
      notificationPermissionState() === 'granted' &&
      showLocalNotification(
        t('reminders.title'),
        num(pending.length) + ' · ' + name(latest.r.kind),
        'dayflow.pending',
      )
    )
      changes.sent = latest.when;
    if (Object.keys(changes).length) run(mark(latest, changes), true);
  }, [latest?.key, latest?.when, c.ready, open]);
  function card(x: Row) {
    const { r, when, group, key } = x;
    return (
      <article key={key} className="notice" data-state={group} data-unread={!x.mark.read && group !== 'past'}>
        <Button
          onClick={() => {
            run(mark(x, { read: true }), true);
            inspect(r);
          }}
        >
          <span className="notice-time">{time(when)}</span>
          <strong>{r.title || name(r.kind)}</strong>
          <small>
            {name(r.kind)} · {date(when)} {r.detail}
          </small>
        </Button>
        {group !== 'past' && (
          <details>
            <summary aria-label={w('more')}>•••</summary>
            <div className="cluster">
              {!x.mark.read && (
                <Button onClick={() => run(mark(x, { read: true }))}>{l('Mark read', 'خوانده شد')}</Button>
              )}
              <Button onClick={() => run(mark(x, { dismissed: true }))}>{w('dismiss')}</Button>
              {r.task && (
                <Button onClick={() => run(services.planning.completeTask(r.id))}>{w('complete')}</Button>
              )}
              {r.med &&
                r.start <= now &&
                (['taken', 'skipped'] as const).map((s) => (
                  <Button
                    key={s}
                    onClick={() =>
                      run(
                        services.meds.logDose({
                          medicationId: r.id,
                          occurrenceKey: r.key,
                          status: s,
                          scheduledAt: r.start,
                        }),
                      )
                    }
                  >
                    {t(s === 'taken' ? 'common.markTaken' : 'common.markSkipped')}
                  </Button>
                ))}
            </div>
            <h3>{l('Snooze', 'تعویق')}</h3>
            <div className="cluster notice-presets">
              {[5, 10, 30, 60].map((n) => (
                <Button key={n} onClick={() => snooze(x, n)}>
                  {num(n)} {w('min')}
                </Button>
              ))}
              <Button onClick={() => snooze(x, (at(addDays(today, 1), '09:00') - Date.now()) / 60000)}>
                {w('tomorrow')}
              </Button>
            </div>
            <details className="notice-custom">
            <summary>{w('reschedule')}</summary>
            <form
              className="reschedule"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                try {
                  snooze(
                    x,
                    (at(readDate(String(f.get('d')), pref.j), String(f.get('t'))) - Date.now()) / 60000,
                  );
                } catch {
                  feedback(w('error'), true);
                  fail(w('error'));
                }
              }}
            >
              <div className="fields">
                <Dates j={pref.j} label={w('custom')} name="d" value={today} />
                <label>
                  {w('time')}
                  <Input name="t" type="time" required />
                </label>
              </div>
              <Button>{w('reschedule')}</Button>
            </form></details>
          </details>
        )}
      </article>
    );
  }
  const hasFilters = !!(filter || status || day);
  function clearFilters() {set('');pick('');go('');}
  const filtered = rows.filter((x) => {
    if (filter && x.r.kind !== filter) return false;
    if (day && keyOf(x.when) !== day) return false;
    if (history) return x.group === 'past';
    return status ? x.group === status : x.group === 'due' || x.group === 'late';
  });
  return open ? (
    <Sheet close={() => { showHistory(false); clearFilters(); fail(''); onClose(); }} title={l('Reminder center', 'مرکز یادآوری')}>
      <div className="reminder-inbox">
        <div className="notice-toolbar">
          <nav>
            <Button aria-pressed={!history} onClick={()=>{showHistory(false);pick('')}}>
              {l('Active','فعال')}{pending.length > 0 && <b>{num(pending.length)}</b>}
            </Button>
            <Button aria-pressed={history} onClick={()=>{showHistory(true);pick('')}}>{groups.past}</Button>
          </nav>
          <FilterSheet title={l('Filters','فیلترها')+(hasFilters?' •':'')}>
<div className="fields">
        <label>{l('Source','منبع')}<NativeSelect aria-label={l('Source', 'منبع')} value={filter} onChange={(e) => set(e.target.value)}>
          <option value="">{w('any')}</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {name(k)}
            </option>
          ))}
        </NativeSelect></label>
        {!history && <label>{w('status')}<NativeSelect aria-label={w('status')} value={status} onChange={(e) => pick(e.target.value)}>
          <option value="">{l('Due now and overdue', 'اکنون و عقب‌افتاده')}</option>
          {Object.entries(groups).filter(([k])=>k!=='past').map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </NativeSelect></label>}
      </div>
      <label>{w('custom')}<Input key={day} defaultValue={displayDate(day,pref.j)}
        calendar={pref.j}
        aria-label={w('custom')}
        onBlur={(e) => {
          try {
            go(readDate(e.target.value, pref.j));
          } catch {
            e.currentTarget.value = displayDate(day,pref.j);
          }
        }}
      /></label>
      <small>{date(at(from))} – {date(at(to))}</small>
      {hasFilters && <Button onClick={clearFilters}>{l('Clear filters','پاک کردن فیلترها')}</Button>}
      </FilterSheet>
      </div>
      {loading && <Loading label={w('load')}/>}
      {(error || problem) && <p role="alert">{error || w('error')}</p>}
      {!loading && !problem && !error && !filtered.length && <div className="notice-empty">
        {history ? <IconClock size={28}/> : <IconBell size={28}/>}
        <strong>{hasFilters ? l('No matching reminders','یادآوری مطابق فیلترها پیدا نشد') : history ? l('No history yet','هنوز سابقه‌ای ندارید') : l('No active reminders','یادآوری فعالی ندارید')}</strong>
        {hasFilters ? <Button onClick={clearFilters}>{l('Clear filters','پاک کردن فیلترها')}</Button> :
        <small>{history ? l('Completed and dismissed reminders appear here.','یادآوری‌های تکمیل‌شده و ردشده اینجا نمایش داده می‌شوند.') : l('Reminders appear at their scheduled time.','یادآوری‌ها در زمان تعیین‌شده نمایش داده می‌شوند.')}</small>}
      </div>}
      {Object.entries(groups).map(([k, v]) => {
        const list = filtered.filter((x) => x.group === k);
        if (k === 'late' || k === 'past') list.reverse();
        return list.length ? (
          <section key={k} className="notice-group">
            <h2>
              {v} <small>{num(list.length)}</small>
            </h2>
            {list.slice(0, limit).map(card)}
            {list.length > limit && <Button onClick={() => more(limit + 30)}>{w('show')}</Button>}
          </section>
        ) : null;
      })}
      </div>
    </Sheet>
  ) : toast && latest ? (
    <div className="planner">
      <Button
        className="task-toast"
        role="status"
        onClick={() => {
          banner(false);
          inspect(latest.r);
        }}
      >
        {t('reminders.title')} · {num(pending.length)} · {latest.r.title || name(latest.r.kind)}
      </Button>
    </div>
  ) : null;
}
