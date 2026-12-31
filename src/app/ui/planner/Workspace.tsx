import { NavigationArrow } from '../icons';
import {IconCheckCircle} from '../icons';
import {ask} from '../Confirm';
import { Button, Input, NativeSelect } from '../Controls';
import {Loading} from '../Primitives';
import {FilterSheet} from '../Picker';
import { useState, useMemo, useEffect, useDeferredValue } from 'react';
import { useApp } from '../context';
import {
  addDays,
  calculateCompletionRate,
  isTaskOverdue,
  type Task,
  type Project,
} from '../../../modules/planning';
import { Capture, ProjectForm, type Context } from './Editor';
import { useWorkspace, useDates, Sheet, priority, priorityOptions, due, keyOf, type Data } from './common';
import { useText, priorities, type Word } from './words';
import { readDate } from '../finance/transactions/model';
import { month } from '../finance/periods';
const views = [
  'inbox',
  'today',
  'upcoming',
  'overdue',
  'all',
  'done',
  'someday',
  'important',
  'recurring',
  'archive',
  'day',
  'week',
  'projects',
  'insights',
] as const;
type View = (typeof views)[number];
const primaryViews: readonly View[] = ['inbox', 'today', 'upcoming'];
const filters = {
  search: '',
  status: '',
  priority: '',
  project: '',
  tags: '',
  from: '',
  to: '',
  finished: '',
  overdue: '',
  recurring: '',
};
type Edit = { kind: 'task'; context: Context } | { kind: 'project'; project?: Project };
export function Workspace({ initial }: { initial?: string }) {
  const { data, error } = useWorkspace(),
    l = useText();
  return data ? <Page data={data} initial={initial} /> : <Loading failed={!!error} label={l(error ? 'error' : 'load')}/>;
}
function Page({ data, initial }: { data: Data; initial?: string }) {
  const {
      services: { planning: api },
    } = useApp(),
    { l, today, j, date, day, relative, first, start, num } = useDates(data);
  const [menu, setMenu] = useState(false);
  const [view, select] = useState<View>('inbox'),
    [pid, projectId] = useState(''),
    [anchor, go] = useState(today),
    [edit, open] = useState<Edit | undefined>(() =>
      initial ? { kind: 'task', context: { task: data.tasks.find((x) => x.id === initial) } } : undefined,
    );
  const [f, set] = useState(filters),
    q = useDeferredValue(f),
    [sort, order] = useState('manual'),
    [group, groupBy] = useState(''),
    [limit, more] = useState(60);
  const [msg, notify] = useState(''),
    [undo, remember] = useState<(() => Promise<unknown>) | undefined>();
  const mode = data.prefs.mode ?? 'list';
  const projects = useMemo(
      () => [...data.projects].sort((a, b) => a.sortOrder - b.sortOrder),
      [data.projects],
    ),
    project = projects.find((x) => x.id === pid);
  const tasks = useMemo(() => data.tasks.filter((t) => !t.skipped), [data.tasks]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const children = useMemo(() => {
    const m = new Map<string, Task[]>();
    for (const t of tasks)
      if (t.parentId && !t.archived) {
        const a = m.get(t.parentId) ?? [];
        a.push(t);
        m.set(t.parentId, a);
      }
    return m;
  }, [tasks]);
  const active = useMemo(() => tasks.filter((t) => !t.archived), [tasks]);
  const tops = useMemo(() => active.filter((t) => !t.parentId), [active]);
  const scheduled = (t: Task, d: string) => t.planDate === d || t.dueDate === d;
  const late = (t: Task) => isTaskOverdue(t, today);
  const completed = (t: Task) => (t.completedAt ? keyOf(t.completedAt) : '');
  const important = (t: Task) => t.important ?? t.priority >= 2;
  const urgent = (t: Task) => t.urgent ?? t.priority === 3;
  const matrix = (t: Task) =>
    important(t) ? (urgent(t) ? 'both' : 'later') : urgent(t) ? 'delegate' : 'neither';
  const week = start(anchor),
    end = addDays(week, 6),
    daily = view === 'day' || view === 'today',
    weekly = view === 'week',
    chosen = view === 'today' ? today : anchor;
  const plan = daily || weekly;
  const context: Context = { project: pid || undefined, date: daily || weekly ? chosen : undefined };
  const editor = (task: Task) => open({ kind: 'task', context: { task } });
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        edit ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof HTMLElement && e.target.matches('input,textarea,select')) ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey
      )
        return;
      if (e.key === 'q' || e.key === '/') {
        e.preventDefault();
        document
          .querySelector<HTMLInputElement>(
            e.key === 'q' ? '.workspace .capture-head input' : '.workspace input[type=search]',
          )
          ?.focus();
      }
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [edit]);
  useEffect(() => {
    if (msg) {
      const id = setTimeout(() => notify(''), 5000);
      return () => clearTimeout(id);
    }
  }, [msg]);
  async function run(p: Promise<unknown>, reverse?: () => Promise<unknown>) {
    try {
      await p;
      remember(() => reverse);
      notify(l('saved'));
    } catch {
      notify(l('error'));
    }
  }
  function patch(t: Task, changes: Parameters<typeof api.updateTask>[1]) {
    const before = Object.fromEntries(Object.keys(changes).map((k) => [k, t[k as keyof Task]]));
    return run(api.updateTask(t.id, changes), () => api.updateTask(t.id, before));
  }
  function toggle(t: Task) {
    if (t.paused && t.recurrence) {
      editor(t);
      return;
    }
    const done = t.status === 'done';
    return run(done ? api.uncompleteTask(t.id) : api.completeTask(t.id), () =>
      done ? api.completeTask(t.id) : api.uncompleteTask(t.id),
    );
  }
  function move(t: Task, d: string) {
    return patch(t, { dueDate: d, planDate: null, top: false, dismissed: [] });
  }
  function nav(v: View, id = '') {
    setMenu(false);
    select(v);
    projectId(id);
    go(today);
    set(filters);
    more(60);
    groupBy('');
    order('manual');
  }
  const pref = (patch: Data['prefs']) => run(api.preferences({ ...data.prefs, ...patch }));
  const match = (t: Task) => {
    switch (view) {
      case 'archive':
        return !!t.archived;
      case 'inbox':
        return (mode === 'board' || t.status === 'open') && !t.projectId && !t.parentId;
      case 'projects':
        return t.projectId === pid;
      case 'today':
      case 'day':
        return (
          scheduled(t, chosen) ||
          late(t) ||
          (!due(t) && t.status === 'open' && view === 'day') ||
          (view === 'today' &&
            (completed(t) === today || (!!t.start && t.start <= today && t.status === 'open')))
        );
      case 'week':
        return due(t) ? due(t) >= week && due(t) <= end : t.status === 'open';
      case 'upcoming':
        return due(t) > today && t.status === 'open';
      case 'overdue':
        return late(t);
      case 'done':
        return t.status === 'done';
      case 'someday':
        return !due(t) && t.status === 'open';
      case 'important':
        return important(t) && t.status === 'open';
      case 'recurring':
        return !!t.recurrence;
      default:
        return true;
    }
  };
  const count = Object.values(f).filter(Boolean).length;
  const result = useMemo(() => {
    let from = '',
      to = '',
      finish = '';
    try {
      from = readDate(q.from, j);
      to = readDate(q.to, j);
      finish = readDate(q.finished, j);
    } catch {
      return [];
    }
    const search = q.search.trim().toLowerCase();
    const tags = q.tags
      .split(/[,،]/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const rows = (view === 'archive' ? tasks : active).filter((t) => {
      if (
        !match(t) ||
        (q.status && t.status !== q.status) ||
        (q.priority && priority(t) !== +q.priority) ||
        (q.project && q.project !== t.projectId) ||
        (from && (!t.dueDate || t.dueDate < from)) ||
        (to && (!t.dueDate || t.dueDate > to)) ||
        (finish && completed(t) !== finish) ||
        (q.overdue && !late(t)) ||
        (q.recurring && !t.recurrence)
      )
        return false;
      if (tags.some((s) => !t.tags.some((z) => z.toLowerCase() === s))) return false;
      return (
        !search ||
        [t.title, t.notes, projects.find((p) => p.id === t.projectId)?.name, ...t.tags]
          .join(' ')
          .toLowerCase()
          .includes(search)
      );
    });
    return rows.sort((a, b) =>
      sort === 'priority'
        ? priority(b) - priority(a)
        : sort === 'created'
          ? b.createdAt - a.createdAt
          : sort === 'modified'
            ? b.updatedAt - a.updatedAt
            : sort === 'title'
              ? a.title.localeCompare(b.title)
              : sort === 'due' || view === 'upcoming'
                ? (a.dueDate ?? 'z').localeCompare(b.dueDate ?? 'z')
                : (a.rank ?? a.sortOrder) - (b.rank ?? b.sortOrder) || a.createdAt - b.createdAt,
    );
  }, [mode, tasks, q, projects, view, pid, anchor, today, j, first, sort]);
  const planned = result.filter((t) => (weekly ? !!due(t) : daily ? scheduled(t, chosen) : true));
  const workload = (ts: Task[]) => num(ts.reduce((n, t) => n + (t.estimate ?? 0), 0)) + ' ' + l('min');
  function stats(list: Task[]) {
    const { total, completed, percentage } = calculateCompletionRate(list);
    return (
      <div className="task-stats">
        <div className="cluster">
          <strong>{num(percentage)}%</strong>
          <span>
            {l('total')} {num(total)}
          </span>
          <span>
            {l('done')} {num(completed)}
          </span>
          <span>
            {l('remaining')} {num(total - completed)}
          </span>
          <span>
            {l('overdue')} {num((daily ? result : list).filter(late).length)}
          </span>
          <span>{workload(list)}</span>
        </div>
        <progress aria-label={l('done')} value={percentage} max={100} />
      </div>
    );
  }
  function status(t: Task, value: string) {
    if (value === 'open' || value === 'done') {
      if (t.status !== value) void toggle(t);
    } else if (['both', 'later', 'delegate', 'neither'].includes(value))
      void patch(t, {
        urgent: value === 'both' || value === 'delegate',
        important: value === 'both' || value === 'later',
      });
    else if (value) void move(t, value);
  }
  function row(t: Task, list: Task[], index: number) {
    const kids = children.get(t.id) ?? [],
      p = projects.find((x) => x.id === t.projectId),
      n = priority(t);
    const board = mode === 'board' && !plan,
      matrixView = mode === 'matrix' && !plan;
    const options = board
      ? (['open', 'done'] as const)
      : matrixView
        ? (['both', 'later', 'delegate', 'neither'] as const)
        : [];
    return (
      <div
        className={'task-row ' + (t.status === 'done' ? 'finished' : '')}
        key={t.id}
        draggable={board || weekly || matrixView}
        onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)}
      >
        <Button
          className={'tick p' + n}
          aria-label={l(t.status === 'open' ? 'complete' : 'reopen') + ' ' + t.title}
          onClick={() => toggle(t)}
        >
          {t.status === 'done' ? '✓' : '○'}
        </Button>
        <Button className="task-title" onClick={() => editor(t)}>
          <strong>{t.title}</strong>
          <small>
            {[
              n ? l(priorities[n]!) : '',
              p?.name,
              t.section,
              t.parentId ? byId.get(t.parentId)?.title : '',
              t.dueDate ? relative(t.dueDate) : '',
              t.dueTime,
              t.estimate ? num(t.estimate) + ' ' + l('min') : '',
              kids.length
                ? l('sub') +
                  ' ' +
                  num(kids.filter((k) => k.status === 'done').length) +
                  '/' +
                  num(kids.length)
                : '',
              t.recurrence
                ? '↻ ' +
                  l(t.recurrence.freq) +
                  ' × ' +
                  num(t.recurrence.interval) +
                  ' ' +
                  (t.recurrence.byWeekday ?? []).map(day).join(' · ') +
                  (t.paused ? ' · ' + l('pause') : '')
                : '',
              t.reminders?.length || t.customReminder ? l('reminder') : '',
              ...t.tags.map((x) => '#' + x),
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </Button>
        {daily && scheduled(t, chosen) && (
          <Button
            aria-label={l('pinned') + ' ' + t.title}
            aria-pressed={!!t.top}
            onClick={() => {
              if (!t.top && active.filter((x) => scheduled(x, chosen) && x.top).length >= 3)
                notify(l('limit'));
              else patch(t, { top: !t.top });
            }}
          >
            {t.top ? '★' : '☆'}
          </Button>
        )}
        <details className="task-actions">
          <summary aria-label={l('more') + ' ' + t.title}>•••</summary>
          <div className="cluster">
            {options.length > 0 && (
              <NativeSelect
                aria-label={l('move')}
                value={board ? t.status : matrix(t)}
                onChange={(e) => status(t, e.target.value)}
              >
                {options.map((o) => (
                  <option key={o} value={o}>
                    {l(o)}
                  </option>
                ))}
              </NativeSelect>
            )}
            <Button onClick={() => move(t, addDays(daily ? chosen : today, 1))}>{l('tomorrow')}</Button>
            <Button onClick={() => open({ kind: 'task', context: { task: t } })}>{l('reschedule')}</Button>
            {plan && <Button onClick={() => move(t, chosen)}>{date(chosen)}</Button>}
            {weekly && (
              <NativeSelect aria-label={l('move')} value={due(t)} onChange={(e) => move(t, e.target.value)}>
                <option disabled value="">
                  {l('move')}
                </option>
                {Array.from({ length: 7 }, (_, i) => (
                  <option key={i} value={addDays(week, i)}>
                    {date(addDays(week, i))}
                  </option>
                ))}
              </NativeSelect>
            )}
            {sort === 'manual' &&
              [-1, 1].map((k) => (
                <Button
                  key={k}
                  disabled={!list[index + k]}
                  aria-label={l(k < 0 ? 'up' : 'down')}
                  onClick={() => run(api.swap(t, list[index + k]!), () => api.swap(t, list[index + k]!))}
                >
                  {k < 0 ? '↑' : '↓'}
                </Button>
              ))}
            <Button onClick={() => run(api.duplicateTask(t.id, l('copy')))}>{l('duplicate')}</Button>
            <Button
              onClick={async () => {
                if (t.archived || await ask(l('confirmArchive'))) patch(t, { archived: !t.archived });
              }}
            >
              {l(t.archived ? 'restore' : 'archive')}
            </Button>
          </div>
        </details>
      </div>
    );
  }
  function block(name: string, list: Task[], value?: string, create?: Context) {
    if (daily && !list.length && !create) return null;
    return (
      <section
        key={value ?? name}
        className="task-block"
        onDragOver={(e) => {
          if (value) e.preventDefault();
        }}
        onDrop={(e) => {
          const t = byId.get(e.dataTransfer.getData('text/plain'));
          if (t && value) status(t, value);
        }}
      >
        <header>
          <h3>
            {name} <small>{num(list.length)}</small>
          </h3>
          {create && (
            <Button
              aria-label={l('add') + ' ' + name}
              onClick={() => open({ kind: 'task', context: create })}
            >
              +
            </Button>
          )}
        </header>
        {weekly && <small>{workload(list)}</small>}
        {list.slice(0, limit).map((t, i) => row(t, list, i))}
        {list.length > limit && <Button onClick={() => more(limit + 60)}>{l('show')}</Button>}
      </section>
    );
  }
  function content() {
    if (view === 'insights') {
      const done = active.filter((t) => t.status === 'done'),
        m = month(today, j);
      return (
        <>
          {stats(tops)}
          <div className="cluster">
            {[today, start(today), m.start].map((d, i) => (
              <strong key={i}>
                {l((['today', 'week', 'month'] as const)[i]!)} ·{' '}
                {num(done.filter((t) => completed(t) >= d && completed(t) <= today).length)}
              </strong>
            ))}
          </div>
          <h3>{l('trend')}</h3>
          {Array.from({ length: 7 }, (_, i) => {
            const d = addDays(today, i - 6),
              n = done.filter((t) => completed(t) === d).length;
            return (
              <div className="trend" key={d}>
                {date(d)}
                <progress aria-label={date(d)} value={n} max={Math.max(1, done.length)} />
                {num(n)}
              </div>
            );
          })}
        </>
      );
    }
    if (weekly)
      return (
        <div className="task-grid">
          {Array.from({ length: 7 }, (_, i) => {
            const d = addDays(week, i);
            return block(
              day(new Date(d).getUTCDay()) + ' · ' + date(d),
              planned.filter((t) => due(t) === d),
              d,
              { date: d },
            );
          })}
          {block(
            l('noDate'),
            result.filter((t) => !due(t)),
          )}
        </div>
      );
    if (daily)
      return (
        <>
          {block(
            l('top'),
            planned.filter((t) => t.top),
          )}
          {block(
            l('scheduled'),
            planned.filter((t) => !t.top && t.dueTime && t.status === 'open'),
          )}
          {block(
            l('unscheduled'),
            planned.filter((t) => !t.top && !t.dueTime && t.status === 'open'),
          )}
          {block(
            l('overdue'),
            result.filter((t) => !scheduled(t, chosen) && late(t)),
          )}
          {view === 'day'
            ? block(
                l('noDate'),
                result.filter((t) => !due(t)),
              )
            : block(
                l('progress'),
                result.filter((t) => !scheduled(t, chosen) && !late(t) && t.status === 'open'),
              )}

          {block(
            l('done'),
            result.filter(
              (t) => (scheduled(t, chosen) || completed(t) === chosen) && t.status === 'done' && !t.top,
            ),
          )}
        </>
      );
    if (mode === 'board' || mode === 'matrix')
      return (
        <div className="task-grid">
          {(mode === 'board'
            ? (['open', 'done'] as const)
            : (['both', 'later', 'delegate', 'neither'] as const)
          ).map((k) =>
            block(
              l(k),
              result.filter((t) => (mode === 'board' ? t.status : matrix(t)) === k),
              k,
            ),
          )}
        </div>
      );
    if (project)
      return [...new Set(['', ...(project.sections ?? []), ...result.map((t) => t.section ?? '')])].map(
        (section) =>
          block(
            section || l('tasks'),
            result.filter((t) => (t.section ?? '') === section),
            undefined,
            { project: pid, section },
          ),
      );
    if (!group && view !== 'upcoming') return result.length ? block(l(view), result) : null;
    const groups = new Map<string, Task[]>();
    for (const t of result.slice(0, limit)) {
      const key =
        view === 'upcoming' || group === 'due'
          ? due(t)
            ? relative(due(t))
            : l('noDate')
          : group === 'priority'
            ? l(priorities[priority(t)]!)
            : (projects.find((p) => p.id === t.projectId)?.name ?? l('inbox'));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    }
    return (
      <>
        {Array.from(groups, ([key, rows]) => block(key, rows))}
        {result.length > limit && <Button onClick={() => more(limit + 60)}>{l('show')}</Button>}
      </>
    );
  }
  const field = (k: keyof typeof f) => ({
    value: f[k],
    onChange: (e: { target: { value: string } }) => {
      set({ ...f, [k]: e.target.value });
      more(60);
    },
  });
  const task = edit?.kind === 'task' ? edit.context.task : undefined;
  const activeProjects = projects.filter((p) => !p.archivedAt);
  const options = <option value="">{l('any')}</option>;
  const main = (
    <div className="task-main">
      <header>
        <h1>{project?.name ?? l(view)}</h1>
      </header>
      {view === 'projects' && !pid ? (
        <>
          <Button className="primary" onClick={() => open({ kind: 'project' })}>
            + {l('newProject')}
          </Button>
          {projects.map((p) => (
            <section className="task-block" key={p.id}>
              <header>
                <Button onClick={() => nav('projects', p.id)}>
                  {p.favorite ? '★ ' : ''}
                  {p.icon} {p.name}
                </Button>
                <Button onClick={() => open({ kind: 'project', project: p })}>{l('project')}</Button>
              </header>
              {stats(tops.filter((t) => t.projectId === p.id))}
              <div className="cluster">
                <Button
                  onClick={async () => {
                    if (p.archivedAt || await ask(l('confirmArchive')))
                      run(p.archivedAt ? api.unarchiveProject(p.id) : api.archiveProject(p.id));
                  }}
                >
                  {l(p.archivedAt ? 'restore' : 'archive')}
                </Button>
                {!p.archivedAt &&
                  [-1, 1].map((k) => (
                    <Button
                      key={k}
                      aria-label={l(k < 0 ? 'up' : 'down')}
                      disabled={!activeProjects[activeProjects.indexOf(p) + k]}
                      onClick={() => run(api.reorderProjects(p.id, activeProjects.indexOf(p) + k))}
                    >
                      {k < 0 ? '↑' : '↓'}
                    </Button>
                  ))}
              </div>
            </section>
          ))}
        </>
      ) : (
        <>
          {project && (
            <>
              <header>
                <span>
                  {project.description} {project.target && relative(project.target)}
                </span>
                <Button onClick={() => open({ kind: 'project', project })}>{l('project')}</Button>
              </header>
              {stats(tops.filter((t) => t.projectId === pid))}
            </>
          )}
          {plan && (
            <>
              <header>
                <Button
                  aria-label={l('prev')}
                  onClick={() => {
                    if (view === 'today') select('day');
                    go(addDays(anchor, weekly ? -7 : -1));
                  }}
                >
                  <NavigationArrow />
                </Button>
                <strong>{weekly ? date(week) + ' – ' + date(end) : date(chosen)}</strong>
                <Button
                  aria-label={l('next')}
                  onClick={() => {
                    if (view === 'today') select('day');
                    go(addDays(anchor, weekly ? 7 : 1));
                  }}
                >
                  <NavigationArrow next />
                </Button>
                {chosen !== today && <Button onClick={() => go(today)}>{l('today')}</Button>}
                {weekly && (
                  <label>
                    {l('first')}
                    <NativeSelect value={first} onChange={(e) => pref({ first: +e.target.value })}>
                      {Array.from({ length: 7 }, (_, i) => (
                        <option key={i} value={i}>
                          {day(i)}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                )}
              </header>
              {stats(planned)}
            </>
          )}
          {view !== 'insights' && (
            <>
              {!['done', 'archive'].includes(view) && (
                <Capture
                  key={view + pid + anchor + j}
                  data={data}
                  context={context}
                  saved={() => {
                    remember(undefined);
                    notify(l('saved'));
                  }}
                />
              )}
              <div className="task-tools">
                <FilterSheet title={<> {l('find')}{count ? ' · ' + num(count) : ''} </>}>
                <Input
                  type="search"
                  placeholder={l('search')}
                  aria-label={l('search')}
                  {...field('search')}
                />

                  <div className="fields">
                    <label>
                      {l('status')}
                      <NativeSelect {...field('status')}>
                        {options}
                        <option value="open">{l('open')}</option>
                        <option value="done">{l('done')}</option>
                      </NativeSelect>
                    </label>
                    <label>
                      {l('priority')}
                      <NativeSelect {...field('priority')}>
                        {options}
                        {priorityOptions(l)}
                      </NativeSelect>
                    </label>
                    <label>
                      {l('project')}
                      <NativeSelect {...field('project')}>
                        {options}
                        {projects.map((p) => (
                          <option value={p.id} key={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label>
                      {l('tags')}
                      <Input {...field('tags')} />
                    </label>
                    {(['from', 'to', 'finished'] as const).map((k) => (
                      <label key={k}>
                        {l(k)}
                        <Input type={j ? 'text' : 'date'} {...field(k)} />
                      </label>
                    ))}
                    {(['overdue', 'recurring'] as const).map((k) => (
                      <label key={k}>
                        <Input
                          type="checkbox"
                          checked={!!f[k]}
                          onChange={() => set({ ...f, [k]: f[k] ? '' : '1' })}
                        />
                        {l(k)}
                      </label>
                    ))}
                    <label>
                      {l('sort')}
                      <NativeSelect value={sort} onChange={(e) => order(e.target.value)}>
                        {(['manual', 'due', 'priority', 'created', 'modified', 'title'] as const).map((k) => (
                          <option value={k} key={k}>
                            {l(k)}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                    <label>
                      {l('group')}
                      <NativeSelect value={group} onChange={(e) => groupBy(e.target.value)}>
                        {options}
                        {(['due', 'priority', 'project'] as const).map((k) => (
                          <option value={k} key={k}>
                            {l(k)}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                  </div>
                </FilterSheet>
                {!!count && <Button onClick={() => set(filters)}>{l('clear')}</Button>}
              </div>
              {!result.length && <p className="task-quiet"><IconCheckCircle size={26}/>{l('empty')}</p>}
            </>
          )}
          {content()}
        </>
      )}
    </div>
  );
  return (
    <div className="planner workspace">
      <aside>
        <h2>{l('tasks')}</h2>
        <div className="task-nav">
          {primaryViews.map((k) => (
            <Button key={k} aria-pressed={view === k && !pid} onClick={() => nav(k)}>
              {l(k)}
            </Button>
          ))}
          <Button aria-label={l('more')} aria-pressed={!primaryViews.includes(view)} onClick={() => setMenu(true)}>•••</Button>
        </div>
      </aside>
      {menu && (
        <Sheet title={l('more')} close={() => setMenu(false)}>
          <div className="task-view-menu">
          {views.filter(k => !primaryViews.includes(k)).map((k) => (
            <Button key={k} aria-pressed={view === k && !pid} onClick={() => nav(k)}>
              {l(k)}
            </Button>
          ))}
        </div>
        <header>
          <h3>{l('projects')}</h3>
          <Button aria-label={l('newProject')} onClick={() => { setMenu(false); open({ kind: 'project' }); }}>
            +
          </Button>
        </header>
        {[...activeProjects]
          .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite))
          .map((p) => (
            <Button key={p.id} aria-pressed={pid === p.id} onClick={() => nav('projects', p.id)}>
              <span style={{ color: p.color }}>{p.icon}</span> {p.name} {p.favorite ? '★' : ''}
            </Button>
          ))}
        <div className="cluster">
          <label>{l('calendar')}<NativeSelect aria-label={l('calendar')} value={Number(j)} onChange={() => pref({ jalali: !j })}>
            <option value="0">{l('gregorian')}</option>
            <option value="1">{l('jalali')}</option>
          </NativeSelect></label>
          {!plan && view !== 'insights' && (view !== 'projects' || pid) && (
            <NativeSelect aria-label={l('tasks')} value={mode} onChange={(e) => pref({ mode: e.target.value })}>
              {(['list', 'board', 'matrix'] as const).map((k) => (
                <option key={k} value={k}>
                  {l(k)}
                </option>
              ))}
            </NativeSelect>
          )}
        </div>
        </Sheet>
      )}
      {main}
      {edit && (
        <Sheet
          key={task?.id ?? edit.kind}
          title={l(
            edit.kind === 'project' ? (edit.project ? 'project' : 'newProject') : task ? 'edit' : 'add',
          )}
          close={() => open(undefined)}
        >
          {edit.kind === 'project' ? (
            <ProjectForm
              data={data}
              p={edit.project}
              close={(id) => {
                open(undefined);
                nav('projects', id);
              }}
            />
          ) : (
            <>
              <Capture
                data={data}
                context={edit.context}
                auto
                saved={(again) => {
                  if (!again) open(undefined);
                  notify(l('saved'));
                }}
              />
              {task && (
                <>
                  <div className="cluster">
                    <Button
                      disabled={!!task.paused}
                      onClick={() => {
                        toggle(task);
                        open(undefined);
                      }}
                    >
                      {l(task.status === 'done' ? 'reopen' : 'complete')}
                    </Button>
                    <Button
                      onClick={async () => {
                        if (await ask(l('confirm'))) {
                          run(api.deleteTask(task.id));
                          open(undefined);
                        }
                      }}
                    >
                      {l('delete')}
                    </Button>
                    {task.recurrence && task.status === 'open' && (
                      <>
                        <Button
                          onClick={() => {
                            patch(task, { paused: !task.paused });
                            open(undefined);
                          }}
                        >
                          {l(task.paused ? 'resume' : 'pause')}
                        </Button>
                        <Button
                          disabled={task.paused}
                          onClick={() => {
                            run(api.completeTask(task.id, true));
                            open(undefined);
                          }}
                        >
                          {l('skip')}
                        </Button>
                        <Button
                          onClick={async () => {
                            if (await ask(l('stop') + '?')) {
                              patch(task, { recurrence: undefined, paused: false });
                              open(undefined);
                            }
                          }}
                        >
                          {l('stop')}
                        </Button>
                      </>
                    )}
                  </div>
                  <h3>{l('sub')}</h3>
                  {(children.get(task.id) ?? []).map((x) => (
                    <Button key={x.id} onClick={() => toggle(x)}>
                      {x.status === 'done' ? '✓' : '○'} {x.title}
                    </Button>
                  ))}
                  <Capture
                    data={data}
                    context={{ parent: task.id }}
                    saved={() => {
                      remember(undefined);
                      notify(l('saved'));
                    }}
                  />
                </>
              )}
            </>
          )}
        </Sheet>
      )}
      {msg && (
        <div className="task-toast" role="status">
          {msg} {undo && <Button onClick={() => run(undo())}>{l('undo')}</Button>}
        </div>
      )}
    </div>
  );
}
