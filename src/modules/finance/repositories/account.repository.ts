import type { Table } from 'dexie';
import type { Account } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { CurrencyCode, ID } from '../../../core/domain/types';

/**
 * Account repository with finance-specific queries.
 */
export class AccountRepository extends Repository<Account> {
  constructor(table: Table<Account, ID>) {
    super(table);
  }

  /**
   * Get all active (non-archived) accounts.
   */
  async getActive(): Promise<Account[]> {
    return this.table
      .filter(a => isLive(a) && a.archivedAt === null)
      .sortBy('sortOrder');
  }

  /**
   * Get all archived accounts.
   */
  async getArchived(): Promise<Account[]> {
    return this.table
      .filter(a => isLive(a) && a.archivedAt !== null)
      .reverse()
      .sortBy('archivedAt');
  }

  /**
   * Get accounts by currency.
   */
  async getByCurrency(currency: CurrencyCode): Promise<Account[]> {
    return this.table
      .where('currency')
      .equals(currency)
      .filter(isLive)
      .sortBy('sortOrder');
  }

  /**
   * Get accounts included in net worth calculation.
   */
  async getIncludedInNetWorth(): Promise<Account[]> {
    return this.table
      .filter(a => isLive(a) && a.archivedAt === null && a.includeInNetWorth)
      .sortBy('sortOrder');
  }

  /**
   * Get accounts by kind.
   */
  async getByKind(kind: Account['kind']): Promise<Account[]> {
    return this.table
      .where('kind')
      .equals(kind)
      .filter(isLive)
      .sortBy('sortOrder');
  }

  /**
   * Search accounts by name.
   */
  async search(query: string): Promise<Account[]> {
    const lowerQuery = query.toLowerCase();
    return this.table
      .filter(a => isLive(a) && a.name.toLowerCase().includes(lowerQuery))
      .toArray();
  }

  /**
   * Check if account is archived.
   */
  async isArchived(id: ID): Promise<boolean> {
    const account = await this.get(id);
    return account ? account.archivedAt !== null : false;
  }
}
