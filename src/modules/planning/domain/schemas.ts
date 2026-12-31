import { z } from 'zod/v4';
import {
  dateKeySchema,
  epochMsSchema,
  idSchema,
  syncMetaShape,
  timeSchema,
} from '../../../core/domain/types';
import { recurrenceSchema } from '../../../core/calendar/recurrence';

export const projectSchema = z.object({
  ...syncMetaShape,
  description: z.string().optional(),
  sections: z.array(z.string()).optional(),
  favorite: z.boolean().optional(),
  start: z.string().optional(),
  target: z.string().optional(),
  name: z.string().min(1),
  color: z.string(),
  icon: z.string(),
  sortOrder: z.number().int(),
  archivedAt: epochMsSchema.nullable(),
});
export type Project = z.infer<typeof projectSchema>;

export const taskSchema = z.object({
  ...syncMetaShape,
  section: z.string().optional(),
  start: z.string().optional(),
  estimate: z.number().optional(),
  checklist: z.array(z.object({ label: z.string(), done: z.boolean() })).optional(),
  important: z.boolean().optional(),
  urgent: z.boolean().optional(),
  low: z.boolean().optional(),
  archived: z.boolean().optional(),
  paused: z.boolean().optional(),
  skipped: z.boolean().optional(),
  nextId: idSchema.optional(),
  series: idSchema.optional(),
  anchor: dateKeySchema.optional(),
  template: z.string().optional(),
  top: z.boolean().optional(),
  rank: z.number().optional(),
  reminders: z.array(z.number()).optional(),
  customReminder: z.string().optional(),
  dismissed: z.array(z.string()).optional(),
  title: z.string().min(1),
  projectId: idSchema.nullable(),
  parentId: idSchema.nullable(),
  status: z.enum(['open', 'done']),
  priority: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  dueDate: dateKeySchema.nullable(),
  dueTime: timeSchema.optional(),
  planDate: dateKeySchema.nullable(),
  recurrence: recurrenceSchema.optional(),
  notes: z.string().optional(),
  tags: z.array(z.string()),
  completedAt: epochMsSchema.nullable(),
  sortOrder: z.number().int(),
});
export type Task = z.infer<typeof taskSchema>;
