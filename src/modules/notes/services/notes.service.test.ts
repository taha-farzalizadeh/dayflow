import { describe, expect, it } from 'vitest';
import { isDomainError } from '../../../core/domain/errors';
import { uuidv7 } from '../../../core/domain/ids';
import { freshDb } from '../../../test/factories';
import { createNotesService } from './notes.service';
import { parseChecklist } from '../domain/note-rules';

function svc() {
  const db = freshDb();
  return { db, notes: createNotesService(db) };
}

describe('NotesService · quick capture', () => {
  it('derives the title from the body and normalizes tags on capture', async () => {
    const { notes } = svc();
    const note = await notes.capture({
      body: '# Weekly plan\n- [ ] call mom\n',
      tags: [' Home ', 'home', '  '],
      folder: ' personal ',
      attachments: ['files/receipt.jpg'],
    });
    expect(note.title).toBe('Weekly plan');
    expect(note.status).toBe('inbox');
    expect(note.tags).toEqual(['Home']);
    expect(note.folder).toBe('personal');
    expect(note.attachments).toEqual(['files/receipt.jpg']);
    expect(note.history).toEqual([]);
  });

  it('rejects blank bodies', async () => {
    const { notes } = svc();
    await expect(notes.capture({ body: '   \n ' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));
  });

  it('checklists are parsed from captured markdown bodies', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: '- [x] done\n- [ ] todo\n' });
    expect(parseChecklist(note.body)).toMatchObject({ total: 2, done: 1, percentage: 50 });
  });
});

describe('NotesService · autosave & history', () => {
  it('every update lands atomically and bumps rev (autosave reliability)', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: 'draft v1' });
    // Rapid-fire keystroke-style saves:
    const after1 = await notes.updateNote(note.id, { body: 'draft v12' });
    const after2 = await notes.updateNote(note.id, { body: 'draft v123' });
    const after3 = await notes.updateNote(note.id, { body: 'draft v1234' });
    expect(after3.rev).toBe(after1.rev + 2);
    expect(after3.body).toBe('draft v1234');
    expect((await notes.notes.get(note.id))?.body).toBe('draft v1234');
  });

  it('content edits snapshot the PREVIOUS state; metadata edits do not', async () => {
    const { notes } = svc();
    const note = await notes.capture({ title: 'Old title', body: 'old body', tags: ['a'] });

    await notes.updateNote(note.id, { tags: ['a', 'b'] }); // metadata only
    expect(await notes.historyOf(note.id)).toHaveLength(0);

    await notes.updateNote(note.id, { body: 'new body' });
    let history = await notes.historyOf(note.id);
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ title: 'Old title', body: 'old body' });

    await notes.updateNote(note.id, { title: 'New title' });
    history = await notes.historyOf(note.id);
    expect(history).toHaveLength(2);
    expect(history[1]).toMatchObject({ title: 'Old title', body: 'new body' });
  });
});

describe('NotesService · pinning, folders, archive', () => {
  it('pin toggles drive pinnedNotes (archived pins excluded)', async () => {
    const { notes } = svc();
    const a = await notes.capture({ body: 'A' });
    const b = await notes.capture({ body: 'B' });
    await notes.setPinned(a.id, true);
    expect((await notes.pinnedNotes()).map((n) => n.id)).toEqual([a.id]);

    await notes.archiveNote(b.id);
    await notes.setPinned(b.id, true);
    // b stays hidden while archived — only a is pinned+visible.
    expect((await notes.pinnedNotes()).map((n) => n.id)).toEqual([a.id]);

    const restored = await notes.unarchiveNote(b.id);
    expect(restored.archivedAt).toBeUndefined();
    // Restored b returns to the pinned set (its pin survived archival).
    expect((await notes.pinnedNotes()).map((n) => n.id).sort()).toEqual([a.id, b.id].sort());
  });

  it('unarchiving an active note is a domain error', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: 'active' });
    await expect(notes.unarchiveNote(note.id))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'VALIDATION'));
  });

  it('folders group notes; listFolders counts and sorts them', async () => {
    const { notes } = svc();
    await notes.capture({ body: 'w1', folder: 'work' });
    await notes.capture({ body: 'w2', folder: ' work ' }); // trimmed to same folder
    await notes.capture({ body: 'p1', folder: 'personal' });
    await notes.capture({ body: 'loose' });

    expect(await notes.listFolders()).toEqual([
      { folder: 'personal', count: 1 },
      { folder: 'work', count: 2 },
    ]);

    // Moving a note between folders via patch; '' clears the folder.
    const [w] = await notes.listNotes({ folder: 'work' });
    await notes.updateNote(w!.id, { folder: 'personal' });
    expect(await notes.listNotes({ folder: 'work' })).toHaveLength(1);
    await notes.updateNote(w!.id, { folder: '' });
    expect((await notes.notes.get(w!.id))?.folder).toBeUndefined();
  });

  it('archived notes hide from listings but surface with includeArchived', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: 'hide me' });
    await notes.archiveNote(note.id);
    expect(await notes.listNotes()).toHaveLength(0);
    expect(await notes.searchNotes('hide', { includeArchived: true })).toHaveLength(1);
  });
});

describe('NotesService · tags, links, deletion, search', () => {
  it('add/remove tags case-insensitively without duplicates', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: 't', tags: ['Errand'] });
    const added = await notes.addTag(note.id, 'errand');
    expect(added.tags).toEqual(['Errand']);
    const removed = await notes.removeTag(note.id, 'ERRAND');
    expect(removed.tags).toEqual([]);
  });

  it('task/event links are optional FKs: set, dedupe, clear', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: 'linked' });
    const taskA = uuidv7();
    const taskB = uuidv7();
    const linked = await notes.setTaskLinks(note.id, [taskA, taskB, taskA]);
    expect(linked.taskIds).toEqual([taskA, taskB]);
    const events = await notes.setEventLinks(note.id, [uuidv7()]);
    expect(events.eventIds).toHaveLength(1);
    const cleared = await notes.setTaskLinks(note.id, []);
    expect(cleared.taskIds).toEqual([]);
  });

  it('delete tombstones the note', async () => {
    const { notes } = svc();
    const note = await notes.capture({ body: 'bye' });
    await notes.deleteNote(note.id);
    expect(await notes.notes.get(note.id)).toBeUndefined();
    await expect(notes.setPinned(note.id, true))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'NOT_FOUND'));
  });

  it('search ranks title hits above body-only hits and filters by tag/status', async () => {
    const { notes } = svc();
    const bodyHit = await notes.capture({ body: 'meeting notes about the launch', tags: ['work'] });
    const titled = await notes.capture({ title: 'Launch plan', body: 'details', tags: ['personal'] });

    const results = await notes.searchNotes('launch');
    expect(results[0]!.id).toBe(titled.id);
    expect(results[1]!.id).toBe(bodyHit.id);

    const workOnly = await notes.searchNotes('launch', { tag: 'WORK' });
    expect(workOnly.map((n) => n.id)).toEqual([bodyHit.id]);

    const filed = await notes.searchNotes('launch', { status: 'filed' });
    expect(filed).toHaveLength(0);
  });
});