import Dexie from 'dexie';
import { CURRENT_SCHEMA_VERSION, upgradeV1ToV2, V1_STORES, V2_STORES, V3_STORES, V4_STORES } from './migrations';
import { uuidv7 } from '../domain/ids';

/**
 * The Dayflow database. Tables are accessed typed via repositories
 * (`db.table<T>(name)`), so this class stays free of module imports.
 *
 * Versioning rules (doc 06): additive-first; every index change gets a new
 * version; data backfills live in `migrations.ts` and are unit-tested
 * against fixtures of every prior version.
 */
export class DayflowDB extends Dexie {
  constructor(name = 'dayflow') {
    super(name);
    this.version(1).stores(V1_STORES);
    this.version(2).stores(V2_STORES).upgrade(upgradeV1ToV2);
    this.version(3).stores(V3_STORES); // additive: new reminderStates table

    this.version(4).stores(V4_STORES);
    this.on('ready', async () => {
      const meta = this.table<{ key: string; value: unknown }, string>('meta');
      await meta.put({ key: 'schemaVersion', value: CURRENT_SCHEMA_VERSION });
      const deviceId = await meta.get('deviceId');
      if (!deviceId) await meta.put({ key: 'deviceId', value: uuidv7() });
    });
  }
}

/** Request durable storage so the browser won't evict life data under pressure. */
export async function requestPersistence(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
