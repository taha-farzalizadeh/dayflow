import {rwTransaction} from '../db/transaction';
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
}

const encoder = new TextEncoder();

/**
 * Export ALL data tables including tombstones (merge/sync fidelity).
 * The `secure` table (wrapped keys, verifier) is device-local and is
 * deliberately NEVER included in backups.
 */
export async function exportBackup(db: DayflowDB, options: ExportOptions = {}): Promise<Uint8Array> {
  if (options.passphrase && options.key) {
    throw new DomainError('VALIDATION', 'Provide passphrase or key, not both');
  }
  const tables = db.tables.filter((t) => t.name !== SECURE_TABLE);
  const data: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  await rwTransaction(db,tables.map(t=>t.name),async()=>{
  for (const t of tables) {
    const rows = await t.toArray();
    data[t.name] = rows;
    counts[t.name] = rows.length;
  }
  });
  const plaintext = encoder.encode(JSON.stringify({ formatVersion: FORMAT_VERSION, tables: data }));
  const checksum = await sha256Hex(plaintext);

  const header: BackupHeader = {
    formatVersion: FORMAT_VERSION,
    appVersion: options.appVersion ?? '0.1.0',
    exportedAt: Date.now(),
    counts,
    checksum,
    encrypted: Boolean(options.passphrase ?? options.key),
  };

  let payload: Uint8Array = plaintext;
  if (options.passphrase) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const kek = await deriveKek(options.passphrase, salt, options.iterations);
    const blob = await encryptBytes(kek, plaintext);
    header.kdf = { salt: toBase64(salt), iterations: options.iterations ?? 600_000 };
    header.iv = toBase64(blob.iv);
    payload = blob.ciphertext;
  } else if (options.key) {
    const blob = await encryptBytes(options.key, plaintext);
    header.iv = toBase64(blob.iv);
    payload = blob.ciphertext;
  }
  return buildBackupFile(header, payload);
}
