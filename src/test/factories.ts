import { DayflowDB } from '../core/db/database';
import type { NewEntity } from '../core/db/repository';
import { createFinanceService, type Account, type FinanceService } from '../modules/finance';

let counter = 0;

/** Unique database name per test — no cross-test leakage in fake-indexeddb. */
export function freshDb(): DayflowDB {
  return new DayflowDB(`dayflow-test-${Date.now()}-${counter++}`);
}

export function freshData() {
  const db = freshDb();
  return { db, finance: createFinanceService(db) };
}

export const TODAY = '2026-12-30';

export function accountInput(overrides: Partial<NewEntity<Account>> = {}): NewEntity<Account> {
  return {
    name: 'Test Account',
    kind: 'bank',
    currency: 'IRR',
    includeInNetWorth: true,
    color: '#2563eb',
    icon: 'bank',
    sortOrder: 0,
    archivedAt: null,
    ...overrides,
  };
}

export async function seedAccount(
  finance: FinanceService,
  overrides: Partial<NewEntity<Account>> = {},
): Promise<Account> {
  return finance.accounts.create(accountInput(overrides));
}

/** Low iteration count for fast tests ONLY. Production default is 600k. */
export const TEST_KDF_ITERATIONS = 1_000;
