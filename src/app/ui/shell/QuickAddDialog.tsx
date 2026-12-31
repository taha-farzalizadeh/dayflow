import { Dialog } from '../Controls';
import { EventForm } from '../calendar/Editor';
import { QuickTask } from '../planner/Editor';
import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import { useApp } from '../context';
import { Segmented } from '../components';
import { QuickEntry } from '../finance/transactions/Transactions';
type Mode = 'expense' | 'note' | 'task' | 'event';

export function QuickAddDialog({
  onNote,open,
  onClose,
  initialAccount,
  task,
}: {
  onNote:()=>void;task?: boolean;
  initialAccount?: string;
  open: boolean;
  onClose: () => void;
}): JSX.Element {
  const { services, t } = useApp();

  const [mode, setMode] = useState<Mode>('expense');


  useEffect(() => {
    if (!open) return;

    setMode(task ? 'task' : 'expense');
  }, [open, services, initialAccount, task]);

  return (
    <Dialog
      open={open}
      className={mode === 'expense' ? 'dialog tx-modal' : 'dialog'}
      close={onClose}
      title={t('quickadd.title')}
    >
      <h2 className="dialog-title">{t('quickadd.title')}</h2>

      <Segmented<Mode>
        ariaLabel={t('quickadd.title')}
        value={mode}
        onChange={v=>v==='note'?onNote():setMode(v)}
        options={[
          { value: 'expense', label: t('nav.transactions') },
          { value: 'note', label: t('quickadd.mode.note') },
          { value: 'task', label: t('quickadd.mode.task') },
          { value: 'event', label: t('quickadd.event') },
        ]}
      />

      <div className="col mt-4">
        {mode === 'event' ? (
          open && (
            <div className="planner">
              <EventForm close={onClose} />
            </div>
          )
        ) : mode === 'expense' ? (
          open && <QuickEntry account={initialAccount} close={onClose} />
        ) : (
          open && <QuickTask close={onClose} />
        )}

      </div>
    </Dialog>
  );
}
