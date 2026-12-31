# Medication Reminder Module

A privacy-focused medication **tracking and reminder** module. It stores what
YOU enter and reminds you on the schedule YOU define.

> **Hard product constraints (enforced by design, not just policy):**
> - The app **never recommends dosages**, never adjusts or "optimizes" a
>   medical schedule, and **never generates medical advice**. Every time,
>   dose text, note and interval is user-entered data echoed back verbatim.
> - For any question about a medication, consult a doctor or pharmacist.

## Privacy

- All personal medication information lives **only in local IndexedDB**
  (`medications`, `doseLogs`, `reminderStates` tables). The module contains
  **no network code** — nothing is transmitted, ever. Backups are encrypted
  client-side (core/backup) and the encryption keys never leave the device.
- Notification payloads are constructed locally at delivery time; no health
  data leaves the browser through this module.

## Features → implementation

| Feature | Where |
|---|---|
| Name, type, dosage info | `medicationSchema`: `name`, `kind` (tablet/capsule/syrup/…), `dose` + `form` free text |
| Start/end dates | `startDate` / `endDate` (nullable = ongoing); expansion clamps to both |
| Multiple daily schedules | `daily_times.times[]` — one reminder per time |
| Selected weekdays | `weekly_days.days[]` (0=Sunday…6=Saturday) × `times[]` |
| Custom recurring schedules | `custom` variant: core rrule/Jalali recurrence engine × wall-clock times |
| Inventory & refill reminders | `stockCount`/`refillThreshold`; taken doses decrement stock atomically; `refillAlerts()` lists scarcest-first with days-left estimates |
| Taken / skipped / missed | Stored logs (`taken`\|`skipped`); **missed is derived** (past + unlogged), never stored |
| History & notes | `medicationHistory()` merges occurrences+logs (+ manual off-schedule logs); per-dose and per-med `note` fields |

## Reminder engine (`services/reminder.engine.ts`)

- **Multiple reminders/day**: each (day × time) pair is one occurrence with a
  stable key `${dateKey}T${HH:mm}` in the medication's time zone.
- **Recurrence**: all four schedule flavors expand through `expandOccurrences`.
- **Time zones**: wall times are interpreted in each medication's IANA zone
  (`core/calendar/timezone.ts`, DST-safe two-pass conversion; device zone is
  the fallback). Intervals step in absolute ms so DST shifts never desync.
- **Duplicate prevention**: `reminderStates` (DB v3 table) records one row per
  notified occurrence; repeat passes return `duplicate` and send nothing.
  Logged doses cancel their pending reminder state. OS-level `tag` dedupes too.
- **Snoozing**: `snoozeReminder()` defers an occurrence; expired snoozes
  resurface exactly once.
- **Delivery caps**: failed deliveries retry up to `MAX_DELIVERY_ATTEMPTS` (3),
  then the occurrence is permanently `suppressed` → in-app only.

## Browser notification limitations (read this before shipping UI)

Without a configured **push service**, web notifications have hard limits:

1. **The PWA must be open.** Timers and the scheduling loop only run while the
   page (or an active service worker) is alive. **A closed PWA receives
   nothing** — there is no background delivery in v1.
2. **iOS** supports notifications only from *installed* PWAs, after an
   explicit permission grant triggered by a user gesture.
3. Permissions can be **denied or reset** by the user/OS at any time;
   Do-Not-Disturb profiles suppress or coalesce alerts.
4. Battery savers throttle background tabs, so even "open but hidden" tabs
   may fire late.

### Fallback strategy (implemented)

- The engine is **notifier-agnostic**: without a notifier (or with
  `canDeliver() === false`) every due occurrence degrades to an `in_app`
  action — badges/lists re-surface missed & pending doses the next time the
  app opens (`daySchedule` derives `missed` automatically).
- `core/notifications/web-notification.ts` wraps the Notification API with
  full guards: `notificationPermissionState()`, `requestNotificationPermission()`,
  `showLocalNotification()`, and `createBrowserReminderNotifier()` matching
  the engine's injectable `ReminderNotifier` contract. Unsupported browsers
  report `'unsupported'` instead of throwing.

## Tests (43 new)

- `core/calendar/timezone.test.ts` (7): DST offsets, half-hour zones, invalid
  zones, wall↔instant round-trips, date-line behavior.
- `domain/dose-rules.test.ts` (11): all schedule flavors, clamping, timezone
  interpretation, inventory math, status derivation.
- `services/medications.service.test.ts` (9): CRUD validation, stock clamp &
  auto-decrement, duplicate-log guard, undo, reminder-state cleanup.
- `services/reminder.engine.test.ts` (11): multi-reminder days, dedupe across
  passes, snooze defer/resurface, attempt caps → in-app fallback, permission
  denial, med-zone interpretation, finished courses.
- `queries/medications.queries.test.ts` (5): day board statuses, weekday
  filtering, history tallies incl. manual logs, refill alert ordering.