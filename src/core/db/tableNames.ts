/**
 * Physical table names. Kept dependency-free so `core/db` never imports
 * from feature modules (dependency rule 3, doc 02).
 */
export const DATA_TABLES = [
  'accounts', 'cards', 'transactions', 'categories', 'budgets', 'debts', 'installments',
  'projects', 'tasks', 'events', 'eventOverrides', 'notes',
  'shoppingLists', 'shoppingItems', 'medications', 'doseLogs', 'reminderStates',
  'settings', 'meta',
] as const;

export type DataTableName = (typeof DATA_TABLES)[number];

/** Device-local secrets (wrapped keys, verifier). NEVER exported in backups. */
export const SECURE_TABLE = 'secure';
