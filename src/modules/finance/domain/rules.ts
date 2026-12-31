import type { Account, Budget, Card, Transaction } from './schemas';
import type { DateKey } from '../../../core/domain/types';
import { DomainError } from '../../../core/domain/errors';
import { assertSafeMinor, sumMinor } from '../../../core/domain/money';

/**
 * Pure, framework-free business rules for the finance domain.
 *
 * Rules here are intentionally free of Dexie, React, and async I/O so they
 * can be unit-tested in milliseconds with zero setup.
 */

// ─── Errors ───────────────────────────────────────────────────────────────────

export class AccountArchivedError extends DomainError {
  constructor(public readonly accountName: string) {
    super('ACCOUNT_ARCHIVED', `Account "${accountName}" is archived`);
  }
}

export class AccountHasTransactionsError extends DomainError {
  constructor(public readonly count: number) {
    super(
      'ACCOUNT_HAS_TRANSACTIONS',
      `Cannot delete account with ${count} transaction(s). Archive it instead.`,
    );
  }
}

export class DuplicateTransactionError extends DomainError {
  constructor(message: string) {
    super('DUPLICATE_TRANSACTION', message);
  }
}

export class InvalidTransferError extends DomainError {
  constructor(message: string) {
    super('INVALID_TRANSFER', message);
  }
}

export class CurrencyMismatchError extends DomainError {
  constructor(public readonly from: string, public readonly to: string) {
    super(
      'CURRENCY_MISMATCH',
      `Currency mismatch: ${from} → ${to}. Cross-currency transfers not supported in v1.`,
    );
  }
}

export class InvalidRefundError extends DomainError {
  constructor(message: string) {
    super('INVALID_REFUND', message);
  }
}

// ─── Account validation ───────────────────────────────────────────────────────

export function validateAccountInput(input: Partial<Account>): void {
  if (input.last4 !== undefined && !/^[0-9]{4}$/.test(input.last4)) throw new DomainError('VALIDATION', 'Expected four digits');
  if (input.kind === 'credit') {
    if (input.creditLimitMinor === undefined || input.creditLimitMinor === null) {
      throw new DomainError('MISSING_CREDIT_LIMIT', 'Credit accounts must have a credit limit');
    }
    assertSafeMinor(input.creditLimitMinor);
    if (input.creditLimitMinor <= 0) {
      throw new DomainError('INVALID_CREDIT_LIMIT', 'Credit limit must be positive');
    }
  }
}

// ─── Transfer validation ──────────────────────────────────────────────────────

export function validateTransfer(
  fromAccount: Account,
  toAccount: Account,
  amountMinor: number,
): void {
  assertSafeMinor(amountMinor);

  if (amountMinor <= 0) {
    throw new InvalidTransferError('Transfer amount must be positive');
  }
  if (fromAccount.id === toAccount.id) {
    // Reuse the same code the existing tests expect
    throw new DomainError('SAME_ACCOUNT_TRANSFER', 'Cannot transfer to the same account');
  }
  if (fromAccount.currency !== toAccount.currency) {
    throw new CurrencyMismatchError(fromAccount.currency, toAccount.currency);
  }
  if (fromAccount.archivedAt !== null) throw new AccountArchivedError(fromAccount.name);
  if (toAccount.archivedAt !== null)   throw new AccountArchivedError(toAccount.name);
}

// ─── Refund validation ────────────────────────────────────────────────────────

export function validateRefund(
  originalTx: Transaction,
  refundAmountMinor: number,
): void {
  assertSafeMinor(refundAmountMinor);

  if (originalTx.kind !== 'expense' && originalTx.kind !== 'income') {
    throw new InvalidRefundError('Can only refund expense or income transactions');
  }
  if (refundAmountMinor <= 0) {
    throw new InvalidRefundError('Refund amount must be positive');
  }
  const originalAbs = Math.abs(originalTx.amountMinor);
  if (refundAmountMinor > originalAbs) {
    throw new InvalidRefundError(
      `Refund (${refundAmountMinor}) exceeds original transaction (${originalAbs})`,
    );
  }
}

// ─── Card validation ──────────────────────────────────────────────────────────

export function validateCard(card: Partial<Card>): void {
  if (card.last4 !== undefined && !/^\d{4}$/.test(card.last4)) {
    throw new DomainError('INVALID_LAST4', 'last4 must be exactly 4 numeric digits');
  }

  const hasMonth = card.expiryMonth !== undefined;
  const hasYear  = card.expiryYear  !== undefined;
  if (hasMonth !== hasYear) {
    throw new DomainError('INCOMPLETE_EXPIRY', 'Both expiry month and year are required');
  }

  if (hasMonth && hasYear && card.status !== 'expired') {
    const now = new Date();
    const cy = now.getFullYear();
    const cm = now.getMonth() + 1;
    if (
      card.expiryYear! < cy ||
      (card.expiryYear! === cy && card.expiryMonth! < cm)
    ) {
      throw new DomainError('CARD_EXPIRED', 'Card expiry date is in the past');
    }
  }
}

// ─── Duplicate-transaction detection ─────────────────────────────────────────

/**
 * Returns true if `newTx` looks like a duplicate of an existing transaction
 * (same account, signed amount, and date, within the dedup window).
 *
 * The window defaults to 5 minutes. For the check to work, `recentTxs` must
 * include transactions from at most the last window interval.
 */
export function isDuplicate(
  newTx: { accountId: string; amountMinor: number; date: DateKey },
  recentTxs: Transaction[],
  windowMs = 5 * 60 * 1000,
): boolean {
  const now = Date.now();
  return recentTxs.some(
    t =>
      t.accountId    === newTx.accountId   &&
      t.amountMinor  === newTx.amountMinor  &&
      t.date         === newTx.date         &&
      Math.abs(now - t.occurredAt) < windowMs,
  );
}

// ─── Balance calculations (pure, no DB) ──────────────────────────────────────

/** Sum signed deltas → running balance. Opening tx is included automatically. */
export function deriveBalance(txs: Transaction[]): number {
  return sumMinor(txs.map(t => t.amountMinor));
}

/**
 * Available credit = limit + balance.
 * Balance is negative when spending, so available shrinks.
 */
export function deriveCreditAvailable(
  txs: Transaction[],
  creditLimitMinor: number,
): number {
  assertSafeMinor(creditLimitMinor);
  return creditLimitMinor + deriveBalance(txs);
}

// ─── Budget progress ──────────────────────────────────────────────────────────

export interface BudgetProgressResult {
  limitMinor: number;
  spentMinor: number;
  remainingMinor: number;
  percentageUsed: number;   // 0–100+
  isExceeded: boolean;
  isWarning: boolean;        // ≥ 80 % and not yet exceeded
}

/**
 * Compute how much of a budget has been consumed.
 * `expenses` must be pre-filtered to the correct period and category.
 * Expense deltas are negative in the ledger; we invert them here.
 */
export function deriveBudgetProgress(
  limitMinor: number,
  expenses: Transaction[],
): BudgetProgressResult {
  assertSafeMinor(limitMinor);
  const spentMinor      = sumMinor(expenses.map(t => -t.amountMinor));
  const remainingMinor  = limitMinor - spentMinor;
  const percentageUsed  = limitMinor > 0 ? Math.round((spentMinor / limitMinor) * 100) : 0;

  return {
    limitMinor,
    spentMinor,
    remainingMinor,
    percentageUsed,
    isExceeded: spentMinor > limitMinor,
    isWarning:  percentageUsed >= 80 && spentMinor <= limitMinor,
  };
}

// ─── Period key helpers ───────────────────────────────────────────────────────

export function currentGregorianPeriodKey(): string {
  const d = new Date();
  return `gregorian:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function parsePeriodKey(periodKey: string): {
  calendar: 'jalali' | 'gregorian';
  year: number;
  month: number;
} {
  const m = periodKey.match(/^(jalali|gregorian):(\d{4})-(\d{2})$/);
  if (!m) throw new DomainError('INVALID_PERIOD_KEY', `Invalid period key: ${periodKey}`);
  return { calendar: m[1] as 'jalali' | 'gregorian', year: +m[2]!, month: +m[3]! };
}

export function formatPeriodKey(
  calendar: 'jalali' | 'gregorian',
  year: number,
  month: number,
): string {
  return `${calendar}:${year}-${String(month).padStart(2, '0')}`;
}
