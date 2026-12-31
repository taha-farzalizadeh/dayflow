import { z } from 'zod/v4';
import { epochMsSchema, idSchema, syncMetaShape } from '../../../core/domain/types';

export const shoppingListSchema = z.object({
  ...syncMetaShape,
  name: z.string().min(1),
  archivedAt: epochMsSchema.nullable(),
  /** Template lists are reusable item blueprints, not active shopping lists. */
  isTemplate: z.boolean().optional(),
});
export type ShoppingList = z.infer<typeof shoppingListSchema>;

export const shoppingItemSchema = z.object({
  ...syncMetaShape,
  listId: idSchema,
  name: z.string().min(1),
  qty: z.number().positive().optional(),
  unit: z.string().optional(),
  /** Estimated per-unit price in minor units (0 decimals handled upstream). */
  estimatedPriceMinor: z.number().int().nonnegative().optional(),
  /** Auto-categorized (bilingual keyword map) or user-set. */
  category: z.string().optional(),
  checked: z.boolean(),
  /** Set by one-tap completion; drives recents + purchase history. */
  purchasedAt: epochMsSchema.optional(),
  sortOrder: z.number().int(),
  /** Optional interop foreign keys (doc 02): finance ledger + planning task. */
  transactionId: idSchema.optional(),
  taskId: idSchema.optional(),
});
export type ShoppingItem = z.infer<typeof shoppingItemSchema>;

/** A reusable favorite shortcut stored in the settings KV table. */
export const favoriteItemSchema = z.object({
  name: z.string().min(1),
  qty: z.number().positive().optional(),
  unit: z.string().optional(),
  category: z.string().optional(),
});
export type FavoriteItem = z.infer<typeof favoriteItemSchema>;

export const SHOPPING_FAVORITES_KEY = 'shopping.favorites';
