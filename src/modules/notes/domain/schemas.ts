import { z } from 'zod/v4';
import { epochMsSchema, idSchema, syncMetaShape } from '../../../core/domain/types';

/** One immutable snapshot kept inside a note's capped inline history. */
export const noteHistoryEntrySchema = z.object({
  /** When the PREVIOUS state was captured (epoch ms). */
  at: epochMsSchema,
  title: z.string().nullable(),
  body: z.string(),
});
export type NoteHistoryEntry = z.infer<typeof noteHistoryEntrySchema>;

export const noteSchema = z.object({
  ...syncMetaShape,
  title: z.string().nullable(),
  /** Markdown source. Rendered sanitized — raw HTML is never trusted. */
  body: z.string(),
  status: z.enum(['inbox', 'filed']),
  pinned: z.boolean(),
  favorite: z.boolean().optional(),
  projectIds: z.array(idSchema).optional(),
  tags: z.array(z.string()),
  color: z.string().optional(),
  /** Lightweight folder label (no folder table — groups by name, keeps things simple). */
  folder: z.string().min(1).optional(),
  /** Attachment references (file paths or IDs). NEVER full documents. */
  attachments: z.array(z.string()).optional(),
  /** Optional interop foreign keys (doc 02) — notes stay usable alone. */
  taskIds: z.array(idSchema).optional(),
  eventIds: z.array(idSchema).optional(),
  /** Archive marker; undefined/null = active. */
  archivedAt: epochMsSchema.optional(),
  /** Capped inline revision history (newest kept, oldest dropped). Display-only. */
  history: z.array(noteHistoryEntrySchema).optional(),
});
export interface Note extends z.infer<typeof noteSchema> {}
