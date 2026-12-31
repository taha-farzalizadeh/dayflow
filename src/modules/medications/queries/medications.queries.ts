import type { DayflowDB } from '../../../core/db/database';
import { deviceTimeZone } from '../../../core/calendar/timezone';
import { isLive } from '../../../core/sync/meta';
import type { ID } from '../../../core/domain/types';
import {
  dosesPerDay, estimateDaysLeft, expandOccurrences, isLowStock, weekdayOfDateKey,
  withDoseStatuses, type DoseStatus, type OccurrenceWithStatus,
} from '../domain/dose-rules';
import type { DoseLog, Medication } from '../domain/schemas';

/**
 * Read models for the medication module. Every figure here is DERIVED from
 * stored user data (occurrences × logs) — nothing medical is computed or
 * recommended by the app itself; adherence counts are plain tallies.
 */

export interface DayScheduleEntry {
  medication: Medication;
  occurrences: OccurrenceWithStatus[];
}

export interface HistoryEntry extends OccurrenceWithStatus {
  /** Manual logs that don't map to a scheduled occurrence, appended after. */
  unscheduled?: DoseLog;
}

export interface AdherenceSummary {
  taken: number;
  skipped: number;
  missed: number;
  pending: number;
}

export interface RefillAlert {
  medication: Medication;
  stockCount: number;
  refillThreshold: number;
  dosesPerDay: number;
  daysLeft: number | null;
}

function tzFor(med: Medication, defaultTimeZone?: string): string {
  return med.timeZone ?? defaultTimeZone ?? deviceTimeZone();
}

/** Today's (or any date's) dose board across all active medications. */
export async function daySchedule(
  db: DayflowDB,
  dateKey: string,
  options: { nowMs?: number; defaultTimeZone?: string } = {},
): Promise<DayScheduleEntry[]> {
  const now = options.nowMs ?? Date.now();
  const meds = (await db.table<Medication, ID>('medications')
    .filter((m) => isLive(m) && m.active).toArray())
    .sort((a, b) => a.name.localeCompare(b.name));

  const entries: DayScheduleEntry[] = [];
  for (const med of meds) {
    // weekly_days filtering relies on the calendar weekday of the date key.
    if (med.schedule.type === 'weekly_days' && !med.schedule.days.includes(weekdayOfDateKey(dateKey))) {
      continue;
    }
    const occurrences = expandOccurrences(med, { fromKey: dateKey, toKey: dateKey }, tzFor(med, options.defaultTimeZone));
    if (occurrences.length === 0) continue;
    const logs = await db.table<DoseLog, ID>('doseLogs')
      .where('medicationId').equals(med.id).filter(isLive).toArray();
    entries.push({
      medication: med,
      occurrences: withDoseStatuses(occurrences, logs, now),
    });
  }
  return entries;
}

/**
 * Full medication history over a date range: scheduled occurrences merged
 * with their logs (missed derived for past unlogged moments), plus any
 * manual/off-schedule logs appended at the end.
 */
export async function medicationHistory(
  db: DayflowDB,
  medicationId: ID,
  range: { fromKey: string; toKey: string },
  options: { nowMs?: number; defaultTimeZone?: string } = {},
): Promise<{ entries: HistoryEntry[]; summary: AdherenceSummary }> {
  const med = await db.table<Medication, ID>('medications').get(medicationId);
  if (!med || !isLive(med)) throw new Error(`Medication ${medicationId} not found`);
  const now = options.nowMs ?? Date.now();

  const logs = await db.table<DoseLog, ID>('doseLogs')
    .where('medicationId').equals(medicationId).filter(isLive).toArray();
  const occurrences = expandOccurrences(med, range, tzFor(med, options.defaultTimeZone));
  const entries: HistoryEntry[] = withDoseStatuses(occurrences, logs, now);

  const mappedEpochs = new Set(entries.map((e) => e.epoch));
  const mappedKeys = new Set(entries.map((e) => e.key));
  const unscheduled = logs.filter(
    (log) => !mappedEpochs.has(log.scheduledAt) && !(log.occurrenceKey && mappedKeys.has(log.occurrenceKey)),
  );
  for (const log of unscheduled) {
    entries.push({
      key: log.occurrenceKey ?? `manual-${log.id}`,
      epoch: log.scheduledAt,
      timeLabel: '',
      dateKey: log.scheduledAt >= 0 ? new Date(log.scheduledAt).toISOString().slice(0, 10) : range.fromKey,
      status: log.status,
      log,
      unscheduled: log,
    });
  }
  entries.sort((a, b) => a.epoch - b.epoch);

  const summary: AdherenceSummary = { taken: 0, skipped: 0, missed: 0, pending: 0 };
  for (const entry of entries) summary[entry.status as keyof AdherenceSummary] += 1;
  return { entries, summary };
}

/** Medications whose tracked stock hit the refill threshold, scarcest first. */
export async function refillAlerts(db: DayflowDB): Promise<RefillAlert[]> {
  const meds = await db.table<Medication, ID>('medications')
    .filter((m) => isLive(m) && m.active && isLowStock(m)).toArray();
  return meds
    .map((medication) => ({
      medication,
      stockCount: medication.stockCount!,
      refillThreshold: medication.refillThreshold!,
      dosesPerDay: dosesPerDay(medication),
      daysLeft: estimateDaysLeft(medication),
    }))
    .sort((a, b) => a.stockCount - b.stockCount);
}

export type { DoseStatus };