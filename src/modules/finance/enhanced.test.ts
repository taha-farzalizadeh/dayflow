import { describe, it, expect, beforeEach } from 'vitest';
import { DayflowDB } from '../../core/db/database';
import { FinanceEnhancedService } from './services/finance-enhanced.service';
import { isDomainError } from '../../core/domain/errors';
import {
  accountBalance,
  periodSummary,
  categoryBreakdown,
  budgetProgress,
  currentPeriodKey,
} from './index';
import 'fake-indexeddb/auto';

describe('FinanceEnhancedService', () => {
  let db: DayflowDB;
  let service: FinanceEnhancedService;

  beforeEach(async () => {
    db = new DayflowDB(`test-${Math.random()}`);
    await db.open();
    service = new FinanceEnhancedService(db);
  });

  describe('Account Management', () => {
    it('creates account with opening balance', async () => {
      const account = await service.createAccount({
        name: 'Checking',
        kind: 'bank',
        currency: 'IRR',
        last4: '0123',
        openingBalanceMinor: 100_000,
      });

      expect(account.name).toBe('Checking');
      expect(account.last4).toBe('0123');
      expect(account.kind).toBe('bank');
      
      const balance = await accountBalance(db, account.id);
      expect(balance).toBe(100_000);
    });

    it('creates credit card account with limit', async () => {
      const account = await service.createAccount({
        name: 'Credit Card',
        kind: 'credit',
        currency: 'IRR',
        creditLimitMinor: 50_000_000,
      });

      expect(account.creditLimitMinor).toBe(50_000_000);
    });

    it('rejects credit account without limit', async () => {
      await expect(
        service.createAccount({
          name: 'Bad Credit',
          kind: 'credit',
          currency: 'IRR',
        })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'MISSING_CREDIT_LIMIT'));
    });

    it('archives and unarchives accounts', async () => {
      const account = await service.createAccount({
        name: 'Savings',
        kind: 'savings',
        currency: 'IRR',
      });

      await service.archiveAccount(account.id);
      const archived = await service.accounts.get(account.id);
      expect(archived?.archivedAt).not.toBeNull();

      await service.unarchiveAccount(account.id);
      const unarchived = await service.accounts.get(account.id);
      expect(unarchived?.archivedAt).toBeNull();
    });

    it('prevents deletion of accounts with transactions', async () => {
      const account = await service.createAccount({
        name: 'Wallet',
        kind: 'wallet',
        currency: 'IRR',
      });

      await service.recordQuickTransaction({
        accountId: account.id,
        kind: 'income',
        amountMinor: 10_000,
      });

      await expect(service.deleteAccount(account.id))
        .rejects.toSatisfy((e: unknown) => isDomainError(e, 'ACCOUNT_HAS_TRANSACTIONS'));
    });
  });

  describe('Card Management', () => {
    it('creates and manages cards', async () => {
      const account = await service.createAccount({
        name: 'Bank Account',
        kind: 'bank',
        currency: 'IRR',
      });

      const card = await service.createCard({
        accountId: account.id,
        nickname: 'Main Card',
        last4: '1234',
        expiryMonth: 12,
        expiryYear: new Date().getFullYear() + 1,
        status: 'active',
      });

      expect(card.nickname).toBe('Main Card');
      expect(card.last4).toBe('1234');
      expect(card.status).toBe('active');
    });

    it('rejects expired cards', async () => {
      const account = await service.createAccount({
        name: 'Bank',
        kind: 'bank',
        currency: 'IRR',
      });

      await expect(
        service.createCard({
          accountId: account.id,
          nickname: 'Expired',
          expiryMonth: 1,
          expiryYear: 2020,
          status: 'active',
        })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'CARD_EXPIRED'));
    });

    it('validates last4 format', async () => {
      const account = await service.createAccount({
        name: 'Bank',
        kind: 'bank',
        currency: 'IRR',
      });

      await expect(
        service.createCard({
          accountId: account.id,
          nickname: 'Invalid',
          last4: '12', // Must be 4 digits
          status: 'active',
        })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'INVALID_LAST4'));
    });
  });

  describe('Transaction Management', () => {
    it('records quick transaction with minimal fields', async () => {
      const account = await service.createAccount({
        name: 'Wallet',
        kind: 'wallet',
        currency: 'IRR',
      });

      const tx = await service.recordQuickTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 5_000,
      });

      expect(tx.kind).toBe('expense');
      expect(tx.amountMinor).toBe(-5_000); // Negative for expense
      
      const balance = await accountBalance(db, account.id);
      expect(balance).toBe(-5_000);
    });

    it('records full transaction with all fields', async () => {
      const account = await service.createAccount({
        name: 'Checking',
        kind: 'bank',
        currency: 'IRR',
      });

      const category = await service.createCategory({
        name: 'Groceries',
        kind: 'expense',
      });

      const tx = await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 25_000,
        categoryId: category.id,
        payee: 'Supermarket',
        note: 'Weekly groceries',
        tags: ['food', 'weekly'],
      });

      expect(tx.categoryId).toBe(category.id);
      expect(tx.payee).toBe('Supermarket');
      expect(tx.tags).toEqual(['food', 'weekly']);
    });

    it('detects duplicate transactions', async () => {
      const account = await service.createAccount({
        name: 'Bank',
        kind: 'bank',
        currency: 'IRR',
      });

      await service.recordQuickTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 1_000,
      });

      // Immediate duplicate should be rejected
      await expect(
        service.recordQuickTransaction({
          accountId: account.id,
          kind: 'expense',
          amountMinor: 1_000,
        })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'DUPLICATE_TRANSACTION'));
    });

    it('records transfers correctly', async () => {
      const checking = await service.createAccount({
        name: 'Checking',
        kind: 'bank',
        currency: 'IRR',
        openingBalanceMinor: 100_000,
      });

      const savings = await service.createAccount({
        name: 'Savings',
        kind: 'savings',
        currency: 'IRR',
      });

      const { from, to } = await service.recordTransfer({
        fromAccountId: checking.id,
        toAccountId: savings.id,
        amountMinor: 30_000,
      });

      expect(from.amountMinor).toBe(-30_000);
      expect(to.amountMinor).toBe(30_000);
      expect(from.transferId).toBe(to.transferId);

      const checkingBalance = await accountBalance(db, checking.id);
      const savingsBalance = await accountBalance(db, savings.id);
      
      expect(checkingBalance).toBe(70_000);
      expect(savingsBalance).toBe(30_000);
    });

    it('prevents cross-currency transfers', async () => {
      const irr = await service.createAccount({
        name: 'IRR Account',
        kind: 'bank',
        currency: 'IRR',
      });

      const usd = await service.createAccount({
        name: 'USD Account',
        kind: 'bank',
        currency: 'USD',
      });

      await expect(
        service.recordTransfer({
          fromAccountId: irr.id,
          toAccountId: usd.id,
          amountMinor: 1_000,
        })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'CURRENCY_MISMATCH'));
    });

    it('records and validates refunds', async () => {
      const account = await service.createAccount({
        name: 'Credit Card',
        kind: 'credit',
        currency: 'IRR',
        creditLimitMinor: 10_000_000,
      });

      const original = await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 10_000,
        payee: 'Store',
      });

      const refund = await service.recordRefund({
        originalTransactionId: original.id,
        refundAmountMinor: 10_000,
        note: 'Product return',
      });

      expect(refund.kind).toBe('refund');
      expect(refund.amountMinor).toBe(10_000); // Positive
      expect(refund.refundOfTransactionId).toBe(original.id);

      const balance = await accountBalance(db, account.id);
      expect(balance).toBe(0); // -10000 + 10000
    });

    it('prevents refund exceeding original amount', async () => {
      const account = await service.createAccount({
        name: 'Bank',
        kind: 'bank',
        currency: 'IRR',
      });

      const original = await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 5_000,
      });

      await expect(
        service.recordRefund({
          originalTransactionId: original.id,
          refundAmountMinor: 10_000, // More than original
        })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'INVALID_REFUND'));
    });

    it('updates transaction metadata safely', async () => {
      const account = await service.createAccount({
        name: 'Wallet',
        kind: 'wallet',
        currency: 'IRR',
      });

      const category = await service.createCategory({
        name: 'Shopping',
        kind: 'expense',
      });

      const tx = await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 2_000,
        note: 'Original note',
      });

      const updated = await service.updateTransaction(tx.id, {
        categoryId: category.id,
        note: 'Updated note',
        tags: ['updated'],
      });

      expect(updated.categoryId).toBe(category.id);
      expect(updated.note).toBe('Updated note');
      expect(updated.tags).toEqual(['updated']);
      
      // Amount unchanged
      expect(updated.amountMinor).toBe(tx.amountMinor);
    });

    it('prevents editing transfer transactions', async () => {
      const a1 = await service.createAccount({
        name: 'A1',
        kind: 'bank',
        currency: 'IRR',
      });
      
      const a2 = await service.createAccount({
        name: 'A2',
        kind: 'bank',
        currency: 'IRR',
      });

      const { from } = await service.recordTransfer({
        fromAccountId: a1.id,
        toAccountId: a2.id,
        amountMinor: 1_000,
      });

      await expect(
        service.updateTransaction(from.id, { note: 'New note' })
      ).rejects.toSatisfy((e: unknown) => isDomainError(e, 'TRANSFER_EDIT_FORBIDDEN'));
    });

    it('deletes transfer legs atomically', async () => {
      const a1 = await service.createAccount({
        name: 'A1',
        kind: 'bank',
        currency: 'IRR',
        openingBalanceMinor: 50_000,
      });
      
      const a2 = await service.createAccount({
        name: 'A2',
        kind: 'bank',
        currency: 'IRR',
      });

      const { from } = await service.recordTransfer({
        fromAccountId: a1.id,
        toAccountId: a2.id,
        amountMinor: 10_000,
      });

      await service.deleteTransaction(from.id);

      // Both legs deleted
      const b1 = await accountBalance(db, a1.id);
      const b2 = await accountBalance(db, a2.id);
      
      expect(b1).toBe(50_000); // Transfer reversed
      expect(b2).toBe(0);
    });
  });

  describe('Budget Management', () => {
    it('creates and tracks budgets', async () => {
      const account = await service.createAccount({
        name: 'Checking',
        kind: 'bank',
        currency: 'IRR',
      });

      const category = await service.createCategory({
        name: 'Food',
        kind: 'expense',
      });

      const periodKey = currentPeriodKey();
      
      await service.setBudget({
        periodKey,
        categoryId: category.id,
        limitMinor: 100_000,
      });

      await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 30_000,
        categoryId: category.id,
      });

      const progress = await budgetProgress(db, periodKey);
      const foodBudget = progress.find(p => p.budget.categoryId === category.id);

      expect(foodBudget).toBeDefined();
      expect(foodBudget!.spentMinor).toBe(30_000);
      expect(foodBudget!.remainingMinor).toBe(70_000);
      expect(foodBudget!.percentageUsed).toBe(30);
      expect(foodBudget!.isExceeded).toBe(false);
    });

    it('detects budget exceeded', async () => {
      const account = await service.createAccount({
        name: 'Bank',
        kind: 'bank',
        currency: 'IRR',
      });

      const category = await service.createCategory({
        name: 'Entertainment',
        kind: 'expense',
      });

      const periodKey = currentPeriodKey();
      
      await service.setBudget({
        periodKey,
        categoryId: category.id,
        limitMinor: 50_000,
      });

      await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 60_000,
        categoryId: category.id,
      });

      const progress = await budgetProgress(db, periodKey);
      const entBudget = progress.find(p => p.budget.categoryId === category.id);

      expect(entBudget!.isExceeded).toBe(true);
      expect(entBudget!.spentMinor).toBe(60_000);
    });
  });

  describe('Reports and Analytics', () => {
    it('generates period summary', async () => {
      const account = await service.createAccount({
        name: 'Main',
        kind: 'bank',
        currency: 'IRR',
      });

      const periodKey = currentPeriodKey();

      await service.recordTransaction({
        accountId: account.id,
        kind: 'income',
        amountMinor: 100_000,
      });

      await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 30_000,
      });

      const summary = await periodSummary(db, periodKey);

      expect(summary.incomeMinor).toBe(100_000);
      expect(summary.expenseMinor).toBe(30_000);
      expect(summary.netMinor).toBe(70_000);
    });

    it('generates category breakdown', async () => {
      const account = await service.createAccount({
        name: 'Bank',
        kind: 'bank',
        currency: 'IRR',
      });

      const food = await service.createCategory({
        name: 'Food',
        kind: 'expense',
      });

      const transport = await service.createCategory({
        name: 'Transport',
        kind: 'expense',
      });

      const periodKey = currentPeriodKey();

      await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 60_000,
        categoryId: food.id,
      });

      await service.recordTransaction({
        accountId: account.id,
        kind: 'expense',
        amountMinor: 40_000,
        categoryId: transport.id,
      });

      const breakdown = await categoryBreakdown(db, periodKey);

      expect(breakdown).toHaveLength(2);
      expect(breakdown[0]!.amountMinor).toBe(60_000); // Sorted by amount
      expect(breakdown[0]!.percentage).toBe(60);
      expect(breakdown[1]!.amountMinor).toBe(40_000);
      expect(breakdown[1]!.percentage).toBe(40);
    });

    it('excludes transfers from income/expense totals', async () => {
      const a1 = await service.createAccount({
        name: 'A1',
        kind: 'bank',
        currency: 'IRR',
      });

      const a2 = await service.createAccount({
        name: 'A2',
        kind: 'bank',
        currency: 'IRR',
      });

      const periodKey = currentPeriodKey();

      await service.recordTransaction({
        accountId: a1.id,
        kind: 'income',
        amountMinor: 50_000,
      });

      await service.recordTransfer({
        fromAccountId: a1.id,
        toAccountId: a2.id,
        amountMinor: 10_000,
      });

      const summary = await periodSummary(db, periodKey);

      // Transfer not counted in income/expense
      expect(summary.incomeMinor).toBe(50_000);
      expect(summary.expenseMinor).toBe(0);
    });
  });
});
