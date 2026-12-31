import { rwTransaction } from '../../../core/db/transaction';
import { stampUpdate } from '../../../core/sync/meta';
import type { DayflowDB } from '../../../core/db/database';
import { createRepository, type Repository } from '../../../core/db/repository';
import { DomainError } from '../../../core/domain/errors';
import type { ID } from '../../../core/domain/types';
import { noteSchema, type Note, type NoteHistoryEntry } from '../domain/schemas';
import {
  appendHistory,
  contentChanged,
  deriveTitle,
  normalizeTags,
  searchNotes,
  sortNotes,
  uniqueIds,
  type SearchOptions,
} from '../domain/note-rules';

/**
 * Notes service — the module's only write door (doc 02: `capture()`,
 * search queries). Quick capture, autosave-safe updates with capped inline
 * history, pinning, archiving, folders, tags and optional interop links
 * (taskIds / eventIds are plain foreign keys per doc 02 — never validated
 * against other modules' tables, so notes stay usable alone).
 */

export interface CaptureInput {
  /** Markdown source; required (a quick note is one keystroke + body). */
  body: string;
  title?: string | null;
  tags?: string[];
  folder?: string;
  color?: string;
  pinned?: boolean;
  attachments?: string[];
}

export interface NotePatch {
  pinned?: boolean;
  favorite?: boolean;
  taskIds?: string[];
  eventIds?: string[];
  projectIds?: string[];
  title?: string | null;
  body?: string;
  tags?: string[];
  folder?: string;
  color?: string;
  attachments?: string[];
}

export interface NoteQueryOptions extends SearchOptions {
  tag?: string;
  status?: 'inbox' | 'filed';
}

export interface FolderSummary {
  folder: string;
  count: number;
}

/** Explicit contract keeps TS resolution shallow (codebase convention). */
export interface NotesService {
  notes: Repository<Note>;
  capture(input: CaptureInput): Promise<Note>;
  /** Autosave-safe: every call lands atomically; content changes snapshot first. */
  updateNote(id: ID, patch: NotePatch, expectedRev?: number): Promise<Note>;
  restoreNote(id: ID): Promise<void>;
  setPinned(id: ID, pinned: boolean): Promise<Note>;
  archiveNote(id: ID): Promise<Note>;
  unarchiveNote(id: ID): Promise<Note>;
  deleteNote(id: ID): Promise<void>;
  addTag(id: ID, tag: string): Promise<Note>;
  removeTag(id: ID, tag: string): Promise<Note>;
  /** Replace interop links (deduped, capped). Pass [] to unlink all. */
  setTaskLinks(id: ID, taskIds: readonly ID[]): Promise<Note>;
  setEventLinks(id: ID, eventIds: readonly ID[]): Promise<Note>;
  // ── Read models ──
  searchNotes(query: string, options?: NoteQueryOptions): Promise<Note[]>;
  listNotes(options?: NoteQueryOptions): Promise<Note[]>;
  pinnedNotes(): Promise<Note[]>;
  historyOf(id: ID): Promise<NoteHistoryEntry[]>;
  listFolders(): Promise<FolderSummary[]>;
}

export function createNotesService(db: DayflowDB): NotesService {
  const notes = createRepository<Note>(db, 'notes', noteSchema);

  async function requireNote(id: ID): Promise<Note> {
    const note = await notes.get(id);
    if (!note) throw new DomainError('NOT_FOUND', `Note ${id} not found`);
    return note;
  }

  /** All live notes sorted for display (pinned first, then recency). */
  async function sortedLive(): Promise<Note[]> {
    return sortNotes(await notes.getAll());
  }

  return {
    notes,

    /** One-tap capture: body-only minimum, title auto-derived from line one. */
    async capture(input: CaptureInput): Promise<Note> {
      if (!input.body.trim()) {
        throw new DomainError('VALIDATION', 'Note body cannot be empty');
      }
      return notes.create({
        title: input.title !== undefined ? input.title : deriveTitle(input.body),
        body: input.body,
        status: 'inbox',
        pinned: input.pinned ?? false,
        tags: normalizeTags(input.tags ?? []),
        color: input.color,
        folder: input.folder?.trim() || undefined,
        attachments: input.attachments,
        history: [],
      });
    },

    /**
     * Autosave endpoint. Rapid successive calls each land as a complete row
     * (single-writer IndexedDB), bumping rev every time; whenever title/body
     * meaningfully change, the PREVIOUS state is snapshotted into the capped
     * inline history first. Metadata-only patches never pollute history.
     */
    async restoreNote(id) {
      const table = db.table<Note>('notes');
      await rwTransaction(db, ['notes'], async (): Promise<void> => {
        const row = await table.get(id);
        if (row?.deletedAt)
          await table.put(noteSchema.parse({ ...row, ...stampUpdate(row), deletedAt: null }));
      });
    },
    async updateNote(id: ID, patch: NotePatch, expectedRev?: number): Promise<Note> {
      return rwTransaction(db, ['notes'], async (): Promise<Note> => {
        const existing = await requireNote(id);
        if (expectedRev !== undefined && existing.rev !== expectedRev)
          throw new DomainError('VALIDATION', 'Stale note');
        const next = {
          title: patch.title !== undefined ? patch.title : existing.title,
          body: patch.body !== undefined ? patch.body : existing.body,
        };
        const history = contentChanged(existing, next)
          ? appendHistory(existing.history, { at: Date.now(), title: existing.title, body: existing.body })
          : existing.history;

        const merged: NotePatch = { ...patch };
        for (const k of ['taskIds', 'eventIds', 'projectIds'] as const)
          if (patch[k]) merged[k] = uniqueIds(patch[k]);
        if (patch.tags !== undefined) merged.tags = normalizeTags(patch.tags);
        if (patch.folder !== undefined) merged.folder = patch.folder.trim() || undefined;

        return notes.update(id, { ...merged, ...(history !== existing.history ? { history } : {}) });
      });
    },

    async setPinned(id, pinned): Promise<Note> {
      await requireNote(id);
      return notes.update(id, { pinned });
    },

    async archiveNote(id): Promise<Note> {
      await requireNote(id);
      return notes.update(id, { archivedAt: Date.now() });
    },

    async unarchiveNote(id): Promise<Note> {
      const existing = await requireNote(id);
      if (existing.archivedAt === undefined) {
        throw new DomainError('VALIDATION', 'Note is not archived');
      }
      // Restoring clears the marker back to "absent" (undefined = active).
      return notes.update(id, { archivedAt: undefined });
    },

    async deleteNote(id): Promise<void> {
      await requireNote(id);
      await notes.softDelete(id);
    },

    async addTag(id, tag): Promise<Note> {
      const existing = await requireNote(id);
      return notes.update(id, { tags: normalizeTags([...existing.tags, tag]) });
    },

    async removeTag(id, tag): Promise<Note> {
      const existing = await requireNote(id);
      const target = tag.trim().toLocaleLowerCase();
      return notes.update(id, { tags: existing.tags.filter((t) => t.toLocaleLowerCase() !== target) });
    },

    async setTaskLinks(id, taskIds): Promise<Note> {
      await requireNote(id);
      return notes.update(id, { taskIds: uniqueIds(taskIds) });
    },

    async setEventLinks(id, eventIds): Promise<Note> {
      await requireNote(id);
      return notes.update(id, { eventIds: uniqueIds(eventIds) });
    },

    // ── Read models ──

    async searchNotes(query, options): Promise<Note[]> {
      let pool = await sortedLive();
      if (options?.tag) {
        const tag = options.tag.toLocaleLowerCase();
        pool = pool.filter((n) => n.tags.some((t) => t.toLocaleLowerCase() === tag));
      }
      if (options?.status) {
        pool = pool.filter((n) => n.status === options.status);
      }
      return searchNotes(pool, query, options);
    },

    async listNotes(options): Promise<Note[]> {
      return this.searchNotes('', options);
    },

    async pinnedNotes(): Promise<Note[]> {
      return (await sortedLive()).filter((n) => n.pinned && n.archivedAt === undefined);
    },

    async historyOf(id): Promise<NoteHistoryEntry[]> {
      const existing = await requireNote(id);
      return existing.history ?? [];
    },

    async listFolders(): Promise<FolderSummary[]> {
      const counts = new Map<string, number>();
      for (const note of await sortedLive()) {
        if (note.archivedAt !== undefined || !note.folder) continue;
        counts.set(note.folder, (counts.get(note.folder) ?? 0) + 1);
      }
      return Array.from(counts.entries())
        .map(([folder, count]) => ({ folder, count }))
        .sort((a, b) => a.folder.localeCompare(b.folder));
    },
  };
}
