# 08 · Calendar & Recurrence Architecture

## Time model (single representation, dual display)

- **Storage:** epoch-ms instants + IANA `tz` on events; `DateKey`
  (`YYYY-MM-DD`, Gregorian proleptic) for business dates. **Jalali is never
  stored as the canonical key** — it is a presentation/period layer.
- **Conversion:** `jalaali-js` (tiny, battle-tested) for
  Jalali↔Gregorian date math; `Intl.DateTimeFormat('fa-IR-u-ca-persian')`
  for display (month names, digits `nu-arabext|latn` per setting).
- **Formatting:** one `core/calendar/format.ts` API:
  `formatDate(dateKey, calendar, locale, opts)`, `formatTime(epochMs, tz,
  locale)`. No component ever calls Intl/jalaali directly.
- Week start: Saturday for fa/Jalali, Sunday for en (overridable).
- DST-safe arithmetic: date-key math for all-day/business dates; instants
  only for timed events. Never add 86400000ms to move a day.

## Calendar engine API (`core/calendar`)

```ts
interface CalendarEngine {
  today(tz): DateKey;
  toKey(parts: {y,m,d}, cal: CalendarSystem): DateKey;   // input → canonical
  fromKey(key: DateKey, cal: CalendarSystem): {y,m,d};
  monthWindow(y, m, cal): { startKey, endKey };          // budgets, grids
  addMonths(key, n, cal): DateKey;                       // clamps day 31→30/29
  weekday(key): number;
}
```

One engine, two calendars behind it — month grids, pickers, and budget
periods all consume the same API. Jalali leap years (33-year cycle) are
handled by jalaali-js, not by us.

## Recurrence: one model, two expanders

```ts
interface RecurrenceRule {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;                      // every N
  calendar: CalendarSystem;              // which month system 'monthly' means
  byWeekday?: number[];                  // 0=Sun … 6=Sat
  byMonthDay?: number;                   // e.g. due on the 15th
  until?: DateKey; count?: number;
}
```

- **Gregorian rules** → `rrule` library (RFC 5545 interop for future
  import/export), expanded over a bounded window.
- **Jalali monthly/yearly rules** → small custom expander in
  `core/calendar/recurrence/expandJalali.ts`. *Why:* RRULE expands in
  Gregorian months; "the 15th of every Jalali month" drifts otherwise.
  Jalali months are 29–31 days; day-of-month clamps (31 → 30/29 in short
  months, incl. leap-year Esfand). ~150 lines, property-tested against
  jalaali-js — this is the one place a custom algorithm is justified.
- Both expanders share `(rule, anchor, window) → Occurrence[]` and are
  pure + windowed (never expand unbounded series).

## Editing recurring series (calendar UX contract)

- Series master = `events` row with `recurrence`.
- "This event" → `eventOverrides` row (`instanceKey` = original occurrence
  date) with patch or `cancelled`.
- "This and future" → truncate master (`until` = day before) + create new
  master from edited occurrence. "All" → edit master, keep overrides whose
  keys still exist.
- Tasks with recurrence: completing an occurrence logs completion and
  materializes the next occurrence's `dueDate` (no infinite task rows).

## Reminders without a backend — honest capability matrix

| Platform | While app open | App closed |
|---|---|---|
| Desktop Chrome/Edge/Firefox | ✅ Notification API via scheduler | ⚠️ only if SW alive; not guaranteed |
| Android Chrome (installed PWA) | ✅ | ⚠️ limited; no server push in v1 |
| iOS Safari (installed PWA, 16.4+) | ✅ | ❌ no local scheduled notifications |

**Design response:** `core/reminders/scheduler.ts` computes upcoming
occurrences (events, meds, installments due) and fires in-app toasts +
Notifications when permitted. On every app open, a **catch-up pass**
surfaces missed reminders/missed doses in the dashboard inbox. UI never
promises closed-app alarms; Settings explains per-platform reality.
Medication safety: missed-dose inbox + optional persistent "today's meds"
widget; we do not claim medical-grade alarm reliability.

## Aggregate agenda (read model, no write coupling)

`calendar.agendaQuery(range)` merges: expanded events + tasks with
`dueDate` + installments due + medication dose slots — each tagged with
source module + icon; clicking routes to the owning module. Modules never
write into each other's tables to appear on the calendar.
