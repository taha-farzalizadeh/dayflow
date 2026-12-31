import type { DayflowDB } from '../../../core/db/database';
import {
  createFinanceService,
  deriveBalance,
  FinanceEnhancedService,
  budgetProgress,
  currentPeriodKey,
  upcomingPayments,
} from '../../../modules/finance';
import type { BudgetProgress, InstallmentView } from '../../../modules/finance';
import { TaskQueries, getTodayKey } from '../../../modules/planning';
import type { Task } from '../../../modules/planning';
import { daySchedule } from '../../../modules/medications';
import type { DayScheduleEntry } from '../../../modules/medications';
import type { NotesService } from '../../../modules/notes';
import type { Note } from '../../../modules/notes';
import type { CurrencyCode } from '../../../core/domain/types';

/**
 * Dashboard read-model aggregator (doc 02 rule 5): composes PUBLIC queries
 * from the planning / finance / debts / medications / notes modules into
 * typed sections. No table poaching, no business logic, no fake data — every
 * number here comes from the same derived reads the modules already guarantee.
 * Clocks are injectable so tests are deterministic.
 */

export interface DashboardDeps {
  db: DayflowDB;
  tasks: TaskQueries;
  notes: NotesService;
}

export interface DashboardContext {
  /** Business date for "today"; defaults to the planning module's UTC key. */
  todayKey?: string;
  nowMs?: number;
  /** Time zone passed to medication schedule derivation. */
  timezone?: string;
  monthPeriodKey?: string;
  installmentWindowDays?: number;
  noteLimit?: number;
}

export interface TasksSection {
  today: Task[];
  overdue: Task[];
  upcoming: Task[];
}

export interface ExpensesSection {
  totals: { currency: CurrencyCode; spentMinor: number }[];
  private?: boolean;
  toman?: boolean;
  spentMinor: number;
  /** Currency of the most recently touched active account (display label). */
  currency: CurrencyCode | null;
  entryCount: number;
}

export interface SectionBuilders {
  tasks: () => Promise<TasksSection>;
  expensesToday: () => Promise<ExpensesSection>;
  budgets: () => Promise<BudgetProgress[]>;
  installments: () => Promise<InstallmentView[]>;
  medications: () => Promise<DayScheduleEntry[]>;
  notes: () => Promise<Note[]>;
}

/** Add whole days to a DateKey without pulling in another module's helpers. */
function addDaysKey(key: string, days: number): string {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function createDashboardSections(
  deps: DashboardDeps,
  context: DashboardContext = {},
): SectionBuilders {
  const { db, tasks, notes } = deps;
  const todayKey = context.todayKey ?? getTodayKey('UTC');
  const monthPeriodKey = context.monthPeriodKey ?? currentPeriodKey();
  const installmentDays = context.installmentWindowDays ?? 30;
  const noteLimit = context.noteLimit ?? 5;

  return {
    async tasks(): Promise<TasksSection> {
      const [today, overdue, upcoming] = await Promise.all([
        tasks.snapshotToday(context.timezone ?? 'UTC'),
        tasks.snapshotOverdue(context.timezone ?? 'UTC'),
        tasks.snapshotUpcoming(context.timezone ?? 'UTC', 7),
      ]);
      const seen = new Set(overdue.map((t) => t.id));
      const unique = today.filter((t) => !seen.has(t.id));
      for (const t of unique) seen.add(t.id);
      return { today: unique, overdue, upcoming: upcoming.filter((t) => !seen.has(t.id)) };
    },

    async expensesToday(): Promise<ExpensesSection> {
      const finance = createFinanceService(db);
      const [accounts, rows, prefs] = await Promise.all([
        finance.accounts.getAll(),
        db
          .table<import('../../../modules/finance').Transaction>('transactions')
          .where('date')
          .equals(todayKey)
          .toArray(),
        new FinanceEnhancedService(db).preferences(),
      ]);
      const live = accounts.filter((a) => !a.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt);
      const expenses = rows.filter((t) => !t.deletedAt && (t.kind === 'expense' || t.kind === 'refund'));
      const totals = Array.from(new Set(live.map((a) => a.currency)), (currency) => {
        const ids = new Set(live.filter((a) => a.currency === currency).map((a) => a.id));
        return { currency, spentMinor: -deriveBalance(expenses.filter((t) => ids.has(t.accountId))) || 0 };
      });
      return {
        totals,
        private: prefs.private,
        toman: prefs.toman,
        spentMinor: totals[0]?.spentMinor ?? 0,
        currency: totals[0]?.currency ?? null,
        entryCount: expenses.length,
      };
    },

    async budgets(): Promise<BudgetProgress[]> {
      return budgetProgress(db, monthPeriodKey);
    },

    async installments(): Promise<InstallmentView[]> {
      return upcomingPayments(db, todayKey, addDaysKey(todayKey, installmentDays), {}, todayKey);
    },

    async medications(): Promise<DayScheduleEntry[]> {
      return daySchedule(db, todayKey, {
        nowMs: context.nowMs ?? Date.now(),
        ...(context.timezone !== undefined ? { defaultTimeZone: context.timezone } : {}),
      });
    },

    async notes(): Promise<Note[]> {
      return notes.listNotes({ limit: noteLimit });
    },
  };
}

/** Full snapshot (tests + any future whole-board consumer). */
export async function buildDashboardSnapshot(deps: DashboardDeps, context: DashboardContext = {}) {
  const sections = createDashboardSections(deps, context);
  const [tasks, expensesToday, budgets, installments, medications, notesList] = await Promise.all([
    sections.tasks(),
    sections.expensesToday(),
    sections.budgets(),
    sections.installments(),
    sections.medications(),
    sections.notes(),
  ]);
  return {
    todayKey: context.todayKey ?? getTodayKey('UTC'),
    tasks,
    expensesToday,
    budgets,
    installments,
    medications,
    notes: notesList,
  };
}
