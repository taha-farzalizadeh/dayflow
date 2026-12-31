import { DomainError } from '../domain/errors';

/**
 * `.dayflow` binary backup layout (doc 07):
 *   [0..7]   magic "DAYFLOW1"
 *   [8]      flags (bit0 = encrypted)
 *   [9..12]  header length, u32 little-endian
 *   [13..]   header JSON (UTF-8), then payload bytes (plain JSON or AES-GCM ct)
 *
 * `checksum` is SHA-256 of the PLAINTEXT payload — verified after decryption,
 * so it catches both transit corruption and header tampering.
 */
export const MAGIC = 'DAYFLOW1';
export const FORMAT_VERSION = 1;
const HEADER_OFFSET = 13;

export interface BackupHeader {
  formatVersion: number;
  appVersion: string;
  exportedAt: number;
  counts: Record<string, number>;
  checksum: string;
  encrypted: boolean;
  kdf?: { salt: string; iterations: number }; // present iff passphrase-derived
  iv?: string;                                // present iff encrypted
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function buildBackupFile(header: BackupHeader, payload: Uint8Array): Uint8Array {
  const headerBytes = encoder.encode(JSON.stringify(header));
  const out = new Uint8Array(HEADER_OFFSET + headerBytes.length + payload.length);
  out.set(encoder.encode(MAGIC), 0);
  out[8] = header.encrypted ? 1 : 0;
  new DataView(out.buffer).setUint32(9, headerBytes.length, true);
  out.set(headerBytes, HEADER_OFFSET);
  out.set(payload, HEADER_OFFSET + headerBytes.length);
  return out;
}

export function parseBackupFile(bytes: Uint8Array): { header: BackupHeader; payload: Uint8Array } {
  if (bytes.length < HEADER_OFFSET || decoder.decode(bytes.subarray(0, 8)) !== MAGIC) {
    throw new DomainError('BACKUP_FORMAT', 'Not a Dayflow backup file');
  }
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset).getUint32(9, true);
  if (headerLen === 0 || HEADER_OFFSET + headerLen > bytes.length) {
    throw new DomainError('BACKUP_FORMAT', 'Truncated or malformed backup header');
  }
  let header: BackupHeader;
  try {
    header = JSON.parse(decoder.decode(bytes.subarray(HEADER_OFFSET, HEADER_OFFSET + headerLen))) as BackupHeader;
  } catch {
    throw new DomainError('BACKUP_FORMAT', 'Backup header is not valid JSON');
  }
  if (typeof header.formatVersion !== 'number' || typeof header.checksum !== 'string') {
    throw new DomainError('BACKUP_FORMAT', 'Backup header missing required fields');
  }
  return { header, payload: bytes.subarray(HEADER_OFFSET + headerLen) };
}

export interface BackupPayload {
  formatVersion: number;
  tables: Record<string, unknown[]>;
}

/**
 * Backup-format migration chain (append-only, doc 06). Older payloads are
 * migrated stepwise before validation; newer-than-supported is rejected.
 */
export function migratePayload(payload: BackupPayload): BackupPayload {
  if (payload.formatVersion > FORMAT_VERSION) {
    throw new DomainError(
      'BACKUP_VERSION',
      `Backup format v${payload.formatVersion} is newer than supported v${FORMAT_VERSION}. Update the app.`,
    );
  }
  if (payload.formatVersion < 1) {
    throw new DomainError('BACKUP_FORMAT', 'Unknown backup format version');
  }
  // Future: if (payload.formatVersion === 1) { ...transform to v2... }
  return payload;
}
