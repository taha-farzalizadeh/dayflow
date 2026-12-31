import { uuidv7 } from '../../../core/domain/ids';
import type { DayflowDB } from '../../../core/db/database';
import { DomainError } from '../../../core/domain/errors';
import type { ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import { currentZonedDateKey, deviceTimeZone, epochToZonedParts } from '../../../core/calendar/timezone';
import { expandOccurrences, type Occurrence } from '../domain/dose-rules';
import { reminderStateSchema, type DoseLog, type Medication, type ReminderState } from '../domain/schemas';

/**
 * Reminder engine — turns expanded dose occurrences into at-most-one
 * notification per occurrence, with snooze deferral, a hard cap on delivery
 * attempts and an in-app fallback whenever the notification channel is
 * unavailable.
 *
 * BROWSER REALITY (documented for users & devs): while no push service is
 * configured, OS notifications can only fire WHILE THE APP IS OPEN (or kept
 * alive by the page). A closed PWA gets NOTHING from this engine — the
 * in-app queue below is the guaranteed fallback, re-surfacing missed doses
 * as badges when the app next opens. See MEDICATION_MODULE.md.
 */

/** Hard cap on notification attempts per occurrence, then in-app forever. */
export const MAX_DELIVERY_ATTEMPTS = 3;
/** How far back the engine looks for unhandled occurrences (ms). */
export const DEFAULT_LOOKBACK_MS = 12 * 3_600_000;

/** Notifier contract — injectable so tests never touch the browser API. */
export interface ReminderNotifier {
  /** false → channel unavailable (permission denied / unsupported) → in-app. */
  canDeliver(): boolean;
  send(payload: { title: string; body: string; tag: string }): Promise<boolean>;
}

export type ReminderAction =
  | 'notify'          // notification sent (or attempted successfully)
  | 'in_app'          // surfaced in-app only (channel unavailable or capped)
  | 'duplicate'       // already notified — suppressed on purpose
  | 'logged'          // dose already taken/skipped — nothing to do
  | 'snoozed_active'; // snooze window still running

export interface DueReminderResult {
  medicationId: ID;
  medicationName: string;
  dose: string;
  occurrence: Occurrence;
  action: ReminderAction;
  attempts: number;
}

export interface ProcessOptions {
  nowMs?: number;
  /** Injectable device-zone fallback (tests); defaults to Intl-resolved zone. */
  defaultTimeZone?: string;
  lookbackMs?: number;
  notifier?: ReminderNotifier;
  maxAttempts?: number;
}

async function upsertState(
  db: DayflowDB,
  medicationId: ID,
  occKey: string,
  patch: Partial<Pick<ReminderState, 'status' | 'attempts' | 'snoozedUntil' | 'lastAttemptAt'>>,
): Promise<void> {
  const existing = await db.table<ReminderState, string>('reminderStates')
    .where('[medicationId+occurrenceKey]')
    .equals([medicationId, occKey])
    .filter(isLive)
    .first();
  const now = Date.now();
  if (existing) {
    await db.table('reminderStates').put({
      ...existing,
      ...patch,
      updatedAt: now,
      rev: existing.rev + 1,
      dirty: 1,
    });
    return;
  }
  await db.table('reminderStates').put({
    id: uuidv7(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    rev: 1,
    dirty: 1,
    medicationId,
    occurrenceKey: occKey,
    status: patch.status ?? 'delivered',
    attempts: patch.attempts ?? 1,
    ...(patch.snoozedUntil !== undefined ? { snoozedUntil: patch.snoozedUntil } : {}),
    lastAttemptAt: patch.lastAttemptAt ?? now,
  });
}

/**
 * One scheduling pass. For every active, reminder-enabled medication it
 * expands due occurrences within the lookback window and decides exactly
 * one action per occurrence. Idempotent under repeated calls: delivered
 * occurrences are never re-notified ('duplicate').
 */
export async function processDueReminders(
  db: DayflowDB,
  options: ProcessOptions = {},
): Promise<DueReminderResult[]> {
  const now = options.nowMs ?? Date.now();
  const defaultTz = options.defaultTimeZone ?? deviceTimeZone();
  const lookbackMs = options.lookbackMs ?? DEFAULT_LOOKBACK_MS;
  const maxAttempts = options.maxAttempts ?? MAX_DELIVERY_ATTEMPTS;
  const notifier = options.notifier;

  const meds = (await db.table<Medication, ID>('medications')
    .filter((m) => isLive(m) && m.active && m.remindersEnabled).toArray())
    .sort((a, b) => a.name.localeCompare(b.name));

  const results: DueReminderResult[] = [];

  for (const med of meds) {
    const tz = med.timeZone ?? defaultTz;
    const fromKey = epochToZonedParts(now - lookbackMs, tz).dateKey;
    const toKey = currentZonedDateKey(tz, now);
    let occurrences: Occurrence[];
    try {
      occurrences = expandOccurrences(med, { fromKey, toKey }, defaultTz)
        .filter((o) => o.epoch <= now);
    } catch (error) {
      if (error instanceof DomainError && error.code === 'INVALID_SCHEDULE') continue; // skip absurd configs
      throw error;
    }

    const logs = await db.table<DoseLog, ID>('doseLogs')
      .where('medicationId').equals(med.id).filter(isLive).toArray();
    const loggedKeys = new Set(logs.map((l) => l.occurrenceKey).filter(Boolean) as string[]);
    const loggedEpochs = new Set(logs.map((l) => l.scheduledAt));

    const stateRows = await db.table<ReminderState, string>('reminderStates')
      .where('medicationId').equals(med.id).filter(isLive).toArray();
    const states = new Map(stateRows.map((s) => [s.occurrenceKey, s]));

    for (const occ of occurrences) {
      const base = {
        medicationId: med.id,
        medicationName: med.name,
        dose: med.dose,
        occurrence: occ,
      };

      if (loggedKeys.has(occ.key) || loggedEpochs.has(occ.epoch)) {
        results.push({ ...base, action: 'logged', attempts: states.get(occ.key)?.attempts ?? 0 });
        continue;
      }

      const state = states.get(occ.key);
      if (state?.status === 'snoozed') {
        if ((state.snoozedUntil ?? 0) > now) {
          results.push({ ...base, action: 'snoozed_active', attempts: state.attempts });
          continue;
        }
        // Snooze expired → fall through to a fresh delivery attempt.
      }
      if (state?.status === 'delivered') {
        results.push({ ...base, action: 'duplicate', attempts: state.attempts });
        continue;
      }
      if (state?.status === 'suppressed') {
        results.push({ ...base, action: 'in_app', attempts: state.attempts });
        continue;
      }
      const failedRetryable = state?.status === 'failed' && state.attempts < maxAttempts;
      if (state?.status === 'failed' && !failedRetryable) {
        // Attempt cap exhausted for a failing channel → in-app forever.
        results.push({ ...base, action: 'in_app', attempts: state.attempts });
        continue;
      }

      // Delivery decision: notification channel or in-app fallback.
      if (!notifier || !notifier.canDeliver()) {
        results.push({ ...base, action: 'in_app', attempts: state?.attempts ?? 0 });
        continue;
      }
      const attempts = (state?.attempts ?? 0) + 1;
      const ok = await notifier.send({
        title: `Time for ${med.name}`,
        body: `${med.dose} — scheduled ${occ.timeLabel}`,
        tag: `med-${med.id}-${occ.key}`, // stable tag → OS-level dedupe too
      });
      const status = ok ? 'delivered' : attempts >= maxAttempts ? 'suppressed' : 'failed';
      await upsertState(db, med.id, occ.key, { status, attempts, lastAttemptAt: now });
      results.push({ ...base, action: ok ? 'notify' : 'in_app', attempts });
    }
  }

  return results;
}

/** Defer a reminder by N minutes (upserts the snooze state). */
export async function snoozeReminder(
  db: DayflowDB,
  input: { medicationId: ID; occurrenceKey: string; minutes: number; nowMs?: number },
): Promise<void> {
  if (!Number.isFinite(input.minutes) || input.minutes <= 0) {
    throw new DomainError('VALIDATION', 'Snooze must be a positive number of minutes');
  }
  const now = input.nowMs ?? Date.now();
  await upsertState(db, input.medicationId, input.occurrenceKey, {
    status: 'snoozed',
    attempts: 0,
    snoozedUntil: now + Math.round(input.minutes * 60_000),
    lastAttemptAt: now,
  });
}

/** Remove reminder bookkeeping for one occurrence (test/reset helper). */
export async function clearReminderState(db: DayflowDB, medicationId: ID, occKey: string): Promise<void> {
  const rows = await db.table<ReminderState, string>('reminderStates')
    .where('[medicationId+occurrenceKey]')
    .equals([medicationId, occKey])
    .toArray();
  for (const row of rows) await db.table('reminderStates').delete(row.id);
}

export { reminderStateSchema };