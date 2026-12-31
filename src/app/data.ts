import { z } from 'zod/v4';
import { DayflowDB } from '../core/db/database';
import { exportBackup, type ExportOptions } from '../core/backup/export';
import { importBackup, type ImportResult, type SchemaRegistry } from '../core/backup/import';
import {
  accountSchema, budgetSchema, cardSchema, categorySchema, createFinanceService,
  debtSchema, installmentSchema, transactionSchema, type FinanceService,
} from '../modules/finance';
import { projectSchema, taskSchema } from '../modules/planning/domain/schemas';
import { eventSchema, eventOverrideSchema } from '../modules/calendar/domain/schemas';
import { noteSchema } from '../modules/notes/domain/schemas';
import { shoppingItemSchema, shoppingListSchema } from '../modules/shopping/domain/schemas';
import { doseLogSchema, medicationSchema, reminderStateSchema } from '../modules/medications/domain/schemas';

/**
 * App-layer composition root: wires the schema registry (used by backup
 * validation) to the database. `core/` stays module-agnostic; this file
 * is where modules and core meet.
 */
export const schemaRegistry: SchemaRegistry = {
  accounts: accountSchema,
  cards: cardSchema,
  transactions: transactionSchema,
  categories: categorySchema,
  budgets: budgetSchema,
  debts: debtSchema,
  installments: installmentSchema,
  projects: projectSchema,
  tasks: taskSchema,
  events: eventSchema,
  eventOverrides: eventOverrideSchema,
  notes: noteSchema,
  shoppingLists: shoppingListSchema,
  shoppingItems: shoppingItemSchema,
  medications: medicationSchema,
  doseLogs: doseLogSchema,
  reminderStates: reminderStateSchema,
  settings: z.object({ key: z.string() }).passthrough(),
  meta: z.object({ key: z.string(), value: z.unknown() }),
};

/** Explicit composition-root contract (shallow type resolution). */
export interface DayflowData {
  db: DayflowDB;
  finance: FinanceService;
  exportBackup(options?: ExportOptions): Promise<Uint8Array>;
  importBackup(
    bytes: Uint8Array,
    options: { mode: 'replace' | 'merge'; passphrase?: string; key?: CryptoKey },
  ): Promise<ImportResult>;
}

export function createData(name?: string): DayflowData {
  const db = new DayflowDB(name);
  const finance = createFinanceService(db);
  return {
    db,
    finance,
    exportBackup: (options: ExportOptions = {}) => exportBackup(db, options),
    importBackup: (bytes, options) =>
      importBackup(db, bytes, { ...options, registry: schemaRegistry }),
  };
}
