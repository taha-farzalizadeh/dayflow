import { expect, it } from 'vitest';
import { freshDb } from '../../../test/factories';
import { createMedicationsService, expandOccurrences, snoozeReminder, withDoseStatuses } from '../index';
it('keeps the logged dose after schedule edits and consumes a single snooze', async () => {
  const db = freshDb(),
    s = createMedicationsService(db);
  const day = '2026-01-01';
  const m = await s.create({
    name: 'Test',
    dose: '1',
    unit: 'unit',
    amounts: { '08:00': '2' },
    startDate: day,
    endDate: null,
    active: true,
    remindersEnabled: true,
    schedule: { type: 'daily_times', times: ['08:00', '12:00', '16:00'] },
  });
  const slots = expandOccurrences(m, { fromKey: day, toKey: day }, 'UTC');
  const first = slots[0]!,
    input = {
      medicationId: m.id,
      occurrenceKey: first.key,
      scheduledAt: first.epoch,
      status: 'taken' as const,
    };
  await snoozeReminder(db, { ...input, minutes: 10 });
  await snoozeReminder(db, { ...input, minutes: 10 });
  expect(await db.table('reminderStates').count()).toBe(1);
  await s.logDose(input);
  await expect(s.logDose(input)).rejects.toThrow();
  await s.update(m.id, { amounts: {} });
  const history = await createMedicationsService(db).historyFor(m.id);
  expect(history[0]?.actualDose).toBe('2 unit');
  expect(withDoseStatuses(slots, history, first.epoch).map((x) => x.status)).toEqual([
    'taken',
    'pending',
    'pending',
  ]);
  expect(await db.table('reminderStates').count()).toBe(0);
});
