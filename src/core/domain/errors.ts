export type DomainErrorCode =
  | 'NOT_FOUND'
  | 'VALIDATION'
  | 'UNSAFE_MONEY'
  | 'INVALID_AMOUNT'
  | 'ACCOUNT_HAS_TRANSACTIONS'
  | 'ACCOUNT_ARCHIVED'
  | 'CURRENCY_MISMATCH'
  | 'SAME_ACCOUNT_TRANSFER'
  | 'TRANSFER_EDIT_FORBIDDEN'
  | 'ALREADY_PAID'
  | 'INVALID_PASSPHRASE'
  | 'LOCK_REQUIRED'
  | 'BACKUP_FORMAT'
  | 'BACKUP_CHECKSUM'
  | 'BACKUP_VERSION'
  | 'BACKUP_CRYPTO'
  // Finance module extensions
  | 'MISSING_CREDIT_LIMIT'
  | 'INVALID_CREDIT_LIMIT'
  | 'ZERO_AMOUNT'
  | 'INVALID_EXPENSE'
  | 'INVALID_INCOME'
  | 'INVALID_REFUND'
  | 'INVALID_TRANSFER'
  | 'MISSING_TRANSFER_ID'
  | 'MISSING_REFUND_LINK'
  | 'INVALID_TRANSFER_ID'
  | 'INCOMPLETE_EXPIRY'
  | 'CARD_EXPIRED'
  | 'INVALID_LAST4'
  | 'DUPLICATE_TRANSACTION'
  | 'BUDGET_EXCEEDED'
  | 'CATEGORY_HAS_TRANSACTIONS'
  | 'INVALID_BUDGET'
  | 'INVALID_CARD'
  | 'INVALID_PERIOD_KEY'
  | 'JALALI_NOT_IMPLEMENTED'
  | 'REFUND_ALREADY_EXISTS'
  | 'REFUND_AMOUNT_EXCEEDS'
  // Debt subdomain (installments / loans / IOUs)
  | 'DUPLICATE_PAYMENT'
  | 'OVERPAYMENT_REJECTED'
  | 'DEBT_NOT_PAYABLE'
  | 'INSTALLMENT_LOCKED'
  | 'INVALID_SCHEDULE'
  // Planning module extensions
  | 'TASK_VALIDATION_ERROR'
  | 'PROJECT_HAS_TASKS'
  | 'CIRCULAR_DEPENDENCY'
  // Shopping module
  | 'DUPLICATE_ITEM'
  // Medications module
  | 'DUPLICATE_DOSE_LOG'
  | 'INVALID_SCHEDULE';

/** Typed domain failure. UI maps `code` to a localized message. */
export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function isDomainError(e: unknown, code?: DomainErrorCode): e is DomainError {
  return e instanceof DomainError && (code === undefined || e.code === code);
}
