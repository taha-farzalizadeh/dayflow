import { describe, expect, it } from 'vitest';
import type { Note } from './schemas';
import {
  NOTE_HISTORY_LIMIT,
  appendHistory,
  contentChanged,
  deriveTitle,
  normalizeTags,
  parseChecklist,
  searchNotes,
  sortNotes,
  uniqueIds,
} from './note-rules';

/** Minimal note fixture — rules never touch the DB or validate schemas. */
function note(overrides: Partial<Note> & Pick<Note, 'title' | 'body'>): Note {
  return {
    id: `note-${Math.random().toString(36).slice(2)}`,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    deletedAt: null,
    rev: 1,
    dirty: 1,
    status: 'inbox',
    pinned: false,
    tags: [],
    ...overrides,
  };
}

describe('note-rules · quick-capture title', () => {
  it('uses the first non-blank line, stripping markdown headings', () => {
    expect(deriveTitle('\n\n## Groceries\n- milk\n')).toBe('Groceries');
    expect(deriveTitle('plain first line')).toBe('plain first line');
  });

  it('truncates long lines with an ellipsis', () => {
    const long = 'x'.repeat(120);
    const title = deriveTitle(long)!;
    expect(title.length).toBe(80);
    expect(title.endsWith('…')).toBe(true);
  });

  it('returns null for blank bodies', () => {
    expect(deriveTitle('   \n\t\n')).toBeNull();
  });
});

describe('note-rules · tags', () => {
  it('trims, drops blanks and dedupes case-insensitively (first casing wins)', () => {
    expect(normalizeTags([' Work ', 'work', 'HOME', '', '  home', 'urgent'])).toEqual([
      'Work', 'HOME', 'urgent',
    ]);
    expect(normalizeTags([])).toEqual([]);
  });
});

describe('note-rules · markdown checklists', () => {
  it('parses -/*/+" task lines with mixed case markers, ignoring everything else', () => {
    const body = [
      '# Trip',
      '- [ ] pack bags',
      '* [x] book hotel',
      '+ [X] buy tickets',
      '  - [ ] passport',
      '- not a checkbox item',
      'prose with [brackets] but no list',
    ].join('\n');
    const result = parseChecklist(body);
    expect(result.total).toBe(4);
    expect(result.done).toBe(2);
    expect(result.items.map((i) => i.text)).toEqual([
      'pack bags', 'book hotel', 'buy tickets', 'passport',
    ]);
    expect(result.percentage).toBe(50);
  });

  it('empty checklist reports zero progress', () => {
    expect(parseChecklist('just prose')).toEqual({ items: [], done: 0, total: 0, percentage: 0 });
  });
});

describe('note-rules · ordering & search', () => {
  const a = note({ title: 'Alpha', body: 'about apples', updatedAt: 300, tags: ['fruit'] });
  const b = note({ title: 'Beta plan', body: 'alpha mentions here too', updatedAt: 200 });
  const c = note({ title: 'Gamma', body: 'nothing relevant', updatedAt: 100 });

  it('pins first, then recency', () => {
    const pinnedC = { ...c, pinned: true };
    expect(sortNotes([a, b, c]).map((n) => n.title)).toEqual(['Alpha', 'Beta plan', 'Gamma']);
    expect(sortNotes([a, b, pinnedC])[0]!.title).toBe('Gamma');
  });

  it('AND-matches tokens across title, body and tags', () => {
    expect(searchNotes([a, b, c], 'alpha').map((n) => n.title))
      .toEqual(['Alpha', 'Beta plan']); // title hit ranks first
    expect(searchNotes([a, b, c], 'alpha fruit').map((n) => n.title)).toEqual(['Alpha']);
    expect(searchNotes([a, b, c], 'nonexistent')).toHaveLength(0);
  });

  it('excludes archived notes unless asked; honors folder, tag and limit filters', () => {
    const archived = note({ title: 'Archived alpha', body: 'alpha', archivedAt: 5 });
    const inFolder = note({ title: 'Folder note', body: 'alpha inside', folder: 'work' });
    const tagged = note({ title: 'Tagged', body: 'alpha tagged', tags: ['x'] });

    expect(searchNotes([archived], 'alpha')).toHaveLength(0);
    expect(searchNotes([archived], 'alpha', { includeArchived: true })).toHaveLength(1);
    expect(searchNotes([a, inFolder, tagged], 'alpha', { folder: 'work' }).map((n) => n.title))
      .toEqual(['Folder note']);
    expect(searchNotes([a, inFolder, tagged], 'alpha', { limit: 1 })).toHaveLength(1);
  });
});

describe('note-rules · history & links', () => {
  it('caps inline history, keeping the newest entries', () => {
    let history = undefined;
    for (let i = 0; i < NOTE_HISTORY_LIMIT + 5; i++) {
      history = appendHistory(history, { at: i, title: null, body: `v${i}` });
    }
    expect(history).toHaveLength(NOTE_HISTORY_LIMIT);
    expect(history![0]!.body).toBe('v5'); // oldest five dropped
    expect(history!.at(-1)!.body).toBe(`v${NOTE_HISTORY_LIMIT + 4}`);
  });

  it('contentChanged only fires on real title/body edits', () => {
    const base = { title: 'T', body: 'B' };
    expect(contentChanged(base, { title: 'T', body: 'B2' })).toBe(true);
    expect(contentChanged(base, { title: 'T2', body: 'B' })).toBe(true);
    expect(contentChanged(base, { title: 'T', body: 'B' })).toBe(false);
  });

  it('uniqueIds dedupes and caps', () => {
    expect(uniqueIds(['a', 'b', 'a', 'c'])).toEqual(['a', 'b', 'c']);
    const many = Array.from({ length: 150 }, (_, i) => `id-${i % 10}`);
    expect(uniqueIds(many)).toHaveLength(10);
  });
});