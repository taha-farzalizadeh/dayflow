import { savedFeedback, failedFeedback } from '../Feedback';
import { uuidv7 } from '../../../core/domain/ids';
import {ask} from '../Confirm';
import { Button, Input, NativeSelect, Textarea } from '../Controls';
import {Loading} from '../Primitives';
import {GridIcon,ListIcon} from '../icons';
import {FilterSheet} from '../Picker';
import { rwTransaction } from '../../../core/db/transaction';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import { liveQuery } from 'dexie';
import { marked, type Token } from 'marked';
import { useApp } from '../context';
import { useLiveData } from '../hooks';
import { parseChecklist, searchNotes, deriveTitle, type Note } from '../../../modules/notes';
import { draftOf, write, saveFolder, foldersKey, type Folder, type Draft } from './store';
import './notes.css';
function useWords() {
  const { lang, fctx } = useApp();
  const l = (a: string, b: string) => (lang === 'fa' ? b : a);
  const date = (n: number) =>
    new Intl.DateTimeFormat(lang, {
      calendar: fctx.jalali ? 'persian' : 'gregory',
      numberingSystem: fctx.numerals,
      dateStyle: 'medium',
    }).format(n);
  return { l, date };
}
export function Notes({ id, open }: { id: string; open: (x: string) => void }) {
  const { services: s, t } = useApp(),
    { db } = s,
    { l, date } = useWords();
  const { data, error } = useLiveData(
    () =>
      liveQuery(async () => ({
        rows: await db.table<Note>('notes').orderBy('updatedAt').reverse().toArray(),
        folders: ((await db.table('settings').get(foldersKey))?.value ?? []) as Folder[],
        drafts: id ? [] : await db.table('settings').where('key').startsWith('writing:').toArray(),
      })),
    [db,!!id],
  );
  const [limit,more]=useState(60);
  const [view, V] = useState(0),
    [q, Q] = useState(''),
    [grid, G] = useState(false),
    [alpha, A] = useState(false),
    [folder, F] = useState(''),
    [tag, T] = useState(''),
    [sel, S] = useState<string[]>([]),
    [bad, B] = useState(false),
    [template, P] = useState('');
  const flush = useRef(async () => true);
  if (!data) return <Loading failed={!!error} label={t(error ? 'common.error' : 'common.loading')}/>;
  const { rows, folders } = data;
  const names = [
    ...new Set([...folders.map((x) => x.name), ...rows.flatMap((x) => (x.folder ? [x.folder] : []))]),
  ];
  const tags = [...new Set(rows.flatMap((n) => n.tags))];
  const tabs = [
    l('All notes', 'همه یادداشت‌ها'),
    l('Recent', 'اخیر'),
    t('notes.pinned'),
    l('Favorites', 'محبوب‌ها'),
    l('Archived', 'بایگانی'),
    l('Recently deleted', 'حذف‌شده‌ها'),
  ];
  const title = (n: Note) => n.title || deriveTitle(n.body) || l('Untitled', 'بدون عنوان');
  let list = searchNotes(
    rows.filter(
      (n) =>
        (view === 5 ? !!n.deletedAt : !n.deletedAt && !!n.archivedAt === (view === 4)) &&
        (view !== 2 || n.pinned) &&
        (view !== 3 || n.favorite) &&
        (!folder || n.folder === folder || n.folder?.startsWith(folder + '/')) &&
        (!tag || n.tags.includes(tag)),
    ),
    q,
    { includeArchived: true },
  ).sort((a, b) => b.updatedAt - a.updatedAt);
  if (view === 1) list = list.slice(0, 20);
  if (alpha) list.sort((a, b) => title(a).localeCompare(title(b)));
  async function go(next: string, body = '') {
    if (await flush.current()) {
      P(body);
      open(next);
      S([]);
    }
  }
  async function act(fn: () => Promise<unknown>) {
    try {
      B(false);
      if (!(await flush.current())) return;
      await fn();
      savedFeedback();
      open('');
      S([]);
    } catch {
      failedFeedback();
      B(true);
    }
  }
  const templates = [
    l('Daily journal|Today|Gratitude', 'روزنوشت|امروز|قدردانی'),
    l('Meeting notes|Decisions|Next steps', 'جلسه|تصمیم‌ها|اقدامات بعدی'),
    l('Study notes|Concepts|Questions', 'مطالعه|مفاهیم|پرسش‌ها'),
    l('Project ideas|Problem|Solution', 'ایده پروژه|مسئله|راه‌حل'),
    l('Weekly review|Wins|Next week', 'مرور هفته|دستاوردها|هفته آینده'),
    l('Brain dump|Thoughts|Later', 'تخلیه ذهن|افکار|بعداً'),
  ];
  const options = names.map((x) => (
    <option key={x} value={x}>
      {folders.find((f) => f.name === x)?.icon} {x}
    </option>
  ));
  const selected = list.filter((n) => sel.includes(n.id));
  const bulk = (fn: (n: Note) => Promise<unknown>) =>
    act(() =>
      rwTransaction(db, ['notes'], async () => {
        for (const n of selected) await fn(n);
      }),
    );
  return (
    <div className={'ink ' + (id ? 'writing' : '')}>
      <section className="library">
        <header>
          <h1>{t('search.notes')}</h1>
          <Button className="btn btn-primary" onClick={() => go(uuidv7())}>
            ＋ {l('New note', 'یادداشت جدید')}
          </Button>
        </header>
        <Input
          type="search"
          placeholder={l('Search notes and tags', 'جستجو در متن و برچسب‌ها')}
          value={q}
          onChange={(e) => Q(e.target.value)}
        />
        <header>
          <NativeSelect
            value={view}
            onChange={(e) => {
              V(+e.target.value);
              S([]);
            }}
          >
            {tabs.map((x, i) => (
              <option key={x} value={i}>
                {x}
              </option>
            ))}
          </NativeSelect>
          <Button onClick={() => A(!alpha)}>{alpha ? l('Title', 'عنوان') : l('Modified', 'ویرایش')}</Button>
          <Button onClick={() => G(!grid)}>{grid ? <ListIcon/> : <GridIcon/>}</Button>
        </header>
        <FilterSheet title={[l('Folders & tags','پوشه‌ها و برچسب‌ها'),folder,tag].filter(Boolean).join(' · ')}>
<header>
          <NativeSelect value={folder} onChange={(e) => F(e.target.value)}>
            <option value="">{l('Folders', 'پوشه‌ها')}</option>
            {options}
          </NativeSelect>
          <NativeSelect value={tag} onChange={(e) => T(e.target.value)}>
            <option value="">{l('Tags', 'برچسب‌ها')}</option>
            {tags.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </NativeSelect>
        </header>

</FilterSheet>
        <details>
          <summary>{l('Manage folders', 'مدیریت پوشه‌ها')}</summary>
          <form
            key={folder}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const name = String(f.get('name')).trim();
              void act(async () => {
                await saveFolder(s, folder, {
                  name,
                  icon: String(f.get('icon')),
                  color: String(f.get('color')),
                });
                F(name);
              });
            }}
          >
            <Input
              name="name"
              required
              defaultValue={folder}
              placeholder={l('Folder / subfolder', 'پوشه / زیرپوشه')}
            />
            <Input name="icon" defaultValue={folders.find((x) => x.name === folder)?.icon ?? '◇'} />
            <Input
              name="color"
              type="color"
              defaultValue={folders.find((x) => x.name === folder)?.color ?? '#aca4ff'}
            />
            <Button>{folder ? l('Rename & save', 'ویرایش پوشه') : l('Create folder', 'ساخت پوشه')}</Button>
          </form>
        </details>
        <details>
          <summary>{l('Templates', 'الگوها')}</summary>
          {templates.map((x) => {
            const [a, b, c] = x.split('|');
            return (
              <Button
                key={x}
                onClick={() =>
                  go(
                    uuidv7(),
                    '# ' + a + ' · ' + date(Date.now()) + '\n\n## ' + b + '\n\n## ' + c + '\n- [ ] ',
                  )
                }
              >
                {a}
              </Button>
            );
          })}
        </details>
        {!id &&
          data.drafts.map((d) => (
            <Button
              key={d.key}
              onClick={() =>
                act(() =>
                  rwTransaction(db, ['notes', 'settings'], async () => {
                    await write(s, d.value);
                    await db.table('settings').delete(d.key);
                  }),
                )
              }
            >
              {l('Recover draft', 'بازیابی پیش‌نویس')} · {deriveTitle(d.value.body)}
            </Button>
          ))}
        {bad && <p role="alert">{t('common.error')}</p>}
        {!!selected.length && (
          <header>
            <Button onClick={() => S([])}>× {selected.length}</Button>
            {view === 5 ? (
              <Button onClick={() => bulk((n) => s.notes.restoreNote(n.id))}>
                {l('Restore', 'بازیابی')}
              </Button>
            ) : (
              <>
                <Button
                  onClick={() =>
                    bulk((n) => (n.archivedAt ? s.notes.unarchiveNote(n.id) : s.notes.archiveNote(n.id)))
                  }
                >
                  {view === 4 ? l('Restore', 'بازیابی') : l('Archive', 'بایگانی')}
                </Button>
                <Button
                  onClick={async () => {
                    if (await ask(l('Move selection to trash?', 'به حذف‌شده‌ها منتقل شود؟')))
                      bulk((n) => s.notes.deleteNote(n.id));
                  }}
                >
                  {l('Delete', 'حذف')}
                </Button>
                <NativeSelect
                  value="-"
                  onChange={(e) => {
                    const folder = e.target.value;
                    bulk((n) => s.notes.updateNote(n.id, { folder }));
                  }}
                >
                  <option disabled value="-">
                    {l('Move', 'انتقال')}
                  </option>
                  <option value="">{l('No folder', 'بدون پوشه')}</option>
                  {options}
                </NativeSelect>
              </>
            )}
          </header>
        )}
        <div className={grid ? 'tiles' : ''}>
          {list.slice(0,limit).map((n) => {
            const p = parseChecklist(n.body),
              f = folders.find((x) => x.name === n.folder);
            return (
              <article key={n.id} className={id === n.id ? 'current' : ''}>
                <Input
                  type="checkbox"
                  checked={sel.includes(n.id)}
                  onChange={() => S(sel.includes(n.id) ? sel.filter((x) => x !== n.id) : [...sel, n.id])}
                />
                <Button onClick={() => (n.deletedAt ? act(() => s.notes.restoreNote(n.id)) : go(n.id))}>
                  <strong dir="auto">
                    {n.pinned ? '◆ ' : ''}
                    {n.favorite ? '★ ' : ''}
                    {title(n)}
                  </strong>
                  <p dir="auto">{n.body.replace(/^#+ /, '').replace(title(n), '').slice(0, 130)}</p>
                  <small>
                    {n.deletedAt ? l('Restore', 'بازیابی') : date(n.updatedAt)}{' '}
                    <span style={{ color: f?.color }}>
                      {f?.icon} {n.folder}
                    </span>{' '}
                    {n.tags.map((x) => '#' + x).join(' ')} {p.total ? '✓ ' + p.done + '/' + p.total : ''}
                  </small>
                </Button>
              </article>
            );
          })}
        </div>
        {list.length>limit&&<Button onClick={()=>more(limit+60)}>{l('Show more','نمایش بیشتر')}</Button>}
        {!list.length && (
          <p>
            {l(
              'No notes here. Start a note or choose a template.',
              'یادداشتی نیست. یادداشت بسازید یا الگویی انتخاب کنید.',
            )}
          </p>
        )}
      </section>
      {id ? (
        <Editor
          key={id}
          n={rows.find((n) => n.id === id)}
          initial={template}
          folder={folder}
          options={options}
          flush={flush}
          close={() => go('')}
        />
      ) : (
        <div className="paper idle">
          <span>✎</span>
          {l('Select a note to read', 'برای خواندن یک یادداشت انتخاب کنید')}
        </div>
      )}
    </div>
  );
}
function Editor({
  n,
  initial,
  folder,
  options,
  flush,
  close,
}: {
  n?: Note;
  initial: string;
  folder: string;
  options: ReactNode;
  flush: { current: () => Promise<boolean> };
  close: () => void;
}) {
  const { services: s, t } = useApp(),
    { db } = s,
    { l, date } = useWords();
  const [d, D] = useState<Draft>(() => (n ? draftOf(n) : { ...draftOf(), body: initial, folder })),
    [focus, H] = useState(false),
    [preview, R] = useState(!!n),
    [more, M] = useState(false),
    [status, Z] = useState(0);
  const base = useRef(n),
    latest = useRef(d),
    timer = useRef<number>(0),
    dirty = useRef(false),
    queue = useRef(Promise.resolve(true)),
    area = useRef<HTMLTextAreaElement>(null),
    [key] = useState(() => 'writing:' + uuidv7());
  const undo = useRef<string[]>([]),
    redo = useRef<string[]>([]);
  const { data } = useLiveData(
    () =>
      liveQuery(async () =>
        Promise.all(
          ['tasks', 'projects', 'events'].map(async (name) =>
            more
              ? db
                  .table<{ id: string; title?: string; name?: string; deletedAt: number | null }>(name)
                  .filter((x) => !x.deletedAt)
                  .toArray()
              : [],
          ),
        ),
      ),
    [db, more],
  );
  const announced = useRef(false);
  function save() {
    clearTimeout(timer.current);
    return (queue.current = queue.current.then(async () => {
      if (!dirty.current) return true;
      const snapshot = latest.current, previous = base.current;
      try {
        await rwTransaction(db, ['notes', 'settings'], async () => {
          const saved = await write(s, snapshot, base.current);
          if (latest.current === snapshot) await db.table('settings').delete(key);
          return saved;
        }).then((row) => {
          base.current = row;
        });
        if (latest.current === snapshot) {
          if (!announced.current || snapshot.pinned !== previous?.pinned || snapshot.favorite !== previous?.favorite || snapshot.folder !== previous?.folder) savedFeedback();
          announced.current = true;
          dirty.current = false;
          Z(0);
        }
        return true;
      } catch {
        announced.current = false;
        failedFeedback();
        Z(2);
        return false;
      }
    }));
  }
  function change(p: Partial<Draft>, record = true) {
    if (record && p.body !== undefined) {
      undo.current.push(latest.current.body);
      if (undo.current.length > 80) undo.current.shift();
      redo.current = [];
    }
    latest.current = { ...latest.current, ...p };
    D(latest.current);
    dirty.current = true;
    Z(1);
    void db
      .table('settings')
      .put({ key, value: latest.current })
      .catch(() => Z(2));
    clearTimeout(timer.current);
    timer.current = window.setTimeout(save, 350);
  }
  useEffect(() => {
    flush.current = save;
    if (initial && !n && !dirty.current) change({});
    const leave = () => {
      void save();
    };
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', leave);
      leave();
      flush.current = async () => true;
    };
  }, []);
  function history(back: boolean) {
    const v = (back ? undo : redo).current.pop();
    if (v !== undefined) {
      (back ? redo : undo).current.push(d.body);
      change({ body: v }, false);
    }
  }
  function insert(a: string, b = '') {
    const el = area.current!;
    const i = el.selectionStart,
      j = el.selectionEnd;
    change({ body: d.body.slice(0, i) + a + d.body.slice(i, j) + b + d.body.slice(j) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(i + a.length, j + a.length);
    });
  }
  async function action(k: string) {
    if (!(await save())) return;
    try {
      const x = base.current;
      if (k === 'copy') await write(s, d);
      else if (x) {
        if (k === 'delete') {
          if (!await ask(l('Delete this note?', 'یادداشت حذف شود؟'))) return;
          await s.notes.deleteNote(x.id);
        } else if (x.archivedAt) await s.notes.unarchiveNote(x.id);
        else await s.notes.archiveNote(x.id);
      }
      savedFeedback();
      await close();
    } catch {
      failedFeedback();
      Z(2);
    }
  }
  const titleHint = deriveTitle(d.body) || l('Title', 'عنوان');
  const firstLetter = titleHint.match(/\p{L}/u)?.[0] ?? '';
  const hintDir = /\p{Script=Arabic}/u.test(firstLetter) ? 'rtl' : 'ltr';
  return (
    <section className={'paper ' + (focus ? 'focus' : '')}>
      <header>
        <Button onClick={close}>← {t('search.notes')}</Button>
        <small>
          {status === 1
            ? l('Saving…', 'ذخیره…')
            : status === 2
              ? l('Not saved', 'ذخیره نشد')
              : l('Saved', 'ذخیره شد')}
        </small>
        <Button onClick={() => R(!preview)}>
          {preview ? l('Edit', 'ویرایش') : l('Preview', 'پیش‌نمایش')}
        </Button>
        <Button onClick={() => H(!focus)}>{focus ? '↙' : '⛶'}</Button>
        <Button onClick={() => M(!more)}>•••</Button>
      </header>
      {status === 2 && (
        <div role="alert">
          {l('Save failed or note changed elsewhere.', 'ذخیره ناموفق بود یا یادداشت تغییر کرده است.')}
          <Button onClick={save}>{t('common.retry')}</Button>
          <Button
            onClick={() => {
              base.current = undefined;
              void save();
            }}
          >
            {l('Save a copy', 'ذخیره نسخه جدید')}
          </Button>
        </div>
      )}
      {more && (
        <div className="organize">
          <Button aria-pressed={d.pinned} onClick={() => change({ pinned: !d.pinned })}>
            ◆ {l('Pin', 'سنجاق')}
          </Button>
          <Button aria-pressed={d.favorite} onClick={() => change({ favorite: !d.favorite })}>
            ★ {l('Favorite', 'محبوب')}
          </Button>
          <Button onClick={() => action('copy')}>{l('Duplicate', 'تکثیر')}</Button>
          {base.current && (
            <>
              <Button onClick={() => action('archive')}>
                {n?.archivedAt ? l('Restore', 'بازیابی') : l('Archive', 'بایگانی')}
              </Button>
              <Button onClick={() => action('delete')}>{l('Delete', 'حذف')}</Button>
            </>
          )}
          <NativeSelect value={d.folder} onChange={(e) => change({ folder: e.target.value })}>
            <option value="">{l('No folder', 'بدون پوشه')}</option>
            {options}
          </NativeSelect>
          <Input
            placeholder={l('Tags, separated by commas', 'برچسب‌ها با ویرگول')}
            defaultValue={d.tags.join(', ')}
            onChange={(e) => change({ tags: e.target.value.split(/[,،]/) })}
          />
          {(['taskIds', 'projectIds', 'eventIds'] as const).map((k, i) => (
            <details key={k}>
              <summary>
                {[t('nav.tasks'), l('Projects', 'پروژه‌ها'), l('Events', 'رویدادها')][i]} · {d[k]?.length}
              </summary>
              {data?.[i]?.map((x) => (
                <label key={x.id}>
                  <Input
                    type="checkbox"
                    checked={d[k]?.includes(x.id) ?? false}
                    onChange={(e) =>
                      change({
                        [k]: e.target.checked ? [...(d[k] ?? []), x.id] : d[k]?.filter((a) => a !== x.id),
                      })
                    }
                  />
                  {x.name || x.title}
                </label>
              ))}
              {!data?.[i]?.length && t('common.empty')}
            </details>
          ))}
          {base.current?.history?.map((h, i) => (
            <Button key={i} onClick={() => change({ body: h.body, title: h.title ?? '' })}>
              {l('Restore version', 'بازگردانی نسخه')} · {date(h.at)} · {h.body.slice(0, 24)}
            </Button>
          ))}
        </div>
      )}
      {preview ? (
        d.title && <h1 dir="auto">{d.title}</h1>
      ) : (
        <Input
          className="heading"
          dir={d.title ? 'auto' : hintDir}
          placeholder={titleHint}
          value={d.title}
          onChange={(e) => change({ title: e.target.value })}
        />
      )}
      {preview ? (
        <div className="reading" dir="auto">
          {render(marked.lexer(d.body, { gfm: true, breaks: true }), (index) => {
            let count = 0;
            change({
              body: d.body.replace(/^(\s*[-*+] \[)([ xX])\]/gm, (m, a, b) =>
                count++ === index ? a + (b === ' ' ? 'x' : ' ') + ']' : m,
              ),
            });
          })}
        </div>
      ) : (
        <>
          <div className="tools">
            <Button onClick={() => history(true)} disabled={!undo.current.length}>
              ↶
            </Button>
            <Button onClick={() => history(false)} disabled={!redo.current.length}>
              ↷
            </Button>
            {[
              ['H', '# '],
              ['B', '**', '**'],
              ['I', '*', '*'],
              ['S', '~~', '~~'],
              ['•', '- '],
              ['1.', '1. '],
              ['☑', '- [ ] '],
              ['❞', '> '],
              ['‹›', '`', '`'],
              ['{ }', '```\n', '\n```'],
              ['↗', '[', '](https://)'],
            ].map(([label, a, b]) => (
              <Button key={label} onClick={() => insert(a!, b)}>
                {label}
              </Button>
            ))}
          </div>
          <Textarea
            ref={area}
            autoFocus
            dir={d.body ? 'auto' : undefined}
            value={d.body}
            placeholder={l('Start writing…', 'شروع به نوشتن کنید…')}
            onChange={(e) => change({ body: e.target.value })}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                history(!e.shiftKey);
              }
            }}
          />
        </>
      )}
    </section>
  );
}
function render(tokens: Token[], toggle: (i: number) => void) {
  let index = 0;
  function walk(items: Token[]): ReactNode {
    return items.map((x, i) => {
      const children = 'tokens' in x && x.tokens ? walk(x.tokens) : 'text' in x ? x.text : x.raw;
      switch (x.type) {
        case 'heading':
          return <h2 dir="auto" key={i}>{children}</h2>;
        case 'strong':
          return <strong key={i}>{children}</strong>;
        case 'em':
          return <em key={i}>{children}</em>;
        case 'del':
          return <del key={i}>{children}</del>;
        case 'paragraph':
          return <p dir="auto" key={i}>{children}</p>;
        case 'code':
          return <pre key={i}>{x.text}</pre>;
        case 'codespan':
          return <code key={i}>{x.text}</code>;
        case 'blockquote':
          return <blockquote key={i}>{children}</blockquote>;
        case 'link':
          return /^https?:\/\//i.test(x.href) ? (
            <a key={i} href={x.href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ) : (
            children
          );
        case 'list': {
          const List = x.ordered ? 'ol' : 'ul';
          return <List dir="auto" key={i}>{walk(x.items)}</List>;
        }
        case 'list_item':
          return <li dir="auto" key={i}>{children}</li>;
        case 'checkbox': {
          const n = index++;
          return <Input key={i} type="checkbox" checked={x.checked} onChange={() => toggle(n)} />;
        }
        case 'br':
          return <br key={i} />;
        default:
          return children ?? x.raw;
      }
    });
  }
  return walk(tokens);
}
