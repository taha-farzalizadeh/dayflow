import { rwTransaction } from '../../../core/db/transaction';
import type { AppServices } from '../context';
import { deriveTitle, normalizeTags, type Note, type NotePatch } from '../../../modules/notes';
export type Folder = { name: string; icon: string; color: string };
export const foldersKey = 'notes.folders';
export type Draft = NotePatch & { body: string; title: string; tags: string[] };
export const draftOf = (n?: Note): Draft => ({
  body: n?.body ?? '',
  title: n?.title === deriveTitle(n?.body ?? '') ? '' : (n?.title ?? ''),
  tags: n?.tags ?? [],
  folder: n?.folder ?? '',
  favorite: n?.favorite ?? false,
  pinned: n?.pinned ?? false,
  taskIds: n?.taskIds ?? [],
  projectIds: n?.projectIds ?? [],
  eventIds: n?.eventIds ?? [],
});
export async function write(s: AppServices, d: Draft, base?: Note) {
  const patch = { ...d, title: d.title.trim() || deriveTitle(d.body), tags: normalizeTags(d.tags) };
  if (base) return s.notes.updateNote(base.id, patch, base.rev);
  return s.notes.notes.create({
    ...patch,
    status: 'inbox',
    folder: d.folder || undefined,
    pinned: !!d.pinned,
    history: [],
  });
}
export async function saveFolder(s: AppServices, previous: string, f: Folder) {
  const { db, notes } = s;
  await rwTransaction(db, ['notes', 'settings'], async () => {
    const settings = db.table('settings');
    const folders: Folder[] = (await settings.get(foldersKey))?.value ?? [];
    const all = await db.table<Note>('notes').toArray();
    const under = (x: string) => previous && (x === previous || x.startsWith(previous + '/'));
    const rename = (x: string) => (under(x) ? f.name + x.slice(previous.length) : x);
    if (
      !f.name ||
      f.name.split('/').some((x) => !x.trim()) ||
      (previous && f.name.startsWith(previous + '/')) ||
      (f.name !== previous &&
        [...folders, ...all.map((n) => ({ name: n.folder }))].some((x) => x.name === f.name))
    )
      throw Error();
    for (const n of all)
      if (n.folder && under(n.folder) && previous !== f.name) {
        if (n.deletedAt) await db.table('notes').update(n.id, { folder: rename(n.folder) });
        else await notes.updateNote(n.id, { folder: rename(n.folder) }, n.rev);
      }
    await settings.put({
      key: foldersKey,
      value: [...folders.filter((x) => x.name !== previous).map((x) => ({ ...x, name: rename(x.name) })), f],
    });
  });
}
