import type { DayflowDB } from '../../../core/db/database';
import { sumMinor } from '../../../core/domain/money';
import type { DateKey, ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import type { Debt, Installment, Transaction } from '../domain/schemas';
import { computeLateFeeMinor, effectiveOwedMinor } from '../domain/debt-rules';
import { periodBounds } from './reports';

/**
 * Derived read models for the debt subdomain (doc 03): upcoming / overdue /
 * paid / remaining installments, per-debt summaries, total outstanding debt,
 * monthly payment summaries and reminder dates. Everything here is COMPUTED
 * from ledger transactions — no persisted aggregates, ever.
 */

export type InstallmentState = 'paid' | 'partial' | 'unpaid';

export interface InstallmentView {
  debt: Debt;
  installment: Installment;
  /** Σ |delta| of live transactions linked to this installment. */
  paidMinor: number;
  /** Late fee accrued as of the reference date (0 when none/paid). */
  lateFeeMinor: number;
  owedMinor: number;
  /** Payment-progress state (orthogonal to overdue-ness). */
  state: InstallmentState;
  /** True when anything is still owed AND the due date has passed. */
  isOverdue: boolean;
  /** Positive when overdue (days past dueDate), else 0. */
  daysOverdue: number;
}

export interface ViewOptions {
  debtId?: ID;
  direction?: Debt['direction'];
}

function todayKey(): DateKey {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysBetween(from: DateKey, to: DateKey): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/**
 * Core projector: debts × installments × linked payments → flat views.
 * Archived debts are excluded; everything else (active/settled) is included.
 */
export async function collectInstallmentViews(
  db: DayflowDB,
  options: ViewOptions = {},
  asOf: DateKey = todayKey(),
): Promise<InstallmentView[]> {
  let debts = await db.table<Debt, ID>('debts')
    .filter((d) => isLive(d) && d.status !== 'archived').toArray();
  if (options.debtId) debts = debts.filter((d) => d.id === options.debtId);
  if (options.direction) debts = debts.filter((d) => d.direction === options.direction);

  const views: InstallmentView[] = [];
  for (const debt of debts) {
    const insts = await db.table<Installment, ID>('installments')
      .where('debtId').equals(debt.id).filter(isLive).toArray();
    insts.sort((a, b) =>
      a.dueDate === b.dueDate ? a.idx - b.idx : a.dueDate.localeCompare(b.dueDate),
    );
    const txs = await db.table<Transaction, ID>('transactions')
      .where('debtId').equals(debt.id).filter(isLive).toArray();
    const paid = new Map<ID, number>();
    for (const t of txs) {
      if (!t.installmentId) continue;
      paid.set(t.installmentId, (paid.get(t.installmentId) ?? 0) + Math.abs(t.amountMinor));
    }
    for (const inst of insts) {
      const paidMinor = inst.paidBeforeTracking ? inst.amountMinor : paid.get(inst.id) ?? 0;
      const lateFeeMinor = inst.fixedLate??inst.penaltyMinor??(inst.paidTransactionId?Math.max(0,paidMinor-inst.amountMinor):computeLateFeeMinor(debt.lateFee,inst.amountMinor,inst.dueDate,asOf))
      const owedMinor=effectiveOwedMinor(inst.amountMinor-(inst.discountMinor??0),lateFeeMinor,paidMinor)
      const overdue=!debt.noDeadline&&owedMinor>0&&inst.dueDate<asOf
      views.push({
        debt,
        installment: inst,
        paidMinor,
        lateFeeMinor,
        owedMinor,
        state: owedMinor === 0 ? 'paid' : paidMinor > 0 ? 'partial' : 'unpaid',
        isOverdue: overdue,
        daysOverdue: overdue ? daysBetween(inst.dueDate, asOf) : 0,
      });
    }
  }
  return views;
}

// ─── Upcoming & overdue ──────────────────────────────────────────────────────

/** Unpaid installments due within [from, to], oldest first. */
export async function upcomingPayments(
  db: DayflowDB,
  from: DateKey,
  to: DateKey,
  options: ViewOptions = {},
  asOf: DateKey = todayKey(),
): Promise<InstallmentView[]> {
  const views = await collectInstallmentViews(db, options, asOf);
  return views
    .filter((v) => !v.debt.noDeadline && v.owedMinor > 0 && v.installment.dueDate >= from && v.installment.dueDate <= to)
    .sort((a, b) => a.installment.dueDate.localeCompare(b.installment.dueDate));
}

/** Overdue (past-due, unpaid) installments, oldest first, with day counts. */
export async function overduePayments(
  db: DayflowDB,
  asOf: DateKey = todayKey(),
  options: ViewOptions = {},
): Promise<InstallmentView[]> {
  const views = await collectInstallmentViews(db, options, asOf);
  return views
    .filter((v) => v.isOverdue)
    .sort((a, b) => a.installment.dueDate.localeCompare(b.installment.dueDate));
}

// ─── Paid & remaining ────────────────────────────────────────────────────────

export interface InstallmentWindow {
  since?: DateKey;
  until?: DateKey;
}

/** Fully-paid installments (optionally filtered to a due-date window). */
export async function paidInstallments(
  db: DayflowDB,
  options: ViewOptions & InstallmentWindow = {},
  asOf: DateKey = todayKey(),
): Promise<InstallmentView[]> {
  const views = await collectInstallmentViews(db, options, asOf);
  return views.filter((v) => {
    if (v.state !== 'paid') return false;
    if (options.since && v.installment.dueDate < options.since) return false;
    if (options.until && v.installment.dueDate > options.until) return false;
    return true;
  });
}

/** All installments with anything still owed, oldest first. */
export async function remainingInstallments(
  db: DayflowDB,
  options: ViewOptions = {},
  asOf: DateKey = todayKey(),
): Promise<InstallmentView[]> {
  const views = await collectInstallmentViews(db, options, asOf);
  return views
    .filter((v) => v.owedMinor > 0)
    .sort((a, b) => a.installment.dueDate.localeCompare(b.installment.dueDate));
}

// ─── Per-debt summary ────────────────────────────────────────────────────────

export interface DebtSummary {
  debt: Debt;
  /** Σ scheduled installment amounts (total planned cost). */
  scheduledTotalMinor: number;
  /** Σ actually paid via linked transactions. */
  paidTotalMinor: number;
  /** What is still owed now (incl. accrued late fees at `asOf`). */
  outstandingMinor: number;
  totalInstallments: number;
  paidCount: number;
  overdueCount: number;
  /** 0–100 share of scheduled amount already covered by payments. */
  progressPct: number;
}

export async function debtSummary(
  db: DayflowDB,
  debtId: ID,
  asOf: DateKey = todayKey(),
): Promise<DebtSummary> {
  const debt = await db.table<Debt, ID>('debts').get(debtId);
  if (!debt || !isLive(debt)) {
    throw new Error(`Debt ${debtId} not found`);
  }
  const views = (await collectInstallmentViews(db, { debtId }, asOf))
    .filter((v) => v.debt.id === debtId);
  let scheduled = 0;
  let paid = 0;
  let outstanding = 0;
  let paidCount = 0;
  let overdueCount = 0;
  for (const v of views) {
    scheduled += v.installment.amountMinor;
    paid += v.paidMinor;
    outstanding += v.owedMinor;
    if (v.state === 'paid') paidCount += 1;
    if (v.isOverdue) overdueCount += 1;
  }
  return {
    debt,
    scheduledTotalMinor: sumMinor([scheduled]),
    paidTotalMinor: sumMinor([paid]),
    outstandingMinor: sumMinor([outstanding]),
    totalInstallments: views.length,
    paidCount,
    overdueCount,
    progressPct: scheduled > 0 ? Math.round((paid / scheduled) * 100) : 0,
  };
}

// ─── Total outstanding across debts ─────────────────────────────────────────

export interface OutstandingTotalsEntry {
  currency: string;
  direction: Debt['direction'];
  outstandingMinor: number;
  debtCount: number;
}

/**
 * Total remaining debt grouped by currency + direction (no FX conversion in
 * v1 — groups never mix currencies, matching the net-worth rule).
 */
export async function totalOutstandingDebts(
  db: DayflowDB,
  options: { currency?: string; direction?: Debt['direction'] } = {},
  asOf: DateKey = todayKey(),
): Promise<OutstandingTotalsEntry[]> {
  const views = await collectInstallmentViews(db, {}, asOf);
  const groups = new Map<string, OutstandingTotalsEntry>();
  const seenDebts = new Map<string, Set<ID>>(); // group key → debt ids
  for (const v of views) {
    if (options.currency && v.debt.currency !== options.currency) continue;
    if (options.direction && v.debt.direction !== options.direction) continue;
    if (v.owedMinor <= 0) continue;
    const key = `${v.debt.currency}|${v.debt.direction}`;
    const entry = groups.get(key) ?? {
      currency: v.debt.currency, direction: v.debt.direction, outstandingMinor: 0, debtCount: 0,
    };
    entry.outstandingMinor += v.owedMinor;
    const debtIds = seenDebts.get(key) ?? new Set<ID>();
    if (!debtIds.has(v.debt.id)) {
      debtIds.add(v.debt.id);
      entry.debtCount += 1;
    }
    groups.set(key, entry);
    seenDebts.set(key, debtIds);
  }
  return Array.from(groups.values()).sort((a, b) =>
    a.currency === b.currency ? a.direction.localeCompare(b.direction) : a.currency.localeCompare(b.currency),
  );
}

// ─── Monthly payment summary ────────────────────────────────────────────────

export interface MonthlyPaymentSummaryEntry {
  currency: string;
  direction: Debt['direction'];
  /** Σ scheduled installment amounts with dueDate inside the month. */
  scheduledMinor: number;
  /** Σ actually PAID in the month (money that moved through accounts). */
  paidOutMinor: number; // i_owe payments leaving accounts
  paidInMinor: number;   // owed_to_me repayments arriving
  scheduledCount: number;
  paymentCount: number;
}

export interface MonthlyPaymentSummary {
  periodKey: string; // 'gregorian:YYYY-MM'
  entries: MonthlyPaymentSummaryEntry[];
}

/**
 * Scheduled-vs-paid view for one Gregorian month, grouped by debt currency
 * and direction. Scheduled amounts come from installment due dates; paid
 * amounts come from the LINKED ledger transactions dated in the window —
 * the same rows the balances are derived from, so reports never drift.
 */
export async function monthlyPaymentSummary(
  db: DayflowDB,
  periodKey: string, // e.g. '2026-12' or 'gregorian:2026-12'
): Promise<MonthlyPaymentSummary> {
  const key = periodKey.includes(':') ? periodKey : `gregorian:${periodKey}`;
  const { start, end } = periodBounds(key);

  const views = await collectInstallmentViews(db, {});
  const debtById = new Map<ID, Debt>();
  const groups = new Map<string, MonthlyPaymentSummaryEntry>();
  const groupFor = (currency: string, direction: Debt['direction']): MonthlyPaymentSummaryEntry => {
    const k = `${currency}|${direction}`;
    let g = groups.get(k);
    if (!g) {
      g = {
        currency, direction, scheduledMinor: 0, paidOutMinor: 0, paidInMinor: 0,
        scheduledCount: 0, paymentCount: 0,
      };
      groups.set(k, g);
    }
    return g;
  };

  for (const v of views) {
    debtById.set(v.debt.id, v.debt);
    if (!v.debt.noDeadline && v.installment.dueDate >= start && v.installment.dueDate <= end) {
      const g = groupFor(v.debt.currency, v.debt.direction);
      g.scheduledMinor += v.installment.amountMinor;
      g.scheduledCount += 1;
    }
  }

  const payTxs = await db.table<Transaction, ID>('transactions')
    .filter((t) => isLive(t) && Boolean(t.debtId) && t.date >= start && t.date <= end)
    .toArray();
  const counted=new Set<string>()
  for (const t of payTxs) {
    if (!t.installmentId) continue;
    const debt = t.debtId ? debtById.get(t.debtId) : undefined;
    if (!debt || debt.status === 'archived') continue;
    const g = groupFor(debt.currency, debt.direction);
    const magnitude = Math.abs(t.amountMinor);
    if (debt.direction === 'i_owe') g.paidOutMinor += magnitude;
    else g.paidInMinor += magnitude;
    const key=debt.id+':'+(t.clientRequestId??t.id)
    if(!counted.has(key))g.paymentCount += 1;
    counted.add(key)
  }

  return {
    periodKey: key,
    entries: Array.from(groups.values()).sort((a, b) =>
      a.currency === b.currency ? a.direction.localeCompare(b.direction) : a.currency.localeCompare(b.currency),
    ),
  };
}

// ─── Payment reminders ──────────────────────────────────────────────────────

export interface PaymentReminderItem {
  debtId: ID;
  debtName: string;
  counterparty?: string;
  direction: Debt['direction'];
  installmentId: ID;
  dueDate: DateKey;
  /** Amount still owed on this installment (incl. accrued fee at `asOf`). */
  amountDueMinor: number;
  /** Concrete reminder dates (dueDate − beforeDays, clipped to ≥ asOf). */
  remindOnDates: DateKey[];
}

/**
 * Reminder plan for unpaid installments coming due within the horizon.
 * A debt only appears when its `reminders.enabled` is true; each configured
 * `beforeDays` offset produces a concrete date (offsets already past are
 * skipped, the due date itself is always listed when reached).
 */
export async function paymentReminders(
  db: DayflowDB,
  asOf: DateKey = todayKey(),
  horizonDays = 14,
): Promise<PaymentReminderItem[]> {
  const horizonEnd = addDaysLocal(asOf, horizonDays);
  const views = await collectInstallmentViews(db, {}, asOf);
  const items: PaymentReminderItem[] = [];
  for (const v of views) {
    const cfg = v.debt.reminders;
    if (v.debt.noDeadline || !cfg?.enabled || v.owedMinor <= 0) continue;
    const due = v.installment.dueDate;
    if (due < asOf || due > horizonEnd) continue;
    const offsets = new Set<number>([...cfg.beforeDays, 0]); // due date itself included
    const remindOnDates = Array.from(offsets)
      .map((d) => subtractDaysLocal(due, d))
      .filter((d) => d >= asOf)
      .sort();
    items.push({
      debtId: v.debt.id,
      debtName: v.debt.name,
      counterparty: v.debt.counterparty,
      direction: v.debt.direction,
      installmentId: v.installment.id,
      dueDate: due,
      amountDueMinor: v.owedMinor,
      remindOnDates,
    });
  }
  return items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

function addDaysLocal(key: DateKey, days: number): DateKey {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function subtractDaysLocal(key: DateKey, days: number): DateKey {
  return addDaysLocal(key, -days);
}