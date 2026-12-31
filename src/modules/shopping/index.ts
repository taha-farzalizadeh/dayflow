/** Public API of the shopping module — the only door (dependency rule 1). */

export {
  shoppingListSchema,
  shoppingItemSchema,
  favoriteItemSchema,
  SHOPPING_FAVORITES_KEY,
  type ShoppingList,
  type ShoppingItem,
  type FavoriteItem,
} from './domain/schemas';

export {
  normalizeItemName,
  sameItemName,
  findOpenDuplicate,
  categorizeItem,
  lineTotalMinor,
  computeListTotals,
  buildSuggestions,
  type ListTotals,
  type Suggestion,
} from './domain/shopping-rules';

export {
  createShoppingService,
  type ShoppingService,
  type AddItemInput,
  type PurchaseInput,
  type ListSummary,
} from './services/shopping.service';