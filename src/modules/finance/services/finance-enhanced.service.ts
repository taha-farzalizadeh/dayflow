import {storeReceipts} from '../../../core/db/receipts';
import { currentZonedDateKey, deviceTimeZone } from '../../../core/calendar/timezone';
import type { DayflowDB } from '../../../core/db/database';
import { rwTransaction } from '../../../core/db/transaction';
import { stampCreate, stampUpdate, stampDelete } from '../../../core/sync/meta';
import { uuidv7 } from '../../../core/domain/ids';
import { assertSafeMinor, toDelta } from '../../../core/domain/money';
import { DomainError } from '../../../core/domain/errors';
import type { DateKey, ID, CurrencyCode } from '../../../core/domain/types';
import { AccountRepository } from '../repositories/account.repository';
import { CardRepository } from '../repositories/card.repository';
import { TransactionRepository } from '../repositories/transaction.repository';
import { CategoryRepository } from '../repositories/category.repository';
import { BudgetRepository } from '../repositories/budget.repository';
import type { Account, Transaction, Card, Category, Budget } from '../domain/schemas';
import {
  validateAccountInput,
  validateTransfer,
  validateRefund,
  validateCard,
  isDuplicate,
  AccountArchivedError,
  AccountHasTransactionsError,
  DuplicateTransactionError,
  InvalidRefundError,
} from '../domain/rules';

/**
 * Enhanced finance service with complete CRUD operations and validation.
 * All financial writes preserve ledger integrity through Dexie transactions.
 */
export class FinanceEnhancedService {
  private accountRepo: AccountRepository;
  private cardRepo: CardRepository;
  private transactionRepo: TransactionRepository;
  private categoryRepo: CategoryRepository;
  private budgetRepo: BudgetRepository;

  constructor(private readonly db: DayflowDB) {
    this.accountRepo = new AccountRepository(db.table('accounts'));
    this.cardRepo = new CardRepository(db.table('cards'));
    this.transactionRepo = new TransactionRepository(db.table('transactions'));
    this.categoryRepo = new CategoryRepository(db.table('categories'));
    this.budgetRepo = new BudgetRepository(db.table('budgets'));
  }

  async preferences() {
    const row = await this.db.table('settings').get('finance.preferences');
    return (row?.value ?? {}) as { account?: ID; card?: ID; private?: boolean; toman?: boolean };
  }

  async setPreference(key: 'account' | 'card' | 'private' | 'toman', value: ID | boolean) {
    await rwTransaction(this.db, ['settings'], async () => {
      await this.db.table('settings').put({
        key: 'finance.preferences',
        value: { ...await this.preferences(), [key]: value },
      });
    });
  }

  // ===== Account Operations =====

  /**
   * Create a new account with optional opening balance.
   */
  async createAccount(input: {
    name: string;
    kind: Account['kind'];
    currency: CurrencyCode;
    last4?: string;
    bankName?: string;
    creditLimitMinor?: number;
    includeInNetWorth?: boolean;
    color?: string;
    icon?: string;
    openingBalanceMinor?: number;
  }): Promise<Account> {
    validateAccountInput(input);

    return rwTransaction(this.db, ['accounts', 'transactions'], async () => {
      const accounts = await this.accountRepo.getActive();
      const sortOrder = accounts.length;

      const account: Account = {
        ...stampCreate(),
        name: input.name,
        kind: input.kind,
        currency: input.currency,
        last4: input.last4,
        bankName: input.bankName,
        creditLimitMinor: input.creditLimitMinor,
        includeInNetWorth: input.includeInNetWorth ?? true,
        color: input.color ?? '#3b82f6',
        icon: input.icon ?? '💳',
        sortOrder,
        archivedAt: null,
      };

      await this.accountRepo.put(account);

      // Create opening balance transaction if provided
      if (input.openingBalanceMinor !== undefined && input.openingBalanceMinor !== 0) {
        const openingTx: Transaction = {
          ...stampCreate(),
          accountId: account.id,
          kind: 'opening',
          amountMinor: input.openingBalanceMinor,
          date: currentZonedDateKey(deviceTimeZone()),
          occurredAt: Date.now(),
          tags: [],
          attachments: [],
        };

        await this.transactionRepo.put(openingTx);
        
        // Link opening transaction to account
        account.openingBalanceTransactionId = openingTx.id;
        await this.accountRepo.put(account);
      }

      return account;
    });
  }

  /**
   * Update an account.
   */
  async updateAccount(
    id: ID,
    updates: Partial<
      Pick<
        Account,
        | 'kind'
        | 'name'
        | 'last4'
        | 'bankName'
        | 'creditLimitMinor'
        | 'includeInNetWorth'
        | 'color'
        | 'icon'
      >
    >
  ): Promise<Account> {
    const existing = await this.accountRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Account ${id} not found`);

    validateAccountInput({ ...existing, ...updates });

    const updated: Account = {
      ...existing,
      ...updates,
      ...stampUpdate(existing),
    };

    await this.accountRepo.put(updated);
    return updated;
  }

  /**
   * Archive an account (soft delete while preserving transaction history).
   */
  async archiveAccount(id: ID): Promise<Account> {
    const existing = await this.accountRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Account ${id} not found`);

    const updated: Account = {
      ...existing,
      archivedAt: Date.now(),
      ...stampUpdate(existing),
    };

    await this.accountRepo.put(updated);
    return updated;
  }

  /**
   * Unarchive an account.
   */
  async unarchiveAccount(id: ID): Promise<Account> {
    const existing = await this.accountRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Account ${id} not found`);

    const updated: Account = {
      ...existing,
      archivedAt: null,
      ...stampUpdate(existing),
    };

    await this.accountRepo.put(updated);
    return updated;
  }

  /**
   * Delete an account (tombstone). Only allowed if no transactions exist.
   */
  async deleteAccount(id: ID): Promise<void> {
    const existing = await this.accountRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Account ${id} not found`);

    const txCount = await this.transactionRepo.countByAccount(id);
    if (txCount > 0) {
      throw new AccountHasTransactionsError(txCount);
    }

    const tombstoned: Account = {
      ...existing,
      ...stampDelete(existing),
    };

    await this.accountRepo.delete(tombstoned);
  }

  // ===== Card Operations =====

  /**
   * Create a new card for an account.
   */
  async createCard(input: {
    accountId: ID;
    nickname: string;
    bankName?: string;
    last4?: string;
    expiryMonth?: number;
    expiryYear?: number;
    status?: Card['status'];
    cardType?: Card['cardType'];
    color?: string;
  }): Promise<Card> {
    validateCard(input);

    // Verify account exists
    const account = await this.accountRepo.get(input.accountId);
    if (!account || account.archivedAt != null) {
      throw new DomainError('NOT_FOUND', `Account ${input.accountId} not found`);
    }

    const cards = await this.cardRepo.getByAccount(input.accountId);
    const sortOrder = cards.length;

    const card: Card = {
      ...stampCreate(),
      accountId: input.accountId,
      nickname: input.nickname,
      bankName: input.bankName,
      last4: input.last4,
      expiryMonth: input.expiryMonth,
      expiryYear: input.expiryYear,
      status: input.status ?? 'active',
      cardType: input.cardType,
      color: input.color,
      sortOrder,
    };

    await this.cardRepo.put(card);
    return card;
  }

  /**
   * Update a card.
   */
  async updateCard(
    id: ID,
    updates: Partial<
      Pick<
        Card,
        | 'accountId'
        | 'archivedAt'
        | 'nickname'
        | 'bankName'
        | 'last4'
        | 'expiryMonth'
        | 'expiryYear'
        | 'status'
        | 'cardType'
        | 'color'
      >
    >
  ): Promise<Card> {
    const existing = await this.cardRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Card ${id} not found`);

    if (updates.accountId !== undefined) {
      const account = await this.accountRepo.get(updates.accountId);
      if (!account || account.archivedAt != null) throw new DomainError('NOT_FOUND', 'Account unavailable');
    }
    if (updates.archivedAt === undefined) validateCard({ ...existing, ...updates });

    const updated: Card = {
      ...existing,
      ...updates,
      ...stampUpdate(existing),
    };

    await this.cardRepo.put(updated);
    return updated;
  }

  /**
   * Delete a card (tombstone).
   */
  async deleteCard(id: ID): Promise<void> {
    const existing = await this.cardRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Card ${id} not found`);

    const tombstoned: Card = {
      ...existing,
      ...stampDelete(existing),
    };

    await this.cardRepo.delete(tombstoned);
  }

  // ===== Transaction Operations =====

  /**
   * Quick transaction entry - minimum required fields.
   * Optimized for fast entry: amount, type, account.
   */
  async recordQuickTransaction(input: {
    accountId: ID;
    kind: 'income' | 'expense';
    amountMinor: number;
    date?: DateKey;
    categoryId?: ID;
    note?: string;
  }): Promise<Transaction> {
    // Verify account
    const account = await this.accountRepo.get(input.accountId);
    if (!account) {
      throw new DomainError('NOT_FOUND', `Account ${input.accountId} not found`);
    }
    if (account.archivedAt) {
      throw new AccountArchivedError(account.name);
    }

    // Check for duplicates
    const recentTxs = await this.transactionRepo.getRecent(100);
    const delta = toDelta(input.kind, input.amountMinor);
    const date = input.date ?? currentZonedDateKey(deviceTimeZone());

    if (isDuplicate({ accountId: input.accountId, amountMinor: delta, date }, recentTxs)) {
      throw new DuplicateTransactionError(
        'Duplicate transaction detected within 5 minutes'
      );
    }

    const transaction: Transaction = {
      ...stampCreate(),
      accountId: input.accountId,
      kind: input.kind,
      amountMinor: delta,
      date,
      occurredAt: Date.now(),
      categoryId: input.categoryId,
      note: input.note,
      tags: [],
      attachments: [],
    };

    

    await this.transactionRepo.put(transaction);
    return transaction;
  }

  /**
   * Full transaction entry with all optional fields.
   */
  async recordTransaction(input: {
    accountId: ID;
    kind: 'income' | 'expense' | 'adjustment';
    amountMinor: number;
    date?: DateKey;
    categoryId?: ID;
    payee?: string;
    note?: string;
    tags?: string[];
    cardId?: ID;
    attachments?: string[];
    isRecurring?: boolean;
    recurrenceRule?: string;
  }): Promise<Transaction> {
    // Verify account
    const account = await this.accountRepo.get(input.accountId);
    if (!account) {
      throw new DomainError('NOT_FOUND', `Account ${input.accountId} not found`);
    }
    if (account.archivedAt) {
      throw new AccountArchivedError(account.name);
    }

    // Verify card if provided
    if (input.cardId) {
      const card = await this.cardRepo.get(input.cardId);
      if (!card || card.accountId !== input.accountId) {
        throw new DomainError('INVALID_CARD', 'Card does not belong to this account');
      }
    }

    const delta = input.kind === 'adjustment'
      ? input.amountMinor
      : toDelta(input.kind, input.amountMinor);

    const transaction: Transaction = {
      ...stampCreate(),
      accountId: input.accountId,
      kind: input.kind,
      amountMinor: delta,
      date: input.date ?? currentZonedDateKey(deviceTimeZone()),
      occurredAt: Date.now(),
      categoryId: input.categoryId,
      payee: input.payee,
      note: input.note,
      tags: input.tags ?? [],
      cardId: input.cardId,
      attachments: input.attachments ?? [],
      isRecurring: input.isRecurring,
      recurrenceRule: input.recurrenceRule,
    };

    

    await rwTransaction(this.db, ['transactions','receipts'], async () => {
      transaction.attachments = await storeReceipts(this.db,transaction.attachments);
      await this.transactionRepo.put(transaction);
    });
    return transaction;
  }

  /**
   * Record a transfer between two accounts.
   */
  async recordTransfer(input: {
    fromAccountId: ID;
    toAccountId: ID;
    amountMinor: number;
    date?: DateKey;
    note?: string;
  }): Promise<{ transferId: ID; from: Transaction; to: Transaction }> {
    return rwTransaction(this.db, ['accounts', 'transactions'], async () => {
      const fromAccount = await this.accountRepo.get(input.fromAccountId);
      const toAccount = await this.accountRepo.get(input.toAccountId);

      if (!fromAccount || !toAccount) {
        throw new DomainError('NOT_FOUND', 'One or both accounts not found');
      }

      validateTransfer(fromAccount, toAccount, input.amountMinor);

      const transferId = uuidv7();
      const date = input.date ?? currentZonedDateKey(deviceTimeZone());
      const occurredAt = Date.now();

      const fromTx: Transaction = {
        ...stampCreate(),
        accountId: fromAccount.id,
        kind: 'transfer',
        amountMinor: -input.amountMinor,
        date,
        occurredAt,
        note: input.note,
        tags: [],
        attachments: [],
        transferId,
      };

      const toTx: Transaction = {
        ...stampCreate(),
        accountId: toAccount.id,
        kind: 'transfer',
        amountMinor: input.amountMinor,
        date,
        occurredAt,
        note: input.note,
        tags: [],
        attachments: [],
        transferId,
      };

      await this.transactionRepo.put(fromTx);
      await this.transactionRepo.put(toTx);

      return { transferId, from: fromTx, to: toTx };
    });
  }

  /**
   * Record a refund for a previous transaction.
   */
  async recordRefund(input: {
    originalTransactionId: ID;
    refundAmountMinor: number;
    date?: DateKey;
    note?: string;
  }): Promise<Transaction> {
    const originalTx = await this.transactionRepo.get(input.originalTransactionId);
    if (!originalTx) {
      throw new DomainError('NOT_FOUND', 'Original transaction not found');
    }

    validateRefund(originalTx, input.refundAmountMinor);

    // Check if already refunded
    const existingRefund = await this.transactionRepo.getRefundOf(originalTx.id);
    if (existingRefund) {
      throw new InvalidRefundError('Transaction already has a refund');
    }

    const refund: Transaction = {
      ...stampCreate(),
      accountId: originalTx.accountId,
      kind: 'refund',
      amountMinor: input.refundAmountMinor,
      date: input.date ?? currentZonedDateKey(deviceTimeZone()),
      occurredAt: Date.now(),
      categoryId: originalTx.categoryId,
      note: input.note,
      tags: [...originalTx.tags, 'refund'],
      attachments: [],
      refundOfTransactionId: originalTx.id,
    };

    await this.transactionRepo.put(refund);
    return refund;
  }

  /**
   * Update a transaction (safe - preserves ledger integrity).
   */
  async updateTransaction(
    id: ID,
    updates: Partial<
      Pick<
        Transaction,
        | 'date'
        | 'categoryId'
        | 'payee'
        | 'note'
        | 'tags'
        | 'cardId'
        | 'attachments'
      >
    >
  ): Promise<Transaction> {
    const existing = await this.transactionRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Transaction ${id} not found`);

    // Cannot edit transfer legs - must delete and recreate
    if (existing.kind === 'transfer') {
      throw new DomainError(
        'TRANSFER_EDIT_FORBIDDEN',
        'Cannot edit transfer transactions. Delete and recreate instead.'
      );
    }

    const updated: Transaction = {
      ...existing,
      ...updates,
      ...stampUpdate(existing),
    };

    await rwTransaction(this.db, ['transactions','receipts'], async () => {
      updated.attachments = await storeReceipts(this.db,updated.attachments);
      await this.transactionRepo.put(updated);
    });
    return updated;
  }

  /**
   * Delete a transaction (tombstone, with cascade for transfers).
   */
  async deleteTransaction(id: ID): Promise<void> {
    const existing = await this.transactionRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Transaction ${id} not found`);

    return rwTransaction(this.db, ['transactions'], async () => {
      if (existing.transferId) {
        // Delete both transfer legs
        const legs = await this.transactionRepo.getTransferLegs(existing.transferId);
        for (const leg of legs) {
          const tombstoned: Transaction = {
            ...leg,
            ...stampDelete(leg),
          };
          await this.transactionRepo.delete(tombstoned);
        }
      } else {
        const tombstoned: Transaction = {
          ...existing,
          ...stampDelete(existing),
        };
        await this.transactionRepo.delete(tombstoned);
      }
    });
  }

  // ===== Category Operations =====

  /**
   * Create a category.
   */
  async createCategory(input: {
    name: string;
    kind: 'income' | 'expense';
    parentId?: ID | null;
    icon?: string;
    color?: string;
    systemKey?: string;
  }): Promise<Category> {
    const categories = await this.categoryRepo.getByKind(input.kind);
    const sortOrder = categories.length;

    const category: Category = {
      ...stampCreate(),
      name: input.name,
      kind: input.kind,
      parentId: input.parentId ?? null,
      icon: input.icon ?? '📁',
      color: input.color ?? '#6b7280',
      sortOrder,
      systemKey: input.systemKey,
    };

    await this.categoryRepo.put(category);
    return category;
  }

  /**
   * Update a category.
   */
  async updateCategory(
    id: ID,
    updates: Partial<Pick<Category, 'name' | 'icon' | 'color' | 'parentId'>>
  ): Promise<Category> {
    const existing = await this.categoryRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Category ${id} not found`);

    const updated: Category = {
      ...existing,
      ...updates,
      ...stampUpdate(existing),
    };

    await this.categoryRepo.put(updated);
    return updated;
  }

  /**
   * Delete a category (tombstone).
   */
  async deleteCategory(id: ID): Promise<void> {
    const existing = await this.categoryRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Category ${id} not found`);

    // Check for transactions
    const txs = await this.transactionRepo.getAll();
    const hasTransactions = txs.some(t => t.categoryId === id);
    
    if (hasTransactions) {
      throw new DomainError(
        'CATEGORY_HAS_TRANSACTIONS',
        'Cannot delete category with transactions'
      );
    }

    const tombstoned: Category = {
      ...existing,
      ...stampDelete(existing),
    };

    await this.categoryRepo.delete(tombstoned);
  }

  // ===== Budget Operations =====

  /**
   * Create or update a budget for a period.
   */
  async setBudget(input: {
    periodKey: string;
    categoryId?: ID | null;
    limitMinor: number;
    rollover?: boolean;
  }): Promise<Budget> {
    assertSafeMinor(input.limitMinor);

    if (input.limitMinor <= 0) {
      throw new DomainError('INVALID_BUDGET', 'Budget limit must be positive');
    }

    const existing = input.categoryId
      ? await this.budgetRepo.getForCategoryInPeriod(input.periodKey, input.categoryId)
      : await this.budgetRepo.getOverallForPeriod(input.periodKey);

    if (existing) {
      const updated: Budget = {
        ...existing,
        limitMinor: input.limitMinor,
        rollover: input.rollover ?? existing.rollover,
        ...stampUpdate(existing),
      };

      await this.budgetRepo.put(updated);
      return updated;
    } else {
      const budget: Budget = {
        ...stampCreate(),
        periodKey: input.periodKey,
        categoryId: input.categoryId ?? null,
        limitMinor: input.limitMinor,
        rollover: input.rollover ?? false,
      };

      await this.budgetRepo.put(budget);
      return budget;
    }
  }

  /**
   * Delete a budget.
   */
  async deleteBudget(id: ID): Promise<void> {
    const existing = await this.budgetRepo.get(id);
    if (!existing) throw new DomainError('NOT_FOUND', `Budget ${id} not found`);

    const tombstoned: Budget = {
      ...existing,
      ...stampDelete(existing),
    };

    await this.budgetRepo.delete(tombstoned);
  }

  // Repository access for queries
  get accounts() {
    return this.accountRepo;
  }

  get cards() {
    return this.cardRepo;
  }

  get transactions() {
    return this.transactionRepo;
  }

  get categories() {
    return this.categoryRepo;
  }

  get budgets() {
    return this.budgetRepo;
  }
}
