import { feedback, savedFeedback, failedFeedback } from '../Feedback';
import { Button, Input, NativeSelect, Textarea } from '../Controls';
import { Loading } from '../Primitives';
import { useState, useRef, type FormEvent } from 'react';
import { addDays, nextDates, type Task, type Project } from '../../../modules/planning';
import { useApp } from '../context';
import { displayDate, readDate } from '../finance/transactions/model';
import { Dates, priorityOptions, priority, useDates, useWorkspace, type Data } from './common';
import { priorities, useText } from './words';
import './planner.css';
export type Context = { task?: Task; project?: string; date?: string; time?: string; section?: string; parent?: string };
export function QuickTask({ close, context = {} }: { close: () => void; context?: Context }) {
  const { data, error } = useWorkspace(),
    l = useText();
  return data ? (
    <div className="planner">
      <Capture
        data={data}
        context={context}
        auto
        saved={(again) => {
          if (!again) close();
        }}
      />
    </div>
  ) : (
    <Loading failed={!!error} label={l(error ? 'error' : 'load')} />
  );
}
export function Capture({
  data,
  context,
  saved,
  auto = false,
}: {
  data: Data;
  context: Context;
  saved: (again: boolean) => void;
  auto?: boolean;
}) {
  const [version, reset] = useState(0);
  return (
    <>
      <Editor
        key={version}
        data={data}
        context={context}
        auto={auto || version > 0}
        saved={(again) => {
          reset(version + 1);
          saved(again);
        }}
      />

    </>
  );
}
function Editor({
  data,
  context,
  saved,
  auto,
}: {
  data: Data;
  context: Context;
  saved: (again: boolean) => void;
  auto: boolean;
}) {
  const {
      services: { planning },
    } = useApp(),
    { l, j, day, num, today, start, date, lang } = useDates(data);
  const t = context.task,
    parent = context.parent ?? t?.parentId ?? null,
    r = t?.recurrence;
  const [due, setDue] = useState(displayDate(t?.dueDate ?? context.date ?? '', j)),
    [time, setTime] = useState(t?.dueTime ?? context.time ?? ''),
    [project, setProject] = useState(t?.projectId ?? context.project ?? ''),
    [freq, repeat] = useState(r?.freq ?? ''),
    [tags, tag] = useState(t?.tags.join(', ') ?? ''),
    [error, setError] = useState(''),
    [busy, wait] = useState(false);
  const [checks, check] = useState(t?.checklist ?? []),
    [text, setText] = useState('');
  const guard = useRef(false);
  const projects = data.projects
    .filter((p) => !p.archivedAt || p.id === project)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const sections = projects.find((p) => p.id === project)?.sections ?? [];
  const recent = [
    ...new Set(
      [...data.tasks]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 60)
        .flatMap((x) => x.tags),
    ),
  ].slice(0, 5);
  function preset(k: string) {
    const offset = ((lang === 'fa' ? 5 : 6) - new Date(today).getUTCDay() + 7) % 7;
    setDue(
      displayDate(
        k === 'noDate'
          ? ''
          : k === 'tomorrow'
            ? addDays(today, 1)
            : k === 'weekend'
              ? addDays(today, offset)
              : k === 'nextWeek'
                ? addDays(start(today), 7)
                : today,
        j,
      ),
    );
    if (k === 'evening') setTime('19:00');
    if (k === 'noDate') setTime('');
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (guard.current) return;
    const f = new FormData(e.currentTarget),
      v = (k: string) => String(f.get(k) ?? '').trim(),
      d = (k: string) => readDate(v(k), j);
    guard.current = true;
    wait(true);
    try {
      const title = v('title'),
        dueDate = readDate(due, j) || null,
        n = +v('priority'),
        startDate = d('start'),
        until = d('until');
      const custom = d('custom'),
        reminders = [...(f.has('at') ? [0] : []), ...(v('before') ? [+v('before')] : [])];
      if (
        !title ||
        (custom && !v('clock')) ||
        (dueDate && (startDate > dueDate || (until && until < dueDate)))
      )
        throw Error();
      if ((!dueDate && (time || freq)) || (reminders.length && !time)) {
        setError(l('invalid'));
        return;
      }
      const recurrence = freq
        ? {
            freq: freq as NonNullable<Task['recurrence']>['freq'],
            calendar: r?.calendar ?? (j ? ('jalali' as const) : ('gregorian' as const)),
            interval: +v('interval'),
            byWeekday: freq === 'weekly' ? f.getAll('weekday').map(Number) : undefined,
            until: until || undefined,
            count: +v('count') || undefined,
          }
        : undefined;
      const patch = {
        title,
        projectId: parent ? null : project || null,
        parentId: parent,
        priority: Math.max(0, n - 1) as Task['priority'],
        low: n === 1,
        important: f.has('important') || (n >= 3 && (!t || priority(t) !== n)),
        urgent: f.has('urgent') || (n === 4 && (!t || priority(t) !== n)),
        paused: !!freq && t?.paused,
        start: startDate || undefined,
        estimate: +v('estimate') || undefined,
        notes: v('notes') || undefined,
        tags: tags
          .split(/[,،]/)
          .map((s) => s.trim())
          .filter(Boolean),
        dueDate,
        dueTime: time || undefined,
        planDate: d('plan') || null,
        section: v('section') || undefined,
        recurrence,
        anchor: recurrence && t?.recurrence && dueDate === t.dueDate ? t.anchor : undefined,
        checklist: text.trim() ? [...checks, { label: text.trim(), done: false }] : checks,
        reminders,
        customReminder: custom ? custom + 'T' + v('clock') : undefined,
      };
      if (t) await planning.editSeries(t, patch, v('scope'));
      else await planning.createTask(patch);
      feedback(l('saved'));
      saved((e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'again');
    } catch {
      feedback(l('error'), true);
      setError(l('error'));
    } finally {
      guard.current = false;
      wait(false);
    }
  }
  return (
    <form className="capture" onSubmit={submit}>
      <div className="capture-head">
        <Input
          name="title"
          aria-label={l('title')}
          placeholder={l('title')}
          autoFocus={auto}
          required
          defaultValue={t?.title}
          autoComplete="off"
        />
        <Button disabled={busy} className="primary">
          {l(t ? 'save' : 'add')}
        </Button>
      </div>
      <details open={!!t}>
        <summary>{l('more')}</summary>
        <div className="cluster">
          {(['today', 'tomorrow', 'noDate'] as const).map((k) => (
            <Button type="button" key={k} onClick={() => preset(k)}>
              {l(k)}
            </Button>
          ))}
        </div>
        <div className="fields">
          <label>
            {l('due')}
            <Input
              dir="ltr"
              name="due"
              calendar={j}
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
          <label>
            {l('time')}
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
          <label>
            {l('priority')}
            <NativeSelect name="priority" defaultValue={t ? priority(t) : 0}>
              {priorityOptions(l)}
            </NativeSelect>
          </label>
          {!parent && (
            <>
              <label>
                {l('project')}
                <NativeSelect value={project} onChange={(e) => setProject(e.target.value)}>
                  <option value="">{l('inbox')}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              {sections.length > 0 && (
                <label>
                  {l('section')}
                  <NativeSelect name="section" key={project} defaultValue={t?.section ?? context.section}>
                    <option value="">—</option>
                    {sections.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </NativeSelect>
                </label>
              )}
            </>
          )}
        </div>
        <details className="task-option" open={!!t}>
          <summary>
            {l('reminder')}
            {!parent && ' · ' + l('repeat')}
          </summary>
          <label>
            <Input type="checkbox" name="at" defaultChecked={t?.reminders?.includes(0)} />
            {l('at')}
          </label>
          <label>
            {l('before')}
            <Input type="number" min="1" name="before" defaultValue={t?.reminders?.find(Boolean)} />
          </label>
          <div className="fields">
            <Dates j={j} name="custom" value={t?.customReminder?.slice(0, 10)} label={l('custom')} />
            <label>
              {l('time')}
              <Input name="clock" type="time" defaultValue={t?.customReminder?.slice(11)} />
            </label>
          </div>
          {!parent && (
            <label>
              {l('repeat')}
              <NativeSelect aria-label={l('repeat')} value={freq} onChange={(e) => repeat(e.target.value)}>
                <option value="">{l('no')}</option>
                {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((k) => (
                  <option key={k} value={k}>
                    {l(k)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          {freq && (
            <>
              <label>
                {l('every')}
                <Input
                  name="interval"
                  required
                  type="number"
                  min="1"
                  max="24"
                  defaultValue={r?.interval ?? 1}
                />
              </label>
              {freq === 'weekly' && (
                <div className="cluster">
                  {Array.from({ length: 7 }, (_, i) => (
                    <label key={i}>
                      <Input
                        name="weekday"
                        value={i}
                        type="checkbox"
                        defaultChecked={r?.byWeekday?.includes(i)}
                      />
                      {day(i)}
                    </label>
                  ))}
                </div>
              )}
              <Dates name="until" j={j} value={r?.until} label={l('until')} />
              <label>
                {l('count')}
                <Input name="count" type="number" min="1" defaultValue={r?.count} />
              </label>
              {t && r && (
                <>
                  <p>
                    {l('upcoming')} · {nextDates(t).map(date).join(' · ')}
                  </p>
                  <label>
                    {l('scope')}
                    <NativeSelect name="scope">
                      {(['future', 'one', 'series'] as const).map((k) => (
                        <option key={k} value={k}>
                          {l(k)}
                        </option>
                      ))}
                    </NativeSelect>
                  </label>
                </>
              )}
            </>
          )}
        </details>
        <details className="task-option" open={!!t}>
          <summary>
            {l('notes')} · {l('checklist')}
            {checks.length > 0 && ' · ' + num(checks.filter((x) => x.done).length) + '/' + num(checks.length)}
          </summary>
          <label>
            {l('notes')}
            <Textarea name="notes" defaultValue={t?.notes} />
          </label>
          {checks.map((x, i) => (
            <div key={i} className="cluster">
              <label>
                <Input
                  type="checkbox"
                  checked={x.done}
                  onChange={() => check(checks.map((y) => (y === x ? { ...x, done: !x.done } : y)))}
                />
                {x.label}
              </label>
              <Button
                type="button"
                aria-label={l('remove')}
                onClick={() => check(checks.filter((y) => y !== x))}
              >
                ×
              </Button>
            </div>
          ))}
          <div className="capture-head">
            <Input
              aria-label={l('item')}
              placeholder={l('item')}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button
              type="button"
              aria-label={l('item')}
              disabled={!text.trim()}
              onClick={() => {
                check([...checks, { label: text.trim(), done: false }]);
                setText('');
              }}
            >
              +
            </Button>
          </div>
        </details>
        <details className="task-option" open={!!t}>
          <summary>{l('planningExtras')}</summary>
          <div className="cluster">
            {(['evening', 'weekend', 'nextWeek'] as const).map((k) => (
              <Button type="button" key={k} onClick={() => preset(k)}>
                {l(k)}
              </Button>
            ))}
          </div>
          <div className="fields">
            <label>
              {l('estimate')}
              <Input type="number" name="estimate" min={1} defaultValue={t?.estimate} />
            </label>
            <Dates j={j} name="start" label={l('start')} value={t?.start} />
            <Dates j={j} name="plan" label={l('plan')} value={t?.planDate} />
          </div>
          <label>
            {l('tags')}
            <Input value={tags} onChange={(e) => tag(e.target.value)} />
          </label>
          <div className="cluster">
            {recent.map((x) => (
              <Button key={x} type="button" onClick={() => tag([tags, x].filter(Boolean).join(', '))}>
                #{x}
              </Button>
            ))}
          </div>
          <div className="cluster">
            {(['urgent', 'important'] as const).map((k) => (
              <label key={k}>
                <Input
                  type="checkbox"
                  name={k}
                  defaultChecked={t?.[k] ?? (k === 'urgent' ? t?.priority === 3 : (t?.priority ?? 0) >= 2)}
                />
                {l(k)}
              </label>
            ))}
          </div>
        </details>
        {t && (
          <small>
            {l('created')} · {new Date(t.createdAt).toLocaleString(lang)} · {l('modified')} ·{' '}
            {new Date(t.updatedAt).toLocaleString(lang)}
          </small>
        )}
        <footer>
          <Button className="primary" disabled={busy}>
            {l('save')}
          </Button>
          {!t && (
            <Button disabled={busy} value="again">
              {l('again')}
            </Button>
          )}
        </footer>
      </details>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
export function ProjectForm({ data, p, close }: { data: Data; p?: Project; close: (id: string) => void }) {
  const { l, j } = useDates(data),
    {
      services: { planning },
    } = useApp(),
    [error, set] = useState(false);
  return (
    <form
      className="capture"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget),
          v = (k: string) => String(f.get(k) ?? '').trim();
        try {
          const fields = {
            name: v('name'),
            icon: v('icon'),
            color: v('color'),
            description: v('description'),
            start: readDate(v('start'), j),
            target: readDate(v('target'), j),
            sections: [
              ...new Set(
                v('sections')
                  .split('\n')
                  .map((x) => x.trim())
                  .filter(Boolean),
              ),
            ],
            favorite: f.has('favorite'),
          };
          if (!fields.name || (fields.target && fields.target < fields.start)) throw Error();
          close((p ? await planning.updateProject(p.id, fields) : await planning.createProject(fields)).id);
          savedFeedback();
        } catch {
          failedFeedback();
          set(true);
        }
      }}
    >
      <label>
        {l('name')}
        <Input required autoFocus name="name" defaultValue={p?.name} />
      </label>
      <label>
        {l('notes')}
        <Textarea name="description" defaultValue={p?.description} />
      </label>
      <div className="fields">
        <label>
          {l('icon')}
          <Input name="icon" maxLength={6} defaultValue={p?.icon ?? '◆'} />
        </label>
        <label>
          {l('color')}
          <Input name="color" type="color" defaultValue={p?.color ?? '#5046c8'} />
        </label>
        <Dates label={l('start')} j={j} name="start" value={p?.start} />
        <Dates label={l('target')} j={j} name="target" value={p?.target} />
      </div>
      <label>
        {l('sections')}
        <Textarea name="sections" defaultValue={p?.sections?.join('\n')} />
      </label>
      <label>
        <Input name="favorite" type="checkbox" defaultChecked={p?.favorite} />
        {l('favorite')}
      </label>
      {error && <p role="alert">{l('error')}</p>}
      <Button className="primary">{l('save')}</Button>
    </form>
  );
}
