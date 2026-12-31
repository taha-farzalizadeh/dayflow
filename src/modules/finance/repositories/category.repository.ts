import type { Table } from 'dexie';
import type { Category } from '../domain/schemas';
import { BaseRepository as Repository } from '../../../core/db/repository';
import { isLive } from '../../../core/sync/meta';
import type { ID } from '../../../core/domain/types';

/**
 * Category repository for income/expense categorization.
 */
export class CategoryRepository extends Repository<Category> {
  constructor(table: Table<Category, ID>) {
    super(table);
  }

  /**
   * Get categories by kind (income/expense).
   */
  async getByKind(kind: 'income' | 'expense'): Promise<Category[]> {
    return this.table
      .where('kind')
      .equals(kind)
      .filter(isLive)
      .sortBy('sortOrder');
  }

  /**
   * Get top-level categories (no parent).
   */
  async getTopLevel(): Promise<Category[]> {
    return this.table
      .filter(c => isLive(c) && c.parentId === null)
      .sortBy('sortOrder');
  }

  /**
   * Get subcategories of a parent.
   */
  async getSubcategories(parentId: ID): Promise<Category[]> {
    return this.table
      .where('parentId')
      .equals(parentId)
      .filter(isLive)
      .sortBy('sortOrder');
  }

  /**
   * Get system categories.
   */
  async getSystem(): Promise<Category[]> {
    return this.table
      .filter(c => isLive(c) && c.systemKey !== undefined)
      .sortBy('sortOrder');
  }

  /**
   * Get category by system key.
   */
  async getBySystemKey(systemKey: string): Promise<Category | undefined> {
    const cats = await this.table
      .filter(c => isLive(c) && c.systemKey === systemKey)
      .toArray();
    
    return cats[0];
  }

  /**
   * Search categories by name.
   */
  async search(query: string): Promise<Category[]> {
    const lowerQuery = query.toLowerCase();
    return this.table
      .filter(c => isLive(c) && c.name.toLowerCase().includes(lowerQuery))
      .toArray();
  }

  /**
   * Build category tree.
   */
  async getTree(kind?: 'income' | 'expense'): Promise<CategoryNode[]> {
    const categories = kind 
      ? await this.getByKind(kind)
      : await this.getAll();
    
    const categoryMap = new Map(categories.map(c => [c.id, c]));
    const roots: CategoryNode[] = [];
    const nodes = new Map<ID, CategoryNode>();

    // Create nodes
    for (const category of categories) {
      nodes.set(category.id, {
        category,
        children: [],
      });
    }

    // Build tree
    for (const category of categories) {
      const node = nodes.get(category.id)!;
      
      if (category.parentId) {
        const parent = nodes.get(category.parentId);
        if (parent) {
          parent.children.push(node);
        } else {
          // Parent not in filtered list - treat as root
          roots.push(node);
        }
      } else {
        roots.push(node);
      }
    }

    return roots;
  }
}

export interface CategoryNode {
  category: Category;
  children: CategoryNode[];
}
