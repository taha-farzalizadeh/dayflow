import { savedFeedback, failedFeedback } from '../Feedback';
import { occasions } from './occasions';
import { NavigationArrow } from '../icons';
import {ask} from '../Confirm';
import { Button, Input, NativeSelect } from '../Controls';
import {Loading} from '../Primitives';
import {FilterSheet} from '../Picker';
import { useEffect, useMemo, useState } from 'react';
import { addDays } from '../../../modules/planning';
import { month, periodBounds } from '../../../modules/finance';
import { createCalendarService } from '../../../modules/calendar';
import { useText } from '../planner/words';
import { QuickTask } from '../planner/Editor';
import { Sheet, keyOf } from '../planner/common';
import { displayDate, readDate } from '../finance/transactions/model';
import { at, group, kinds, sources, useCal, useRange, overlaps, pad, type Item, type Cal } from './data';
import { type Draft, type Open } from './Editor';
import './calendar.css';
import { liveQuery } from 'dexie';
import { useLiveData } from '../hooks';
import {IconCalendar} from '../icons';
import { useBudgetItems } from '../planner/Alerts';
export function Options({ c, notifications = false }: { c: Cal; notifications?: boolean }) {
  const { l, pref, save, name, weekday } = c, j = pref.j,
    w = useText(),
    key = notifications ? 'off' : 'hidden',
    list = pref[key];
  return (
    <FilterSheet title={<> {notifications
          ? l('Notification settings', 'تنظیمات اعلان‌ها')
          : l('Calendars & display', 'تقویم‌ها و نمایش')} </>}>
      {!notifications && (
        <div className="cluster">
          <label>{w('calendar')}        <NativeSelect aria-label={w('calendar')} value={+j} onChange={() => save({ j: !j })}>
          <option value="0">{w('gregorian')}</option>
          <option value="1">{w('jalali')}</option>
        </NativeSelect></label>
          <label>
            {w('first')}
            <NativeSelect value={pref.first} onChange={(e) => save({ first: +e.target.value })}>
              {Array.from({ length: 7 }, (_, i) => (
                <option value={i} key={i}>
                  {weekday(new Date(2023, 0, 1 + i))}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            <Input type="checkbox" checked={pref.h12} onChange={() => save({ h12: !pref.h12 })} />
            {l('12-hour clock', 'ساعت ۱۲ ساعته')}
          </label>
        </div>
      )}
      <div className="cluster">
        {!notifications && <>
          <label><Input type="checkbox" checked={!pref.hideHolidays} onChange={() => save({hideHolidays:!pref.hideHolidays})} />{l('Iranian holidays', 'تعطیلات ایران')}</label>
          <label><Input type="checkbox" checked={!pref.hideOccasions} onChange={() => save({hideOccasions:!pref.hideOccasions})} />{l('Special occasions', 'مناسبت‌ها')}</label>
          <small>{l('Lunar dates available for 1399–1406 SH', 'مناسبت‌های قمری برای سال‌های ۱۳۹۹ تا ۱۴۰۶')}</small>
        </>}
        {kinds.map((k) => (
          <label key={k}>
            <Input
              type="checkbox"
              checked={!list.includes(k)}
              onChange={() => save({ [key]: list.includes(k) ? list.filter((a) => a !== k) : [...list, k] })}
            />
            <b style={{ color: sources[k][3] }}>{sources[k][2]}</b> {name(k)}
          </label>
        ))}
      </div>
      {notifications && (
        <>
          <label>
            {l('Default event lead time (minutes)', 'زمان پیش‌فرض یادآوری (دقیقه)')}
            <Input
              type="number"
              min="0"
              max="43200"
              defaultValue={pref.lead}
              onChange={(e) => {
                if (e.target.validity.valid) save({ lead: +e.target.value });
              }}
            />
          </label>
          <label>
            <Input type="checkbox" checked={pref.banner} onChange={() => save({ banner: !pref.banner })} />
            {l('In-app banners', 'اعلان در برنامه')}
          </label>
          <label>
            <Input type="checkbox" checked={pref.browser} onChange={() => save({ browser: !pref.browser })} />
            {l('Browser notifications', 'اعلان مرورگر')}
          </label>
          <p>
            {l(
              'Dayflow checks reminders while open and on return. Delivery while closed depends on your browser and device.',
              'یادآوری‌ها هنگام باز بودن و بازگشت به برنامه بررسی می‌شوند. دریافت در حالت بسته به مرورگر و دستگاه بستگی دارد.',
            )}
          </p>
        </>
      )}
    </FilterSheet>
  );
}
export const color = (r: Item) => r.instance?.event.color || sources[r.kind][3];
export function List({ rows, c, open }: { rows: Item[]; c: Cal; open: Open }) {
  const [limit, more] = useState(40),
    w = useText(),
    { l, name, time } = c;
  return (
    <div className="cal-list">
      {!rows.length && <p>{l('Nothing scheduled', 'برنامه‌ای ثبت نشده است')}</p>}
      {rows.slice(0, limit).map((r) => (
        <Button key={r.id + r.key} onClick={() => open(r)} style={{ borderInlineStartColor: color(r) }}>
          <span>{r.all ? l('All day', 'تمام روز') : time(r.start)}</span>
          <span>
            <strong>
              {r.done ? '✓ ' : ''}
              {r.title || name(r.kind)}
            </strong>
            <small>
              {sources[r.kind][2]} {name(r.kind)}{' '}
              {r.task && (r.task.dueDate === keyOf(r.start) ? w('due') : w('planned'))} {r.detail}{' '}
              {r.instance?.event.recurrence ? '↻' : ''} {r.instance?.event.place}
            </small>
          </span>
        </Button>
      ))}
      {rows.length > limit && <Button onClick={() => more(limit + 40)}>{w('show')}</Button>}
    </div>
  );
}
export function Calendar({
  open,
  create,
  center,
}: {
  open: Open;
  create: (d: Draft) => void;
  center: () => void;
}) {
  const c = useCal(),
    { pref, save, today, l, heading, date, num, weekday, db } = c,
    { j, first, view, hidden } = pref,
    w = useText();
  const [picker, pick] = useState<{ hour?: number; task?: boolean }>();
  function chooseDate(d: string, hour?: number) {
    go(d);
    pick({ hour });
  }
  const [day, go] = useState(today),
    [span, length] = useState(14),
    [now, tick] = useState(Date.now),
    [limit, more] = useState(30);
  useEffect(() => {
    if (view !== 'day' && view !== 'week') return;
    tick(Date.now());
    const id = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(id);
  }, [view]);
  const m = month(day, j),
    year = periodBounds(m.key.slice(0, -2) + '01').start;
  const week = (d: string) => addDays(d, -((new Date(d).getUTCDay() - first + 7) % 7));
  const months = useMemo(() => {
    let start = year;
    return Array.from({ length: 12 }, () => {
      const x = month(start, j);
      start = addDays(x.end, 1);
      return x;
    });
  }, [year, j]);
  const from = view === 'year' ? year : view === 'month' ? m.start : view === 'week' ? week(day) : day;
  const to =
    view === 'year'
      ? months[11]!.end
      : view === 'month'
        ? m.end
        : addDays(from, view === 'week' ? 6 : view === 'agenda' ? span - 1 : 0);
  const { data, error } = useRange(db, from, to);
  const budget = useBudgetItems();
  const grouped = useMemo(
    () =>
      group(
        [...(data ?? []), ...budget].filter((r) => !hidden.includes(r.kind)),
        from,
        to,
      ),
    [data, budget, from, to, hidden],
  );
  const rows = (d: string) => grouped.get(d) ?? [];
  const special = useMemo(() => {
    const map = new Map<string, ReturnType<typeof occasions>>();
    for(let d=from;d<=to;d=addDays(d,1)){
      const entries=occasions(d,c.fa,pref.hideHolidays,pref.hideOccasions);
      if(entries.length) map.set(d,entries);
    }
    return map;
  },[from,to,c.fa,pref.hideHolidays,pref.hideOccasions]);
  function observances(d:string){
    return special.get(d)?.map(x=><p className="cal-observance" key={x.title} data-holiday={x.holiday}>
      <small>{x.holiday?l('Holiday','تعطیل'):l('Occasion','مناسبت')}</small> {x.title}
    </p>);
  }
  const views = {
    month: w('month'),
    week: w('week'),
    day: l('Day', 'روز'),
    agenda: l('Agenda', 'برنامه‌ها'),
    year: l('Year', 'سال'),
  };
  function move(n: number) {
    go(
      view === 'day'
        ? addDays(day, n)
        : view === 'week'
          ? addDays(day, n * 7)
          : view === 'agenda'
            ? addDays(day, n * span)
            : n > 0
              ? addDays(to, 1)
              : addDays(from, -1),
    );
  }
  function grid(x: typeof m, mini = false) {
    const offset = (new Date(x.start).getUTCDay() - first + 7) % 7;
    return (
      <div className={'cal-grid ' + (mini ? 'mini' : '')}>
        {Array.from({ length: 7 }, (_, i) => (
          <small key={i}>{weekday(new Date(2023, 0, 1 + ((i + first) % 7)))}</small>
        ))}
        {Array.from({ length: x.length }, (_, i) => {
          const d = addDays(x.start, i),
            list = rows(d), marks=special.get(d), caption=marks?.map(x=>x.title).join(" · ");
          return (
            <Button
              key={d}
              title={caption}
              data-mark={marks?.some(x=>x.holiday)?'holiday':marks?'occasion':undefined}
              style={{ gridColumnStart: i ? undefined : offset + 1 }}
              onClick={() => {
                chooseDate(d);
                if (mini) save({ view: 'day' });
              }}
              aria-label={
                date(at(d)) + (caption?' · '+caption:'') +
                ' · ' +
                num(list.length) +
                ' ' +
                list
                  .slice(0, 2)
                  .map((r) => r.title)
                  .join(' ')
              }
              aria-current={d === today ? 'date' : undefined}
              aria-pressed={d === day}
            >
              <b>{num(i + 1)}</b>
              {!mini && caption && <div className="cal-caption">{caption}</div>}
              {!!list.length && (
                <>
                  <i style={{ background: color(list[0]!) }} />
                  {!mini && (
                    <div>
                      {list.slice(0, 2).map((r) => (
                        <span key={r.id + r.key} style={{ borderColor: color(r) }}>
                          {r.title || c.name(r.kind)}
                        </span>
                      ))}
                      {list.length > 2 && <small>+{num(list.length - 2)}</small>}
                    </div>
                  )}
                </>
              )}
            </Button>
          );
        })}
      </div>
    );
  }
  function timeline() {
    const days = Array.from({ length: view === 'day' ? 1 : 7 }, (_, i) => addDays(from, i));
    return (
      <div className="time-scroll">
        <div
          className="time-columns"
          style={{ gridTemplateColumns: '64px repeat(' + days.length + ',minmax(108px,1fr))' }}
        >
          <small>{l('All day', 'تمام روز')}</small>
          {days.map((d) => (
            <div key={d}>
              <Button
                onClick={() => {
                  chooseDate(d);
                  save({ view: 'day' });
                }}
                aria-current={today === d ? 'date' : undefined}
              >
                {weekday(at(d))} {num(+displayDate(d, j).split(/[/-]/).at(-1)!)}
              </Button>
              {observances(d)}
              {rows(d)
                .filter((r) => r.all)
                .slice(0, 10)
                .map((r) => (
                  <Button className="all-slot" key={r.id + r.key} onClick={() => open(r)}>
                    {r.title || c.name(r.kind)}
                  </Button>
                ))}
              {rows(d).filter((r) => r.all).length > 10 || rows(d).filter((r) => !r.all).length > 120 ? (
                <Button
                  onClick={() => {
                    go(d);
                    save({ view: 'agenda' });
                  }}
                >
                  {w('show')}
                </Button>
              ) : null}
            </div>
          ))}
          <div>
            {Array.from({ length: 24 }, (_, h) => (
              <small className="hour" key={h}>
                {c.time(new Date(2023, 0, 1, h))}
              </small>
            ))}
          </div>
          {days.map((d) => {
            const list = rows(d).filter((r) => !r.all),
              base = at(d),
              last = at(addDays(d, 1)),
              position = (t: number) =>
                t <= base ? 0 : t >= last ? 1440 : new Date(t).getHours() * 60 + new Date(t).getMinutes();
            const lanes: number[] = [];
            let groupEnd = -1,
              cluster = { size: 0 };
            const entries = list.slice(0, 120).map((r) => {
              const top = position(r.start),
                stop = Math.max(top + 28, position(r.end));
              if (top >= groupEnd) {
                lanes.length = 0;
                cluster = { size: 0 };
              }
              groupEnd = Math.max(stop, groupEnd);
              let lane = lanes.findIndex((a) => a <= top);
              if (lane < 0) lane = lanes.length;
              lanes[lane] = stop;
              cluster.size = lanes.length;
              return { top, stop, lane, r, cluster };
            });
            return (
              <div className="day-track" key={d}>
                {Array.from({ length: 24 }, (_, h) => (
                  <Button
                    className="hour"
                    key={h}
                    aria-label={date(base) + ' ' + c.time(new Date(2023, 0, 1, h))}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={async (e) => {
                      const source = data?.find(
                        (r) =>
                          r.key === e.dataTransfer.getData('text/plain') &&
                          r.kind === 'block' &&
                          !r.instance?.event.recurrence,
                      );
                      if (!source) return;
                      const start = at(d, pad(h) + ':00'),
                        end = start + source.end - source.start;
                      if (
                        rows(d).some((r) => overlaps(r, { ...source, start, end })) &&
                        !await ask(l('Schedule conflict. Move anyway?', 'تداخل زمانی. منتقل شود؟'))
                      )
                        return;
                      createCalendarService(db)
                        .events.update(source.id, { start, end })
                        .then(savedFeedback, failedFeedback);
                    }}
                    onClick={() => chooseDate(d, h)}
                  >
                    +
                  </Button>
                ))}
                {entries.map(({ top, stop, lane, r, cluster }) => {
                  const count = cluster.size;
                  return (
                    <Button
                      draggable={r.kind === 'block' && !r.instance?.event.recurrence}
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', r.key)}
                      className="slot"
                      key={r.id + r.key}
                      style={{
                        top,
                        height: stop - top,
                        width: 100 / count + '%',
                        insetInlineStart: (100 * lane) / count + '%',
                        borderColor: color(r),
                        background: 'color-mix(in srgb,' + color(r) + ' 15%,var(--card))',
                      }}
                      onClick={() => open(r)}
                      title={r.title}
                    >
                      {c.time(r.start)} {r.title || c.name(r.kind)}
                    </Button>
                  );
                })}
                {d === today && <div className="now" style={{ top: position(now) }} />}
              </div>
            );
          })}
        </div>
      </div>
    );
  }
  const selected = rows(day),
    timed = selected.filter((r) => !r.all && !r.done);
  let used = 0,
    cursor = at(day);
  const conflicts = new Set<Item>();
  let previous: Item | undefined;
  for (const r of timed) {
    if (previous && overlaps(r, previous)) {
      conflicts.add(r);
      conflicts.add(previous);
    }
    if (!previous || r.end > previous.end) previous = r;
    if (r.task && r.end > at(addDays(day, 1))) conflicts.add(r);
    used += Math.max(0, Math.min(at(addDays(day, 1)), r.end) - Math.max(r.start, cursor));
    cursor = Math.max(cursor, r.end);
  }
  const keys = [...new Set([...grouped.keys(), ...special.keys()])].sort();

  return (
    <div className="planner calendar">
      {picker && (
        <Sheet
          title={weekday(at(day)) + ' · ' + date(at(day)) +
            (picker.hour === undefined ? '' : ' · ' + c.time(at(day, pad(picker.hour) + ':00')))}
          close={() => pick(undefined)}
        >
          {picker.task ? (
            <QuickTask
              context={{ date: day, time: picker.hour === undefined ? undefined : pad(picker.hour) + ':00' }}
              close={() => pick(undefined)}
            />
          ) : (
            <>
              <div className="calendar-add">
                <Button className="primary" onClick={() => {
                  pick(undefined);
                  create({ day, hour: picker.hour });
                }}>+ {c.name('event')}</Button>
                <Button onClick={() => pick({ ...picker, task: true })}>+ {c.name('task')}</Button>
              </div>
              {observances(day)}
              <List rows={rows(day)} c={c} open={(item) => {
                pick(undefined);
                open(item);
              }} />
            </>
          )}
        </Sheet>
      )}
      <header>
        <h1>{w('calendar')}</h1>
        <div className="cluster">
          <Button onClick={center}>{w('reminder')}</Button>
          <Button className="primary" onClick={() => create({ day })}>
            + {c.name('event')}
          </Button>
        </div>
      </header>
      <div className="cluster">
        {Object.entries(views).map(([v, label]) => (
          <Button key={v} aria-pressed={v === view} onClick={() => save({ view: v })}>
            {label}
          </Button>
        ))}

      </div>
      <Options c={c} />
      <header className="date-bar">
        <Button aria-label={w('prev')} onClick={() => move(-1)}>
          <NavigationArrow />
        </Button>
        <strong>
          {view === 'year'
            ? c.yearLabel(+m.key.split(':')[1]!.slice(0, 4))
            : view === 'month'
              ? heading(at(day))
              : date(at(from)) + (from !== to ? ' – ' + date(at(to)) : '')}
        </strong>
        <Button aria-label={w('next')} onClick={() => move(1)}>
          <NavigationArrow next />
        </Button>
        <Button onClick={() => go(today)}>{w('today')}</Button>
        <Input
          key={day + view + j}
          aria-label={w('custom')}
          dir="ltr"
          calendar={j}
          defaultValue={c.dateInput(displayDate(day, j))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            try {
              go(readDate(e.target.value, j) || day);
            } catch {
              e.target.value = c.dateInput(displayDate(day, j));
            }
          }}
        />
        {view === 'agenda' && (
          <NativeSelect aria-label={views.agenda} value={span} onChange={(e) => length(+e.target.value)}>
            {[7, 14, 30, 60, 90].map((n) => (
              <option key={n} value={n}>
                {num(n)} {l('days', 'روز')}
              </option>
            ))}
          </NativeSelect>
        )}
      </header>
      {error ? (
        <p role="alert">{w('error')}</p>
      ) : !data ? (
        <Loading label={w('load')}/>
      ) : (
        <>
          {view === 'year' ? (
            <div className="cal-year">
              {months.map((x) => (
                <section key={x.start}>
                  <Button
                    onClick={() => {
                      go(x.start);
                      save({ view: 'month' });
                    }}
                  >
                    {heading(at(x.start))}
                  </Button>
                  {grid(x, true)}
                </section>
              ))}
            </div>
          ) : view === 'agenda' ? (
            <>
              {!keys.length && <div className="cal-quiet"><IconCalendar size={28}/><List rows={[]} c={c} open={open} /><Button onClick={()=>create({day})}>+ {c.name('event')}</Button></div>}
              {keys.slice(0, limit).map((d) => (
                <section key={d}>
                  <h3><Button onClick={() => chooseDate(d)}>
                    {weekday(at(d))} · {date(at(d))} ＋
                  </Button></h3>
                  {observances(d)}
                  {!!rows(d).length && <List c={c} rows={rows(d)} open={open} />}
                </section>
              ))}
              {keys.length > limit && <Button onClick={() => more(limit + 30)}>{w('show')}</Button>}
            </>
          ) : (
            <>
              {view === 'month' ? grid(m) : timeline()}
              <header>
                <h2>{date(at(day))}</h2>
                <Button onClick={() => create({ day, block: true })}>+ {c.name('block')}</Button>
              </header>
              <small>
                {w('scheduled')} · {num(Math.round(used / 60000))} {w('min')} · {l('Free', 'آزاد')}{' '}
                {num(Math.round((at(addDays(day, 1)) - at(day) - used) / 60000))} {w('min')}
              </small>
              {!!conflicts.size && (
                <details>
                  <summary>
                    ⚠ {l('Schedule conflicts', 'تداخل زمانی')} · {num(conflicts.size)}
                  </summary>
                  <List c={c} rows={[...conflicts]} open={open} />
                </details>
              )}
              {view === 'month' && observances(day)}
              <List c={c} rows={selected} open={open} />
            </>
          )}
        </>
      )}
      <Paused c={c} />
    </div>
  );
}
function Paused({ c }: { c: Cal }) {
  const api = createCalendarService(c.db),
    w = useText();
  const { data } = useLiveData(
    () =>
      liveQuery(async () => (await c.db.table('events').toArray()).filter((e) => !e.deletedAt && e.paused)),
    [c.db],
  );
  return data?.length ? (
    <details>
      <summary>
        {w('pause')} · {c.num(data.length)}
      </summary>
      {data.map((e) => (
        <Button key={e.id} onClick={() => api.events.update(e.id, { paused: false })}>
          {w('resume')} · {e.title}
        </Button>
      ))}
    </details>
  ) : null;
}
export function AgendaPreview({
  open,
  create,
  show,
  center,
  count,
}: {
  open: Open;
  create: () => void;
  show: () => void;
  center: () => void;
  count: number;
}) {
  const c = useCal(),
    { l, today, name, num } = c,
    { data } = useRange(c.db, today, addDays(today, 30));
  const visible = data?.filter((r) => !c.pref.hidden.includes(r.kind)) ?? [];
  const next = visible.find((r) => r.instance && r.start > Date.now());
  return (
    <section className="planner card">
      <header>
        <Button onClick={show}>{l('Today’s agenda', 'برنامه امروز')}</Button>
        <Button onClick={center}>
          {l('Pending', 'در انتظار')} · {num(count)}
        </Button>
        <Button onClick={create}>+ {name('event')}</Button>
      </header>
      {next && (
        <Button onClick={() => open(next)}>
          {l('Next', 'بعدی')} · {next.title} · {c.date(next.start)} {!next.all && c.time(next.start)}
        </Button>
      )}
      {data && <List rows={(group(visible, today, today).get(today) ?? []).slice(0, 5)} c={c} open={open} />}
    </section>
  );
}
