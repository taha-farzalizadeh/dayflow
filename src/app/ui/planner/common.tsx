import {ask} from '../Confirm';
import { Button, Input, Dialog } from '../Controls';
import { liveQuery } from 'dexie';
import { useRef, type ReactNode } from 'react';
import { useApp } from '../context';
import { useLiveData } from '../hooks';
import { useText, priorities } from './words';
import { fmtDualDate, fmtPlainNumber } from '../format';
import { getTodayKey, addDays, type Task, type PlanningService } from '../../../modules/planning';
import { displayDate, readDate } from '../finance/transactions/model';
export type Data = Awaited<ReturnType<PlanningService['workspace']>>;
export function useWorkspace() {
  const {
    services: { planning },
  } = useApp();
  return useLiveData(() => liveQuery(() => planning.workspace()), [planning]);
}
export const priority = (t: Task) => (t.priority ? t.priority + 1 : t.low ? 1 : 0);
export const due = (t: Task) => t.planDate || t.dueDate || '';
export function keyOf(ms: number) {
  const d = new Date(ms);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
export function useDates(data: Data) {
  const { lang, prefs, fctx, todayKey: today } = useApp(),
    l = useText(),
    j = data.prefs.jalali ?? fctx.jalali ?? true,
    first = data.prefs.first ?? prefs.first ?? (lang === 'fa' ? 6 : 1);
  const date = (s: string) => fmtDualDate(s, fctx)[j ? 'jalali' : 'gregorian'];
  const day = (n: number) =>
    new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(new Date(2023, 0, 1 + n));
  const num = (n: number) => fmtPlainNumber(n, fctx);
  const start = (d: string) => addDays(d, -((new Date(d).getUTCDay() - first + 7) % 7));
  const relative = (d: string) =>
    d === today ? l('today') : d === addDays(today, 1) ? l('tomorrow') : date(d);
  return { l, j, first, date, day, num, start, relative, today, lang };
}
export function Dates({
  name,
  value,
  label,
  j,
}: {
  name: string;
  value?: string | null;
  label: string;
  j: boolean;
}) {
  return (
    <label>
      {label}
      <Input dir="ltr" name={name} type={j ? 'text' : 'date'} defaultValue={displayDate(value ?? '', j)} />
    </label>
  );
}
export function Sheet({ children, close, title }: { children: ReactNode; close: () => void; title: string }) {
  const dirty = useRef(false),
    l = useText();

  async function cancel() {
    if (!dirty.current || await ask(l('discard'))) close();
  }
  return (
    <Dialog
      className="planner task-sheet"
      title={title}
      
      onInput={e=>{if((e.target as HTMLElement).closest('form:not(.reschedule)'))dirty.current=true}}
      close={cancel}
    >
      <header>
        <h2>{title}</h2>
        <Button aria-label={l('cancel')} onClick={cancel}>
          ×
        </Button>
      </header>
      {children}
    </Dialog>
  );
}
export function priorityOptions(l: ReturnType<typeof useText>) {
  return priorities.map((k, i) => (
    <option value={i} key={k}>
      {l(k)}
    </option>
  ));
}
