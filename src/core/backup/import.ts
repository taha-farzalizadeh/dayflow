import type { DayflowDB } from '../db/database';
import { DATA_TABLES, SECURE_TABLE } from '../db/tableNames';
import { rwTransaction } from '../db/transaction';
import { DomainError } from '../domain/errors';
import { decryptBytes, fromBase64, sha256Hex } from '../crypto/cipher';
import { deriveKek } from '../crypto/keys';
import { isNewer } from '../sync/meta';
import type { SyncMeta } from '../domain/types';
import type { RowValidator } from '../db/repository';
import { migratePayload, parseBackupFile, type BackupPayload } from './format';
import { exportBackup } from './export';

/** Structural validators (Zod schemas satisfy this) — no deep generics. */
export type SchemaRegistry = Record<string, RowValidator>;

type RowParseResult =
  | { success: true; data: unknown }
  | { success: false; error: { issues: unknown } };

export interface ImportOptions {
  mode: 'replace' | 'merge';
  preview?: boolean;
  registry: SchemaRegistry;
  passphrase?: string;
  key?: CryptoKey;
}

export interface ImportResult {
  mode: 'replace' | 'merge';
  counts: Record<string, number>;
  /** On replace: a plaintext backup of the pre-import state (safety net). */
  safetyBackup?: Uint8Array;
}

const decoder = new TextDecoder();

/**
 * Restore pipeline (doc 07): parse → migrate → decrypt → checksum →
 * Zod-validate EVERY row → commit in ONE Dexie transaction.
 * Any failure before or during commit leaves the database untouched.
 */
export async function importBackup(
  db: DayflowDB,
  bytes: Uint8Array,
  options: ImportOptions,
): Promise<ImportResult> {
  const { header, payload } = parseBackupFile(bytes);

  let plaintext = payload;
  if (header.encrypted) {
    let key: CryptoKey;
    if (options.key) {
      key = options.key;
    } else if (options.passphrase && header.kdf) {
      key = await deriveKek(options.passphrase, fromBase64(header.kdf.salt), header.kdf.iterations);
    } else {
      throw new DomainError('LOCK_REQUIRED', 'Backup is encrypted; passphrase or unlocked key required');
    }
    if (!header.iv) throw new DomainError('BACKUP_FORMAT', 'Encrypted backup missing IV');
    plaintext = await decryptBytes(key, fromBase64(header.iv), payload);
  }

  if ((await sha256Hex(plaintext)) !== header.checksum) {
    throw new DomainError('BACKUP_CHECKSUM', 'Backup checksum mismatch — file is corrupted');
  }

  let parsed: BackupPayload;
  try {
    parsed = JSON.parse(decoder.decode(plaintext)) as BackupPayload;
  } catch {
    throw new DomainError('BACKUP_FORMAT', 'Backup payload is not valid JSON');
  }
  const migrated = migratePayload(parsed);

  // Validate every row BEFORE touching the database.
  const validTables: Array<{ name: string; rows: unknown[] }> = [];
  const counts: Record<string, number> = {};
  for (const [name, rows] of Object.entries(migrated.tables)) {
    const schema = options.registry[name];
    if (!schema || !(DATA_TABLES as readonly string[]).includes(name)) {
      throw new DomainError('BACKUP_FORMAT', `Unknown table "${name}" in backup`);
    }
    if (!Array.isArray(rows)) {
      throw new DomainError('BACKUP_FORMAT', `Table "${name}" is not an array`);
    }
    const ids=new Set<string>();
    const validRows: unknown[] = [];
    for (let i = 0; i < rows.length; i++) {
      const result = schema.safeParse(rows[i]) as RowParseResult;
      if (!result.success) {
        throw new DomainError('BACKUP_FORMAT', `Invalid row ${name}[${i}]`, result.error.issues);
      }
      const item=result.data as {id?:string;key?:string};
      const id=(name==='meta'||name==='settings'?item.key:item.id)!;
      if(ids.has(id))throw new DomainError('BACKUP_FORMAT','Duplicate record');
      ids.add(id);
      validRows.push(result.data);
    }
    validTables.push({ name, rows: validRows });
    counts[name] = validRows.length;
  }

  if(options.preview) return {mode:options.mode,counts};
  const safetyBackup = options.mode === 'replace' ? await exportBackup(db) : undefined;

  const tableNames = validTables.map((t) => t.name);
  // Pre-typed scope: inferring R from a large inline async body at the call
  // site drags Dexie's polymorphic-this transaction types into resolution
  // (TXWithTables<this> → TS2589). A typed const keeps the call shallow.
  const commit = async (): Promise<void> => {
    for (const { name, rows } of validTables) {
      const table = db.table(name);
      const keyPath = table.schema.primKey.keyPath as string;
      if (options.mode === 'replace') {
        await table.clear();
        await table.bulkPut(rows);
      } else {
        for (const row of rows) {
          const record = row as Record<string, unknown>;
          const existing = (await table.get(record[keyPath] as string)) as
            | Record<string, unknown>
            | undefined;
          const incomingMeta = record as unknown as SyncMeta;
          if (!existing || isNewer(incomingMeta, existing as unknown as SyncMeta)) {
            await table.put(row);
          }
        }
      }
    }
  };
  await rwTransaction<void>(db, tableNames, commit);

  return { mode: options.mode, counts, safetyBackup };
}

/** Tables that must never leave the device via backup. */
export const NEVER_EXPORTED = [SECURE_TABLE] as const;
