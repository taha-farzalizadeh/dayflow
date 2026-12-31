import Dexie, { type Table } from 'dexie';
import type { Transaction } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { DateKey, ID } from '../../../core/domain/types';

/**
 * Transaction repository with comprehensive query methods.
 */
export class TransactionRepository extends Repository<Transaction> {
  constructor(table: Table<Transaction, ID>) {
    super(table);
  }

  /**
   * Get transactions for an account in date range.
   */
  async getByAccountInDateRange(
    accountId: ID,
    start: DateKey,
    end: DateKey
  ): Promise<Transaction[]> {
    return this.table
      .where('[accountId+date]')
      .between([accountId, start], [accountId, end], true, true)
      .filter(isLive)
      .toArray();
  }

  /**
   * Get all transactions for an account.
   */
  async getByAccount(accountId: ID): Promise<Transaction[]> {
    return this.table
      .where('[accountId+date]')
      .between([accountId, Dexie.minKey], [accountId, Dexie.maxKey])
      .filter(isLive)
      .toArray();
  }

  /**
   * Get transactions by kind in date range.
   */
  async getByKindInDateRange(
    kind: Transaction['kind'],
    start: DateKey,
    end: DateKey
  ): Promise<Transaction[]> {
    return this.table
      .where('[kind+date]')
      .between([kind, start], [kind, end], true, true)
      .filter(isLive)
      .toArray();
  }

  /**
   * Get transactions by category in date range.
   */
  async getByCategoryInDateRange(
    categoryId: ID,
    start: DateKey,
    end: DateKey
  ): Promise<Transaction[]> {
    return this.table
      .where('[categoryId+date]')
      .between([categoryId, start], [categoryId, end], true, true)
      .filter(isLive)
      .toArray();
  }

  /**
   * Get transactions by tags.
   */
  async getByTags(tags: string[]): Promise<Transaction[]> {
    if (tags.length === 0) return [];
    
    // Get transactions with first tag
    const txs = await this.table
      .where('tags')
      .equals(tags[0]!)
      .filter(isLive)
      .toArray();
    
    // Filter by remaining tags
    if (tags.length === 1) return txs;
    
    return txs.filter(t => 
      tags.every(tag => t.tags.includes(tag))
    );
  }

  /**
   * Get transfer legs by transferId.
   */
  async getTransferLegs(transferId: ID): Promise<Transaction[]> {
    return this.table
      .where('transferId')
      .equals(transferId)
      .filter(isLive)
      .toArray();
  }

  /**
   * Get transactions by card.
   */
  async getByCard(cardId: ID): Promise<Transaction[]> {
    return this.table
      .where('cardId')
      .equals(cardId)
      .filter(isLive)
      .toArray();
  }

  /**
   * Get refund transactions.
   */
  async getRefunds(): Promise<Transaction[]> {
    return this.table
      .where('kind')
      .equals('refund')
      .filter(isLive)
      .toArray();
  }

  /**
   * Get refund for a specific transaction.
   */
  async getRefundOf(transactionId: ID): Promise<Transaction | undefined> {
    const refunds = await this.table
      .where('refundOfTransactionId')
      .equals(transactionId)
      .filter(isLive)
      .toArray();
    
    return refunds[0];
  }

  /**
   * Get recurring transactions.
   */
  async getRecurring(): Promise<Transaction[]> {
    return this.table
      .filter(t => isLive(t) && t.isRecurring === true)
      .toArray();
  }

  /**
   * Get recent transactions (paginated).
   */
  async getRecent(limit = 50, offset = 0): Promise<Transaction[]> {
    const txs = await this.table
      .filter(isLive)
      .toArray();
    
    return txs
      .sort((a, b) => b.occurredAt - a.occurredAt)
      .slice(offset, offset + limit);
  }

  /**
   * Get transactions with attachments.
   */
  async getWithAttachments(): Promise<Transaction[]> {
    return this.table
      .filter(t => isLive(t) && Boolean(t.attachments && t.attachments.length > 0))
      .toArray();
  }

  /**
   * Search transactions by payee or note.
   */
  async search(query: string): Promise<Transaction[]> {
    const lowerQuery = query.toLowerCase();
    return this.table
      .filter(t => {
        if (!isLive(t)) return false;
        return (
          Boolean(t.payee && t.payee.toLowerCase().includes(lowerQuery)) ||
          Boolean(t.note && t.note.toLowerCase().includes(lowerQuery))
        );
      })
      .toArray();
  }

  /**
   * Get income transactions in date range.
   */
  async getIncomeInDateRange(start: DateKey, end: DateKey): Promise<Transaction[]> {
    return this.getByKindInDateRange('income', start, end);
  }

  /**
   * Get expense transactions in date range.
   */
  async getExpensesInDateRange(start: DateKey, end: DateKey): Promise<Transaction[]> {
    return this.getByKindInDateRange('expense', start, end);
  }

  /**
   * Get opening balance transaction for an account.
   */
  async getOpeningBalance(accountId: ID): Promise<Transaction | undefined> {
    const txs = await this.table
      .where('accountId')
      .equals(accountId)
      .filter(t => isLive(t) && t.kind === 'opening')
      .toArray();
    
    return txs[0];
  }

  /**
   * Check if a transaction has been refunded.
   */
  async hasRefund(transactionId: ID): Promise<boolean> {
    const refund = await this.getRefundOf(transactionId);
    return refund !== undefined;
  }

  /**
   * Get transactions count for an account.
   */
  async countByAccount(accountId: ID): Promise<number> {
    return this.table
      .where('accountId')
      .equals(accountId)
      .filter(isLive)
      .count();
  }
}
