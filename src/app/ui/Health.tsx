import { savedFeedback, failedFeedback } from './Feedback';
import { Button, Input, NativeSelect, Textarea } from './Controls';
import {Loading,Progress} from './Primitives';
import {FilterSheet} from './Picker';
import { useState, useEffect, type FormEvent } from 'react';
import { liveQuery } from 'dexie';
import { useApp } from './context';
import { useLiveData } from './hooks';
import { useCal, at, clock } from './calendar/data';
import { Sheet, keyOf } from './planner/common';
import { displayDate, readDate } from './finance/transactions/model';
import { addDays } from '../../modules/planning';
import { deviceTimeZone } from '../../core/calendar/timezone';
import {
  expandOccurrences,
  withDoseStatuses,
  snoozeReminder,
  type Medication,
  type ReminderState,
  type OccurrenceWithStatus,
} from '../../modules/medications';
import { IconPill } from './icons';
import './health.css';
type Dose = { m: Medication; o: OccurrenceWithStatus };
const amount = ({ m, o }: Dose) => [m.amounts?.[o.timeLabel] || m.dose, m.unit].filter(Boolean).join(' ');
const forms = ['tablet', 'capsule', 'syrup', 'injection', 'drops', 'inhaler', 'topical', 'other'] as const;
export function Health() {
  const {
      services: { meds, db },
      t,
    } = useApp(),
    c = useCal(),
    {
      l,
      num,
      date,
      time,
      pref: { j },
    } = c;
  const [now, N] = useState(Date.now),
    today = keyOf(now),
    [start, S] = useState(today),
    [span, W] = useState(1),
    [query, Q] = useState(''),
    [filter, F] = useState(''),
    [edit, E] = useState<Medication | null>(),
    [dose, D] = useState<Dose>(),
    [err, B] = useState(false),
    [busy, P] = useState(false);
  useEffect(() => {
    const tick = () => N(Date.now());
    const id = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  const { data, loading } = useLiveData(
    () =>
      liveQuery(async () => ({
        all: await meds.listMedications(),
        logs: await meds.doseLogs.getAll(),
        states: await db.table<ReminderState>('reminderStates').toArray(),
      })),
    [db],
  );
  if (!data) return <Loading failed={!loading} label={t(loading ? 'common.loading' : 'common.error')}/>;
  const { all, logs, states } = data;
  const active = all.filter((m) => m.active && (!m.endDate || m.endDate >= today));
  const range = (fromKey: string, toKey: string) =>
    all
      .filter((m) => m.active)
      .flatMap((m) =>
        withDoseStatuses(
          expandOccurrences(m, { fromKey, toKey }, deviceTimeZone()),
          logs.filter((x) => x.medicationId === m.id),
          now,
        ).map((o) => ({ m, o })),
      )
      .sort((a, b) => a.o.epoch - b.o.epoch);
  const rows = range(today, today),
    next = rows.find((x) => x.o.status === 'pending') ?? range(addDays(today, 1), addDays(today, 7))[0];
  const waiting = ({ m, o }: Dose) =>
    !o.log &&
    states.some(
      (a) =>
        !a.deletedAt && a.medicationId === m.id && a.occurrenceKey === o.key && (a.snoozedUntil ?? 0) > now,
    );
  const count = (k: string) => rows.filter((x) => (waiting(x) ? 'pending' : x.o.status) === k).length;
  const label = {
    taken: l('Taken', 'مصرف‌شده'),
    skipped: l('Skipped', 'ردشده'),
    missed: l('Missed', 'از دست رفته'),
    pending: l('Pending', 'در انتظار'),
  };
  const matches = (m: Medication) =>
    m.name.toLowerCase().includes(query.trim().toLowerCase()) && (!filter || filter === m.id);
  const end = addDays(start, span - 1);
  const history = logs
    .filter((x) => {
      const m = all.find((a) => a.id === x.medicationId),
        d = x.occurrenceKey?.slice(0, 10) ?? keyOf(x.scheduledAt);
      return m && matches(m) && (!span || (d >= start && d <= end));
    })
    .sort((a, b) => b.scheduledAt - a.scheduledAt);
  const missed = span
    ? range(start, end).filter(({ m, o }) => matches(m) && o.status === 'missed' && !waiting({ m, o }))
    : [];
  const total = history.length + missed.length;
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    P(true);
    B(false);
    try {
      await fn();
      savedFeedback();
      D(undefined);
      E(undefined);
      N(Date.now());
    } catch {
      failedFeedback();
      B(true);
    } finally {
      P(false);
    }
  }
  const error = err && (
    <p role="alert">
      {l(
        'Check the dates, times and required fields. A dose can only be logged once.',
        'تاریخ، زمان و فیلدهای ضروری را بررسی کنید. هر نوبت فقط یک بار ثبت می‌شود.',
      )}
    </p>
  );
  const title = l('Add medication', 'افزودن دارو');
  return (
    <div className="planner health">
      <header>
        <h1>{t('health')}</h1>
        <Button className="primary" onClick={() => E(null)}>
          ＋ {title}
        </Button>
      </header>
      {error}
      <div className="health-grid">
        <section>
          <div className="dose-hero">
            <small>{date(now)}</small>
            <h2>
              {num(count('taken'))} / {num(rows.length)} · {label.taken}
            </h2>
            <Progress value={100*count('taken')/(rows.length || 1)} aria-label={label.taken}/>
            <p>
              {label.pending} {num(count('pending'))} · {label.missed} {num(count('missed'))} ·{' '}
              {label.skipped} {num(count('skipped'))}
            </p>
            {next && (
              <Button onClick={() => D(next)}>
                {l('Next dose', 'نوبت بعدی')} · {next.m.name} ·{' '}
                {next.o.dateKey !== today && date(next.o.epoch)} {time(next.o.epoch)}
              </Button>
            )}
          </div>
          <h2>{l('Today’s timeline', 'برنامه امروز')}</h2>
          {!rows.length && <p>{l('No doses scheduled today.', 'امروز نوبتی ندارید.')}</p>}
          {rows.map((x) => {
            const { m, o } = x,
              until = states.find(
                (a) => !a.deletedAt && a.medicationId === m.id && a.occurrenceKey === o.key,
              )?.snoozedUntil;
            return (
              <Button
                className="dose-row"
                key={m.id + o.key}
                data-state={waiting(x) ? 'pending' : o.status}
                onClick={() => D(x)}
              >
                <time>{time(o.epoch)}</time>
                <span>
                  <strong>{m.name}</strong>
                  <small>{o.log?.actualDose || amount(x)}</small>
                </span>
                <b>
                  {until && until > now ? l('Snoozed', 'تعویق') + ' ' + time(until) : label[o.status]}{' '}
                  {o.status === 'taken' ? '✓' : '›'}
                </b>
              </Button>
            );
          })}
        </section>
        <section>
          <h2>
            {l('Medications', 'داروها')} · {num(active.length)} {l('active', 'فعال')}
          </h2>
          {all.map((m) => {
            const done = m.completed || (!!m.endDate && m.endDate < today);
            return (
              <div key={m.id} className="med-card">
                <header>
                  {m.image ? <img src={m.image} alt="" /> : <IconPill />}
                  <strong>{m.name}</strong>
                  <small>
                    {done
                      ? l('Completed', 'پایان‌یافته')
                      : m.active
                        ? l('Active', 'فعال')
                        : l('Paused', 'متوقف')}
                  </small>
                </header>
                <p>
                  {m.dose} {m.unit} · {date(at(m.startDate))} {m.endDate && ' – ' + date(at(m.endDate))}
                </p>
                <p>{m.instructions}</p>
                <p>
                  {m.doctor} {m.notes}
                </p>
                <Button onClick={() => E(m)}>{l('Edit', 'ویرایش')}</Button>
                {!done && (
                  <Button onClick={() => run(() => meds.setActive(m.id, !m.active))}>
                    {m.active ? l('Pause', 'توقف') : l('Resume', 'ادامه')}
                  </Button>
                )}
                <Button
                  onClick={() => {
                    F(m.id);
                    W(0);
                    Q('');
                    document.getElementById('dose-history')?.scrollIntoView();
                  }}
                >
                  {l('History', 'سوابق')}
                </Button>
              </div>
            );
          })}
          {!all.length && <Button onClick={() => E(null)}>＋ {title}</Button>}
        </section>
      </div>
      <section id="dose-history">
        <h2>{l('Dose history', 'سابقه مصرف')}</h2>
        <div className="dose-fields">
          <Input
            type="search"
            placeholder={l('Search medication', 'جستجوی دارو')}
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
          <FilterSheet title={l('Filters','فیلترها')+(filter?' · '+all.find(m=>m.id===filter)?.name:'')}>
<NativeSelect value={filter} onChange={(e) => F(e.target.value)}>
            <option value="">{l('All medications', 'همه داروها')}</option>
            {all.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect value={span} onChange={(e) => W(+e.target.value)}>
            <option value={1}>{l('Day', 'روز')}</option>
            <option value={7}>{l('Seven days', 'هفت روز')}</option>
            <option value={0}>{l('All recorded doses', 'همه نوبت‌های ثبت‌شده')}</option>
          </NativeSelect>
          {!!span && (
            <Input
              key={start + String(j)}
              calendar={j}
              dir="ltr"
              defaultValue={c.dateInput(displayDate(start, j))}
              onBlur={(e) => {
                try {
                  const d = readDate(e.target.value, j);
                  if (!d) throw Error();
                  S(d);
                  B(false);
                } catch {
                  B(true);
                }
              }}
            />
          )}

</FilterSheet>
        </div>
        <p>
          {span
            ? l('Adherence · current schedule', 'پایبندی بر اساس برنامه فعلی')
            : l('Taken among logged doses', 'سهم مصرف از موارد ثبت‌شده')}{' '}
          ·{' '}
          {total
            ? num(Math.round((100 * history.filter((x) => x.status === 'taken').length) / total)) + '%'
            : '—'}
        </p>
        {missed.map((x) => (
          <Button key={x.m.id + x.o.key} onClick={() => D(x)}>
            {x.m.name} · {date(x.o.epoch)} {time(x.o.epoch)} · {label.missed}
          </Button>
        ))}
        {history.map((x) => (
          <div className="med-card" key={x.id}>
            <strong>
              {all.find((m) => m.id === x.medicationId)?.name} · {label[x.status]}
            </strong>
            <p>
              {date(x.scheduledAt)} · {time(x.scheduledAt)}{' '}
              {x.takenAt && ' → ' + date(x.takenAt) + ' ' + time(x.takenAt)} {x.actualDose}
            </p>
            {x.note}
          </div>
        ))}
        {!total && t('common.empty')}
      </section>
      {edit !== undefined && (
        <Sheet title={edit?.name || title} close={() => E(undefined)}>
          <Medicine m={edit} save={run} busy={busy} />
          {error}
        </Sheet>
      )}
      {dose && (
        <Sheet title={dose.m.name} close={() => D(undefined)}>
          <p>
            {date(dose.o.epoch)} · {time(dose.o.epoch)} · {amount(dose)}
          </p>
          <p>{dose.m.instructions}</p>
          {dose.o.log ? (
            <p>
              {label[dose.o.status]} · {dose.o.log.actualDose} {dose.o.log.note}
            </p>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget),
                  taken = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'taken';
                run(async () => {
                  const when = at(readDate(String(f.get('day')), j), String(f.get('time')));
                  if (taken && (!Number.isFinite(when) || when > Date.now())) throw Error();
                  await meds.logDose({
                    medicationId: dose.m.id,
                    occurrenceKey: dose.o.key,
                    scheduledAt: dose.o.epoch,
                    status: taken ? 'taken' : 'skipped',
                    takenAt: taken ? when : null,
                    actualDose: String(f.get('dose')),
                    note: String(f.get('note')),
                  });
                });
              }}
            >
              <label>
                {l('Actual date', 'تاریخ مصرف')}
                <Input
                  name="day"
                  dir="ltr"
                  calendar={j}
                  defaultValue={displayDate(today, j)}
                  required
                />
              </label>
              <label>
                {l('Actual time', 'زمان مصرف')}
                <Input name="time" type="time" defaultValue={clock(Date.now())} required />
              </label>
              <label>
                {l('Dose taken', 'مقدار مصرف')}
                <Input name="dose" defaultValue={amount(dose)} required />
              </label>
              <label>
                {l('Notes', 'یادداشت')}
                <Input name="note" />
              </label>
              <Button className="primary" disabled={busy} value="taken">
                {t('common.markTaken')}
              </Button>
              <Button disabled={busy} value="skipped">
                {t('common.markSkipped')}
              </Button>
              {dose.m.remindersEnabled && dose.o.epoch - (dose.m.lead ?? 0) * 60000 <= now && (
                <div>
                  {[5, 10, 30].map((minutes) => (
                    <Button
                      type="button"
                      key={minutes}
                      onClick={() =>
                        run(() =>
                          snoozeReminder(db, { medicationId: dose.m.id, occurrenceKey: dose.o.key, minutes }),
                        )
                      }
                    >
                      {l('Snooze', 'تعویق')} {num(minutes)} {l('min', 'دقیقه')}
                    </Button>
                  ))}
                </div>
              )}
            </form>
          )}
          {error}
        </Sheet>
      )}
    </div>
  );
}
function Medicine({
  m,
  save,
  busy,
}: {
  m: Medication | null;
  save: (fn: () => Promise<unknown>) => void;
  busy: boolean;
}) {
  const {
      services: { meds },
      t,
    } = useApp(),
    {
      l,
      num,
      pref: { j },
      weekday,
    } = useCal(),
    sc = m?.schedule;
  const [reading, L] = useState(false);
  const [overrides, O] = useState(sc && 'times' in sc ? sc.times.map((x) => m?.amounts?.[x] ?? '') : ['']);
  const [kind, K] = useState(sc?.type ?? 'daily_times'),
    [times, T] = useState(sc && 'times' in sc ? sc.times : [sc?.anchor ?? '']),
    [image, I] = useState(m?.image),
    [bad, B] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget),
      v = (k: string) => String(f.get(k) ?? '').trim();
    save(async () => {
      const startDate = readDate(v('start'), j),
        endDate = readDate(v('end'), j) || null;
      if (!startDate || (kind !== 'interval_hours' && new Set(times).size !== times.length)) throw Error();
      const schedule: Medication['schedule'] =
        kind === 'interval_hours'
          ? { type: kind, hours: +v('hours'), anchor: times[0]! }
          : kind === 'weekly_days'
            ? { type: kind, times, days: f.getAll('days').map(Number) }
            : kind === 'custom'
              ? {
                  type: kind,
                  times,
                  rule: {
                    ...(sc?.type === 'custom' ? sc.rule : { calendar: j ? 'jalali' : 'gregorian' }),
                    freq: v('freq') as 'daily',
                    interval: +v('interval'),
                  },
                }
              : { type: 'daily_times', times };
      const input = {
        schedule,
        startDate,
        endDate,
        name: v('name'),
        dose: v('dose'),
        unit: v('unit'),
        kind: v('form') as Medication['kind'],
        doctor: v('doctor'),
        instructions: v('instructions'),
        notes: v('notes'),
        image,
        remindersEnabled: f.has('alerts'),
        lead: +v('lead'),
        active: v('status') === 'active',
        completed: v('status') === 'completed',
        amounts: kind === 'interval_hours' ? {} : Object.fromEntries(times.map((x, i) => [x, v('amt' + i)])),
      };
      return m ? meds.update(m.id, input) : meds.create(input);
    });
  }
  return (
    <form onSubmit={submit} className="med-form">
      <label>
        {l('Medication name', 'نام دارو')}
        <Input name="name" required defaultValue={m?.name} autoFocus />
      </label>
      <div className="dose-fields">
        <label>
          {l('Dose', 'مقدار')}
          <Input name="dose" required defaultValue={m?.dose} />
        </label>
        <label>
          {l('Unit', 'واحد')}
          <Input name="unit" defaultValue={m?.unit} />
        </label>
        <label>
          {l('Form', 'شکل دارو')}
          <NativeSelect name="form" defaultValue={m?.kind}>
            {forms.map((x, i) => (
              <option key={x} value={x}>
                {l(
                  ['Tablet', 'Capsule', 'Liquid', 'Injection', 'Drops', 'Inhaler', 'Topical', 'Other'][i]!,
                  ['قرص', 'کپسول', 'مایع', 'تزریقی', 'قطره', 'اسپری', 'موضعی', 'سایر'][i]!,
                )}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label>
          {l('Status', 'وضعیت')}
          <NativeSelect
            name="status"
            defaultValue={m?.completed ? 'completed' : m?.active === false ? 'paused' : 'active'}
          >
            <option value="active">{l('Active', 'فعال')}</option>
            <option value="paused">{l('Paused', 'متوقف')}</option>
            <option value="completed">{l('Completed', 'پایان‌یافته')}</option>
          </NativeSelect>
        </label>
        {['start', 'end'].map((x, i) => (
          <label key={x}>
            {i ? l('End date', 'پایان') : l('Start date', 'شروع')}
            <Input
              name={x}
              required={!i}
              calendar={j}
              dir="ltr"
              defaultValue={displayDate(i ? (m?.endDate ?? '') : (m?.startDate ?? keyOf(Date.now())), j)}
            />
          </label>
        ))}
      </div>
      <label>
        {l('Schedule', 'برنامه')}
        <NativeSelect value={kind} onChange={(e) => K(e.target.value as typeof kind)}>
          <option value="daily_times">{l('Daily', 'روزانه')}</option>
          <option value="weekly_days">{l('Weekdays', 'روزهای هفته')}</option>
          <option value="interval_hours">{l('Hourly interval', 'فاصله ساعتی')}</option>
          <option value="custom">{l('Custom', 'سفارشی')}</option>
        </NativeSelect>
      </label>
      {kind === 'weekly_days' && (
        <div className="cluster">
          {Array.from({ length: 7 }, (_, i) => (
            <label key={i}>
              <Input
                type="checkbox"
                name="days"
                value={i}
                defaultChecked={sc?.type === 'weekly_days' && sc.days.includes(i)}
              />
              {weekday(at(addDays('2023-01-01', i)))}
            </label>
          ))}
        </div>
      )}
      {kind === 'interval_hours' && (
        <label>
          {l('Every (hours)', 'هر چند ساعت')}
          <Input
            type="number"
            name="hours"
            min={1}
            required
            defaultValue={sc?.type === 'interval_hours' ? sc.hours : ''}
          />
        </label>
      )}
      {kind === 'custom' && (
        <label>
          {l('Repeat every', 'تکرار هر')}
          <Input
            name="interval"
            type="number"
            min={1}
            defaultValue={sc?.type === 'custom' ? sc.rule.interval : 1}
            required
          />
          <NativeSelect name="freq" defaultValue={sc?.type === 'custom' ? sc.rule.freq : 'daily'}>
            {['daily', 'weekly', 'monthly', 'yearly'].map((x, i) => (
              <option key={x} value={x}>
                {l(['days', 'weeks', 'months', 'years'][i]!, ['روز', 'هفته', 'ماه', 'سال'][i]!)}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      {times.slice(0, kind === 'interval_hours' ? 1 : times.length).map((x, i) => (
        <div className="med-slot" key={i}>
          <label>
            {l('Time', 'ساعت')} {num(i + 1)}
            <Input
              type="time"
              required
              value={x}
              onChange={(e) => T(times.map((a, k) => (i === k ? e.target.value : a)))}
            />
          </label>
          {kind !== 'interval_hours' && (
            <>
              <label>
                {l('Dose override', 'مقدار متفاوت')}
                <Input
                  name={'amt' + i}
                  value={overrides[i] ?? ''}
                  onChange={(e) => {
                    const list = [...overrides];
                    list[i] = e.target.value;
                    O(list);
                  }}
                />
              </label>
              {i > 0 && (
                <Button
                  type="button"
                  onClick={() => {
                    O(overrides.filter((_, k) => k !== i));
                    T(times.filter((_, k) => k !== i));
                  }}
                >
                  ×
                </Button>
              )}
            </>
          )}
        </div>
      ))}
      {kind !== 'interval_hours' && (
        <Button
          type="button"
          onClick={() => {
            O([...overrides, '']);
            T([...times, '']);
          }}
        >
          ＋ {l('Add time', 'افزودن زمان')}
        </Button>
      )}
      <label>
        {l('Instructions', 'دستور مصرف')}
        <Input name="instructions" defaultValue={m?.instructions} />
      </label>
      <label>
        <Input type="checkbox" name="alerts" defaultChecked={m?.remindersEnabled ?? true} />
        {l('Reminders', 'یادآوری')}
      </label>
      <label>
        {l('Minutes before dose', 'دقیقه پیش از مصرف')}
        <Input name="lead" type="number" min={0} max={1440} defaultValue={m?.lead ?? 0} />
      </label>
      <small>
        {l(
          'Notifications may not arrive when Dayflow is closed.',
          'هنگام بسته بودن برنامه ممکن است اعلان‌ها نرسند.',
        )}
      </small>
      <details>
        <summary>{l('Doctor, notes & photo', 'پزشک، یادداشت و تصویر')}</summary>
        <label>
          {l('Doctor', 'پزشک')}
          <Input name="doctor" defaultValue={m?.doctor} />
        </label>
        <label>
          {l('Notes', 'یادداشت')}
          <Textarea name="notes" defaultValue={m?.notes} />
        </label>
        <Input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 2000000 || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
              B(true);
              return;
            }
            B(false);
            L(true);
            const r = new FileReader();
            r.onloadend = () => L(false);
            r.onerror = () => B(true);
            r.onload = () => I(String(r.result));
            r.readAsDataURL(file);
          }}
        />
        {bad && l('Choose PNG, JPEG or WebP under 2 MB', 'تصویر زیر دو مگابایت انتخاب کنید')}
        {image && (
          <Button type="button" onClick={() => I(undefined)}>
            {l('Remove photo', 'حذف تصویر')}
          </Button>
        )}
      </details>
      <Button disabled={busy || bad || reading} className="primary">
        {t('common.save')}
      </Button>
    </form>
  );
}
