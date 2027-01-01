import { encodeFiles, pack, type Progress } from './receiptFile';
import { owners, attachmentList, receiptPrefix, inlineReceipt, type Receipt } from '../db/receipts';
import { rwTransaction } from '../db/transaction';
import type { DayflowDB } from '../db/database';
import { SECURE_TABLE } from '../db/tableNames';
import { DomainError } from '../domain/errors';
import { encryptBytes, sha256Hex, toBase64 } from '../crypto/cipher';
import { deriveKek } from '../crypto/keys';
import { buildBackupFile, FORMAT_VERSION, type BackupHeader } from './format';

export interface ExportOptions {
  /** One-off passphrase: key derived via PBKDF2 with a fresh random salt. */
  passphrase?: string;
  /** Unlocked session data key (from LockManager) — no KDF fields in header. */
  key?: CryptoKey;
  /** Test/dev override; production uses the OWASP-guidance default. */
  iterations?: number;
  appVersion?: string;
  omitReceipts?: boolean;
  progress?: Progress;
}

const encoder = new TextEncoder();

/**
 * Export ALL data tables including tombstones (merge/sync fidelity).
 * The `secure` table (wrapped keys, verifier) is device-local and is
 * deliberately NEVER included in backups.
 */
export async function exportBackup(db: DayflowDB, options: ExportOptions = {}): Promise<Uint8Array> {
  return new Uint8Array(await (await exportBackupBlob(db, options)).arrayBuffer());
}
export async function exportBackupBlob(db: DayflowDB, options: ExportOptions = {}): Promise<Blob> {
  if (options.passphrase && options.key) {
    throw new DomainError('VALIDATION', 'Provide passphrase or key, not both');
  }
  const tables = db.tables.filter((t) => t.name !== SECURE_TABLE);
  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  const files: Receipt[] = [];
  await rwTransaction(
    db,
    tables.map((t) => t.name),
    async () => {
      for (const t of tables) {
        if (t.name === 'receipts') continue;
        const rows = await t.toArray();
        data[t.name] = rows;
        counts[t.name] = rows.length;
      }
      const ids = new Set<string>();
      for (const name of owners)
        for (const row of data[name] ?? []) {
          const list = attachmentList(name, row);
          if (!list) continue;
          for (let i = list.length - 1; i >= 0; i--) {
            const f = list[i]!;
            if (options.omitReceipts && (inlineReceipt.test(f) || f.startsWith(receiptPrefix)))
              list.splice(i, 1);
            else if (f.startsWith(receiptPrefix)) ids.add(f);
          }
        }
      for (const id of ids) {
        const file = await db.table<Receipt>('receipts').get(id);
        if (!file) throw new DomainError('BACKUP_FORMAT', 'Missing receipt');
        files.push(file);
      }
    }
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = options.passphrase
    ? await deriveKek(options.passphrase, salt, options.iterations)
    : options.key;
  const { parts, descriptors } = await encodeFiles(files, key, options.progress);
  const plaintext = encoder.encode(
    JSON.stringify({
      formatVersion: FORMAT_VERSION,
      tables: data,
      receipts: descriptors,
      omittedReceipts: options.omitReceipts || undefined,
    })
  );
  const checksum = await sha256Hex(plaintext);

  const header: BackupHeader = {
    formatVersion: FORMAT_VERSION,
    appVersion: options.appVersion ?? '0.1.0',
    exportedAt: Date.now(),
    counts,
    checksum,
    encrypted: Boolean(key),
  };

  let payload: Uint8Array = plaintext;
  if (key) {
    const blob = await encryptBytes(key, plaintext);
    if (options.passphrase) header.kdf = { salt: toBase64(salt), iterations: options.iterations ?? 600_000 };
    header.iv = toBase64(blob.iv);
    payload = blob.ciphertext;
  }
  return pack(buildBackupFile(header, payload), parts);
}
