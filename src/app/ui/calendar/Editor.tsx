import { savedFeedback, failedFeedback } from '../Feedback';
import {ask} from '../Confirm';
import { Button, Input, NativeSelect, Textarea } from '../Controls';
import {Loading} from '../Primitives';
import { normalizeDigits } from '../../../core/domain/money';
import { useState, type FormEvent } from 'react';
import { createCalendarService, type CreateEventInput } from '../../../modules/calendar';
import { addDays } from '../../../modules/planning';
import { expandRecurrence } from '../../../core/calendar/expander';
import { deviceTimeZone, wallTimeToEpoch } from '../../../core/calendar/timezone';
import { rwTransaction } from '../../../core/db/transaction';
import { Sheet, keyOf, Dates, useWorkspace } from '../planner/common';
import { useText } from '../planner/words';
import { readDate, displayDate } from '../finance/transactions/model';
import { useApp } from '../context';
import { at, clock, range, sources, useCal, overlaps, type Item, type Cal } from './data';
import { useLiveData } from '../hooks';
import { liveQuery } from 'dexie';
import { useBudgetText, useBook } from '../finance/budgets/shared';
import { saved } from '../../../modules/finance';
export type Draft = { item?: Item; day?: string; hour?: number; block?: boolean; copy?: boolean };
export type Open = (r: Item) => void;
type FormProps = { draft?: Draft; close: () => void };
export function EventForm(props: FormProps) {
  const c = useCal(),
    w = useText();
  return c.ready ? <ReadyForm c={c} {...props} /> : <Loading label={w('load')}/>;
}
function ReadyForm({ draft = {}, close, c }: FormProps & { c: Cal }) {
  const {
      l,
      db,
      today,
      pref: { j },
      name,
    } = c,
    w = useText(),
    { data } = useWorkspace();
  const r = draft.item,
    x = r?.instance,
    e = x?.event,
    rule = e?.recurrence,
    api = createCalendarService(db);
  const initial = draft.day ?? (r ? keyOf(r.start) : today),
    hour = draft.hour ?? (initial === today ? Math.min(22, new Date().getHours() + 1) : 9);
  const [kind, type] = useState(e?.kind ?? (draft.block ? 'block' : 'event')),
    [all, toggle] = useState(e?.allDay ?? false),
    [freq, repeat] = useState(rule?.freq ?? ''),
    [scope, apply] = useState('one');
  const [date, go] = useState(displayDate(initial, j)),
    [last, until] = useState(
      r && keyOf(r.end - (r.all ? 1 : 0)) !== initial
        ? displayDate(keyOf(r.end - (r.all ? 1 : 0)), j)
        : !r && hour === 23
          ? displayDate(addDays(initial, 1), j)
          : '',
    );
  const [time, set] = useState(clock(r?.start ?? at(initial, String(hour).padStart(2, '0') + ':00'))),
    [finish, end] = useState(clock(r?.end ?? at(initial, String((hour + 1) % 24).padStart(2, '0') + ':00')));
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [linked, link] = useState(e?.taskId ?? '');
  const task = data?.tasks.find((t) => t.id === linked),
    single = !!rule && !draft.copy && scope === 'one';
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    wait(true);
    fail('');
    try {
      if (await fn() === false) return;
      savedFeedback();
      close();
    } catch {
      failedFeedback();
      fail(l('Check the dates, times and repeat settings.', 'تاریخ، ساعت و تنظیمات تکرار را بررسی کنید.'));
    } finally {
      wait(false);
    }
  }
  function submit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget),
      v = (k: string) => String(f.get(k) ?? '').trim();
    void run(async () => {
      const d = readDate(date, j),
        to = last ? readDate(last, j) : d,
        zone = deviceTimeZone();
      const start = wallTimeToEpoch(d, all ? '00:00' : time, zone),
        end = wallTimeToEpoch(all ? addDays(to, 1) : to, all ? '00:00' : finish, zone);
      if (
        !d ||
        (!all && clock(end) !== finish) ||
        end <= start ||
        !v('title') ||
        (!all && clock(start) !== time)
      )
        throw Error();
      const cutoff = readDate(v('until'), j);
      const recurrence: CreateEventInput['recurrence'] = freq
        ? {
            freq: freq as NonNullable<CreateEventInput['recurrence']>['freq'],
            interval: +v('interval'),
            calendar: rule?.calendar ?? (j ? 'jalali' : 'gregorian'),
            until: cutoff || undefined,
            count: +v('count') || undefined,
            byWeekday: freq === 'weekly' ? f.getAll('days').map(Number) : undefined,
            byMonthDay: freq === 'monthly' && v('monthDay') ? +v('monthDay') : undefined,
          }
        : undefined;
      const reminders = v('lead')
        ? [
            ...new Set(
              normalizeDigits(v('lead'))
                .split(/[,،]/)
                .map((a) => Number(a.trim())),
            ),
          ]
        : [];
      if (
        reminders.some((a) => !Number.isInteger(a) || a < 0 || a > 43200) ||
        (!single && freq && cutoff && cutoff < d)
      )
        throw Error();
      const input = {
        title: v('title'),
        notes: v('notes'),
        place: v('place'),
        category: v('category'),
        color: v('color'),
        taskId: linked || undefined,
        projectId: v('project') || undefined,
        kind,
        allDay: all,
        start,
        end,
        reminders,
        recurrence,
        tz: zone,
      };
      if (!all) {
        const conflicts = (await range(db, d, to)).filter(
          (a) => !a.done && (draft.copy || a.key !== r?.key) && overlaps(a, { start, end }),
        );
        if (
          conflicts.length &&
          !await ask(
            l('Overlaps with', 'تداخل با') +
              ' ' +
              conflicts
                .slice(0, 5)
                .map((a) => a.title + ' ' + c.time(a.start))
                .join(' · ') +
              ' — ' +
              l('Keep anyway?', 'با این حال ذخیره شود؟'),
          )
        ) {
          return false;
        }
      }
      if (!e || !x || draft.copy) return api.createEvent(input);
      if (single)
        return api.patchInstance(e.id, x.instanceKey, {
          title: input.title,
          notes: input.notes,
          start,
          end,
          reminders,
        });
      if (rule && scope === 'future' && x.instanceKey > keyOf(e.start)) {
        return rwTransaction(db, ['events', 'eventOverrides'], async () => {
          const before = addDays(x.instanceKey, -1);
          await api.events.update(e.id, { recurrence: { ...rule, until: before } });
          if (recurrence?.count && recurrence.count === rule.count)
            recurrence.count = Math.max(
              1,
              recurrence.count -
                expandRecurrence(rule, keyOf(e.start), { startKey: keyOf(e.start), endKey: before }).length,
            );
          const next = await api.createEvent({
            ...input,
            exdates: e.exdates.filter((a) => a >= x.instanceKey),
          });
          for (const o of await api.overrides.getAll())
            if (o.eventId === e.id && o.instanceKey >= x.instanceKey)
              await api.overrides.update(o.id, { eventId: next.id });
        });
      }
      if (rule && scope === 'series' && d === initial) {
        input.start = wallTimeToEpoch(keyOf(e.start), all ? '00:00' : time, zone);
        input.end = input.start + (end - start);
      }
      return api.events.update(e.id, { ...input, paused: !!recurrence && e.paused });
    });
  }
  const categories = [
    ['Personal', 'شخصی'],
    ['Work', 'کار'],
    ['Education', 'آموزش'],
    ['Family', 'خانواده'],
    ['Health', 'سلامت'],
    ['Travel', 'سفر'],
    ['Other', 'سایر'],
  ];
  return (
    <form className="event-form" onSubmit={submit}>
      <label>
        {l('Title', 'عنوان')}
        <Input
          required
          name="title"
          autoFocus={matchMedia('(pointer:fine)').matches}
          defaultValue={r?.title}
        />
      </label>
      {rule && !draft.copy && (
        <label>
          {w('scope')}
          <NativeSelect value={scope} onChange={(e) => apply(e.target.value)}>
            {(['one', 'future', 'series'] as const).map((a) => (
              <option key={a} value={a}>
                {w(a)}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      <div className="fields">
        <label>
          {l('Type', 'نوع')}
          <NativeSelect
            disabled={single}
            value={kind}
            onChange={(e) => {
              type(e.target.value as typeof kind);
              if (e.target.value === 'block') toggle(false);
            }}
          >
            {(['event', 'appointment', 'block'] as const).map((k) => (
              <option key={k} value={k}>
                {name(k)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label>
          {l('Date', 'تاریخ')}
          <Input
            name="date"
            required
            dir="ltr"
            calendar={j}
            value={date}
            onChange={(e) => go(e.target.value)}
          />
        </label>
      </div>
      <label>
        <Input
          type="checkbox"
          disabled={single || kind === 'block'}
          checked={all}
          onChange={(e) => toggle(e.target.checked)}
        />
        {l('All day', 'تمام روز')}
      </label>
      {!all && (
        <div className="fields">
          <label>
            {l('Start', 'شروع')}
            <Input
              name="start"
              type="time"
              required
              value={time}
              onChange={(e) => {
                set(e.target.value);
                if (e.target.value) {
                  const ms =
                    at(today, e.target.value) +
                    (r && !r.all ? r.end - r.start : (task?.estimate ?? 60) * 60000);
                  end(clock(ms));
                  try {
                    if (date)
                      until(
                        keyOf(ms) === today
                          ? ''
                          : displayDate(
                              addDays(
                                readDate(date, j),
                                Math.round((Date.parse(keyOf(ms)) - Date.parse(today)) / 86400000),
                              ),
                              j,
                            ),
                      );
                  } catch {}
                }
              }}
            />
          </label>
          <label>
            {l('End', 'پایان')}
            <Input name="end" type="time" required value={finish} onChange={(e) => end(e.target.value)} />
          </label>
        </div>
      )}
      <label>
        {l('End date · optional', 'تاریخ پایان · اختیاری')}
        <Input
          name="last"
          dir="ltr"
          calendar={j}
          value={last}
          onChange={(e) => until(e.target.value)}
        />
      </label>
      <details open={!!e || kind === 'block'}>
        <summary>{w('more')}</summary>
        <label>
          {w('notes')}
          <Textarea name="notes" defaultValue={x?.patch?.notes ?? e?.notes} />
        </label>
        <label>
          {l('Reminder minutes before · comma separated', 'دقیقه قبل از شروع · با ویرگول جدا کنید')}
          <Input
            name="lead"
            defaultValue={(x?.patch?.reminders ?? e?.reminders ?? [c.pref.lead]).join(', ')}
          />
        </label>
        <fieldset disabled={single}>
          <label>
            {l('Location', 'مکان')}
            <Input name="place" defaultValue={e?.place} />
          </label>
          <div className="fields">
            <label>
              {l('Category', 'دسته')}
              <Input name="category" list="cal-cats" defaultValue={e?.category} />
              <datalist id="cal-cats">
                {categories.map(([a, b]) => (
                  <option key={a} value={l(a!, b!)} />
                ))}
              </datalist>
            </label>
            <label>
              {w('color')}
              <Input type="color" name="color" key={kind} defaultValue={e?.color ?? sources[kind][3]} />
            </label>
          </div>
          <label>
            {name('task')}
            <NativeSelect
              value={linked}
              onChange={(ev) => {
                const id = ev.target.value;
                link(id);
                const estimate = data?.tasks.find((t) => t.id === id)?.estimate;
                if (estimate && kind === 'block') end(clock(at(today, time) + estimate * 60000));
              }}
            >
              <option value="">—</option>
              {data?.tasks
                .filter((t) => !t.archived && !t.skipped && (t.status === 'open' || t.id === linked))
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
            </NativeSelect>
          </label>
          {task && (
            <small>
              {task.estimate && c.num(task.estimate) + ' ' + w('min')}{' '}
              {task.dueDate && w('due') + ' · ' + c.date(at(task.dueDate))}
            </small>
          )}
          <label>
            {w('project')}
            <NativeSelect name="project" defaultValue={e?.projectId}>
              <option value="">—</option>
              {data?.projects
                .filter((p) => !p.archivedAt || p.id === e?.projectId)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </NativeSelect>
          </label>
          <label>
            {w('repeat')}
            <NativeSelect name="repeat" value={freq} onChange={(e) => repeat(e.target.value)}>
              <option value="">{w('no')}</option>
              {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((k) => (
                <option key={k} value={k}>
                  {w(k)}
                </option>
              ))}
            </NativeSelect>
          </label>
          {freq && (
            <>
              <div className="fields">
                <label>
                  {w('every')}
                  <Input
                    type="number"
                    name="interval"
                    min="1"
                    max="120"
                    required
                    defaultValue={rule?.interval ?? 1}
                  />
                </label>
                <label>
                  {w('count')}
                  <Input name="count" type="number" min="1" defaultValue={rule?.count} />
                </label>
              </div>
              {freq === 'weekly' && (
                <div className="cluster">
                  {Array.from({ length: 7 }, (_, i) => (
                    <label key={i}>
                      <Input
                        type="checkbox"
                        name="days"
                        value={i}
                        defaultChecked={rule?.byWeekday?.includes(i)}
                      />
                      {c.weekday(new Date(2023, 0, 1 + i))}
                    </label>
                  ))}
                </div>
              )}
              {freq === 'monthly' && !j && (
                <label>
                  {l('Day of month', 'روز ماه')}
                  <Input type="number" min="1" max="31" name="monthDay" defaultValue={rule?.byMonthDay} />
                </label>
              )}
              <Dates j={j} name="until" value={rule?.until} label={w('until')} />
            </>
          )}
        </fieldset>
      </details>
      {error && <p role="alert">{error}</p>}
      <footer className="cluster">
        <Button disabled={busy} className="primary">
          {w('save')}
        </Button>
        <Button
          type="button"
          onClick={(ev) => {
            const dialog = ev.currentTarget.closest('dialog');
            if (dialog?.classList.contains('task-sheet'))
              dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
            else close();
          }}
        >
          {w('cancel')}
        </Button>
      </footer>
    </form>
  );
}
function Amount({ r }: { r: Item }) {
  const { data } = useBook();
  return data ? <Money book={data} r={r} /> : null;
}
function Money({ book, r }: { book: Parameters<typeof useBudgetText>[0]; r: Item }) {
  const { money } = useBudgetText(book),
    a = book.accounts.find((x) => x.id === r.plan?.entry.accountId);
  return (
    <p>
      {r.money
        ? money(...r.money)
        : r.goal
          ? money(saved(r.goal), r.goal.currency) + ' / ' + money(r.goal.target, r.goal.currency)
          : r.plan && a
            ? a.name + ' · ' + money(r.plan.entry.amountMinor, a.currency)
            : null}
    </p>
  );
}
export function Details({ draft, close, route }: { draft: Draft; close: () => void; route: Open }) {
  const c = useCal(),
    { db, l, name, date, time, num } = c,
    w = useText(),
    api = createCalendarService(db),
    { services, t } = useApp();
  const [editing, edit] = useState(!draft.item),
    [copy, duplicate] = useState(false),
    [error, fail] = useState(false);
  const r = draft.item,
    x = r?.instance,
    e = x?.event,
    rule = e?.recurrence;
  const { data: linked } = useLiveData(
    () =>
      liveQuery(async () => ({
        task: e?.taskId ? await db.table('tasks').get(e.taskId) : null,
        project: e?.projectId ? await db.table('projects').get(e.projectId) : null,
      })),
    [db, e],
  );
  async function act(p: Promise<unknown>) {
    try {
      await p;
      savedFeedback();
      close();
    } catch {
      failedFeedback();
      fail(true);
    }
  }
  const title = r ? name(r.kind) : name(draft.block ? 'block' : 'event');
  if (editing || !r)
    return (
      <Sheet title={title} close={close}>
        <EventForm draft={{ ...draft, copy }} close={close} />
      </Sheet>
    );
  const note = x?.patch?.notes ?? e?.notes;
  return (
    <Sheet title={title} close={close}>
      <h2>{r.title || name(r.kind)}</h2>
      <p>
        {date(r.start)} {r.all ? l('All day', 'تمام روز') : time(r.start)}{' '}
        {x && (
          <>
            {' '}
            – {date(r.end - 1)} {!r.all && time(r.end)} · {num(Math.round((r.end - r.start) / 60000))}{' '}
            {w('min')}
          </>
        )}
      </p>
      {rule && (
        <p>
          ↻ {w('every')} {num(rule.interval)} · {w(rule.freq)}{' '}
          {rule.byWeekday?.map((i) => c.weekday(new Date(2023, 0, 1 + i))).join(' · ')}{' '}
          {rule.until && w('until') + ' ' + date(at(rule.until))}{' '}
          {rule.count && w('count') + ' ' + num(rule.count)}
        </p>
      )}
      {r.alerts.length > 0 && (
        <p>
          {w('reminder')} · {r.alerts.map((a) => date(a) + ' ' + time(a)).join(' · ')}
        </p>
      )}
      {e && (
        <>
          <p>{[e.category, e.place, linked?.project?.name].filter(Boolean).join(' · ')}</p>
          <p>{note}</p>
        </>
      )}
      {linked?.task && !linked.task.deletedAt && (
        <Button onClick={() => route({ ...r, kind: 'task', id: linked.task.id, task: linked.task })}>
          {linked.task.title} · {linked.task.estimate && num(linked.task.estimate) + ' ' + w('min')}{' '}
          {linked.task.dueDate && w('due') + ' · ' + date(at(linked.task.dueDate))}
        </Button>
      )}
      {r.med && (
        <>
          <p>
            {r.detail} · {date(at(r.med.startDate))} {r.med.endDate && ' – ' + date(at(r.med.endDate))}
          </p>
          <p>{r.med.notes}</p>
          <p>
            {'times' in r.med.schedule
              ? r.med.schedule.times.map((s) => time(at(c.today, s))).join(' · ')
              : num(r.med.schedule.hours) + ' ' + l('hours', 'ساعت')}
          </p>
        </>
      )}
      {r.installment && (
        <p>
          {r.debt?.counterparty} · {name('payment')} {num(r.installment.idx+1)} · {w('due')} {date(r.start)}
        </p>
      )}
      {(r.money || r.goal || r.plan) && <Amount r={r} />}
      {r.done && <p>✓ {w('done')}</p>}
      <div className="cluster">
        {x && e && (
          <>
            <Button className="primary" onClick={() => edit(true)}>
              {l('Edit', 'ویرایش')}
            </Button>
            <Button
              onClick={() => {
                duplicate(true);
                edit(true);
              }}
            >
              {w('duplicate')}
            </Button>
            {rule && (
              <>
                <Button onClick={() => act(api.events.update(e.id, { paused: true }))}>{w('pause')}</Button>
                <Button
                  onClick={async () => {
                    if (await ask(w('skip') + '?')) act(api.cancelInstance(e.id, x.instanceKey));
                  }}
                >
                  {w('skip')}
                </Button>
                <Button
                  onClick={async () => {
                    if (await ask(w('stop') + '?'))
                      act(api.events.update(e.id, { recurrence: { ...rule, until: x.instanceKey } }));
                  }}
                >
                  {w('stop')}
                </Button>
              </>
            )}
            <Button
              onClick={async () => {
                if (await ask(l('Delete', 'حذف') + ' ' + (rule ? w('series') : title) + '?'))
                  act(api.events.softDelete(e.id));
              }}
            >
              {w('delete')}
            </Button>
          </>
        )}
        {r.med &&
          !r.done &&
          r.start <= Date.now() &&
          (['taken', 'skipped'] as const).map((status) => (
            <Button
              key={status}
              onClick={() =>
                act(
                  services.meds.logDose({
                    medicationId: r.id,
                    status,
                    occurrenceKey: r.key,
                    scheduledAt: r.start,
                  }),
                )
              }
            >
              {t(status === 'taken' ? 'common.markTaken' : 'common.markSkipped')}
            </Button>
          ))}
        {r.med&&<Button onClick={()=>route(r)}>{t('health')}</Button>}
        {(r.plan || r.goal || r.installment || r.kind === 'budget') && (
          <Button onClick={() => route(r)}>
            {r.plan ? t('nav.transactions') : r.installment ? t('nav.debts') : name('budget')}
          </Button>
        )}
      </div>
      {error && <p role="alert">{w('error')}</p>}
    </Sheet>
  );
}
