import type { DateKey } from '../../../core/domain/types';
import { DomainError } from '../../../core/domain/errors';
import { expandRecurrence } from '../../../core/calendar/expander';
import { epochToZonedParts, wallTimeToEpoch } from '../../../core/calendar/timezone';
import type { DoseLog, Medication } from './schemas';

/**
 * Pure scheduling rules for the medication module. The engine ONLY expands
 * schedules the USER entered — it never suggests, adjusts or second-guesses
 * medical regimens (hard product constraint). Missed doses are DERIVED
 * (past + unlogged), never stored.
 */

/** One scheduled dose moment: stable key + absolute instant + wall label. */
export interface Occurrence {
  /** `${dateKey}T${HH:mm}` in the medication's zone — dedupe identity. */
  key: string;
  epoch: number;
  /** Wall-clock 'HH:mm' label shown to the user. */
  timeLabel: string;
  dateKey: DateKey;
}

export interface RangeKeys {
  fromKey: DateKey;
  toKey: DateKey;
}

const FAR_FUTURE: DateKey = '9999-12-31';
/** Safety valve against absurd configs (e.g. interval 0.001h over years). */
const MAX_OCCURRENCES = 5_000;

export function occurrenceKey(dateKey: DateKey, timeHHmm: string): string {
  return `${dateKey}T${timeHHmm}`;
}

/** Calendar weekday of a date key (0 = Sunday). TZ-independent by nature. */
export function weekdayOfDateKey(dateKey: DateKey): number {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

function medZone(med: Pick<Medication, 'timeZone'>, defaultTimeZone: string): string {
  return med.timeZone ?? defaultTimeZone;
}

function effectiveEnd(med: Pick<Medication, 'endDate'>): DateKey {
  return med.endDate ?? FAR_FUTURE;
}

/** Overlap of two inclusive date ranges (empty → null). */
function overlap(a0: DateKey, a1: DateKey, b0: DateKey, b1: DateKey): RangeKeys | null {
  const fromKey = a0 > b0 ? a0 : b0;
  const toKey = a1 < b1 ? a1 : b1;
  return fromKey <= toKey ? { fromKey, toKey } : null;
}

function pushOccurrence(out: Occurrence[], dateKey: DateKey, time: string, timeZone: string): void {
  const epoch = wallTimeToEpoch(dateKey, time, timeZone);
  out.push({ key: occurrenceKey(dateKey, time), epoch, timeLabel: time, dateKey });
}

/**
 * Expand a medication's schedule into concrete dose moments intersected with
 * [startDate, endDate] ∩ [fromKey, toKey], interpreted in the medication's
 * time zone (device zone as fallback). Always sorted by instant; duplicate
 * keys removed (custom rules can produce overlapping expansions).
 */
export function expandOccurrences(
  med: Pick<Medication, 'schedule' | 'startDate' | 'endDate' | 'timeZone'>,
  range: RangeKeys,
  defaultTimeZone: string,
): Occurrence[] {
  const window = overlap(med.startDate, effectiveEnd(med), range.fromKey, range.toKey);
  if (!window) return [];
  const tz = medZone(med, defaultTimeZone);
  const sched = med.schedule;
  const out: Occurrence[] = [];

  if (sched.type === 'interval_hours') {
    // Continuous cadence anchored at the startDate wall-clock slot, stepped
    // in ABSOLUTE ms so DST shifts never desynchronize the rhythm. Window
    // intersection happens by epoch comparison below.
    const startEpoch = wallTimeToEpoch(window.fromKey, '00:00', tz);
    const endEpoch = wallTimeToEpoch(window.toKey, '23:59', tz);
    const stepMs = Math.max(1, Math.round(sched.hours * 3_600_000));
    let t = wallTimeToEpoch(med.startDate, sched.anchor, tz);
    while (t < startEpoch) t += stepMs;
    for (; t <= endEpoch && out.length < MAX_OCCURRENCES; t += stepMs) {
      const parts = epochToZonedParts(t, tz);
      const label = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
      out.push({ key: occurrenceKey(parts.dateKey, label), epoch: t, timeLabel: label, dateKey: parts.dateKey });
    }
    if (out.length >= MAX_OCCURRENCES) {
      throw new DomainError('INVALID_SCHEDULE', 'Interval schedule produces too many occurrences');
    }
  } else {
    const times = [...new Set(sched.times)].sort();
    const days = sched.type === 'weekly_days' ? new Set(sched.days) : null;
    const ruleDays = sched.type === 'custom'
      ? new Set(expandRecurrence(sched.rule, med.startDate, { startKey: window.fromKey, endKey: window.toKey }))
      : null;
    // Walk the window day-by-day (personal-data scale; windows stay small).
    const cursor = new Date(`${window.fromKey}T00:00:00Z`);
    const end = new Date(`${window.toKey}T00:00:00Z`);
    while (cursor <= end && out.length < MAX_OCCURRENCES) {
      const dateKey = cursor.toISOString().slice(0, 10);
      const dayOk = !days || days.has(cursor.getUTCDay());
      const ruleOk = !ruleDays || ruleDays.has(dateKey);
      if (dayOk && ruleOk) {
        for (const time of times) pushOccurrence(out, dateKey, time, tz);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    if (out.length >= MAX_OCCURRENCES) {
      throw new DomainError('INVALID_SCHEDULE', 'Schedule produces too many occurrences in range');
    }
  }

  const seen = new Set<string>();
  return out
    .filter((o) => (seen.has(o.key) ? false : (seen.add(o.key), true)))
    .sort((a, b) => a.epoch - b.epoch || a.key.localeCompare(b.key));
}

// ─── Status derivation (missed is computed, never stored) ────────────────────

export type DoseStatus = 'taken' | 'skipped' | 'missed' | 'pending';

export interface OccurrenceWithStatus extends Occurrence {
  status: DoseStatus;
  log?: DoseLog;
}

/** Attach taken/skipped (from logs) or derived missed/pending to occurrences. */
export function withDoseStatuses(
  occurrences: readonly Occurrence[],
  logs: readonly DoseLog[],
  nowMs: number,
): OccurrenceWithStatus[] {
  const byKey = new Map<string, DoseLog>();
  const byInstant = new Map<number, DoseLog>();
  for (const log of logs) {
    if (log.occurrenceKey) byKey.set(log.occurrenceKey, log);
    byInstant.set(log.scheduledAt, log);
  }
  return occurrences.map((o) => {
    const log = byKey.get(o.key) ?? byInstant.get(o.epoch);
    if (log) return { ...o, status: log.status, log };
    return { ...o, status: o.epoch < nowMs ? 'missed' : 'pending' };
  });
}

// ─── Inventory & refill helpers (display math only — no medical claims) ─────

/** Average doses/day implied by the schedule (fractional allowed). */
export function dosesPerDay(med: Pick<Medication, 'schedule'>): number {
  const sched = med.schedule;
  switch (sched.type) {
    case 'daily_times':
      return new Set(sched.times).size;
    case 'weekly_days':
      return (new Set(sched.times).size * new Set(sched.days).size) / 7;
    case 'interval_hours':
      return 24 / sched.hours;
    case 'custom': {
      // Approximate over one representative week (2024-01-01 is a Monday).
      const week = expandOccurrences(
        { schedule: sched, startDate: '2024-01-01', endDate: '2024-01-07', timeZone: 'UTC' },
        { fromKey: '2024-01-01', toKey: '2024-01-07' },
        'UTC',
      );
      return week.length / 7;
    }
  }
}

/** True when tracked stock has fallen to (or below) the refill threshold. */
export function isLowStock(med: Pick<Medication, 'stockCount' | 'refillThreshold'>): boolean {
  return med.stockCount !== undefined
    && med.refillThreshold !== undefined
    && med.stockCount <= med.refillThreshold;
}

/** Rough "days of stock left" from current inventory (null when untracked). */
export function estimateDaysLeft(med: Pick<Medication, 'schedule' | 'stockCount'>): number | null {
  if (med.stockCount === undefined) return null;
  const perDay = dosesPerDay(med);
  if (perDay <= 0) return null;
  return Math.floor(med.stockCount / perDay);
}

/** Clamp-taken inventory adjustment (never negative). */
export function applyStockDelta(stock: number, delta: number): number {
  return Math.max(0, stock + delta);
}