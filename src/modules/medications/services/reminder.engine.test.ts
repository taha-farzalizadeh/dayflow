import { describe, expect, it } from 'vitest';
import { freshDb } from '../../../test/factories';
import { createMedicationsService } from './medications.service';
import {
  MAX_DELIVERY_ATTEMPTS, processDueReminders, snoozeReminder,
  type ReminderNotifier,
} from './reminder.engine';

const NOW = Date.UTC(2026, 5, 1, 21); // 2026-06-01 21:00 UTC — evening, both doses due

function spyNotifier(result = true) {
  const calls: Array<{ title: string; body: string; tag: string }> = [];
  const notifier: ReminderNotifier = {
    canDeliver: () => true,
    send: async (payload) => {
      calls.push(payload);
      return result;
    },
  };
  return { notifier, calls };
}

async function seedDailyTimes(name = 'Vitamin D', timeZone = 'UTC') {
  const db = freshDb();
  const meds = createMedicationsService(db);
  const med = await meds.create({
    name,
    dose: '1 tablet',
    schedule: { type: 'daily_times', times: ['08:00', '20:00'] },
    startDate: '2026-05-01',
    endDate: null,
    active: true,
    remindersEnabled: true,
    timeZone,
  });
  return { db, meds, med };
}

describe('reminder engine · multiple daily reminders & dedupe', () => {
  it('surfaces every due occurrence once and never re-notifies', async () => {
    const { db, med } = await seedDailyTimes();
    const { notifier, calls } = spyNotifier();

    const first = await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier });
    const notifyActions = first.filter((r) => r.action === 'notify');
    expect(notifyActions.map((r) => r.occurrence.key)).toEqual(['2026-06-01T08:00', '2026-06-01T20:00']);
    expect(calls).toHaveLength(2);
    // Stable per-occurrence tags → OS-level duplicate suppression too.
    expect(calls[0]!.tag).toBe(`med-${med.id}-2026-06-01T08:00`);

    // Second pass in the same window: everything is a duplicate, no sends.
    const second = await processDueReminders(db, { nowMs: NOW + 60_000, defaultTimeZone: 'UTC', notifier });
    expect(second.every((r) => r.action === 'duplicate')).toBe(true);
    expect(calls).toHaveLength(2); // unchanged
  });

  it('logged doses are reported as "logged", not reminded', async () => {
    const { db, meds, med } = await seedDailyTimes();
    const { notifier } = spyNotifier();
    await meds.logDose({
      medicationId: med.id, status: 'taken', occurrenceKey: '2026-06-01T08:00',
      scheduledAt: Date.UTC(2026, 5, 1, 8),
    });
    const results = await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier });
    const morning = results.find((r) => r.occurrence.key === '2026-06-01T08:00');
    expect(morning?.action).toBe('logged');
    expect(results.filter((r) => r.action === 'notify')).toHaveLength(1); // only the evening dose
  });

  it('inactive medications and muted reminders produce nothing', async () => {
    const { db, meds, med } = await seedDailyTimes();
    const { notifier } = spyNotifier();
    await meds.setActive(med.id, false);
    expect(await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier })).toHaveLength(0);

    await meds.setActive(med.id, true);
    await meds.setRemindersEnabled(med.id, false);
    expect(await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier })).toHaveLength(0);
  });
});

describe('reminder engine · snoozing', () => {
  it('defers within the window, resurfaces after expiry', async () => {
    const { db, med } = await seedDailyTimes();
    const { notifier, calls } = spyNotifier();
    await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier });
    expect(calls).toHaveLength(2);

    const key = '2026-06-01T20:00';
    await snoozeReminder(db, { medicationId: med.id, occurrenceKey: key, minutes: 30, nowMs: NOW });

    const during = await processDueReminders(db, { nowMs: NOW + 10 * 60_000, defaultTimeZone: 'UTC', notifier });
    expect(during.find((r) => r.occurrence.key === key)?.action).toBe('snoozed_active');
    expect(calls).toHaveLength(2); // still nothing new

    const after = await processDueReminders(db, { nowMs: NOW + 31 * 60_000, defaultTimeZone: 'UTC', notifier });
    expect(after.find((r) => r.occurrence.key === key)?.action).toBe('notify');
    expect(calls).toHaveLength(3); // exactly one extra delivery for the snoozed dose
  });

  it('rejects non-positive snooze durations', async () => {
    const { db } = await seedDailyTimes();
    await expect(snoozeReminder(db, {
      medicationId: 'x', occurrenceKey: 'k', minutes: 0,
    })).rejects.toThrowError();
  });
});

describe('reminder engine · delivery caps & fallback', () => {
  it('retries failed deliveries up to the cap, then falls back to in-app forever', async () => {
    const { db } = await seedDailyTimes();
    const { notifier, calls } = spyNotifier(false); // channel always fails
    const opts = { nowMs: NOW, defaultTimeZone: 'UTC', notifier, maxAttempts: 2 };

    const pass1 = await processDueReminders(db, opts);
    expect(pass1.every((r) => r.action === 'in_app' && r.attempts === 1)).toBe(true);

    const pass2 = await processDueReminders(db, { ...opts, nowMs: NOW + 60_000 });
    expect(pass2.every((r) => r.attempts === 2)).toBe(true); // retried once more

    const beforeCapped = calls.length;
    const pass3 = await processDueReminders(db, { ...opts, nowMs: NOW + 120_000 });
    expect(pass3.every((r) => r.action === 'in_app')).toBe(true); // capped → in-app only
    expect(calls.length).toBe(beforeCapped); // NO further notification attempts
    expect(beforeCapped).toBe(4); // 2 occurrences × 2 attempts, then suppressed
  });

  it('without a notifier everything degrades to in-app (PWA-closed reality)', async () => {
    const { db } = await seedDailyTimes();
    const results = await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC' });
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.action === 'in_app')).toBe(true);
  });

  it('permission-denied notifiers behave like the in-app fallback', async () => {
    const { db } = await seedDailyTimes();
    const denied: ReminderNotifier = { canDeliver: () => false, send: async () => true };
    const results = await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier: denied });
    expect(results.every((r) => r.action === 'in_app')).toBe(true);
  });
});

describe('reminder engine · time zones & course end', () => {
  it('interprets schedules in the medication zone, not the device zone', async () => {
    // Tehran (+3:30): the 08:00 Tehran dose of Jun 1 maps to 04:30Z — epoch
    // math must come from the MEDICATION's zone even though the device is UTC.
    const { db } = await seedDailyTimes('Trip med', 'Asia/Tehran');
    const { notifier } = spyNotifier();
    const results = await processDueReminders(db, {
      nowMs: Date.UTC(2026, 5, 1, 21), defaultTimeZone: 'UTC', notifier,
    });
    const morning = results.find((r) => r.occurrence.key === '2026-06-01T08:00');
    expect(morning).toBeDefined();
    expect(morning!.occurrence.epoch).toBe(Date.UTC(2026, 5, 1, 4, 30)); // 08:00 Tehran
    expect(morning!.medicationName).toBe('Trip med');
  });

  it('finished courses (endDate passed) generate no reminders', async () => {
    const db = freshDb();
    const meds = createMedicationsService(db);
    await meds.create({
      name: 'Antibiotics',
      dose: '1 capsule',
      schedule: { type: 'daily_times', times: ['09:00'] },
      startDate: '2026-05-01',
      endDate: '2026-05-14', // long over by NOW
      active: true,
      remindersEnabled: true,
    });
    const { notifier } = spyNotifier();
    expect(await processDueReminders(db, { nowMs: NOW, defaultTimeZone: 'UTC', notifier })).toHaveLength(0);
  });

  it('the default cap constant matches the module contract', () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBe(3);
  });
});