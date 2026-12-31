import { z } from 'zod/v4';
import { dateKeySchema, epochMsSchema, idSchema, syncMetaShape, timeSchema } from '../../../core/domain/types';
import { recurrenceSchema } from '../../../core/calendar/recurrence';

/**
 * Medication & reminder schemas. PRIVACY: everything here is user-entered
 * personal health data — it lives ONLY in local IndexedDB and is never
 * transmitted anywhere by this codebase. The module stores and reminds;
 * it NEVER recommends dosages or alters medical schedules.
 */
export const medicationSchema = z.object({
  ...syncMetaShape,
  name: z.string().min(1),
  unit:z.string().optional(), instructions:z.string().optional(), doctor:z.string().optional(),
  completed:z.boolean().optional(), image:z.string().optional(), lead:z.number().int().min(0).max(1440).optional(),
  amounts:z.record(timeSchema,z.string()).optional(),
  /** Structured medication type (dosage-form class). Free text stays in `form`. */
  kind: z.enum(['tablet', 'capsule', 'syrup', 'injection', 'drops', 'inhaler', 'topical', 'other']).optional(),
  /** User-entered dosage information, verbatim ("1 tablet after meals"). */
  dose: z.string().min(1),
  form: z.string().optional(),
  schedule: z.discriminatedUnion('type', [
    z.object({ type: z.literal('daily_times'), times: z.array(timeSchema).min(1) }),
    z.object({
      type: z.literal('weekly_days'),
      /** JS weekday numbers, 0 = Sunday … 6 = Saturday. */
      days: z.array(z.number().int().min(0).max(6)).min(1),
      times: z.array(timeSchema).min(1),
    }),
    z.object({
      type: z.literal('interval_hours'),
      hours: z.number().positive(),
      anchor: timeSchema,
    }),
    /** Custom recurring schedule: rrule-based day expansion × wall-clock times. */
    z.object({
      type: z.literal('custom'),
      rule: recurrenceSchema,
      times: z.array(timeSchema).min(1),
    }),
  ]),
  startDate: dateKeySchema,
  endDate: dateKeySchema.nullable(),
  active: z.boolean(),
  remindersEnabled: z.boolean(),
  /** IANA zone for wall-clock interpretation; undefined = device zone. */
  timeZone: z.string().min(1).optional(),
  stockCount: z.number().nonnegative().optional(),
  refillThreshold: z.number().nonnegative().optional(),
  /** User's own free-text notes about the medication (never medical advice). */
  notes: z.string().optional(),
});
export type Medication = z.infer<typeof medicationSchema>;

export const doseLogSchema = z.object({
  ...syncMetaShape,
  medicationId: idSchema,
  scheduledAt: epochMsSchema,
  /** Stable identity `${dateKey}T${HH:mm}` in the medication's zone (dedupe key). */
  occurrenceKey: z.string().optional(),
  /** 'missed' is derived (past scheduledAt + no log), never stored. */
  status: z.enum(['taken', 'skipped']),
  takenAt: epochMsSchema.nullable(),actualDose:z.string().optional(),
  note: z.string().optional(),
});
export type DoseLog = z.infer<typeof doseLogSchema>;

/**
 * Per-occurrence notification bookkeeping (table `reminderStates`, DB v3).
 * Guarantees: one notification per occurrence unless snoozed/retried,
 * snooze deferral, and a hard cap on delivery attempts (then in-app only).
 */
export const reminderStateSchema = z.object({
  ...syncMetaShape,
  medicationId: idSchema,
  occurrenceKey: z.string(),
  /** delivered/failed = attempt made · snoozed = deferred · suppressed = cap reached. */
  status: z.enum(['delivered', 'failed', 'snoozed', 'suppressed']),
  attempts: z.number().int().nonnegative(),
  snoozedUntil: epochMsSchema.optional(),
  lastAttemptAt: epochMsSchema.optional(),
});
export type ReminderState = z.infer<typeof reminderStateSchema>;
