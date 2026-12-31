import { describe, expect, it } from 'vitest';
import { freshDb } from '../../../test/factories';
import { createMedicationsService } from '../services/medications.service';
import { daySchedule, medicationHistory, refillAlerts } from './medications.queries';

const NOW = Date.UTC(2026, 5, 1, 21); // 2026-06-01 21:00 UTC (a Monday)

describe('medications queries · day schedule', () => {
  it('boards taken / missed / pending states with derived statuses', async () => {
    const db = freshDb();
    const meds = createMedicationsService(db);
    await meds.create({
      name: 'Morning pill', dose: '1 tab',
      schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
    });
    await meds.create({
      name: 'Noon pill', dose: '1 tab',
      schedule: { type: 'daily_times', times: ['12:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
    });
    await meds.create({
      name: 'Late pill', dose: '1 tab',
      schedule: { type: 'daily_times', times: ['23:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
    });
    const morning = (await meds.listMedications()).find((m) => m.name === 'Morning pill')!;
    await meds.logDose({
      medicationId: morning.id, status: 'taken', occurrenceKey: '2026-06-01T08:00',
      scheduledAt: Date.UTC(2026, 5, 1, 8),
    });

    const board = await daySchedule(db, '2026-06-01', { nowMs: NOW, defaultTimeZone: 'UTC' });
    expect(board.map((e) => e.medication.name)).toEqual(['Late pill', 'Morning pill', 'Noon pill']);
    const statusOf = (name: string): string =>
      board.find((e) => e.medication.name === name)!.occurrences[0]!.status;
    expect(statusOf('Morning pill')).toBe('taken');
    expect(statusOf('Noon pill')).toBe('missed');  // past + unlogged → derived
    expect(statusOf('Late pill')).toBe('pending'); // 23:00 still ahead of 21:00
  });

  it('skips inactive meds and weekday-filtered meds on non-matching days', async () => {
    const db = freshDb();
    const meds = createMedicationsService(db);
    await meds.create({
      name: 'Inactive', dose: '1',
      schedule: { type: 'daily_times', times: ['09:00'] },
      startDate: '2026-05-01', endDate: null, active: false, remindersEnabled: true,
    });
    await meds.create({
      name: 'Saturday only', dose: '1',
      schedule: { type: 'weekly_days', days: [6], times: ['10:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
    });
    await meds.create({
      name: 'Daily', dose: '1',
      schedule: { type: 'daily_times', times: ['07:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
    });

    // Monday Jun 1: Saturday-only absent, Daily present.
    const monday = await daySchedule(db, '2026-06-01', { nowMs: NOW, defaultTimeZone: 'UTC' });
    expect(monday.map((e) => e.medication.name)).toEqual(['Daily']);

    // Saturday Jun 6: Saturday-only appears.
    const saturday = await daySchedule(db, '2026-06-06', { nowMs: NOW, defaultTimeZone: 'UTC' });
    expect(saturday.map((e) => e.medication.name)).toEqual(['Daily', 'Saturday only']);
  });
});

describe('medications queries · history & adherence', () => {
  it('merges occurrences, logs and unscheduled manual entries into tallies', async () => {
    const db = freshDb();
    const meds = createMedicationsService(db);
    const created = await meds.create({
      name: 'Course', dose: '1 cap',
      schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-05-30', endDate: '2026-06-02', active: true, remindersEnabled: true,
    });
    // May 31 taken (by key); Jun 2 an off-schedule manual skip; the rest of
    // the past window stays unlogged → derived missed (Jun 2 08:00 is future).
    await meds.logDose({
      medicationId: created.id, status: 'taken', occurrenceKey: '2026-05-31T08:00',
      scheduledAt: Date.UTC(2026, 4, 31, 8),
    });
    await meds.logDose({
      medicationId: created.id, status: 'skipped', scheduledAt: Date.UTC(2026, 5, 2, 15),
      note: 'felt unwell — user note stored verbatim',
    });

    const { entries, summary } = await medicationHistory(
      db, created.id,
      { fromKey: '2026-05-30', toKey: '2026-06-02' },
      { nowMs: NOW, defaultTimeZone: 'UTC' },
    );
    // Scheduled: May 30, May 31, Jun 1, Jun 2 (×1 time) + 1 manual log.
    expect(entries).toHaveLength(5);
    expect(summary.taken).toBe(1);
    expect(summary.skipped).toBe(1); // the manual log
    expect(summary.missed).toBe(2);  // May 30 & Jun 1 unlogged past moments
    expect(summary.pending).toBe(1); // Jun 2 08:00 still ahead of now
    const manual = entries.find((e) => e.unscheduled);
    expect(manual?.log?.note).toContain('user note');
  });

  it('reports pending-only for a fully future range', async () => {
    const db = freshDb();
    const meds = createMedicationsService(db);
    const created = await meds.create({
      name: 'Future', dose: '1',
      schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-07-01', endDate: null, active: true, remindersEnabled: true,
    });
    const { summary } = await medicationHistory(
      db, created.id, { fromKey: '2026-07-01', toKey: '2026-07-03' },
      { nowMs: NOW, defaultTimeZone: 'UTC' },
    );
    expect(summary).toEqual({ taken: 0, skipped: 0, missed: 0, pending: 3 });
  });
});

describe('medications queries · refill alerts', () => {
  it('lists low-stock active meds scarcest-first with days-left estimates', async () => {
    const db = freshDb();
    const meds = createMedicationsService(db);
    await meds.create({
      name: 'Plenty', dose: '1', schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
      stockCount: 50, refillThreshold: 5,
    });
    await meds.create({
      name: 'Running out', dose: '2 tabs', schedule: { type: 'daily_times', times: ['08:00', '20:00'] },
      startDate: '2026-05-01', endDate: null, active: true, remindersEnabled: true,
      stockCount: 3, refillThreshold: 4,
    });
    await meds.create({
      name: 'Finished course', dose: '1', schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-05-01', endDate: '2026-05-31', active: false, remindersEnabled: true,
      stockCount: 0, refillThreshold: 1,
    });

    const alerts = await refillAlerts(db);
    expect(alerts.map((a) => a.medication.name)).toEqual(['Running out']);
    expect(alerts[0]!.dosesPerDay).toBe(2);
    expect(alerts[0]!.daysLeft).toBe(1); // floor(3 / 2)
  });
});