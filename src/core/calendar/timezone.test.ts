import { describe, expect, it } from 'vitest';
import { isDomainError } from '../domain/errors';
import {
  currentZonedDateKey, deviceTimeZone, epochToZonedParts, getTimeZoneOffsetMs, wallTimeToEpoch,
} from './timezone';

describe('timezone · offsets across DST boundaries', () => {
  const NY = 'America/New_York';

  it('reports EST (-5) in winter and EDT (-4) after the spring switch', () => {
    // 2026 DST starts Mar 8, ends Nov 1 (US rules).
    const winter = getTimeZoneOffsetMs(Date.UTC(2026, 0, 15, 12), NY);
    const summer = getTimeZoneOffsetMs(Date.UTC(2026, 5, 15, 12), NY);
    expect(winter).toBe(-5 * 3_600_000);
    expect(summer).toBe(-4 * 3_600_000);
  });

  it('same wall time maps to different instants across DST', () => {
    const janNoon = wallTimeToEpoch('2026-01-15', '12:00', NY);
    const julNoon = wallTimeToEpoch('2026-07-15', '12:00', NY);
    expect(janNoon).toBe(Date.UTC(2026, 0, 15, 17)); // 12:00 EST = 17:00Z
    expect(julNoon).toBe(Date.UTC(2026, 6, 15, 16)); // 12:00 EDT = 16:00Z
    expect(julNoon - janNoon).toBe((181 * 24 - 1) * 3_600_000); // 181 days minus the DST hour
  });

  it('half-hour zones work (Asia/Tehran is permanently UTC+3:30)', () => {
    expect(getTimeZoneOffsetMs(Date.UTC(2026, 5, 1), 'Asia/Tehran')).toBe(3.5 * 3_600_000);
    expect(wallTimeToEpoch('2026-06-01', '08:00', 'Asia/Tehran'))
      .toBe(Date.UTC(2026, 5, 1, 4, 30));
  });

  it('invalid zones raise a domain error instead of throwing RangeError', () => {
    expect(() => wallTimeToEpoch('2026-01-01', '00:00', 'Not/AZone'))
      .toThrowError();
    let caught: unknown;
    try { wallTimeToEpoch('2026-01-01', '00:00', 'Mars/Olympus'); } catch (e) { caught = e; }
    expect(isDomainError(caught, 'VALIDATION')).toBe(true);
  });
});

describe('timezone · instant → wall clock round-trips', () => {
  it('round-trips wall time through any zone', () => {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Tehran', 'Pacific/Chatham']) {
      const epoch = wallTimeToEpoch('2026-06-01', '08:30', tz);
      const parts = epochToZonedParts(epoch, tz);
      expect(parts.dateKey).toBe('2026-06-01');
      expect(parts.hour).toBe(8);
      expect(parts.minute).toBe(30);
    }
  });

  it('derives the correct local date around midnight (date-line sanity)', () => {
    // 2026-06-01T20:30Z is already 2026-06-02 00:00 in Tehran (+3:30).
    const instant = Date.UTC(2026, 5, 1, 20, 30);
    expect(epochToZonedParts(instant, 'Asia/Tehran').dateKey).toBe('2026-06-02');
    expect(epochToZonedParts(instant, 'America/New_York').dateKey).toBe('2026-06-01');
    expect(currentZonedDateKey('Asia/Tehran', instant)).toBe('2026-06-02');
  });

  it('resolves a sane device zone as fallback', () => {
    expect(deviceTimeZone().length).toBeGreaterThan(2);
  });
});