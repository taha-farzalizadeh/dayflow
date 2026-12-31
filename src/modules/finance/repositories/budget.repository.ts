import type { Table } from 'dexie';
import type { Budget } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { ID } from '../../../core/domain/types';

/**
 * Budget repository for monthly budget management.
 */
export class BudgetRepository extends Repository<Budget> {
  constructor(table: Table<Budget, ID>) {
    super(table);
  }

  /**
   * Get budgets for a period.
   */
  async getByPeriod(periodKey: string): Promise<Budget[]> {
    return this.table
      .where('[periodKey+categoryId]')
      .between([periodKey, null], [periodKey, {}])
      .filter(isLive)
      .toArray();
  }

  /**
   * Get budget for a specific category in a period.
   */
  async getForCategoryInPeriod(
    periodKey: string,
    categoryId: ID
  ): Promise<Budget | undefined> {
    const budgets = await this.table
      .where('[periodKey+categoryId]')
      .equals([periodKey, categoryId])
      .filter(isLive)
      .toArray();
    
    return budgets[0];
  }

  /**
   * Get overall (category-less) budget for a period.
   */
  async getOverallForPeriod(periodKey: string): Promise<Budget | undefined> {
    const budgets = await this.getByPeriod(periodKey);
    return budgets.find(b => b.categoryId === null);
  }

  /**
   * Get all budgets for a category across periods.
   */
  async getByCategory(categoryId: ID): Promise<Budget[]> {
    return this.table
      .where('categoryId')
      .equals(categoryId)
      .filter(isLive)
      .toArray();
  }

  /**
   * Get budgets with rollover enabled.
   */
  async getRolloverBudgets(): Promise<Budget[]> {
    return this.table
      .filter(b => isLive(b) && b.rollover === true)
      .toArray();
  }

  /**
   * Check if budget exists for category in period.
   * (Named differently from BaseRepository.exists(id) to avoid an overload clash.)
   */
  async existsForPeriod(periodKey: string, categoryId: ID | null): Promise<boolean> {
    const budget = categoryId
      ? await this.getForCategoryInPeriod(periodKey, categoryId)
      : await this.getOverallForPeriod(periodKey);
    
    return budget !== undefined;
  }

  /**
   * Get recent budget periods.
   */
  async getRecentPeriods(limit = 12): Promise<string[]> {
    const budgets = await this.table.filter(isLive).toArray();
    const periods = new Set(budgets.map(b => b.periodKey));
    
    return Array.from(periods)
      .sort((a, b) => b.localeCompare(a))
      .slice(0, limit);
  }
}
