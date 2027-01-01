import { z } from 'zod/v4';
import {
  timeSchema, currencySchema, dateKeySchema, epochMsSchema, idSchema, syncMetaShape,
} from '../../../core/domain/types';

export const accountSchema = z.object({
  ...syncMetaShape,
  name: z.string().min(1),
  kind: z.enum(['cash', 'bank', 'credit', 'savings', 'wallet']),
  currency: currencySchema,
  last4: z.string().regex(/^\d{4}$/).optional(),
  bankName: z.string().optional(),
  /**
   * Opening balance transaction ID.
   * Instead of a separate field, opening balance is a transaction.
   */
  openingBalanceTransactionId: idSchema.optional(),
  creditLimitMinor: z.number().int().nonnegative().optional(),
  includeInNetWorth: z.boolean(),
  color: z.string(),
  icon: z.string(),
  sortOrder: z.number().int().default(0),
  archivedAt: epochMsSchema.nullable(),
});
export interface Account extends z.infer<typeof accountSchema> {}

/**
 * Bank/credit cards. Data minimization: NEVER store full PAN, CVV, or PIN.
 * Last 4 digits only for user recognition.
 */
export const cardSchema = z.object({
  ...syncMetaShape,
  accountId: idSchema,
  archivedAt: epochMsSchema.nullable().optional(),
  nickname: z.string().min(1),
  bankName: z.string().optional(),
  /** Last 4 digits only. Full numbers are NEVER stored. */
  last4: z.string().regex(/^\d{4}$/).optional(),
  expiryMonth: z.number().int().min(1).max(12).optional(),
  expiryYear: z.number().int().min(2024).optional(),
  status: z.enum(['active', 'blocked', 'expired', 'cancelled']),
  cardType: z.enum(['debit', 'credit', 'prepaid']).optional(),
  color: z.string().optional(),
  sortOrder: z.number().int(),
});
export interface Card extends z.infer<typeof cardSchema> {}

export const transactionSchema = z
  .object({
    ...syncMetaShape,
    accountId: idSchema,
    kind: z.enum(['income', 'expense', 'transfer', 'opening', 'refund', 'adjustment']),
    /** SIGNED ledger delta. Balances are always derived, never stored. */
    amountMinor: z.number().int(),
    date: dateKeySchema,
    occurredAt: epochMsSchema,
    categoryId: idSchema.optional(),
    payee: z.string().optional(),
    note: z.string().optional(),
    tags: z.array(z.string()),
    /** For transfer legs - both legs share this ID */
    transferId: idSchema.optional(),
    feeFor: idSchema.optional(),
    /** Link to installment payment */
    installmentId: idSchema.optional(),
    paymentPart:z.enum(['principal','interest','late','fee','advance','down','funding']).optional(),
    paymentBalance:z.number().int().optional(),
    /** Link to debt settlement */
    splitId: idSchema.optional(),
    debtId: idSchema.optional(),
    /** Link to shopping item purchase */
    shoppingItemId: idSchema.optional(),
    /** Card used for this transaction */
    cardId: idSchema.optional(),
    /** Original transaction this refunds */
    refundOfTransactionId: idSchema.optional(),
    /** Recurrence rule for recurring transactions */
    recurrenceRule: z.string().optional(),
    /** Is this a recurring transaction instance */
    isRecurring: z.boolean().optional(),
    /** Attachment references (file paths or IDs) */
    attachments: z.array(z.string()).optional(),
    /**
     * Caller-supplied idempotency key for debt payments. When two writes
     * carry the same key for the same debt, the second is rejected as a
     * duplicate payment record (never stored twice).
     */
    clientRequestId: z.string().min(1).max(128).optional(),
  })
  .superRefine((t, ctx) => {
    const issue = (message: string) =>
      ctx.addIssue({ code: 'custom', message });
    if (t.amountMinor === 0) issue('Transaction delta cannot be zero');
    if (t.kind === 'expense' && t.amountMinor >= 0) issue('Expense delta must be negative');
    if (t.kind === 'income' && t.amountMinor <= 0) issue('Income delta must be positive');
    if (t.kind === 'refund' && t.amountMinor <= 0) issue('Refund delta must be positive');
    if (t.kind === 'transfer' && !t.transferId) issue('Transfer leg requires transferId');
    if (t.kind !== 'transfer' && t.transferId) issue('transferId only valid on transfer legs');
    if (t.kind === 'refund' && !t.refundOfTransactionId) issue('Refund requires refundOfTransactionId');
  });
export interface Transaction extends z.infer<typeof transactionSchema> {}

export const categorySchema = z.object({
  ...syncMetaShape,
  name: z.string().min(1),
  kind: z.enum(['income', 'expense']),
  parentId: idSchema.nullable(),
  icon: z.string(),
  color: z.string(),
  sortOrder: z.number().int(),
  systemKey: z.string().optional(),
  favorite: z.boolean().optional(),
  archivedAt: epochMsSchema.nullable().optional(),
});
export interface Category extends z.infer<typeof categorySchema> {}

export const budgetSchema = z.object({
  ...syncMetaShape,
  periodKey: z.string().regex(/^(jalali|gregorian):\d{4}-\d{2}$/),
  categoryId: idSchema.nullable(),
  limitMinor: z.number().int().positive(),
  rollover: z.boolean(),
  currency: currencySchema.optional(),
  accountId: idSchema.optional(),
  start: dateKeySchema.optional(),
  end: dateKeySchema.optional(),
  cadence: z.enum(['monthly','weekly','custom']).optional(),
  recurring: z.boolean().optional(),
  archivedAt: epochMsSchema.nullable().optional(),
});
export interface Budget extends z.infer<typeof budgetSchema> {}

/**
 * Interest configuration. Rates are integer BASIS POINTS (10 000 bps = 100 %
 * per year) so floats never touch money (ADR-003).
 * - `none`:      zero-interest obligation (default when omitted)
 * - `flat`:      simple interest on the original principal for the whole term
 * - `declining`: amortizing balance — interest accrues on the outstanding
 *                principal each period (standard loan EMI behaviour)
 */
export const debtInterestSchema = z.object({
  mode: z.enum(['none', 'flat', 'declining']),
  annualRateBps: z.number().int().nonnegative().max(1_000_000),
});
export type DebtInterest = z.infer<typeof debtInterestSchema>;

/**
 * Late-payment fee charged on an installment whose due date (+ grace days)
 * has passed at payment time. `flatMinor` wins over the percentage variant;
 * the percentage applies to the installment amount.
 */
export const debtLateFeeSchema = z.object({
  graceDays: z.number().int().nonnegative().default(0),
  flatMinor: z.number().int().positive().optional(),
  percentOfInstallmentBps: z.number().int().nonnegative().max(100_000).optional(),
});
export type DebtLateFee = z.infer<typeof debtLateFeeSchema>;

/** Payment reminder preferences (dates are derived, config is stored). */
export const debtRemindersSchema = z.object({
  enabled: z.boolean(),
  /** Remind this many days BEFORE each due date (0 = day of). */
  beforeDays: z.array(z.number().int().nonnegative().max(365)),
});
export type DebtReminders = z.infer<typeof debtRemindersSchema>;

export const debtSchema = z.object({
  ...syncMetaShape,
  /** Personal loans, installment purchases, and informal IOUs share one aggregate. */
  type: z.enum(['loan', 'installment', 'personal']),
  /** `i_owe` = money owed TO OTHERS · `owed_to_me` = money owed BY OTHERS. */
  direction: z.enum(['i_owe', 'owed_to_me']),
  name: z.string().min(1),
  counterparty: z.string().optional(),
  partyId:idSchema.optional(), description:z.string().optional(), notes:z.string().optional(),
  downMinor:z.number().int().nonnegative().optional(),feeMinor:z.number().int().nonnegative().optional(),
  cardId:idSchema.optional(), noDeadline:z.boolean().optional(), reminderTime:timeSchema.optional(),
  manualInstallments: z.boolean().optional(),
  /** Original borrowed/purchased/lent amount — the TOTAL, not the remainder. */
  principalMinor: z.number().int().positive(),
  currency: currencySchema,
  /** Optionally-linked account (display convenience only; balances unaffected). */
  accountId: idSchema.optional(),
  startDate: dateKeySchema,
  calendar: z.enum(['gregorian', 'jalali']),
  status: z.enum(['active', 'settled', 'archived']),
  schedule: z
    .object({
      count: z.number().int().positive().max(1200),
      /** Materialization cadence for auto-generated schedules (default monthly). */
      frequency: z.enum(['monthly', 'biweekly', 'weekly']).optional(),
      /** Fixed per-installment amount (legacy display field; generator derives amounts). */
      installmentMinor: z.number().int().positive().optional(),
      /** Day-of-month anchor for monthly schedules; defaults to the start-date day. */
      dueDayOfMonth: z.number().int().min(1).max(31).optional(),
      interestMinor: z.number().int().nonnegative().optional(),
    })
    .optional(),
  interest: debtInterestSchema.optional(),
  lateFee: debtLateFeeSchema.optional(),
  reminders: debtRemindersSchema.optional(),
  /** Contract/receipt attachment references (file paths or IDs). NEVER full documents. */
  attachments: z.array(z.string()).optional(),
});
export interface Debt extends z.infer<typeof debtSchema> {}

export const installmentSchema = z.object({
  ...syncMetaShape,
  debtId: idSchema,
  idx: z.number().int().nonnegative(),
  dueDate: dateKeySchema,
  /** Total due for this installment (principal + interest components). */
  amountMinor: z.number().int().positive(),
  /** Breakdown of `amountMinor` — informational, always ≤ amountMinor. */
  principalComponentMinor: z.number().int().nonnegative().optional(),
  interestComponentMinor: z.number().int().nonnegative().optional(),
  /**
   * Legacy single-payment link. 'paid' state is DERIVED from linked
   * transactions (Σ |delta| where installmentId matches) — partial
   * payments produce several transactions per installment. This pointer
   * is set once the installment becomes fully covered and is display-only.
   */
  discountMinor:z.number().int().nonnegative().optional(),discountFor:z.string().optional(),
  penaltyMinor:z.number().int().nonnegative().optional(),fixedLate:z.number().int().nonnegative().optional(),financingMinor:z.number().int().nonnegative().optional(),
  paidBeforeTracking: z.boolean().optional(),
  paidTransactionId: idSchema.nullable(),
});
export interface Installment extends z.infer<typeof installmentSchema> {}
