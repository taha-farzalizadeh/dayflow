import { createContext, useContext } from 'react';
import type { JSX, ReactNode } from 'react';
import type { DayflowDB } from '../../core/db/database';
import type { FinanceService } from '../../modules/finance';
import type { NotesService } from '../../modules/notes';
import type { MedicationsService } from '../../modules/medications';
import type { PlanningService, TaskQueries } from '../../modules/planning';
import type { UiPrefs } from './prefs';
import type { Lang } from './i18n';
import type { FormatCtx } from './format';

/** Everything a screen needs, composed once at the root (DI without a library). */
export interface AppServices {
  db: DayflowDB;
  finance: FinanceService;
  notes: NotesService;
  meds: MedicationsService;
  tasks: TaskQueries;
  planning: PlanningService;
}

export interface AppContextValue {
  services: AppServices;
  prefs: UiPrefs;
  /** Persist + apply (theme/lang/dir) in one call. */
  updatePrefs: (patch: Partial<UiPrefs>) => Promise<void>;
  lang: Lang;
  /** Bound translator for the active language. */
  t: (key: string, params?: Record<string, string | number>) => string;
  /** Central formatting context (locale + numeral system). */
  fctx: FormatCtx;
  /** Business "today" (UTC key — matches planning queries in phase 1). */
  todayKey: string;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppContextProvider({ value, children }: { value: AppContextValue; children: ReactNode }): JSX.Element {
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppContextProvider');
  return value;
}