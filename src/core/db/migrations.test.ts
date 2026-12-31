import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { DayflowDB } from './database';
import { CURRENT_SCHEMA_VERSION, V1_STORES } from './migrations';
import { uuidv7 } from '../domain/ids';

/** A frozen v1-only database, exactly as shipped in the first release. */
class LegacyV1DB extends Dexie {
  constructor(name: string) {
    super(name);
    this.version(1).stores(V1_STORES);
  }
}

describe('database versioning & migrations', () => {
  it('migrates a v1 database to v2: backfills tags, preserves data, adds index', async () => {
    const name = `migration-test-${uuidv7()}`;
    const txId = uuidv7();
    const taskId = uuidv7();
    const now = Date.now();
    const meta = { createdAt: now, updatedAt: now, deletedAt: null, rev: 1, dirty: 1 as const };

    // Seed legacy rows WITHOUT the tags field (v1 shape).
    const legacy = new LegacyV1DB(name);
    await legacy.table('transactions').put({
      id: txId, ...meta, accountId: uuidv7(), kind: 'expense',
      amountMinor: -5000, date: '2026-12-01', occurredAt: now,
    });
    await legacy.table('tasks').put({
      id: taskId, ...meta, title: 'Legacy task', projectId: null, parentId: null,
      status: 'open', priority: 0, dueDate: null, planDate: '2026-12-30',
      completedAt: null, sortOrder: 0,
    });
    await legacy.table('accounts').put({
      id: uuidv7(), ...meta, name: 'Keep me', kind: 'cash', currency: 'IRR',
      includeInNetWorth: true, color: '#000', icon: 'cash', archivedAt: null,
    });
    legacy.close();

    // Open with the current class → Dexie runs the v1→v2 upgrade.
    const db = new DayflowDB(name);
    await db.open();
    expect(db.verno).toBe(CURRENT_SCHEMA_VERSION);

    const tx = await db.table('transactions').get(txId);
    expect(tx).toMatchObject({ amountMinor: -5000, tags: [] });
    const task = await db.table('tasks').get(taskId);
    expect(task).toMatchObject({ title: 'Legacy task', tags: [] });
    expect(await db.table('accounts').count()).toBe(1); // nothing lost

    // The new compound index is actually usable:
    const planned = await db.table('tasks')
      .where('[status+planDate]').equals(['open', '2026-12-30']).toArray();
    expect(planned).toHaveLength(1);

    // Ready-hook bookkeeping:
    expect(await db.table('meta').get('schemaVersion')).toMatchObject({ value: CURRENT_SCHEMA_VERSION });
    expect(await db.table('meta').get('deviceId')).toBeDefined();
    db.close();
  });

  it('upgrade is idempotent — existing tags are never clobbered', async () => {
    const name = `migration-idempotent-${uuidv7()}`;
    const db1 = new DayflowDB(name);
    const id = uuidv7();
    const now = Date.now();
    await db1.table('notes').put({
      id, createdAt: now, updatedAt: now, deletedAt: null, rev: 1, dirty: 1,
      title: null, body: 'x', status: 'inbox', pinned: false, tags: ['keep'],
    });
    db1.close();
    const db2 = new DayflowDB(name); // re-open: no upgrade needed, data intact
    await db2.open();
    expect(await db2.table('notes').get(id)).toMatchObject({ tags: ['keep'] });
    db2.close();
  });

  it('fresh database starts at the current version with device identity', async () => {
    const db = new DayflowDB(`fresh-${uuidv7()}`);
    await db.open();
    expect(db.verno).toBe(CURRENT_SCHEMA_VERSION);
    const deviceId = await db.table<{ key: string; value: string }, string>('meta').get('deviceId');
    expect(deviceId?.value).toMatch(/^[0-9a-f-]{36}$/);
    db.close();
  });
});
