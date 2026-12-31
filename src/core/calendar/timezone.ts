import type { DateKey } from '../domain/types';
import { DomainError } from '../domain/errors';

/**
 * Time-zone helpers built on Intl (zero dependencies).
 *
 * All medication wall-clock times ("take at 08:00") are interpreted in an
 * IANA time zone; converting them to absolute instants must survive DST
 * transitions. Two functions form the pair:
 *   zonedWallTimeToEpoch(...)  — wall clock → absolute instant
 *   epochToZonedParts(...)     — absolute instant → wall clock parts
 *
 * Ambiguous/nonexistent local times (the DST fall-back/spring-forward hour)
 * resolve deterministically to one side via a two-pass offset refinement;
 * callers never see NaN or thrown RangeErrors.
 */

export interface ZonedParts {
  year: number;
  month: number; // 1–12
  day: number;
  hour: number; // 0–23
  minute: number;
  second: number;
  dateKey: DateKey;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    try {
      fmt = new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23', // avoids the '24' midnight quirk of hour12:false
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    } catch {
      throw new DomainError('VALIDATION', `Invalid IANA time zone: "${timeZone}"`);
    }
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

/** UTC offset (ms, east-positive) of `timeZone` at the given instant. */
export function getTimeZoneOffsetMs(epoch: number, timeZone: string): number {
  const parts = getFormatter(timeZone).formatToParts(new Date(epoch));
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return asUtc - Math.floor(epoch / 1000) * 1000;
}

/** Wall-clock components in `timeZone` → absolute epoch ms (DST-refined). */
export function wallTimeToEpoch(dateKey: DateKey, timeHHmm: string, timeZone: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = timeHHmm.split(':').map(Number);
  if (!y || !m || !d || hh === undefined || mm === undefined || Number.isNaN(hh) || Number.isNaN(mm)) {
    throw new DomainError('VALIDATION', `Bad date/time input: ${dateKey} ${timeHHmm}`);
  }
  const utcGuess = Date.UTC(y!, m! - 1, d!, hh!, mm!);
  // Pass 1 corrects for the offset at the guess; pass 2 re-checks with the
  // corrected instant so DST switchovers resolve deterministically.
  const pass1 = utcGuess - getTimeZoneOffsetMs(utcGuess, timeZone);
  return utcGuess - getTimeZoneOffsetMs(pass1, timeZone);
}

/** Absolute instant → wall-clock parts + date key in `timeZone`. */
export function epochToZonedParts(epoch: number, timeZone: string): ZonedParts {
  const parts = getFormatter(timeZone).formatToParts(new Date(epoch));
  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');
  const year = get('year');
  const month = get('month');
  const day = get('day');
  return {
    year, month, day,
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  };
}

/** Today's date key as seen from `timeZone` right now. */
export function currentZonedDateKey(timeZone: string, nowMs: number = Date.now()): DateKey {
  return epochToZonedParts(nowMs, timeZone).dateKey;
}

/** Device-resolved IANA zone (fallback when a medication stores none). */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}