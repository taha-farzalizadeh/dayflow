import { z } from 'zod/v4';
import { calendarSchema, dateKeySchema } from '../domain/types';

/**
 * One recurrence model, two expanders (doc 08 / ADR-010). Expansion itself
 * lands with the calendar module; the persisted shape is defined here so
 * tasks/events validate against a single schema today.
 */
export const recurrenceSchema = z.object({
  freq: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  interval: z.number().int().positive(),
  calendar: calendarSchema,
  byWeekday: z.array(z.number().int().min(0).max(6)).optional(),
  byMonthDay: z.number().int().min(1).max(31).optional(),
  until: dateKeySchema.optional(),
  count: z.number().int().positive().optional(),
});

export type RecurrenceRule = z.infer<typeof recurrenceSchema>;
