import type { Note, NoteHistoryEntry } from './schemas';

/**
 * Pure, framework-free rules for the NOTES module: quick-capture title
 * derivation, tag hygiene, Markdown checklist parsing, ranked search and
 * capped inline history. No Dexie, no async — unit-testable instantly.
 */

/** Hard cap on inline revisions per note (oldest entries are dropped). */
export const NOTE_HISTORY_LIMIT = 20;

/** Maximum derived-title length. */
const TITLE_MAX_LEN = 80;

/**
 * Derive a quick-note title from the body: first non-blank line, trimmed,
 * truncated. Headings keep their text without '#'. Returns null when the
 * body has no usable content (caller keeps an explicit title or null).
 */
export function deriveTitle(body: string): string | null {
  for (const rawLine of body.split('\n')) {
    const line = rawLine.replace(/^#{1,6}\s*/, '').trim();
    if (line.length > 0) {
      return line.length > TITLE_MAX_LEN ? `${line.slice(0, TITLE_MAX_LEN - 1)}…` : line;
    }
  }
  return null;
}

/** Trim, drop blanks, dedupe case-insensitively (first casing wins). */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (!tag) continue;
    const key = tag.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out;
}

export interface ChecklistItem {
  text: string;
  done: boolean;
}

export interface ChecklistProgress {
  items: ChecklistItem[];
  done: number;
  total: number;
  /** 0–100; 0 when the note has no checklist. */
  percentage: number;
}

const CHECKLIST_LINE = /^\s*[-*+]\s*\[( |x|X)\]\s*(.+?)\s*$/;

/**
 * Parse Markdown task-list lines ("- [ ] buy milk", "* [x] done") out of a
 * note body. Anything not matching is ignored — headings, prose and plain
 * bullets never count as checklist items.
 */
export function parseChecklist(body: string): ChecklistProgress {
  const items: ChecklistItem[] = [];
  for (const line of body.split('\n')) {
    const match = line.match(CHECKLIST_LINE);
    if (match) {
      items.push({ text: match[2]!, done: match[1]!.toLowerCase() === 'x' });
    }
  }
  const done = items.filter((i) => i.done).length;
  return {
    items,
    done,
    total: items.length,
    percentage: items.length > 0 ? Math.round((done / items.length) * 100) : 0,
  };
}

/** Pinned notes first, then most recently updated. */
export function sortNotes(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

export interface SearchOptions {
  /** Restrict to one folder (undefined folder matches notes without folders). */
  folder?: string;
  /** Keep archived notes in results (default: excluded). */
  includeArchived?: boolean;
  limit?: number;
}

/**
 * Tokenized AND-search across title, body and tags (case-insensitive).
 * Ranking: more tokens found in the TITLE first, then recency. An empty
 * query returns everything (still filtered/sorted).
 */
export function searchNotes(notes: readonly Note[], query: string, options: SearchOptions = {}): Note[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  const scored: Array<{ note: Note; titleHits: number }> = [];

  for (const note of notes) {
    if (!options.includeArchived && note.archivedAt !== undefined) continue;
    if (options.folder !== undefined && (note.folder ?? undefined) !== options.folder) continue;

    const title = (note.title ?? '').toLowerCase();
    const haystack = `${title}\n${note.body.toLowerCase()}\n${note.tags.join(' ').toLowerCase()}`;
    if (!tokens.every((t) => haystack.includes(t))) continue;
    const titleHits = tokens.filter((t) => title.includes(t)).length;
    scored.push({ note, titleHits });
  }

  scored.sort((a, b) => {
    if (a.titleHits !== b.titleHits) return b.titleHits - a.titleHits;
    if (a.note.pinned !== b.note.pinned) return a.note.pinned ? -1 : 1;
    return b.note.updatedAt - a.note.updatedAt;
  });

  const results = scored.map((s) => s.note);
  return options.limit !== undefined ? results.slice(0, options.limit) : results;
}

/** Append a snapshot entry, keeping at most the newest NOTE_HISTORY_LIMIT. */
export function appendHistory(history: readonly NoteHistoryEntry[] | undefined, entry: NoteHistoryEntry): NoteHistoryEntry[] {
  return [...(history ?? []), entry].slice(-NOTE_HISTORY_LIMIT);
}

/** True when an update would meaningfully change stored content (worth a snapshot). */
export function contentChanged(
  prev: Pick<Note, 'title' | 'body'>,
  next: Pick<Note, 'title' | 'body'>,
): boolean {
  return prev.title !== next.title || prev.body !== next.body;
}

/** Unique, order-preserving id list with a sanity cap (interop links). */
export function uniqueIds(ids: readonly string[], max = 100): string[] {
  return Array.from(new Set(ids)).slice(0, max);
}