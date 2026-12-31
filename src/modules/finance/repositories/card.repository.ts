import type { Table } from 'dexie';
import type { Card } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { ID } from '../../../core/domain/types';

/**
 * Card repository for bank/credit card management.
 * Security: NEVER stores full card numbers, CVVs, or PINs.
 */
export class CardRepository extends Repository<Card> {
  constructor(table: Table<Card, ID>) {
    super(table);
  }

  /**
   * Get all cards for an account.
   */
  async getByAccount(accountId: ID): Promise<Card[]> {
    return this.table
      .where('accountId')
      .equals(accountId)
      .filter(isLive)
      .sortBy('sortOrder');
  }

  /**
   * Get active cards for an account.
   */
  async getActiveByAccount(accountId: ID): Promise<Card[]> {
    const cards = await this.getByAccount(accountId);
    return cards.filter(c => !c.archivedAt && c.status === 'active');
  }

  /**
   * Get cards by status.
   */
  async getByStatus(status: Card['status']): Promise<Card[]> {
    return this.table
      .where('status')
      .equals(status)
      .filter(isLive)
      .sortBy('sortOrder');
  }

  /**
   * Get expired cards.
   */
  async getExpired(): Promise<Card[]> {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;

    return this.table
      .filter(c => {
        if (!isLive(c)) return false;
        if (!c.expiryYear || !c.expiryMonth) return false;
        
        return (
          c.expiryYear < currentYear ||
          (c.expiryYear === currentYear && c.expiryMonth < currentMonth)
        );
      })
      .toArray();
  }

  /**
   * Get cards expiring soon (within N months).
   */
  async getExpiringSoon(months = 3): Promise<Card[]> {
    const now = new Date();
    const targetDate = new Date(now);
    targetDate.setMonth(targetDate.getMonth() + months);
    
    const targetYear = targetDate.getFullYear();
    const targetMonth = targetDate.getMonth() + 1;

    return this.table
      .filter(c => {
        if (!isLive(c) || c.archivedAt || c.status !== 'active') return false;
        if (!c.expiryYear || !c.expiryMonth) return false;
        
        return (
          c.expiryYear < targetYear ||
          (c.expiryYear === targetYear && c.expiryMonth <= targetMonth)
        );
      })
      .toArray();
  }

  /**
   * Search cards by nickname or last 4 digits.
   */
  async search(query: string): Promise<Card[]> {
    const lowerQuery = query.toLowerCase();
    return this.table
      .filter(c => {
        if (!isLive(c)) return false;
        return (
          c.nickname.toLowerCase().includes(lowerQuery) ||
          Boolean(c.last4 && c.last4.includes(query))
        );
      })
      .toArray();
  }
}
