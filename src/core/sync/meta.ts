import { uuidv7 } from '../domain/ids';
import type { SyncMeta } from '../domain/types';

/**
 * The ONLY way sync metadata is produced. Every repository write goes
 * through these helpers so no code path can forget stamping (ADR-006).
 */
export function stampCreate(id?: string): SyncMeta {
  const now = Date.now();
  return {
    id: id ?? uuidv7(),
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    rev: 1,
    dirty: 1,
  };
}

/**
 * Update/delete stamps return ONLY meta fields — never the whole previous
 * row — so they cannot clobber patch fields when spread after a patch.
 */
export function stampUpdate(prev: SyncMeta): SyncMeta {
  return {
    id: prev.id,
    createdAt: prev.createdAt,
    updatedAt: Date.now(),
    deletedAt: prev.deletedAt,
    rev: prev.rev + 1,
    dirty: 1,
  };
}

/** Deletes are tombstones, never hard deletes (undo + backup + sync). */
export function stampDelete(prev: SyncMeta): SyncMeta {
  const now = Date.now();
  return {
    id: prev.id,
    createdAt: prev.createdAt,
    updatedAt: now,
    deletedAt: now,
    rev: prev.rev + 1,
    dirty: 1,
  };
}

export function isLive(row: SyncMeta): boolean {
  return row.deletedAt === null;
}

/** Merge precedence for backup restore: newer (updatedAt, rev) wins. */
export function isNewer(a: SyncMeta, b: SyncMeta): boolean {
  return a.updatedAt !== b.updatedAt ? a.updatedAt > b.updatedAt : a.rev > b.rev;
}
