import { unpack, decodeFiles, type Progress, type Descriptor } from './receiptFile';
import { owners, attachmentList, receiptPrefix, inlineReceipt, storeReceipts } from '../db/receipts';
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
import { exportBackup, exportBackupBlob } from './export';

/** Structural validators (Zod schemas satisfy this) — no deep generics. */
export type SchemaRegistry = Record<string, RowValidator>;

type RowParseResult = { success: true; data: unknown } | { success: false; error: { issues: unknown } };

export interface ImportOptions {
  mode: 'replace' | 'merge';
  preview?: boolean;
  progress?: Progress;
  blobSafetyCopy?: boolean;
  registry: SchemaRegistry;
  passphrase?: string;
  key?: CryptoKey;
}

export interface ImportResult {
  mode: 'replace' | 'merge';
  counts: Record<string, number>;
  /** On replace: a plaintext backup of the pre-import state (safety net). */
  safetyBackup?: Uint8Array;
  safetyFile?: Blob;
  omittedReceipts?: boolean;
  receiptCount?: number;
  exportedAt?: number;
}

const decoder = new TextDecoder();

/**
 * Restore pipeline (doc 07): parse → migrate → decrypt → checksum →
 * Zod-validate EVERY row → commit in ONE Dexie transaction.
 * Any failure before or during commit leaves the database untouched.
 */
export async function importBackup(
  db: DayflowDB,
  input: Uint8Array | Blob,
  options: ImportOptions
): Promise<ImportResult> {
  const { body: bytes, tail } = await unpack(
    input instanceof Blob ? input : new Blob([input.slice().buffer])
  );
  const { header, payload } = parseBackupFile(bytes);

  if (
    !header.counts ||
    header.encrypted !== Boolean(bytes[8]) ||
    !Number.isFinite(header.exportedAt) ||
    (header.kdf && (!Number.isSafeInteger(header.kdf.iterations) || header.kdf.iterations > 3000000))
  ) {
    throw new DomainError('BACKUP_FORMAT', 'Invalid backup header');
  }
  let plaintext = payload;
  let key: CryptoKey | undefined;
  if (header.encrypted) {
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
    const ids = new Set<string>();
    const validRows: unknown[] = [];
    for (let i = 0; i < rows.length; i++) {
      const result = schema.safeParse(rows[i]) as RowParseResult;
      if (!result.success) {
        throw new DomainError('BACKUP_FORMAT', `Invalid row ${name}[${i}]`, result.error.issues);
      }
      const item = result.data as { id?: string; key?: string };
      const id = (name === 'meta' || name === 'settings' ? item.key : item.id)!;
      if (ids.has(id)) throw new DomainError('BACKUP_FORMAT', 'Duplicate record');
      ids.add(id);
      validRows.push(result.data);
    }
    validTables.push({ name, rows: validRows });
    counts[name] = validRows.length;
  }

  const refs = new Set<string>();
  for (const name of owners)
    for (const row of migrated.tables[name] ?? []) {
      for (const ref of attachmentList(name, row) ?? []) if (ref.startsWith(receiptPrefix)) refs.add(ref);
    }
  const descriptors = (migrated as BackupPayload & { receipts?: Descriptor[] }).receipts ?? [];
  const files = await decodeFiles(tail, descriptors, refs, !!options.preview, key, options.progress);
  const omittedReceipts =
    (migrated as BackupPayload & { omittedReceipts?: boolean }).omittedReceipts === true;
  const info = {
    mode: options.mode,
    counts,
    omittedReceipts,
    receiptCount: descriptors.length,
    exportedAt: header.exportedAt,
  };
  if (options.preview) return info;
  const safetyFile =
    options.mode === 'replace' && options.blobSafetyCopy ? await exportBackupBlob(db) : undefined;
  const safetyBackup =
    options.mode === 'replace' && !options.blobSafetyCopy ? await exportBackup(db) : undefined;

  const tableNames = [...validTables.map((t) => t.name), 'receipts'];
  // Pre-typed scope: inferring R from a large inline async body at the call
  // site drags Dexie's polymorphic-this transaction types into resolution
  // (TXWithTables<this> → TS2589). A typed const keeps the call shallow.
  const commit = async (): Promise<void> => {
    if (options.mode === 'replace' && owners.every((name) => tableNames.includes(name)))
      await db.table('receipts').clear();
    for (const file of files) await db.table('receipts').put(file);
    for (const { name, rows } of validTables) {
      if (owners.some((n) => n === name))
        for (const row of rows) {
          const list = attachmentList(name, row);
          if (list?.length) list.splice(0, list.length, ...(await storeReceipts(db, list))!);
        }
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
          // A full backup may follow a receipt-free restore of the same revision.
          // Reconnect missing files without overwriting newer local edits.
          if (existing && !omittedReceipts && existing.rev === record.rev &&
              existing.updatedAt === record.updatedAt && owners.some(n => n === name)) {
            const current=attachmentList(name,existing);
            const incoming=attachmentList(name,row);
            if (current && !current.length && incoming?.length) {
              current.push(...incoming);
              await table.put(existing);
            }
          }
          if (!existing || isNewer(incomingMeta, existing as unknown as SyncMeta)) {
            if (omittedReceipts && existing && owners.some((n) => n === name)) {
              const prior = attachmentList(name, existing)?.filter(
                (f) => f.startsWith(receiptPrefix) || inlineReceipt.test(f)
              );
              if (prior?.length) {
                const current = attachmentList(name, row);
                if (current) current.push(...prior);
                else if (name !== 'settings') record.attachments = prior;
              }
            }
            await table.put(row);
          }
        }
      }
    }
  };
  await rwTransaction<void>(db, tableNames, commit);

  return { ...info, safetyBackup, safetyFile };
}

/** Tables that must never leave the device via backup. */
export const NEVER_EXPORTED = [SECURE_TABLE] as const;
