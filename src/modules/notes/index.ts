/** Public API of the notes module — the only door (dependency rule 1). */

export {
  noteSchema,
  noteHistoryEntrySchema,
  type Note,
  type NoteHistoryEntry,
} from './domain/schemas';

export {
  NOTE_HISTORY_LIMIT,
  deriveTitle,
  normalizeTags,
  parseChecklist,
  sortNotes,
  searchNotes,
  appendHistory,
  contentChanged,
  uniqueIds,
  type ChecklistItem,
  type ChecklistProgress,
  type SearchOptions,
} from './domain/note-rules';

export {
  createNotesService,
  type NotesService,
  type CaptureInput,
  type NotePatch,
  type NoteQueryOptions,
  type FolderSummary,
} from './services/notes.service';