import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../../core/domain/errors';
import { freshDb } from '../../../test/factories';
import { createMedicationsService } from './medications.service';
import { snoozeReminder } from './reminder.engine';

function svc() {
  const db = freshDb();
  return { db, meds: createMedicationsService(db) };
}

const BASE_INPUT = {
  name: 'Vitamin D',
  dose: '1 capsule daily',
  schedule: { type: 'daily_times' as const, times: ['08:00'] },
  startDate: '2026-06-01',
  endDate: null,
  active: true,
  remindersEnabled: true,
};

describe('MedicationsService · CRUD & validation', () => {
  it('creates a medication, normalizing unsorted/duplicate schedule times', async () => {
    const { meds } = svc();
    const created = await meds.create({
      ...BASE_INPUT,
      schedule: { type: 'daily_times', times: ['20:00', '08:00', '08:00'] },
      kind: 'capsule',
      notes: 'User-entered note (stored verbatim)',
    });
    expect(created.schedule.type === 'daily_times' && created.schedule.times).toEqual(['08:00', '20:00']);
    expect(created.active).toBe(true);
    expect(created.notes).toBe('User-entered note (stored verbatim)');
  });

  it('rejects end dates before start dates', async () => {
    const { meds } = svc();
    await expect(meds.create({ ...BASE_INPUT, startDate: '2026-06-10', endDate: '2026-06-01' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'INVALID_SCHEDULE'));
  });

  it('toggles active/reminders and clamps stock adjustments at zero', async () => {
    const { meds } = svc();
    const med = await meds.create({ ...BASE_INPUT, stockCount: 5, refillThreshold: 2 });

    const off = await meds.setActive(med.id, false);
    expect(off.active).toBe(false);
    const muted = await meds.setRemindersEnabled(med.id, false);
    expect(muted.remindersEnabled).toBe(false);

    const drained = await meds.adjustStock(med.id, -100);
    expect(drained.stockCount).toBe(0); // never negative
    const restocked = await meds.adjustStock(med.id, 30);
    expect(restocked.stockCount).toBe(30);

    await expect(meds.setActive('missing-id', true))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'NOT_FOUND'));
  });

  it('lists sorted by name with an active-only filter', async () => {
    const { meds } = svc();
    await meds.create({ ...BASE_INPUT, name: 'Zeta' });
    await meds.create({ ...BASE_INPUT, name: 'Alpha' });
    expect((await meds.listMedications()).map((m) => m.name)).toEqual(['Alpha', 'Zeta']);
    expect(await meds.listMedications({ activeOnly: true })).toHaveLength(2);
  });
});

describe('MedicationsService · dose logs & inventory', () => {
  it('logs taken doses, decrements tracked stock once per log, guards duplicates', async () => {
    const { meds } = svc();
    const med = await meds.create({ ...BASE_INPUT, stockCount: 10 });
    const scheduledAt = Date.UTC(2026, 5, 1, 8);

    const log = await meds.logDose({
      medicationId: med.id, status: 'taken', occurrenceKey: '2026-06-01T08:00', scheduledAt,
    });
    expect(log.status).toBe('taken');
    expect(log.takenAt).toBeGreaterThan(0);
    expect((await meds.medications.get(med.id))?.stockCount).toBe(9);

    await expect(meds.logDose({
      medicationId: med.id, status: 'taken', occurrenceKey: '2026-06-01T08:00', scheduledAt,
    })).rejects.toSatisfy((e: unknown) => isDomainError(e, 'DUPLICATE_DOSE_LOG'));

    // Skips do NOT consume inventory.
    await meds.logDose({
      medicationId: med.id, status: 'skipped', occurrenceKey: '2026-06-01T20:00',
      scheduledAt: Date.UTC(2026, 5, 1, 20),
    });
    expect((await meds.medications.get(med.id))?.stockCount).toBe(9);
  });

  it('unlogged medications without stock tracking never touch inventory', async () => {
    const { meds } = svc();
    const med = await meds.create(BASE_INPUT); // no stockCount
    await meds.logDose({
      medicationId: med.id, status: 'taken', scheduledAt: Date.UTC(2026, 5, 1, 8),
    });
    expect((await meds.medications.get(med.id))?.stockCount).toBeUndefined();
  });

  it('undo tombstones the log and re-allows logging that occurrence', async () => {
    const { meds } = svc();
    const med = await meds.create(BASE_INPUT);
    const scheduledAt = Date.UTC(2026, 5, 1, 8);
    const log = await meds.logDose({
      medicationId: med.id, status: 'taken', occurrenceKey: '2026-06-01T08:00', scheduledAt,
    });
    await meds.undoDose(log.id);
    expect(await meds.doseLogs.get(log.id)).toBeUndefined();
    await expect(meds.logDose({
      medicationId: med.id, status: 'skipped', occurrenceKey: '2026-06-01T08:00', scheduledAt,
    })).resolves.toBeDefined();
  });

  it('logging a dose cancels pending reminder state for that occurrence', async () => {
    const { db, meds } = svc();
    const med = await meds.create(BASE_INPUT);
    await snoozeReminder(db, {
      medicationId: med.id, occurrenceKey: '2026-06-01T08:00', minutes: 30,
    });
    await meds.logDose({
      medicationId: med.id, status: 'taken', occurrenceKey: '2026-06-01T08:00',
      scheduledAt: Date.UTC(2026, 5, 1, 8),
    });
    const remaining = await db.table('reminderStates')
      .where('[medicationId+occurrenceKey]')
      .equals([med.id, '2026-06-01T08:00'])
      .toArray();
    expect(remaining).toHaveLength(0);
  });

  it('historyFor returns newest-first logs', async () => {
    const { meds } = svc();
    const med = await meds.create(BASE_INPUT);
    await meds.logDose({ medicationId: med.id, status: 'taken', scheduledAt: 100 });
    await meds.logDose({ medicationId: med.id, status: 'skipped', scheduledAt: 200 });
    const history = await meds.historyFor(med.id);
    expect(history.map((l) => l.scheduledAt)).toEqual([200, 100]);
  });
});