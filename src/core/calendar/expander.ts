import { RRule, RRuleSet, rrulestr } from 'rrule';
import { jalaaliMonthLength, toGregorian, toJalaali } from 'jalaali-js';
import type { RecurrenceRule } from './recurrence';
import type { DateKey } from '../domain/types';

/**
 * Recurrence expansion engine (doc 08, ADR-010). Two expanders:
 * - Gregorian rules → rrule library (RFC 5545 compliance)
 * - Jalali monthly/yearly → custom expander with jalaali-js
 *
 * Both share: (rule, anchor, window) → Occurrence[]
 * Expansion is ALWAYS windowed, never unbounded.
 */

export interface OccurrenceWindow {
  startKey: DateKey;
  endKey: DateKey;
}

export interface Occurrence {
  key: DateKey;
  start: number; // EpochMs for timed events
  end: number;
}

/**
 * Expand a recurrence rule over the given window.
 * Returns occurrences sorted by date key.
 */
export function expandRecurrence(
  rule: RecurrenceRule,
  anchor: DateKey,
  window: OccurrenceWindow,
  exdates: DateKey[] = []
): DateKey[] {
  if (rule.calendar === 'gregorian') {
    return expandGregorian(rule, anchor, window, exdates);
  } else {
    return expandJalali(rule, anchor, window, exdates);
  }
}

/**
 * Gregorian expansion via rrule library.
 */
function expandGregorian(
  rule: RecurrenceRule,
  anchor: DateKey,
  window: OccurrenceWindow,
  exdates: DateKey[]
): DateKey[] {
  // RRule interprets weekday and month fields in UTC. Keep civil date keys
  // in UTC throughout expansion so timezone offsets cannot shift the day.
  const utc = (key: DateKey) => new Date(key + 'T00:00:00Z');
  const anchorDate = utc(anchor);
  
  const rruleOptions: Partial<ConstructorParameters<typeof RRule>[0]> = {
    freq: freqMap[rule.freq],
    interval: rule.interval,
    dtstart: anchorDate,
  };

  if (rule.byWeekday && rule.byWeekday.length > 0) {
    rruleOptions.byweekday = rule.byWeekday.map(d => rruleWeekdayMap[d]!);
  }

  if (rule.byMonthDay) {
    rruleOptions.bymonthday = rule.byMonthDay;
  } else if (rule.freq === 'yearly' && anchor.endsWith('-02-29') && !rule.byWeekday?.length) {
    // A leap-day anniversary falls on February's final day in shorter years.
    rruleOptions.bymonth = 2;
    rruleOptions.bymonthday = -1;
  }

  if (rule.until) {
    rruleOptions.until = utc(rule.until);
  }

  if (rule.count) {
    rruleOptions.count = rule.count;
  }

  const rrule = new RRule(rruleOptions);
  
  const windowStart = utc(window.startKey);
  const windowEnd = utc(window.endKey);
  windowEnd.setUTCHours(23, 59, 59, 999); // Include full end day

  const dates = rrule.between(windowStart, windowEnd, true);
  
  const exdateSet = new Set(exdates);
  return dates
    .map(d => d.toISOString().slice(0, 10))
    .filter(key => !exdateSet.has(key));
}

/**
 * Jalali expansion for monthly/yearly rules.
 * Daily/weekly rules in Jalali calendar also use this.
 */
function expandJalali(
  rule: RecurrenceRule,
  anchor: DateKey,
  window: OccurrenceWindow,
  exdates: DateKey[]
): DateKey[] {
  const jalaali = getJalaaliConverter();
  const anchorGreg = parseDateKey(anchor);
  const anchorJalali = jalaali.toJalaali(
    anchorGreg.getFullYear(),
    anchorGreg.getMonth() + 1,
    anchorGreg.getDate()
  );

  const occurrences: DateKey[] = [];
  const exdateSet = new Set(exdates);
  
  const windowStart = parseDateKey(window.startKey);
  const windowEnd = parseDateKey(window.endKey);

  let count = 0;
  const maxCount = rule.count ?? 1000; // Safety limit
  
  // Start from anchor and generate occurrences
  let currentJalali = { ...anchorJalali };
  
  for (let i = 0; i < maxCount; i++) {
    // Calculate occurrence based on frequency
    if (i > 0) {
      currentJalali = advanceJalaliDate(currentJalali, rule);
    }

    // Check if we should apply weekday filter
    if (rule.freq === 'weekly' && rule.byWeekday && rule.byWeekday.length > 0) {
      // For weekly recurrence, we need to check each day in the week
      const weekStart = { ...currentJalali };
      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
        const checkDate = addJalaliDays(weekStart, dayOffset);
        const gregDate = jalaali.toGregorian(checkDate.jy, checkDate.jm, checkDate.jd);
        const key = toDateKey(new Date(gregDate.gy, gregDate.gm - 1, gregDate.gd));
        const keyDate = parseDateKey(key);
        const weekday = keyDate.getDay();
        
        if (rule.byWeekday.includes(weekday) && keyDate >= windowStart && keyDate <= windowEnd) {
          if (!exdateSet.has(key)) {
            occurrences.push(key);
            count++;
            if (rule.count && count >= rule.count) break;
          }
        }
      }
      if (rule.count && count >= rule.count) break;
      continue;
    }

    // Convert back to Gregorian
    const gregDate = jalaali.toGregorian(currentJalali.jy, currentJalali.jm, currentJalali.jd);
    const key = toDateKey(new Date(gregDate.gy, gregDate.gm - 1, gregDate.gd));
    const occDate = parseDateKey(key);

    // Check if beyond until date
    if (rule.until) {
      const untilDate = parseDateKey(rule.until);
      if (occDate > untilDate) break;
    }

    // Check if in window
    if (occDate >= windowStart && occDate <= windowEnd) {
      if (!exdateSet.has(key)) {
        occurrences.push(key);
        count++;
      }
    }

    // Check if count reached
    if (rule.count && count >= rule.count) break;
    
    // Check if we've gone past the window significantly
    if (occDate > windowEnd) {
      // Add a buffer to check if until date might bring us back
      const bufferDays = 365 * rule.interval;
      const bufferDate = new Date(windowEnd);
      bufferDate.setDate(bufferDate.getDate() + bufferDays);
      if (occDate > bufferDate) break;
    }
  }

  return occurrences.sort();
}

function advanceJalaliDate(
  date: { jy: number; jm: number; jd: number },
  rule: RecurrenceRule
): { jy: number; jm: number; jd: number } {
  const jalaali = getJalaaliConverter();
  
  switch (rule.freq) {
    case 'daily':
      return addJalaliDays(date, rule.interval);
    
    case 'weekly':
      return addJalaliDays(date, 7 * rule.interval);
    
    case 'monthly': {
      let newMonth = date.jm + rule.interval;
      let newYear = date.jy;
      
      while (newMonth > 12) {
        newMonth -= 12;
        newYear++;
      }
      
      // Clamp day to valid range for new month
      const daysInMonth = jalaali.jalaaliMonthLength(newYear, newMonth);
      const newDay = Math.min(date.jd, daysInMonth);
      
      return { jy: newYear, jm: newMonth, jd: newDay };
    }
    
    case 'yearly': {
      const newYear = date.jy + rule.interval;
      // Handle leap year day clamping
      const daysInMonth = jalaali.jalaaliMonthLength(newYear, date.jm);
      const newDay = Math.min(date.jd, daysInMonth);
      
      return { jy: newYear, jm: date.jm, jd: newDay };
    }
  }
}

function addJalaliDays(
  date: { jy: number; jm: number; jd: number },
  days: number
): { jy: number; jm: number; jd: number } {
  const jalaali = getJalaaliConverter();
  // Convert to Gregorian, add days, convert back
  const greg = jalaali.toGregorian(date.jy, date.jm, date.jd);
  const gregDate = new Date(greg.gy, greg.gm - 1, greg.gd);
  gregDate.setDate(gregDate.getDate() + days);
  
  return jalaali.toJalaali(
    gregDate.getFullYear(),
    gregDate.getMonth() + 1,
    gregDate.getDate()
  );
}

// Utilities
function parseDateKey(key: DateKey): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d);
}

function toDateKey(date: Date): DateKey {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const freqMap = {
  daily: RRule.DAILY,
  weekly: RRule.WEEKLY,
  monthly: RRule.MONTHLY,
  yearly: RRule.YEARLY,
} as const;

const rruleWeekdayMap = [
  RRule.SU,
  RRule.MO,
  RRule.TU,
  RRule.WE,
  RRule.TH,
  RRule.FR,
  RRule.SA,
];

// Real Persian-calendar conversion (jalaali-js is already in the bundle via
// the debt subdomain; the historical identity-stub produced WRONG jalali
// dates and was replaced after integration review — see expander.test.ts).
function getJalaaliConverter() {
  return { toJalaali, toGregorian, jalaaliMonthLength };
}

/**
 * Calculate the next occurrence after a given date for a recurring rule.
 * Used when completing a recurring task to materialize the next instance.
 */
export function getNextOccurrence(
  rule: RecurrenceRule,
  anchor: DateKey,
  after: DateKey,
  exdates: DateKey[] = []
): DateKey | null {
  // Expand over a reasonable window (2 years ahead)
  const afterDate = parseDateKey(after);
  const endDate = new Date(afterDate);
  endDate.setFullYear(endDate.getFullYear() + 2);
  
  const occurrences = expandRecurrence(
    rule,
    anchor,
    { startKey: after, endKey: toDateKey(endDate) },
    exdates
  );

  // Return the first occurrence strictly after the given date
  return occurrences.find(key => key > after) ?? null;
}
