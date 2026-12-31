import type { Table } from 'dexie';
import type { ZodTypeAny } from 'zod/v4';
import type { SyncMeta, ID } from '../domain/types';
import { DomainError } from '../domain/errors';
import { isLive, stampCreate, stampUpdate, stampDelete } from '../sync/meta';
import { uuidv7 } from '../domain/ids';

// ─── Type helpers ────────────────────────────────────────────────────────────

/** All sync-meta fields supplied automatically on create — user omits them. */
type SyncMetaKeys = keyof SyncMeta;
export type NewEntity<T extends SyncMeta> = Omit<T, SyncMetaKeys>;

// ─── Zod-validated repository (used by finance service) ──────────────────────

export interface Repository<T extends SyncMeta> {
  get(id: ID): Promise<T | undefined>;
  getAll(): Promise<T[]>;
  /** Alias used by app bootstrap + tests: every live row. */
  allLive(): Promise<T[]>;
  create(data: NewEntity<T>): Promise<T>;
  update(id: ID, patch: Partial<NewEntity<T>>): Promise<T>;
  softDelete(id: ID): Promise<void>;
}

/** Structural validator shape for backup rows (Zod schemas satisfy this). */
export interface RowValidator {
  safeParse(data: unknown): unknown;
}

/**
 * Factory used by the finance service. Each write validates the full row
 * through the Zod schema before hitting IndexedDB, so schema-invalid or
 * sign-inconsistent rows are rejected at the boundary (not silently stored).
 */
export function createRepository<T extends SyncMeta>(
  db: { table: (name: string) => Table<T, ID> },
  tableName: string,
  schema: ZodTypeAny,
): Repository<T> {
  const table = db.table(tableName);

  async function getOrThrow(id: ID): Promise<T> {
    const row = await table.get(id);
    if (!row || !isLive(row)) {
      throw new DomainError('NOT_FOUND', `${tableName} ${id} not found`);
    }
    return row;
  }

  function validate(data: unknown): T {
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new DomainError('VALIDATION', result.error.message, result.error.issues);
    }
    return result.data as T;
  }

  return {
    async get(id) {
      const row = await table.get(id);
      return row && isLive(row) ? row : undefined;
    },

    async getAll() {
      return table.filter(isLive).toArray();
    },

    allLive() {
      return table.filter(isLive).toArray();
    },

    async create(data) {
      const row = validate({ ...stampCreate(uuidv7()), ...data });
      await table.put(row);
      return row;
    },

    async update(id, patch) {
      const existing = await getOrThrow(id);
      const row = validate({ ...existing, ...patch, ...stampUpdate(existing) });
      await table.put(row);
      return row;
    },

    async softDelete(id) {
      const existing = await getOrThrow(id);
      const row = validate({ ...existing, ...stampDelete(existing) });
      await table.put(row);
    },
  };
}

// ─── Class-based base repository (used by planning + specialized repos) ───────

/**
 * Base repository class. Subclasses add domain-specific query methods.
 * Does NOT validate through Zod (data arrives pre-validated from services).
 */
export class BaseRepository<T extends SyncMeta> {
  constructor(protected readonly table: Table<T, ID>) {}

  async get(id: ID): Promise<T | undefined> {
    const entity = await this.table.get(id);
    return entity && isLive(entity) ? entity : undefined;
  }

  async getMany(ids: ID[]): Promise<T[]> {
    const rows = await this.table.bulkGet(ids);
    return rows.filter((r): r is T => r !== undefined && isLive(r));
  }

  async getAll(): Promise<T[]> {
    return this.table.filter(isLive).toArray();
  }

  async exists(id: ID): Promise<boolean> {
    const row = await this.table.get(id);
    return row !== undefined && isLive(row);
  }

  async count(): Promise<number> {
    return this.table.filter(isLive).count();
  }

  async put(entity: T): Promise<ID> {
    return this.table.put(entity);
  }

  async putMany(entities: T[]): Promise<void> {
    await this.table.bulkPut(entities);
  }

  /** Persist a pre-tombstoned entity. Caller is responsible for stampDelete. */
  async delete(entity: T): Promise<void> {
    await this.table.put(entity);
  }

  get raw(): Table<T, ID> {
    return this.table;
  }
}
