import { uuidv7 } from '../../core/domain/ids';
import {Loading} from './Primitives';
import {deviceTimeZone} from '../../core/calendar/timezone';
import {Picker} from './Picker';
import { migrateReceipts } from '../../core/db/receipts';
import { Feedback } from './Feedback';
import {Gate} from './views/Security';
import {Health} from './Health';
import { Shopping } from './Shopping';
import {Notes} from './notes/Notes';
import { Reports } from './finance/reports/Reports';
import type { CurrencyCode } from '../../core/domain/types';
import { Budgets } from './finance/budgets/Budgets';
import { Transactions } from './finance/transactions/Transactions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { DayflowDB } from '../../core/db/database';
import { createFinanceService } from '../../modules/finance';
import { createNotesService } from '../../modules/notes';
import { createMedicationsService } from '../../modules/medications';
import { PlanningService, TaskQueries, getTodayKey } from '../../modules/planning';
import { AppContextProvider, type AppContextValue, type AppServices } from './context';
import { t as translate, type Lang } from './i18n';
import { ctxFromPrefs } from './format';
import { applyPrefsToDocument, DEFAULT_PREFS, loadPrefs, savePrefs, type UiPrefs } from './prefs';

import { AppShell, type ShellView } from './shell/AppShell';
import { QuickAddDialog } from './shell/QuickAddDialog';
import { GlobalSearchDialog } from './shell/GlobalSearchDialog';
import { Calendar, AgendaPreview } from './calendar/Calendar';
import { Details, type Draft } from './calendar/Editor';
import type { Item } from './calendar/data';
import { ReminderPanel } from './shell/ReminderPanel';
import {Debts} from './finance/debts/Debts'
import { FinanceView } from './finance/FinanceView';
import { Workspace } from './planner/Workspace';
import { DashboardView } from './dashboard/DashboardView';
import { SettingsView } from './views/SettingsView';

/**
 * Root composition: opens the local database ONCE, builds every module
 * service exactly once, owns UI prefs (persisted in the DB settings KV) and
 * global keyboard shortcuts (Cmd/Ctrl+K search · N quick-add — doc 09).
 */

type BootState =
  | { phase: 'loading' }
  | { phase: 'ready'; db: DayflowDB; initialPrefs: UiPrefs }
  | { phase: 'error'; message: string };

export function App(): JSX.Element {
  const [boot, setBoot] = useState<BootState>({ phase: 'loading' });
  const [prefs, setPrefs] = useState<UiPrefs>(DEFAULT_PREFS);
  const lastPrefs = useRef(prefs);
  const [noteId,openNote]=useState('');
  function showNote(id:string){setSearchOpen(false);setQuickAddOpen(false);setQuickTask(false);setExpenseAccount(undefined);openNote(id);setView('notes')}
  const [initialTask, targetTask] = useState<string>();
  const [view, setView] = useState<ShellView>('dashboard');
  const [searchOpen, setSearchOpen] = useState(false);
  const [startTransfer, setStartTransfer] = useState(false);
  const [target, setTarget] = useState<{
    goal: boolean;
    source?: string;
    c: CurrencyCode;
    j: boolean;
    start: string;
    account?: string;
    period?: string;
  }>();
  const [detail, setDetail] = useState<string>();
  const [expenseAccount, setExpenseAccount] = useState<string>();
  const [quickTask, setQuickTask] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [due,focusDue]=useState<string>();function debts(id?:string){focusDue(id);setView('debts')}
  function inspect(item: Item) {
    setRemindersOpen(false);
    if (item.task) {
      targetTask(item.id);
      setView('tasks');
      setDraft(undefined);
    } else setDraft({ item });
  }
  function route(item: Item) {
    setDraft(undefined);
    if (item.task) return inspect(item);
    if(item.med){setView('meds');return}
    if (item.plan) {
      setDetail('plan:' + item.id);
      setStartTransfer(false);
      setView('transactions');
    } else if (item.installment) debts(item.installment.id);
    else {
      setTarget(
        item.goal
          ? { goal: true, source: item.id, c: item.goal.currency, j: prefs.jalali, start: todayKey }
          : undefined,
      );
      setView('budgets');
    }
  }
  const [remindersOpen, setRemindersOpen] = useState(false);
  const [reminderCount, setReminderCount] = useState(0);

  const [todayKey, setTodayKey] = useState(() => getTodayKey(deviceTimeZone()));
  useEffect(() => {
    const refresh = () => setTodayKey(getTodayKey(deviceTimeZone()));
    const timer = window.setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  // ── Boot: one DB open + prefs hydration ──
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const db = new DayflowDB();
        await db.open();
        const initial = await loadPrefs(db);
        if (cancelled) return;
        lastPrefs.current = initial;
        setPrefs(initial);
        setBoot({ phase: 'ready', db, initialPrefs: initial });
        void migrateReceipts(db).catch(() => console.warn('Receipt migration deferred'));
      } catch (error) {
        if (!cancelled) {
          setBoot({
            phase: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Re-apply document attrs whenever prefs change.
  useEffect(() => {
    if (boot.phase !== 'ready') return;
    applyPrefsToDocument(prefs);
  }, [boot, prefs]);

  const services: AppServices | null = useMemo(() => {
    if (boot.phase !== 'ready') return null;
    return {
      db: boot.db,
      finance: createFinanceService(boot.db),
      notes: createNotesService(boot.db),
      meds: createMedicationsService(boot.db),
      tasks: new TaskQueries(boot.db),
      planning: new PlanningService(boot.db),
    };
  }, [boot]);

  const prefsQueue = useRef(Promise.resolve());
  const updatePrefs = useCallback(
    async (patch: Partial<UiPrefs>): Promise<void> => {
      if (!services) return;
      const pending = prefsQueue.current.then(async () => {
        const next = { ...lastPrefs.current, ...patch };
        await savePrefs(services.db, next);
        lastPrefs.current = next;
        setPrefs(next);
      });
      prefsQueue.current = pending.catch(() => undefined);
      await pending;
    },
    [services],
  );

  // ── Keyboard shortcuts (doc 09: Cmd/Ctrl+K palette entry, N quick-add) ──
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if(!document.querySelector(".app-shell"))return;
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (!typing && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        setQuickAddOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (boot.phase === 'loading') {
    return (
      <div className="empty-state" style={{ minHeight: '100dvh' }} aria-busy="true">
        <Loading label={translate(DEFAULT_PREFS.lang, 'common.loading')}/>
      </div>
    );
  }

  if (boot.phase === 'error' || !services) {
    return (
      <div className="error-state" style={{ minHeight: '100dvh', paddingInline: 'var(--space-6)' }}>
        <p>{translate(prefs.lang,'dbError')}</p>

      </div>
    );
  }

  const lang: Lang = prefs.lang;
  const contextValue: AppContextValue = {
    services,
    prefs,
    updatePrefs,
    lang,
    t: (key, params) => translate(lang, key, params),
    fctx: ctxFromPrefs(prefs),
    todayKey,
  };

  return (
    <AppContextProvider value={contextValue}>
      <Feedback/><Gate><Picker/><AppShell
        active={view === 'shopping' ? 'dashboard' : view}
        onNavigate={(v) => {
          openNote("");targetTask(undefined);
          setTarget(undefined);
          setStartTransfer(false);
          setDetail(undefined);
          setView(v);
        }}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenQuickAdd={() => setQuickAddOpen(true)}
        onOpenReminders={() => setRemindersOpen(true)}
        reminderCount={reminderCount}
      >
        {view === 'shopping' ? (
          <Shopping
            back={() => setView('dashboard')}
            transaction={id => { setDetail(id); setStartTransfer(false); setView('transactions'); }}
          />
        ) : view==='meds'?<Health/>:view==='notes'?<Notes id={noteId} open={openNote}/>:view === 'calendar' ? (
          <Calendar open={inspect} create={setDraft} center={() => setRemindersOpen(true)} />
        ) : view === 'tasks' ? (
          <Workspace key={initialTask} initial={initialTask} />
        ) : view === 'dashboard' ? (
          <>
            <DashboardView shopping={() => setView('shopping')} showNote={showNote} agenda={<AgendaPreview
              count={reminderCount}
              center={() => setRemindersOpen(true)}
              show={() => setView('calendar')}
              create={() => setDraft({ day: todayKey })}
              open={inspect}
            />} debts={debts}
              tasks={() => {
                setQuickTask(true);
                setQuickAddOpen(true);
              }}
              budgets={() => setView('budgets')}
              quick={() => setQuickAddOpen(true)}
            />
          </>
        ) : view === 'reports' ? (
          <Reports
            back={() => setView('finance')}
            detail={(id) => {
              setDetail(id);
              setStartTransfer(false);
              setView('transactions');
            }}
            budget={(goal, c, j, start, account, period) => {
              setTarget({ goal, c, j, start, account, period });
              setView('budgets');
            }}
          />
        ) : view === 'budgets' ? (
          <Budgets
            target={target}
            back={() => setView('finance')}
            transfer={() => {
              setDetail(undefined);
              setStartTransfer(true);
              setView('transactions');
            }}
            transaction={(id) => {
              setStartTransfer(false);
              setDetail(id);
              setView('transactions');
            }}
          />
        ) : view==='debts'?<Debts key={due} initial={due} back={()=>setView('finance')} transaction={id=>{setDetail(id);setStartTransfer(false);setView('transactions')}}/> : view === 'finance' ? (
          <FinanceView debts={debts}
            reports={() => setView('reports')}
            budgetsPage={() => {
              setTarget(undefined);
              setView('budgets');
            }}
            openTransaction={(id) => {
              setStartTransfer(false);
              setDetail(id);
              setView('transactions');
            }}
            onExpense={(id) => {
              setExpenseAccount(id);
              setQuickAddOpen(true);
            }}
          />
        ) : view === 'transactions' ? (
          <Transactions initial={detail} transfer={startTransfer} goFinance={() => setView('finance')} />
        ) : (
          <SettingsView />
        )}
      </AppShell>

      <QuickAddDialog onNote={()=>showNote(uuidv7())}
        task={quickTask}
        open={quickAddOpen}
        initialAccount={expenseAccount}
        onClose={() => {
          setQuickTask(false);
          setExpenseAccount(undefined);
          setQuickAddOpen(false);
        }}
      />
      <GlobalSearchDialog onNote={showNote}
        onTask={(id) => {
          targetTask(id);
          setView('tasks');
          setSearchOpen(false);
        }}
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
      />
      {draft && <Details draft={draft} close={() => setDraft(undefined)} route={route} />}
      <ReminderPanel
        inspect={inspect}
        open={remindersOpen}
        onClose={() => setRemindersOpen(false)}
        onCountChange={setReminderCount}
      />
    </Gate></AppContextProvider>
  );
}
