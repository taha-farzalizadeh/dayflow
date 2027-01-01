import type { Transaction as DexieTransaction } from 'dexie';

/** Version 1 — initial schema (architecture doc 03) + device-local `secure`. */
export const V1_STORES: Record<string, string> = {
  accounts: 'id, kind, currency, archivedAt, updatedAt, dirty, sortOrder',
  cards: 'id, accountId, status, sortOrder, updatedAt, dirty',
  transactions:
    'id, accountId, kind, date, categoryId, transferId, debtId, installmentId,' +
    ' cardId, refundOfTransactionId, updatedAt, dirty, [accountId+date], [categoryId+date], [kind+date], *tags',
  categories: 'id, kind, parentId, sortOrder',
  budgets: 'id, periodKey, categoryId, [periodKey+categoryId]',
  debts: 'id, type, direction, status, updatedAt, dirty',
  installments: 'id, debtId, dueDate, status, [debtId+idx]',
  projects: 'id, archivedAt, sortOrder',
  tasks:
    'id, projectId, status, dueDate, planDate, parentId,' +
    ' [status+dueDate], [projectId+status], *tags',
  events: 'id, start, end, taskId, updatedAt, dirty',
  eventOverrides: 'id, eventId, instanceKey, [eventId+instanceKey]',
  notes: 'id, status, pinned, updatedAt, *tags',
  shoppingLists: 'id, archivedAt, updatedAt',
  shoppingItems: 'id, listId, checked, sortOrder',
  medications: 'id, active, updatedAt',
  doseLogs: 'id, medicationId, scheduledAt, status, [medicationId+scheduledAt]',
  settings: 'key',
  meta: 'key',
  secure: 'key',
};

/** Version 2 — adds the daily-plan compound index on tasks + cards table. */
export const V2_STORES: Record<string, string> = {
  ...V1_STORES,
  tasks: `${V1_STORES.tasks}, [status+planDate]`,
};

/**
 * Version 3 — adds `reminderStates`: per-occurrence notification bookkeeping
 * for the medication reminder engine (dedupe, snooze, delivery-attempt caps).
 * Additive-only (new empty table); no data backfill required.
 */
export const V3_STORES: Record<string, string> = {
  ...V2_STORES,
  reminderStates: 'id, medicationId, [medicationId+occurrenceKey], status, snoozedUntil',
};

export const V4_STORES = { ...V3_STORES, receipts: 'id, size' };
export const CURRENT_SCHEMA_VERSION = 4;

/**
 * v1 → v2 data migration: backfill `tags` on rows written before the field
 * existed, and initialize cards. Idempotent, chunk-safe (Dexie modify streams), non-destructive.
 */
export async function upgradeV1ToV2(tx: DexieTransaction): Promise<void> {
  for (const name of ['transactions', 'tasks', 'notes'] as const) {
    await tx
      .table(name)
      .toCollection()
      .modify((row: Record<string, unknown>) => {
        if (!Array.isArray(row['tags'])) row['tags'] = [];
      });
  }
  
  // Initialize attachments array for transactions
  await tx
    .table('transactions')
    .toCollection()
    .modify((row: Record<string, unknown>) => {
      if (!Array.isArray(row['attachments'])) row['attachments'] = [];
    });
}
