import type { DayflowDB } from '../../../core/db/database';
import { createRepository, type Repository } from '../../../core/db/repository';
import { rwTransaction } from '../../../core/db/transaction';
import { DomainError } from '../../../core/domain/errors';
import { assertSafeMinor } from '../../../core/domain/money';
import type { ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import { favoriteItemSchema, shoppingItemSchema, shoppingListSchema, SHOPPING_FAVORITES_KEY, type FavoriteItem, type ShoppingItem, type ShoppingList } from '../domain/schemas';
import {
  buildSuggestions, categorizeItem, computeListTotals, findOpenDuplicate,
  normalizeItemName, type ListTotals, type Suggestion,
} from '../domain/shopping-rules';

/**
 * Shopping service — lists, ultra-fast item entry (name-only minimum with
 * auto-categorization + duplicate guard), one-tap completion, purchase
 * recording with optional finance/task links (plain FKs per doc 02),
 * templates, favorites and derived read models. Everything runs locally on
 * IndexedDB → offline-first by construction.
 */

export interface AddItemInput {
  name: string;
  qty?: number;
  unit?: string;
  estimatedPriceMinor?: number;
  /** Omitted → auto-categorized from the name. */
  category?: string;
  /** Bypass the duplicate guard (templates use this). Default false. */
  force?: boolean;
}

export interface PurchaseInput {
  /** Optional link to the finance ledger transaction paying for it. */
  transactionId?: ID;
  /** Actual total replaces the estimate once recorded. */
  totalPriceMinor?: number;
  taskId?: ID;
}

export interface ListSummary extends ListTotals {}

/** Explicit contract keeps TS resolution shallow (codebase convention). */
export interface ShoppingService {
  lists: Repository<ShoppingList>;
  items: Repository<ShoppingItem>;
  // ── Lists ──
  createList(name: string): Promise<ShoppingList>;
  renameList(id: ID, name: string): Promise<ShoppingList>;
  archiveList(id: ID): Promise<ShoppingList>;
  unarchiveList(id: ID): Promise<ShoppingList>;
  deleteList(id: ID): Promise<void>;
  listLists(opts?: { includeTemplates?: boolean }): Promise<ShoppingList[]>;
  // ── Items ──
  addItem(listId: ID, input: AddItemInput): Promise<ShoppingItem>;
  addMany(listId: ID, inputs: AddItemInput[]): Promise<ShoppingItem[]>;
  /** One-tap completion: stamps purchasedAt on check, clears it on uncheck. */
  checkItem(itemId: ID, checked?: boolean): Promise<ShoppingItem>;
  /** Check + record what it actually cost / which transaction paid for it. */
  recordPurchase(itemId: ID, input?: PurchaseInput): Promise<ShoppingItem>;
  setItemDetails(itemId: ID, patch: Partial<Pick<ShoppingItem, 'name' | 'qty' | 'unit' | 'estimatedPriceMinor' | 'category' | 'sortOrder' | 'taskId'>>): Promise<ShoppingItem>;
  removeItem(itemId: ID): Promise<void>;
  /** Soft-delete all checked items (purchase history survives via tombstones). */
  clearPurchased(listId: ID): Promise<number>;
  // ── Templates ──
  saveAsTemplate(sourceListId: ID, name: string): Promise<ShoppingList>;
  applyTemplate(templateId: ID, targetListId: ID): Promise<ShoppingItem[]>;
  // ── Favorites (settings KV) ──
  listFavorites(): Promise<FavoriteItem[]>;
  addFavorite(favorite: FavoriteItem): Promise<FavoriteItem[]>;
  removeFavorite(name: string): Promise<FavoriteItem[]>;
  // ── Read models ──
  listItems(listId: ID, opts?: { includeChecked?: boolean }): Promise<ShoppingItem[]>;
  listSummary(listId: ID): Promise<ListSummary>;
  suggestions(query: string, limit?: number): Promise<Suggestion[]>;
  recentItems(limit?: number): Promise<ShoppingItem[]>;
  purchaseHistory(limit?: number): Promise<ShoppingItem[]>;
}

// ─── Implementation ──────────────────────────────────────────────────────────

interface SettingsRow {
  key: string;
  value: unknown;
}

export function createShoppingService(db: DayflowDB): ShoppingService {
  const lists = createRepository<ShoppingList>(db, 'shoppingLists', shoppingListSchema);
  const items = createRepository<ShoppingItem>(db, 'shoppingItems', shoppingItemSchema);

  async function requireList(id: ID): Promise<ShoppingList> {
    const list = await lists.get(id);
    if (!list) throw new DomainError('NOT_FOUND', `Shopping list ${id} not found`);
    return list;
  }

  async function requireItemList(id: ID): Promise<ShoppingList & { item: ShoppingItem }> {
    const item = await items.get(id);
    if (!item) throw new DomainError('NOT_FOUND', `Shopping item ${id} not found`);
    const list = await requireList(item.listId);
    return { ...list, item };
  }

  /** Items of a list ordered for display (sortOrder, then creation order). */
  async function itemsOf(listId: ID, includeChecked = true): Promise<ShoppingItem[]> {
    const rows = await db.table<ShoppingItem, ID>('shoppingItems')
      .where('listId').equals(listId).filter(isLive).toArray();
    return rows
      .filter((i) => includeChecked || !i.checked)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  }

  async function nextSortOrder(listId: ID): Promise<number> {
    const rows = await db.table<ShoppingItem, ID>('shoppingItems')
      .where('listId').equals(listId).filter(isLive).toArray();
    return rows.reduce((max, i) => Math.max(max, i.sortOrder), -1) + 1;
  }

  /** Fast-path item creation shared by addItem / addMany / templates. */
  async function createItem(listId: ID, input: AddItemInput, sortOrder: number): Promise<ShoppingItem> {
    const name = normalizeItemName(input.name);
    if (!name) throw new DomainError('VALIDATION', 'Item name cannot be empty');
    if (input.estimatedPriceMinor !== undefined) assertSafeMinor(input.estimatedPriceMinor);

    if (!input.force) {
      const siblings = await db.table<ShoppingItem, ID>('shoppingItems')
        .where('listId').equals(listId).filter(isLive).toArray();
      const dupe = findOpenDuplicate(siblings, name);
      if (dupe !== undefined) {
        throw new DomainError(
          'DUPLICATE_ITEM',
          `"${name}" is already on this list (unchecked). Pass force:true to add anyway.`,
          { existingName: dupe },
        );
      }
    }

    return items.create({
      listId,
      name,
      qty: input.qty,
      unit: input.unit,
      estimatedPriceMinor: input.estimatedPriceMinor,
      category: input.category ?? categorizeItem(name),
      checked: false,
      sortOrder,
    });
  }

  /** Purchased items (checked + timestamped), newest first; tombstones included. */
  async function purchasedItems(opts: { liveOnly: boolean; limit: number }): Promise<ShoppingItem[]> {
    const all = await db.table<ShoppingItem, ID>('shoppingItems').toArray();
    return all
      .filter((i) => i.checked && i.purchasedAt !== undefined && (!opts.liveOnly || isLive(i)))
      .sort((a, b) => (b.purchasedAt ?? 0) - (a.purchasedAt ?? 0))
      .slice(0, opts.limit);
  }

  /** Favorites live in the settings KV table — no new table, no migration. */
  async function readFavorites(): Promise<FavoriteItem[]> {
    const row = await db.table<SettingsRow, string>('settings').get(SHOPPING_FAVORITES_KEY);
    if (!row?.value) return [];
    const parsed = row.value;
    if (!Array.isArray(parsed)) return [];
    const result = favoriteItemSchema.array().safeParse(parsed);
    return result.success ? result.data : [];
  }

  async function writeFavorites(favorites: FavoriteItem[]): Promise<FavoriteItem[]> {
    const cleaned = favoriteItemSchema.array().parse(favorites);
    await db.table('settings').put({ key: SHOPPING_FAVORITES_KEY, value: cleaned });
    return cleaned;
  }

  return {
    lists,
    items,

    // ── Lists ──

    async createList(name): Promise<ShoppingList> {
      const trimmed = normalizeItemName(name);
      if (!trimmed) throw new DomainError('VALIDATION', 'List name cannot be empty');
      return lists.create({ name: trimmed, archivedAt: null });
    },

    async renameList(id, name): Promise<ShoppingList> {
      await requireList(id);
      const trimmed = normalizeItemName(name);
      if (!trimmed) throw new DomainError('VALIDATION', 'List name cannot be empty');
      return lists.update(id, { name: trimmed });
    },

    async archiveList(id): Promise<ShoppingList> {
      await requireList(id);
      return lists.update(id, { archivedAt: Date.now() });
    },

    async unarchiveList(id): Promise<ShoppingList> {
      await requireList(id);
      return lists.update(id, { archivedAt: null });
    },

    /** Tombstones the list AND its items together (atomic). */
    async deleteList(id): Promise<void> {
      await requireList(id);
      await rwTransaction(db, ['shoppingLists', 'shoppingItems'], async () => {
        const children = await db.table<ShoppingItem, ID>('shoppingItems')
          .where('listId').equals(id).filter(isLive).toArray();
        for (const child of children) await items.softDelete(child.id);
        await lists.softDelete(id);
      });
    },

    async listLists(opts): Promise<ShoppingList[]> {
      const rows = (await lists.getAll()).filter((l) =>
        opts?.includeTemplates ? true : !l.isTemplate,
      );
      return rows.sort((a, b) => {
        const aArchived = a.archivedAt !== null ? 1 : 0;
        const bArchived = b.archivedAt !== null ? 1 : 0;
        if (aArchived !== bArchived) return aArchived - bArchived;
        return a.updatedAt - b.updatedAt;
      });
    },

    // ── Items ──

    /** Fast entry: name is the only required field (keyboard-first UX). */
    async addItem(listId, input): Promise<ShoppingItem> {
      const list = await requireList(listId);
      if (list.isTemplate) {
        throw new DomainError('VALIDATION', 'Template lists are read-only blueprints');
      }
      if (list.archivedAt !== null) {
        throw new DomainError('VALIDATION', 'Archived lists accept no items');
      }
      return createItem(listId, input, await nextSortOrder(listId));
    },

    /** Bulk add in one atomic pass (template application uses this shape). */
    async addMany(listId, inputs): Promise<ShoppingItem[]> {
      const list = await requireList(listId);
      if (list.archivedAt !== null) {
        throw new DomainError('VALIDATION', 'Archived lists accept no items');
      }
      let cursor = await nextSortOrder(listId);
      return rwTransaction(db, ['shoppingItems'], async () => {
        const rows: ShoppingItem[] = [];
        for (const input of inputs) {
          rows.push(await createItem(listId, input, cursor++));
        }
        return rows;
      });
    },

    /** One-tap completion — the mobile shopping-mode core interaction. */
    async checkItem(itemId, checked = true): Promise<ShoppingItem> {
      await requireItemList(itemId);
      return items.update(itemId, {
        checked,
        purchasedAt: checked ? Date.now() : undefined,
      });
    },

    /** Record what an item actually cost / which ledger transaction paid. */
    async recordPurchase(itemId, input = {}): Promise<ShoppingItem> {
      await requireItemList(itemId);
      if (input.totalPriceMinor !== undefined) assertSafeMinor(input.totalPriceMinor);
      return items.update(itemId, {
        checked: true,
        purchasedAt: Date.now(),
        // Price/task/tx links are stamped ONLY when provided — estimates persist.
        ...(input.totalPriceMinor !== undefined ? { estimatedPriceMinor: input.totalPriceMinor } : {}),
        ...(input.transactionId !== undefined ? { transactionId: input.transactionId } : {}),
        ...(input.taskId !== undefined ? { taskId: input.taskId } : {}),
      });
    },

    async setItemDetails(itemId, patch): Promise<ShoppingItem> {
      await requireItemList(itemId);
      if (patch.name !== undefined) {
        const normalized = normalizeItemName(patch.name);
        if (!normalized) throw new DomainError('VALIDATION', 'Item name cannot be empty');
        return items.update(itemId, { ...patch, name: normalized });
      }
      return items.update(itemId, patch);
    },

    async removeItem(itemId): Promise<void> {
      await requireItemList(itemId);
      await items.softDelete(itemId);
    },

    /** Soft-delete checked items; history queries still see tombstones. */
    async clearPurchased(listId): Promise<number> {
      await requireList(listId);
      return rwTransaction(db, ['shoppingItems'], async () => {
        const done = await db.table<ShoppingItem, ID>('shoppingItems')
          .where('listId').equals(listId).filter((i) => isLive(i) && i.checked).toArray();
        for (const item of done) await items.softDelete(item.id);
        return done.length;
      });
    },

    // ── Templates ──

    /** Snapshot a list's item blueprint as a reusable template (atomic copy). */
    async saveAsTemplate(sourceListId, name): Promise<ShoppingList> {
      const source = await requireList(sourceListId);
      const trimmed = normalizeItemName(name);
      if (!trimmed) throw new DomainError('VALIDATION', 'Template name cannot be empty');
      const blueprint = await itemsOf(sourceListId);
      return rwTransaction(db, ['shoppingLists', 'shoppingItems'], async () => {
        const template = await lists.create({ name: trimmed, archivedAt: null, isTemplate: true });
        let cursor = 0;
        for (const item of blueprint) {
          await items.create({
            listId: template.id,
            name: item.name,
            qty: item.qty,
            unit: item.unit,
            estimatedPriceMinor: item.estimatedPriceMinor,
            category: item.category,
            checked: false,
            sortOrder: cursor++,
          });
        }
        return template;
      });
    },

    /** Clone a template's items into a real list (duplicates allowed by design). */
    async applyTemplate(templateId, targetListId): Promise<ShoppingItem[]> {
      const template = await requireList(templateId);
      if (!template.isTemplate) {
        throw new DomainError('VALIDATION', 'Only template lists can be applied');
      }
      const target = await requireList(targetListId);
      if (target.archivedAt !== null || target.isTemplate) {
        throw new DomainError('VALIDATION', 'Target must be an active, non-template list');
      }
      const blueprint = await itemsOf(templateId);
      let cursor = await nextSortOrder(targetListId);
      return rwTransaction(db, ['shoppingItems'], async () => {
        const rows: ShoppingItem[] = [];
        for (const item of blueprint) {
          rows.push(await createItem(targetListId, {
            name: item.name, qty: item.qty, unit: item.unit,
            estimatedPriceMinor: item.estimatedPriceMinor,
            category: item.category, force: true,
          }, cursor++));
        }
        return rows;
      });
    },

    // ── Favorites (settings KV) ──

    async listFavorites(): Promise<FavoriteItem[]> {
      return readFavorites();
    },

    async addFavorite(favorite): Promise<FavoriteItem[]> {
      const current = await readFavorites();
      const entry = favoriteItemSchema.parse({
        ...favorite,
        name: normalizeItemName(favorite.name),
        category: favorite.category ?? categorizeItem(favorite.name),
      });
      const deduped = current.filter((f) => f.name.toLocaleLowerCase() !== entry.name.toLocaleLowerCase());
      return writeFavorites([entry, ...deduped]);
    },

    async removeFavorite(name): Promise<FavoriteItem[]> {
      const current = await readFavorites();
      const target = normalizeItemName(name).toLocaleLowerCase();
      return writeFavorites(current.filter((f) => f.name.toLocaleLowerCase() !== target));
    },

    // ── Read models ──

    async listItems(listId, opts): Promise<ShoppingItem[]> {
      await requireList(listId);
      return itemsOf(listId, opts?.includeChecked ?? true);
    },

    async listSummary(listId): Promise<ListSummary> {
      await requireList(listId);
      return computeListTotals(await itemsOf(listId));
    },

    /**
     * Autocomplete pool: favorites first, then recently used/purchased item
     * names (live + tombstoned rows, newest purchases lead). Prefix matches
     * outrank substring matches — keyboard-friendly ranking.
     */
    async suggestions(query, limit = 8): Promise<Suggestion[]> {
      const favorites = (await readFavorites()).map((f) => f.name);
      const recentNames = (await purchasedItems({ liveOnly: false, limit: 200 })).map((i) => i.name);
      const pool: string[] = [];
      const seen = new Set<string>();
      for (const name of [...favorites, ...recentNames]) {
        const key = name.toLocaleLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        pool.push(name);
      }
      return buildSuggestions(pool, query, limit);
    },

    /** Most recently completed items (purchasedAt desc), live rows only. */
    async recentItems(limit = 20): Promise<ShoppingItem[]> {
      return purchasedItems({ liveOnly: true, limit });
    },

    /** Purchase history INCLUDES cleared (tombstoned) purchased items. */
    async purchaseHistory(limit = 50): Promise<ShoppingItem[]> {
      return purchasedItems({ liveOnly: false, limit });
    },
  };
}