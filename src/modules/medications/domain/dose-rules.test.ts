import { describe, expect, it } from 'vitest';
import type { Medication } from './schemas';
import {
  applyStockDelta, dosesPerDay, estimateDaysLeft, expandOccurrences, isLowStock,
  occurrenceKey, weekdayOfDateKey, withDoseStatuses, type RangeKeys,
} from './dose-rules';

type MedStub = Pick<Medication, 'schedule' | 'startDate' | 'endDate' | 'timeZone'>;

function med(partial: Partial<MedStub> & Pick<MedStub, 'schedule' | 'startDate'>): MedStub {
  return { endDate: null, timeZone: 'UTC', ...partial };
}

const WEEK: RangeKeys = { fromKey: '2026-06-01', toKey: '2026-06-07' };

describe('dose-rules · schedule expansion', () => {
  it('daily_times produces one occurrence per time on every day in range', () => {
    const occurrences = expandOccurrences(
      med({ schedule: { type: 'daily_times', times: ['20:00', '08:00'] }, startDate: '2026-06-01' }),
      WEEK, 'UTC',
    );
    expect(occurrences).toHaveLength(14); // 2 × 7 days
    expect(occurrences.map((o) => o.key)).toEqual([
      '2026-06-01T08:00', '2026-06-01T20:00',
      '2026-06-02T08:00', '2026-06-02T20:00',
      '2026-06-03T08:00', '2026-06-03T20:00',
      '2026-06-04T08:00', '2026-06-04T20:00',
      '2026-06-05T08:00', '2026-06-05T20:00',
      '2026-06-06T08:00', '2026-06-06T20:00',
      '2026-06-07T08:00', '2026-06-07T20:00',
    ]);
  });

  it('weekly_days fires only on selected weekdays (Mon/Wed/Fri here)', () => {
    const occurrences = expandOccurrences(
      med({
        schedule: { type: 'weekly_days', days: [1, 3, 5], times: ['09:30'] },
        startDate: '2026-06-01',
      }),
      WEEK, 'UTC',
    );
    // Jun 2026: Jun 1 = Monday → Mon/Wed/Fri inside Jun 1..7 are 1, 3, 5.
    expect(occurrences.map((o) => o.dateKey)).toEqual([
      '2026-06-01', '2026-06-03', '2026-06-05',
    ]);
    expect(weekdayOfDateKey('2026-06-01')).toBe(1); // Monday sanity
  });

  it('interval_hours keeps a continuous cadence anchored at startDate', () => {
    const occurrences = expandOccurrences(
      med({
        schedule: { type: 'interval_hours', hours: 8, anchor: '09:00' },
        startDate: '2026-06-01',
      }),
      { fromKey: '2026-06-01', toKey: '2026-06-02' }, 'UTC',
    );
    expect(occurrences.map((o) => o.timeLabel)).toEqual(['09:00', '17:00', '01:00', '09:00', '17:00']);
    expect(occurrences.map((o) => o.dateKey)).toEqual([
      '2026-06-01', '2026-06-01', '2026-06-02', '2026-06-02', '2026-06-02',
    ]);
  });

  it('custom rules expand every-other-day schedules via the recurrence engine', () => {
    const occurrences = expandOccurrences(
      med({
        schedule: {
          type: 'custom',
          rule: { freq: 'daily', interval: 2, calendar: 'gregorian' },
          times: ['07:00'],
        },
        startDate: '2026-06-01',
      }),
      WEEK, 'UTC',
    );
    expect(occurrences.map((o) => o.dateKey)).toEqual([
      '2026-06-01', '2026-06-03', '2026-06-05', '2026-06-07',
    ]);
  });

  it('clamps to [startDate, endDate] ∩ window and never returns pre-start doses', () => {
    const bounded = med({
      schedule: { type: 'daily_times', times: ['12:00'] },
      startDate: '2026-06-03',
      endDate: '2026-06-05',
    });
    const occurrences = expandOccurrences(bounded, WEEK, 'UTC');
    expect(occurrences.map((o) => o.dateKey)).toEqual(['2026-06-03', '2026-06-04', '2026-06-05']);

    // A finished course produces nothing afterwards.
    const done = med({
      schedule: { type: 'daily_times', times: ['12:00'] },
      startDate: '2026-05-01',
      endDate: '2026-05-31',
    });
    expect(expandOccurrences(done, WEEK, 'UTC')).toHaveLength(0);
  });

  it('interprets wall times in the medication zone (Tehran +3:30)', () => {
    const occurrences = expandOccurrences(
      med({
        schedule: { type: 'daily_times', times: ['08:00'] },
        startDate: '2026-01-01',
        timeZone: 'Asia/Tehran',
      }),
      { fromKey: '2026-06-01', toKey: '2026-06-01' }, 'UTC',
    );
    expect(occurrences[0]).toMatchObject({ key: '2026-06-01T08:00', timeLabel: '08:00' });
    expect(occurrences[0]!.epoch).toBe(Date.UTC(2026, 5, 1, 4, 30)); // 08:00 +03:30
  });

  it('dedupes duplicate times in a config', () => {
    const occurrences = expandOccurrences(
      med({ schedule: { type: 'daily_times', times: ['08:00', '08:00'] }, startDate: '2026-06-01' }),
      { fromKey: '2026-06-01', toKey: '2026-06-01' }, 'UTC',
    );
    expect(occurrences).toHaveLength(1);
    expect(occurrenceKey('2026-06-01', '08:00')).toBe('2026-06-01T08:00');
  });
});

describe('dose-rules · inventory math', () => {
  it('computes average doses/day per schedule flavor', () => {
    expect(dosesPerDay(med({ schedule: { type: 'daily_times', times: ['08:00', '20:00'] }, startDate: '2026-01-01' }))).toBe(2);
    expect(dosesPerDay(med({ schedule: { type: 'weekly_days', days: [1, 3, 5], times: ['09:00'] }, startDate: '2026-01-01' }))).toBeCloseTo(3 / 7);
    expect(dosesPerDay(med({ schedule: { type: 'interval_hours', hours: 6, anchor: '08:00' }, startDate: '2026-01-01' }))).toBe(4);
  });

  it('flags low stock and estimates days left; adjustments clamp at zero', () => {
    const tracked = med({ schedule: { type: 'daily_times', times: ['08:00'] }, startDate: '2026-01-01' });
    expect(isLowStock({ stockCount: 5, refillThreshold: 5 })).toBe(true);
    expect(isLowStock({ stockCount: 6, refillThreshold: 5 })).toBe(false);
    expect(isLowStock({})).toBe(false); // untracked → never "low"
    expect(estimateDaysLeft({ schedule: tracked.schedule, stockCount: 10 })).toBe(10);
    expect(estimateDaysLeft({ schedule: tracked.schedule })).toBeNull();
    expect(applyStockDelta(3, -10)).toBe(0);
    expect(applyStockDelta(0, 5)).toBe(5);
  });
});

describe('dose-rules · status derivation', () => {
  const base = { key: '2026-06-01T08:00', epoch: Date.UTC(2026, 5, 1, 8), timeLabel: '08:00', dateKey: '2026-06-01' };
  const now = Date.UTC(2026, 5, 1, 12);

  it('matches logs by occurrence key or instant, derives missed/pending otherwise', () => {
    const log = {
      id: 'log-1', createdAt: 1, updatedAt: 1, deletedAt: null, rev: 1, dirty: 1 as const,
      medicationId: 'med-1', scheduledAt: base.epoch, status: 'taken' as const, takenAt: now - 60_000,
    };
    const future = { ...base, key: '2026-06-01T20:00', epoch: Date.UTC(2026, 5, 1, 20) };
    const rows = withDoseStatuses([base, future], [log], now);
    expect(rows[0]!.status).toBe('taken');
    expect(rows[0]!.log?.id).toBe('log-1');
    expect(rows[1]!.status).toBe('pending'); // still ahead of now
  });

  it('an unlogged past moment is derived MISSED (never stored)', () => {
    const past = { ...base, epoch: now - 3_600_000 };
    expect(withDoseStatuses([past], [], now)[0]!.status).toBe('missed');
  });
});