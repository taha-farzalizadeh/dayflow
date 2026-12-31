import { describe, it, expect } from 'vitest';
import { expandRecurrence, getNextOccurrence } from './expander';
import type { RecurrenceRule } from './recurrence';
import { toGregorian, jalaaliMonthLength, toJalaali } from 'jalaali-js';

describe('Jalali recurrence (REAL Persian calendar — regression for the converter stub)', () => {
  // Oracle: walk the anchor in JALALI months using jalaali-js directly and
  // convert each to Gregorian. The historical stub (jy = gy − 621 identity)
  // produced plain-Gregorian-looking dates and failed every assertion below.
  function jalaliMonthlyExpected(anchorKey: string, count: number): string[] {
    const [ay, am, ad] = anchorKey.split('-').map(Number);
    const j = toJalaali(ay!, am!, ad!);
    const out: string[] = [];
    for (let k = 0; k < count; k++) {
      const total = j.jm - 1 + k;
      const jy = j.jy + Math.floor(total / 12);
      const jm = (total % 12) + 1;
      const jd = Math.min(j.jd, jalaaliMonthLength(jy, jm));
      const g = toGregorian(jy, jm, jd);
      out.push(`${g.gy}-${String(g.gm).padStart(2, '0')}-${String(g.gd).padStart(2, '0')}`);
    }
    return out;
  }

  it('monthly jalali rule follows REAL Persian months, not Gregorian ones', () => {
    const rule: RecurrenceRule = { freq: 'monthly', interval: 1, calendar: 'jalali' };
    const occurrences = expandRecurrence(
      rule, '2026-06-15', { startKey: '2026-06-01', endKey: '2027-06-30' },
    );
    const expected = jalaliMonthlyExpected('2026-06-15', occurrences.length);
    expect(occurrences.length).toBeGreaterThanOrEqual(12);
    expect(occurrences).toEqual(expected);
    // Discriminator: the stub emitted identical Gregorian day numbers every
    // month (the 15th). Real jalali months drift by ±1–3 days.
    const distinctDays = new Set(occurrences.map((k) => Number(k.slice(8, 10))));
    expect(distinctDays.size).toBeGreaterThan(1);
  });

  it('jalali yearly rule crosses the Persian new year correctly', () => {
    const rule: RecurrenceRule = { freq: 'yearly', interval: 1, calendar: 'jalali' };
    const occurrences = expandRecurrence(
      rule, '2026-06-15', { startKey: '2026-01-01', endKey: '2029-12-31' },
    );
    expect(occurrences.length).toBeGreaterThanOrEqual(3);
    // Each occurrence keeps the SAME jalali month/day (within clamp limits).
    const [ay, am, ad] = '2026-06-15'.split('-').map(Number);
    const anchorJ = toJalaali(ay!, am!, ad!);
    for (const key of occurrences) {
      const [gy, gm, gd] = key.split('-').map(Number);
      const j = toJalaali(gy!, gm!, gd!);
      expect(j.jm).toBe(anchorJ.jm);
      expect(Math.abs(j.jd - anchorJ.jd)).toBeLessThanOrEqual(1);
    }
  });
});

describe('Recurrence Expander', () => {
  describe('Daily recurrence', () => {
    it('expands every day', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01',
        { startKey: '2024-01-01', endKey: '2024-01-07' }
      );

      expect(occurrences).toEqual([
        '2024-01-01',
        '2024-01-02',
        '2024-01-03',
        '2024-01-04',
        '2024-01-05',
        '2024-01-06',
        '2024-01-07',
      ]);
    });

    it('expands every 2 days', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 2,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01',
        { startKey: '2024-01-01', endKey: '2024-01-10' }
      );

      expect(occurrences).toEqual([
        '2024-01-01',
        '2024-01-03',
        '2024-01-05',
        '2024-01-07',
        '2024-01-09',
      ]);
    });

    it('respects until date', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
        until: '2024-01-05',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01',
        { startKey: '2024-01-01', endKey: '2024-01-10' }
      );

      expect(occurrences).toEqual([
        '2024-01-01',
        '2024-01-02',
        '2024-01-03',
        '2024-01-04',
        '2024-01-05',
      ]);
    });

    it('respects count limit', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
        count: 3,
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01',
        { startKey: '2024-01-01', endKey: '2024-01-10' }
      );

      expect(occurrences).toEqual(['2024-01-01', '2024-01-02', '2024-01-03']);
    });
  });

  describe('Weekly recurrence', () => {
    it('expands every week', () => {
      const rule: RecurrenceRule = {
        freq: 'weekly',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01', // Monday
        { startKey: '2024-01-01', endKey: '2024-01-31' }
      );

      expect(occurrences).toEqual([
        '2024-01-01',
        '2024-01-08',
        '2024-01-15',
        '2024-01-22',
        '2024-01-29',
      ]);
    });
  });

  describe('Monthly recurrence', () => {
    it('expands every month', () => {
      const rule: RecurrenceRule = {
        freq: 'monthly',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-15',
        { startKey: '2024-01-01', endKey: '2024-06-30' }
      );

      expect(occurrences).toEqual([
        '2024-01-15',
        '2024-02-15',
        '2024-03-15',
        '2024-04-15',
        '2024-05-15',
        '2024-06-15',
      ]);
    });

    it('expands every 2 months', () => {
      const rule: RecurrenceRule = {
        freq: 'monthly',
        interval: 2,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-15',
        { startKey: '2024-01-01', endKey: '2024-12-31' }
      );

      expect(occurrences).toEqual([
        '2024-01-15',
        '2024-03-15',
        '2024-05-15',
        '2024-07-15',
        '2024-09-15',
        '2024-11-15',
      ]);
    });
  });

  describe('Yearly recurrence', () => {
    it('expands every year', () => {
      const rule: RecurrenceRule = {
        freq: 'yearly',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-15',
        { startKey: '2024-01-01', endKey: '2027-12-31' }
      );

      expect(occurrences).toEqual([
        '2024-01-15',
        '2025-01-15',
        '2026-01-15',
        '2027-01-15',
      ]);
    });

    it('handles leap year boundaries', () => {
      const rule: RecurrenceRule = {
        freq: 'yearly',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-02-29', // Leap year
        { startKey: '2024-01-01', endKey: '2026-12-31' }
      );

      expect(occurrences).toContain('2024-02-29');
      // rrule automatically handles leap year clamping
      expect(occurrences.some(d => d.startsWith('2025-'))).toBe(true);
      expect(occurrences.some(d => d.startsWith('2026-'))).toBe(true);
    });
  });

  describe('Exclusion dates', () => {
    it('excludes specified dates', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01',
        { startKey: '2024-01-01', endKey: '2024-01-07' },
        ['2024-01-03', '2024-01-05']
      );

      expect(occurrences).toEqual([
        '2024-01-01',
        '2024-01-02',
        '2024-01-04',
        '2024-01-06',
        '2024-01-07',
      ]);
    });
  });

  describe('Window boundaries', () => {
    it('only returns occurrences within window', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
      };

      const occurrences = expandRecurrence(
        rule,
        '2024-01-01',
        { startKey: '2024-01-05', endKey: '2024-01-10' }
      );

      expect(occurrences).toEqual([
        '2024-01-05',
        '2024-01-06',
        '2024-01-07',
        '2024-01-08',
        '2024-01-09',
        '2024-01-10',
      ]);
    });
  });

  describe('getNextOccurrence', () => {
    it('returns next occurrence after a date', () => {
      const rule: RecurrenceRule = {
        freq: 'weekly',
        interval: 1,
        calendar: 'gregorian',
      };

      const next = getNextOccurrence(rule, '2024-01-01', '2024-01-05');

      expect(next).toBe('2024-01-08');
    });

    it('returns null when no more occurrences', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
        until: '2024-01-05',
      };

      const next = getNextOccurrence(rule, '2024-01-01', '2024-01-10');

      expect(next).toBeNull();
    });

    it('respects count limit', () => {
      const rule: RecurrenceRule = {
        freq: 'daily',
        interval: 1,
        calendar: 'gregorian',
        count: 3,
      };

      // After 3 occurrences, should return null
      const next = getNextOccurrence(rule, '2024-01-01', '2024-01-03');

      expect(next).toBeNull();
    });
  });
});
