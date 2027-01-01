import { failedFeedback } from '../Feedback';
import { Button, Input, Dialog } from '../Controls';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useApp } from '../context';
import { Badge } from '../components';
import { IconNote, IconSearch, IconCheckCircle } from '../icons';
import type { Note } from '../../../modules/notes';
import type { Task } from '../../../modules/planning';

/**
 * Global search entry point (spec #3): debounced cross-module search across
 * NOTES (ranked public query) and TASKS (snapshot read). Results are honest
 * previews — detail screens arrive with their modules in phase 2.
 */

export function GlobalSearchDialog({ open, onClose,onTask,onNote }: {onNote:(id:string)=>void; onTask:(id:string)=>void;open: boolean; onClose: () => void }): JSX.Element {
  const { services, t } = useApp();

  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(()=>{if(open){setQuery('');setTasks([]);setNotes([])}},[open]);

  // Debounced search (200ms) — cheap at personal-data scale, still snappy.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setNotes([]);
      setTasks([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const handle = setTimeout(() => {
      void Promise.all([
        services.notes.searchNotes(trimmed, { limit: 8 }),
        services.tasks.snapshotSearch(trimmed, 8),
      ]).then(([foundNotes, foundTasks]) => {
        setNotes(foundNotes);
        setTasks(foundTasks);
      }).catch(() => {
        failedFeedback();
        setNotes([]);
        setTasks([]);
      }).finally(() => setSearching(false));
    }, 200);
    return () => clearTimeout(handle);
  }, [query, services]);

  const noResults = !searching && query.trim().length >= 2 && notes.length === 0 && tasks.length === 0;

  return (
    <Dialog open={open} className="dialog" close={onClose} title={t('header.search')}>
      <h2 className="dialog-title">{t('header.search')}</h2>
      <div className="row">
        <IconSearch size={18} />
        <Input
          className="input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('search.placeholder')}
          autoFocus
          aria-label={t('search.placeholder')}
        />
      </div>

      <div className="col mt-4">
        {searching ? <p className="muted text-sm">{t('common.loading')}</p> : null}
        {noResults ? <p className="muted text-sm">{t('search.none')}</p> : null}

        {notes.length > 0 ? (
          <>
            <h3 className="field-label">{t('search.notes')}</h3>
            <ul className="list" style={{ margin: 0, padding: 0 }}>
              {notes.map((note) => (
                <li key={note.id} className="list-row" style={{ listStyle: 'none' }}>
                  <IconNote size={15} />
                  <Button className="btn btn-ghost grow" onClick={()=>onNote(note.id)}>
                    {note.title ?? note.body.split('\n')[0]?.slice(0, 70)}
                  </Button>
                  {note.pinned ? <Badge>{t('notes.pinned')}</Badge> : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}

        {tasks.length > 0 ? (
          <>
            <h3 className="field-label">{t('search.tasks')}</h3>
            <ul className="list" style={{ margin: 0, padding: 0 }}>
              {tasks.map((task) => (
                <li key={task.id} className="list-row" style={{ listStyle: 'none' }}>
                  <IconCheckCircle size={15} />
                  <Button className="btn btn-ghost grow" onClick={()=>onTask(task.id)}>{task.title}</Button>
                  <Badge tone={task.status === 'done' ? 'ok' : 'neutral'}>
                    {task.status === 'done' ? t('tasks.done') : task.dueDate ?? ''}
                  </Badge>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>

      <div className="dialog-actions">
        <Button type="button" className="btn btn-ghost" onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Dialog>
  );
}