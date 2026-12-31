import type { DayflowDB } from '../../../core/db/database';
import { createRepository, type Repository } from '../../../core/db/repository';
import { rwTransaction } from '../../../core/db/transaction';
import { DomainError } from '../../../core/domain/errors';
import { uuidv7 } from '../../../core/domain/ids';
import { assertSafeMinor, toDelta } from '../../../core/domain/money';
import type { DateKey } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import {
  accountSchema, budgetSchema, categorySchema, debtSchema, installmentSchema,
  transactionSchema,
  type Account, type Budget, type Category, type Debt, type Installment, type Transaction,
} from '../domain/schemas';

export interface RecordEntryInput {
  accountId: string;
  kind: 'income' | 'expense' | 'opening';
  /** Positive magnitude (opening may be negative). Sign is derived here. */
  amountMinor: number;
  date: DateKey;
  categoryId?: string;
  note?: string;
  tags?: string[];
}

export interface TransferInput {
  occurredAt?: number;
  fromAccountId: string;
  toAccountId: string;
  amountMinor: number;
  date: DateKey;
  note?: string;
}

/** Explicit repo surface — keeps TS instantiation shallow (avoids TS2589). */
export interface FinanceRepos {
  accounts: Repository<Account>;
  transactions: Repository<Transaction>;
  categories: Repository<Category>;
  budgets: Repository<Budget>;
  debts: Repository<Debt>;
  installments: Repository<Installment>;
}

function createFinanceRepos(db: DayflowDB): FinanceRepos {
  const accounts = createRepository<Account>(db, 'accounts', accountSchema);
  const transactions = createRepository<Transaction>(db, 'transactions', transactionSchema);
  const categories = createRepository<Category>(db, 'categories', categorySchema);
  const budgets = createRepository<Budget>(db, 'budgets', budgetSchema);
  const debts = createRepository<Debt>(db, 'debts', debtSchema);
  const installments = createRepository<Installment>(db, 'installments', installmentSchema);
  return { accounts, transactions, categories, budgets, debts, installments };
}

export interface TransactionPatch {
  date?: DateKey;
  categoryId?: string;
  note?: string;
  tags?: string[];
  amountMinor?: number;
}

export interface PayInstallmentInput {
  installmentId: string;
  accountId: string;
  date: DateKey;
}

export interface TransferResult {
  transferId: string;
  legs: [Transaction, Transaction];
}

/**
 * Explicit service contract. Annotating the return type (instead of
 * ReturnType<typeof …> inference) keeps type resolution shallow —
 * the inferred-object chain otherwise trips TS2589 depth limits.
 */
export interface FinanceService extends FinanceRepos {
  recordEntry(input: RecordEntryInput): Promise<Transaction>;
  transfer(input: TransferInput): Promise<TransferResult>;
  updateTransaction(id: string, patch: TransactionPatch): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;
  payInstallment(input: PayInstallmentInput): Promise<Transaction>;
  deleteAccount(id: string): Promise<void>;
  archiveAccount(id: string): Promise<Account>;
}

/**
 * All financial writes live here — components never touch tables.
 * Multi-row invariants (transfer legs, installment payments) are enforced
 * inside single Dexie transactions: either every row lands, or none does.
 */
export function createFinanceService(db: DayflowDB): FinanceService {
  const { accounts, transactions, categories, budgets, debts, installments } =
    createFinanceRepos(db);

  async function requireUsableAccount(id: string): Promise<Account> {
    const account = await accounts.get(id);
    if (!account) throw new DomainError('NOT_FOUND', `Account ${id} not found`);
    if (account.archivedAt !== null) {
      throw new DomainError('ACCOUNT_ARCHIVED', `Account "${account.name}" is archived`);
    }
    return account;
  }

  return {
    accounts, transactions, categories, budgets, debts, installments,

    async recordEntry(input: RecordEntryInput): Promise<Transaction> {
      await requireUsableAccount(input.accountId);
      const delta = toDelta(input.kind, input.amountMinor);
      return transactions.create({
        accountId: input.accountId,
        kind: input.kind,
        amountMinor: delta,
        date: input.date,
        occurredAt: Date.now(),
        categoryId: input.categoryId,
        note: input.note,
        tags: input.tags ?? [],
      });
    },

    /** Two signed legs sharing a transferId, written atomically. */
    async transfer(input: TransferInput): Promise<{ transferId: string; legs: [Transaction, Transaction] }> {
      assertSafeMinor(input.amountMinor);
      if (input.amountMinor <= 0) {
        throw new DomainError('INVALID_AMOUNT', 'Transfer amount must be positive');
      }
      if (input.fromAccountId === input.toAccountId) {
        throw new DomainError('SAME_ACCOUNT_TRANSFER', 'Cannot transfer to the same account');
      }
      return rwTransaction(db, ['accounts', 'transactions'], async () => {
        const from = await requireUsableAccount(input.fromAccountId);
        const to = await requireUsableAccount(input.toAccountId);
        if (from.currency !== to.currency) {
          throw new DomainError('CURRENCY_MISMATCH', 'v1 transfers require matching currencies');
        }
        const transferId = uuidv7();
        const base = { kind: 'transfer' as const, date: input.date, occurredAt: input.occurredAt ?? Date.now(), tags: [], note: input.note, transferId };
        const out = await transactions.create({ ...base, accountId: from.id, amountMinor: -input.amountMinor });
        const inn = await transactions.create({ ...base, accountId: to.id, amountMinor: input.amountMinor });
        return { transferId, legs: [out, inn] as [Transaction, Transaction] };
      });
    },

    async updateTransaction(id: string, patch: TransactionPatch): Promise<Transaction> {
      const tx = await transactions.get(id);
      if (!tx) throw new DomainError('NOT_FOUND', `Transaction ${id} not found`);
      if (tx.paymentPart) throw new DomainError('VALIDATION','Edit linked payments through the obligation');
      if (tx.kind === 'transfer' && patch.amountMinor !== undefined) {
        // Editing one leg would break the pair invariant. Delete + recreate.
        throw new DomainError('TRANSFER_EDIT_FORBIDDEN', 'Delete the transfer and create a new one');
      }
      return transactions.update(id, patch);
    },

    /** Deleting a transfer tombstones BOTH legs; a payment unlinks its installment. */
    async deleteTransaction(id: string): Promise<void> {
      const tx = await transactions.get(id);
      if (!tx) throw new DomainError('NOT_FOUND', `Transaction ${id} not found`);
      if (tx.paymentPart) throw new DomainError('VALIDATION','Reverse linked payments through the obligation');
      await rwTransaction(db, ['transactions', 'installments'], async () => {
        if (tx.transferId) {
          const legs = await db.table<Transaction, string>('transactions')
            .where('transferId').equals(tx.transferId).filter(isLive).toArray();
          for (const leg of legs) await transactions.softDelete(leg.id);
        } else {
          if (tx.installmentId) {
            const inst = await installments.get(tx.installmentId);
            if (inst && inst.paidTransactionId === id) {
              await installments.update(inst.id, { paidTransactionId: null });
            }
          }
          await transactions.softDelete(id);
        }
      });
    },

    /** Expense transaction + installment link, atomically. Double-pay guarded. */
    async payInstallment(input: { installmentId: string; accountId: string; date: DateKey }): Promise<Transaction> {
      return rwTransaction(db, ['accounts', 'transactions', 'installments'], async () => {
        const inst = await installments.get(input.installmentId);
        if (!inst) throw new DomainError('NOT_FOUND', 'Installment not found');
        if (inst.paidBeforeTracking || inst.paidTransactionId !== null) {
          throw new DomainError('ALREADY_PAID', 'Installment is already paid');
        }
        await requireUsableAccount(input.accountId);
        const tx = await transactions.create({
          accountId: input.accountId, kind: 'expense',
          amountMinor: -inst.amountMinor, date: input.date, occurredAt: Date.now(),
          tags: [], installmentId: inst.id, debtId: inst.debtId,
        });
        await installments.update(inst.id, { paidTransactionId: tx.id });
        return tx;
      });
    },

    /** Accounts with ledger history can never be deleted — archive instead. */
    async deleteAccount(id: string): Promise<void> {
      const live = await db.table<Transaction, string>('transactions')
        .where('accountId').equals(id).filter(isLive).count();
      if (live > 0) {
        throw new DomainError('ACCOUNT_HAS_TRANSACTIONS', 'Archive the account instead of deleting it');
      }
      await accounts.softDelete(id);
    },

    async archiveAccount(id: string): Promise<Account> {
      return accounts.update(id, { archivedAt: Date.now() });
    },
  };
}
