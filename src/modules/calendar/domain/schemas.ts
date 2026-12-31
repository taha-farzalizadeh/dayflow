import { z } from 'zod/v4';
import { dateKeySchema, epochMsSchema, idSchema, syncMetaShape } from '../../../core/domain/types';
import { recurrenceSchema } from '../../../core/calendar/recurrence';

export const eventSchema = z.object({
  ...syncMetaShape,
  kind: z.enum(['event', 'appointment', 'block']).optional(),
  place: z.string().optional(),
  category: z.string().optional(),
  projectId: idSchema.optional(),
  paused: z.boolean().optional(),
  title: z.string().min(1),
  start: epochMsSchema,
  end: epochMsSchema,
  allDay: z.boolean(),
  tz: z.string().min(1),
  recurrence: recurrenceSchema.optional(),
  exdates: z.array(dateKeySchema),
  reminders: z.array(z.number().int().nonnegative()),
  taskId: idSchema.optional(),
  notes: z.string().optional(),
  color: z.string().optional(),
});
export type CalendarEvent = z.infer<typeof eventSchema>;

export const eventOverrideSchema = z.object({
  ...syncMetaShape,
  eventId: idSchema,
  instanceKey: dateKeySchema,
  cancelled: z.boolean(),
  patch: z
    .object({
      title: z.string().min(1).optional(),
      start: epochMsSchema.optional(),
      end: epochMsSchema.optional(),
      reminders: z.array(z.number().int().nonnegative()).optional(),
      notes: z.string().optional(),
    })
    .optional(),
});
export type EventOverride = z.infer<typeof eventOverrideSchema>;
