import {ToggleGroup,ToggleGroupItem} from './Primitives';
import type { JSX, ReactNode } from 'react';
import type { CurrencyCode } from '../../core/domain/types';
import type { FormatCtx } from './format';
import { fmtDualDate, fmtMoney } from './format';
import { IconAlert, IconInbox } from './icons';

/**
 * Small reusable primitives consumed by every screen. Each one is thin —
 * styling lives in the token/component CSS layers, logic stays in services.
 */

export function Card({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  return <section className={className ? `card ${className}` : 'card'}>{children}</section>;
}

export interface WidgetProps {
  title: string;
  icon?: JSX.Element;
  loading?: boolean;
  error?: string;
  /** Rendered when there is genuinely nothing to show (not an error). */
  empty?: boolean;
  emptyText?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Bento tile with the mandated loading / error / empty states (spec #8). */
export function Widget({ title, icon, loading, error, empty, emptyText, action, className, children }: WidgetProps): JSX.Element {
  let body: ReactNode;
  if (loading) {
    body = (
      <div className="col" aria-busy="true">
        <div className="skeleton" style={{ inlineSize: '70%' }} />
        <div className="skeleton" style={{ inlineSize: '90%' }} />
        <div className="skeleton" style={{ inlineSize: '55%' }} />
      </div>
    );
  } else if (error) {
    body = (
      <div className="error-state" role="alert">
        <IconAlert size={22} />
        <span>{error}</span>
      </div>
    );
  } else if (empty) {
    body = (
      <div className="empty-state">
        <IconInbox size={26} />
        <span>{emptyText ?? ''}</span>
      </div>
    );
  } else {
    body = children;
  }

  return (
    <section className={className ? `card widget ${className}` : 'card widget'}>
      <header className="widget-head">
        {icon ? <span className="widget-icon">{icon}</span> : null}
        <h2 className="widget-title">{title}</h2>
        {action}
      </header>
      {body}
    </section>
  );
}

export interface BadgeTone {
  tone?: 'neutral' | 'ok' | 'warn' | 'over';
}

export function Badge({ tone = 'neutral', children }: BadgeTone & { children: ReactNode }): JSX.Element {
  const cls = tone === 'neutral' ? 'badge' : `badge badge-${tone}`;
  return <span className={cls}>{children}</span>;
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: JSX.Element;
}

/** Accessible segmented control (aria-pressed drives styling). */
export function Segmented<T extends string>({ options, value, onChange, ariaLabel }: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
}): JSX.Element {
  return (
    <ToggleGroup className="segmented" type="single" value={value} onValueChange={v=>{if(v)onChange(v as T)}} aria-label={ariaLabel}>
 {options.map(option=><ToggleGroupItem key={option.value} value={option.value}>{option.icon} {option.label}</ToggleGroupItem>)}
 </ToggleGroup>
  );
}

/**
 * Money display: tabular numerals, LTR-isolated inside RTL text (doc 09),
 * colored by SEMANTIC kind — and the sign/icon always accompanies color so
 * meaning never relies on hue alone.
 */
export function MoneyText({ amountMinor, currency, ctx, kind = 'neutral' }: {
  amountMinor: number;
  currency: CurrencyCode;
  ctx: FormatCtx;
  kind?: 'in' | 'out' | 'neutral';
}): JSX.Element {
  // Sign ALWAYS accompanies color (color-blind safety): +/− prefix decides.
  const symbol = kind === 'in' ? '+' : kind === 'out' ? '−' : amountMinor < 0 ? '−' : '';
  const kindClass = kind === 'in' ? 'money-in' : kind === 'out' ? 'money-out' : '';
  return (
    <span className={`money ${kindClass}`} dir="ltr">
      {symbol}
      {fmtMoney(Math.abs(amountMinor), currency, ctx)}
    </span>
  );
}

/** Dual-calendar date chip (Gregorian primary, Jalali secondary). */
export function DualDateLabel({ input, ctx, compact = false }: {
  input: string | number;
  ctx: FormatCtx;
  compact?: boolean;
}): JSX.Element {
  const dual = fmtDualDate(input, ctx);
  return (
    <span className="row" style={{ gap: 'var(--space-2)' }}>
      <span className="num">{dual.gregorian}</span>
      {!compact ? <span className="muted text-xs num" dir="ltr">{dual.jalali}</span> : null}
    </span>
  );
}