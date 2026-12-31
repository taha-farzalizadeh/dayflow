import { Button } from '../Controls';
import type { JSX, ReactNode } from 'react';
import { useApp } from '../context';
import {
  IconPill, IconCalendar, IconDatabase,
  IconCheckCircle,
  IconNote,
  IconWallet,
  IconBell,
  IconHome,
  IconPlus,
  IconSearch,
  IconSettings,
} from '../icons';

/**
 * Application shell (spec #3): sticky top bar (search / quick-add / reminder
 * bell), desktop sidebar ≥1024px, mobile bottom tab bar below. Only REAL,
 * implemented destinations are listed — no placeholder links.
 */

export type ShellView =
  'dashboard' | 'shopping' | 'tasks' | 'calendar' | 'finance' | 'debts' | 'reports' | 'budgets' | 'transactions' | 'meds' | 'notes' | 'settings';

interface NavDef {
  id: ShellView;
  labelKey: string;
  icon: (props: { size?: number }) => JSX.Element;
}

const NAV: readonly NavDef[] = [
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: IconHome },
  { id: 'tasks', labelKey: 'nav.tasks', icon: IconCheckCircle },
  { id: 'calendar', labelKey: 'nav.calendar', icon: IconCalendar },
  { id: 'finance', labelKey: 'nav.finance', icon: IconWallet },
  { id: 'transactions', labelKey: 'nav.transactions', icon: IconDatabase },
  {id:'meds',labelKey:'health',icon:IconPill},
  { id:'notes', labelKey:'search.notes', icon:IconNote },
  { id: 'settings', labelKey: 'nav.settings', icon: IconSettings },
];

export function AppShell({
  active,
  onNavigate,
  onOpenSearch,
  onOpenQuickAdd,
  onOpenReminders,
  reminderCount,
  children,
}: {
  active: ShellView;
  onNavigate: (view: ShellView) => void;
  onOpenSearch: () => void;
  onOpenQuickAdd: () => void;
  onOpenReminders: () => void;
  reminderCount: number;
  children: ReactNode;
}): JSX.Element {
  const { t, fctx } = useApp();

  return (
    <div className="app-shell">
      <header className="topbar">
        <span className="brand"><img src={import.meta.env.BASE_URL + 'icon.svg'} width="32" height="32" alt=""/>{t('app.name')}</span>

        <Button
          type="button"
          className="icon-btn"
          onClick={onOpenSearch}
          aria-label={t('header.search')}
          title={t('header.search')}
        >
          <IconSearch />
        </Button>
        <Button
          type="button"
          className="icon-btn"
          onClick={onOpenQuickAdd}
          aria-label={t('header.quickAdd')}
          title={t('header.quickAdd')}
        >
          <IconPlus />
        </Button>
        <Button
          type="button"
          className="icon-btn"
          onClick={onOpenReminders}
          aria-label={t('header.reminders')}
          title={t('header.reminders')}
        >
          <IconBell />
          {reminderCount > 0 ? (
            <span key={reminderCount} className="badge-count num" aria-label={`${reminderCount}`}>
              {reminderCount.toLocaleString(fctx.lang,{numberingSystem:fctx.numerals})}
            </span>
          ) : null}
        </Button>
      </header>

      <div className="shell-body">
        <nav className="sidebar" aria-label={t('app.name')}>
          {NAV.map((item) => (
            <Button
              key={item.id}
              type="button"
              className="nav-item"
              aria-current={
                active === item.id ||
                ((active === 'debts' || active === 'budgets' || active === 'reports') && item.id === 'finance')
                  ? 'page'
                  : undefined
              }
              onClick={() => onNavigate(item.id)}
            >
              <item.icon size={18} />
              {t(item.labelKey)}
            </Button>
          ))}
        </nav>

        <main key={active} className="main-content">{children}</main>
      </div>

      <nav className="bottom-nav" aria-label={t('app.name')}>
        {NAV.map((item) => (
          <Button
            key={item.id}
            aria-label={t(item.labelKey)}
            type="button"
            className="nav-item"
            aria-current={
              active === item.id || ((active === 'debts' || active === 'budgets' || active === 'reports') && item.id === 'finance')
                ? 'page'
                : undefined
            }
            onClick={() => onNavigate(item.id)}
          >
            <item.icon size={20} />
            <span>
              {t(
                item.id === 'dashboard'
                  ? 'nav.shortHome'
                  : item.id === 'transactions'
                    ? 'nav.shortTransactions'
                    : item.id==='tasks'?item.labelKey:'short.'+item.id,
              )}
            </span>
          </Button>
        ))}
      </nav>
    </div>
  );
}
