import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../../core/domain/errors';
import { freshDb } from '../../../test/factories';
import { createCalendarService } from './calendar.service';
import { wallTimeToEpoch } from '../../../core/calendar/timezone';

function svc() {
  const db = freshDb();
  return { db, calendar: createCalendarService(db) };
}

const HOUR = 3_600_000;

describe('CalendarService', () => {
  it('validates event ordering and time zones at creation', async () => {
    const { calendar } = svc();
    await expect(calendar.createEvent({ title: 'x', start: 2 * HOUR, end: HOUR })).rejects.toSatisfy(
      (e: unknown) => isDomainError(e, 'VALIDATION'),
    );
    await expect(
      calendar.createEvent({
        title: 'x',
        start: Date.UTC(2026, 5, 1, 9),
        end: Date.UTC(2026, 5, 1, 10),
        tz: 'Mars/Olympus',
      }),
    ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));

    const ok = await calendar.createEvent({
      title: 'Standup',
      start: Date.UTC(2026, 5, 1, 9),
      end: Date.UTC(2026, 5, 1, 9, 30),
      tz: 'UTC',
    });
    expect(ok.allDay).toBe(false);
    expect(ok.exdates).toEqual([]);
  });

  it('expands a single event once inside its anchor window only', async () => {
    const { calendar } = svc();
    await calendar.createEvent({
      title: 'Dentist',
      start: Date.UTC(2026, 5, 10, 14),
      end: Date.UTC(2026, 5, 10, 15),
      tz: 'UTC',
    });
    expect(await calendar.expandRange('2026-06-01', '2026-06-30')).toHaveLength(1);
    expect(await calendar.expandRange('2026-07-01', '2026-07-31')).toHaveLength(0);
  });

  it('recurring events honor exdates and instance cancellations', async () => {
    const { calendar } = svc();
    const weekly = await calendar.createEvent({
      title: 'Weekly review',
      start: wallTimeToEpoch('2026-06-01', '09:00', 'UTC'), // Monday
      end: wallTimeToEpoch('2026-06-01', '10:00', 'UTC'),
      tz: 'UTC',
      recurrence: { freq: 'weekly', interval: 1, calendar: 'gregorian' },
      exdates: ['2026-06-15'],
    });
    const june = await calendar.expandRange('2026-06-01', '2026-06-30');
    expect(june.map((i) => i.instanceKey)).toEqual(['2026-06-01', '2026-06-08', '2026-06-22', '2026-06-29']);

    await calendar.cancelInstance(weekly.id, '2026-06-08');
    const afterCancel = await calendar.expandRange('2026-06-01', '2026-06-30');
    expect(afterCancel.map((i) => i.instanceKey)).not.toContain('2026-06-08');
  });

  it('instance patches override times for one occurrence only', async () => {
    const { calendar } = svc();
    const daily = await calendar.createEvent({
      title: 'Pill sync',
      start: wallTimeToEpoch('2026-06-01', '08:00', 'UTC'),
      end: wallTimeToEpoch('2026-06-01', '08:15', 'UTC'),
      tz: 'UTC',
      recurrence: { freq: 'daily', interval: 1, calendar: 'gregorian' },
    });
    const moved = wallTimeToEpoch('2026-06-02', '12:00', 'UTC');
    await calendar.patchInstance(daily.id, '2026-06-02', { start: moved, end: moved + 15 * 60_000 });

    const instances = await calendar.expandRange('2026-06-01', '2026-06-03');
    const day2 = instances.find((i) => i.instanceKey === '2026-06-02')!;
    expect(day2.start).toBe(moved);
    expect(day2.patch?.start).toBe(moved);
    const day1 = instances.find((i) => i.instanceKey === '2026-06-01')!;
    expect(day1.start).toBe(wallTimeToEpoch('2026-06-01', '08:00', 'UTC')); // untouched
  });

  it('agenda returns the day sorted by start time across events', async () => {
    const { calendar } = svc();
    await calendar.createEvent({
      title: 'Late',
      start: wallTimeToEpoch('2026-06-01', '18:00', 'UTC'),
      end: wallTimeToEpoch('2026-06-01', '19:00', 'UTC'),
      tz: 'UTC',
    });
    await calendar.createEvent({
      title: 'Early',
      start: wallTimeToEpoch('2026-06-01', '07:00', 'UTC'),
      end: wallTimeToEpoch('2026-06-01', '08:00', 'UTC'),
      tz: 'UTC',
    });
    const agenda = await calendar.agendaForDay('2026-06-01');
    expect(agenda.map((i) => i.event.title)).toEqual(['Early', 'Late']);
  });

  it('jalali-recurring events expand on REAL Persian months (integration with core fix)', async () => {
    const { calendar } = svc();
    await calendar.createEvent({
      title: 'Jalali check-in',
      start: wallTimeToEpoch('2026-06-15', '10:00', 'Asia/Tehran'),
      end: wallTimeToEpoch('2026-06-15', '11:00', 'Asia/Tehran'),
      tz: 'Asia/Tehran',
      recurrence: { freq: 'monthly', interval: 1, calendar: 'jalali' },
    });
    const instances = await calendar.expandRange('2026-06-01', '2026-12-31');
    expect(instances.length).toBeGreaterThanOrEqual(6);
    // Every instance preserves the original one-hour duration.
    for (const instance of instances) {
      expect(instance.end - instance.start).toBe(HOUR);
    }
  });
});
describe('calendar workspace range boundaries', () => {
  it('includes the middle of multi-day events and excludes their midnight endpoint', async () => {
    const { calendar } = svc();
    const event = await calendar.createEvent({
      title: 'Trip',
      allDay: true,
      start: Date.UTC(2025, 2, 20),
      end: Date.UTC(2025, 2, 23),
      tz: 'UTC',
    });
    expect((await calendar.agendaForDay('2025-03-21')).map((x) => x.event.id)).toEqual([event.id]);
    expect(await calendar.agendaForDay('2025-03-23')).toHaveLength(0);
  });
  it('moves one occurrence into another query window, pauses and resumes without copies', async () => {
    const { calendar } = svc();
    const event = await calendar.createEvent({
      kind: 'appointment',
      title: 'Review',
      start: Date.UTC(2026, 1, 1, 12),
      end: Date.UTC(2026, 1, 1, 13),
      tz: 'UTC',
      recurrence: { freq: 'daily', calendar: 'gregorian', count: 2, interval: 1 },
    });
    await calendar.patchInstance(event.id, '2026-02-02', {
      start: Date.UTC(2026, 2, 2, 12),
      end: Date.UTC(2026, 2, 2, 13),
    });
    expect(await calendar.agendaForDay('2026-02-02')).toHaveLength(0);
    expect(await calendar.agendaForDay('2026-03-02')).toHaveLength(1);
    await calendar.events.update(event.id, { paused: true });
    expect(await calendar.agendaForDay('2026-03-02')).toHaveLength(0);
    await calendar.events.update(event.id, { paused: false });
    expect(await calendar.expandRange('2026-02-01', '2026-03-02')).toHaveLength(2);
    expect(await calendar.events.getAll()).toHaveLength(1);
  });
});
