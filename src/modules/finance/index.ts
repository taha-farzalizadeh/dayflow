/** Public API of the finance module — the only door (dependency rule 1). */

// ─── Schemas & Types ─────────────────────────────────────────────────────────
export {
  accountSchema,
  cardSchema,
  transactionSchema,
  categorySchema,
  budgetSchema,
  debtSchema,
  installmentSchema,
  type Account,
  type Card,
  type Transaction,
  type Category,
  type Budget,
  type Debt,
  type Installment,
} from './domain/schemas';

// ─── Domain Rules ────────────────────────────────────────────────────────────
export {
  validateAccountInput,
  validateTransfer,
  validateRefund,
  validateCard,
  isDuplicate,
  deriveBalance,
  deriveCreditAvailable,
  deriveBudgetProgress,
  currentGregorianPeriodKey,
  parsePeriodKey,
  formatPeriodKey,
  AccountArchivedError,
  AccountHasTransactionsError,
  DuplicateTransactionError,
  InvalidTransferError,
  CurrencyMismatchError,
  InvalidRefundError,
  type BudgetProgressResult,
} from './domain/rules';

// ─── Debt Subdomain: schemas, rules, service, queries ───────────────────────
export {
  debtInterestSchema,
  debtLateFeeSchema,
  debtRemindersSchema,
  type DebtInterest,
  type DebtLateFee,
  type DebtReminders,
} from './domain/schemas';

export {
  scheduleFrequencySchema,
  generateSchedule,
  addMonthsKey,
  addDaysKey,
  gregorianDaysInMonth,
  flatInterestMinor,
  isPastGrace,
  computeLateFeeMinor,
  effectiveOwedMinor,
  allocatePayment,
  type ScheduleSpec,
  type ScheduleFrequency,
  type ScheduledInstallment,
  type AllocatableItem,
  type Allocation,
} from './domain/debt-rules';

export {
  buildQuote,createDebtService,
  type DebtService,
  type CreateDebtInput,
  type ManualInstallmentInput,
  type PaymentQuote,
  type QuoteLine,
  type RecordPaymentInput,
  type PaymentResult,
} from './services/debt.service';

export {
  collectInstallmentViews,
  upcomingPayments,
  overduePayments,
  paidInstallments,
  remainingInstallments,
  debtSummary,
  totalOutstandingDebts,
  monthlyPaymentSummary,
  paymentReminders,
  type InstallmentView,
  type InstallmentState,
  type ViewOptions,
  type InstallmentWindow,
  type DebtSummary,
  type OutstandingTotalsEntry,
  type MonthlyPaymentSummary,
  type MonthlyPaymentSummaryEntry,
  type PaymentReminderItem,
} from './queries/debts';

// ─── Services ────────────────────────────────────────────────────────────────
export {
  createFinanceService,
  type FinanceService,
  type FinanceRepos,
  type RecordEntryInput,
  type TransferInput,
  type TransactionPatch,
  type PayInstallmentInput,
  type TransferResult,
} from './services/finance.service';

export { FinanceEnhancedService } from './services/finance-enhanced.service';

// ─── Repositories ────────────────────────────────────────────────────────────
export { AccountRepository } from './repositories/account.repository';
export { CardRepository } from './repositories/card.repository';
export { TransactionRepository } from './repositories/transaction.repository';
export { CategoryRepository } from './repositories/category.repository';
export { BudgetRepository } from './repositories/budget.repository';

// ─── Queries ─────────────────────────────────────────────────────────────────
export {
  accountBalance,
  accountBalances,
  creditAvailable,
  netWorth,
  totalNetWorth,
  accountBalanceHistory,
} from './queries/balances';

export {
  periodBounds,
  currentPeriodKey,
  prevPeriodKey,
  periodSummary,
  summarizeTransactions,
  categoryBreakdown,
  budgetProgress,
  accountSummaries,
  spendingTrends,
  monthComparison,
  cashFlow,
  netWorthHistory,
  topPayees,
  type PeriodSummary,
  type CategorySpend,
  type BudgetProgress,
  type AccountSummary,
  type MonthlyTrend,
  type MonthComparison,
  type CashFlowEntry,
  type NetWorthSnapshot,
  type PayeeSpend,
} from './queries/reports';
export {ledger,locked,occurrences,type Entry,type Schedule} from './services/ledger';
export {month} from './domain/periods'
export * from './queries/budgeting'
export * from './services/budgeting'
export * from './queries/analytics';
export * from './services/obligations'
