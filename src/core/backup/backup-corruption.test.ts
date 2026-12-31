import { describe, expect, it } from 'vitest';
import { createData } from '../../app/data';
import { isDomainError } from '../domain/errors';
import { sha256Hex } from '../crypto/cipher';
import { buildBackupFile, parseBackupFile } from './format';
import { seedAccount, TEST_KDF_ITERATIONS, TODAY } from '../../test/factories';

const PASS = 'corruption test pass';
const encoder = new TextEncoder();

async function seededExport(encrypted = false) {
  const data = createData(`corrupt-src-${Math.random().toString(36).slice(2)}`);
  const acc = await seedAccount(data.finance);
  await data.finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 10_000, date: TODAY });
  return data.exportBackup(encrypted ? { passphrase: PASS, iterations: TEST_KDF_ITERATIONS } : {});
}

function freshTarget() {
  return createData(`corrupt-dst-${Math.random().toString(36).slice(2)}`);
}

/** Rebuild a backup whose payload was edited, with a VALID checksum. */
async function tamperPayload(bytes: Uint8Array, edit: (p: any) => void): Promise<Uint8Array> {
  const { header, payload } = parseBackupFile(bytes);
  const parsed = JSON.parse(new TextDecoder().decode(payload));
  edit(parsed);
  const plaintext = encoder.encode(JSON.stringify(parsed));
  header.checksum = await sha256Hex(plaintext);
  return buildBackupFile(header, plaintext);
}

describe('corrupted data recovery — every failure leaves the DB untouched', () => {
  it('rejects a file that is not a Dayflow backup', async () => {
    const dst = freshTarget();
    await expect(dst.importBackup(encoder.encode('garbage'), { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_FORMAT'));
    expect(await dst.db.table('accounts').count()).toBe(0);
  });

  it('rejects a truncated header', async () => {
    const bytes = await seededExport();
    const dst = freshTarget();
    await expect(dst.importBackup(bytes.subarray(0, 20), { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_FORMAT'));
  });

  it('detects payload corruption via checksum (bit flip)', async () => {
    const bytes = await seededExport();
    const i = bytes.length - 5;
    bytes[i] = bytes[i]! ^ 0xff; // corrupt JSON payload
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_CHECKSUM'));
    expect(await dst.db.table('accounts').count()).toBe(0);
  });

  it('wrong passphrase fails decryption and writes nothing', async () => {
    const bytes = await seededExport(true);
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace', passphrase: 'wrong pass phrase' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_CRYPTO'));
    expect(await dst.db.table('accounts').count()).toBe(0);
  });

  it('missing credentials on an encrypted backup is a typed error', async () => {
    const bytes = await seededExport(true);
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'LOCK_REQUIRED'));
  });

  it('tampered ciphertext is rejected by GCM authentication', async () => {
    const bytes = await seededExport(true);
    const i = bytes.length - 1;
    bytes[i] = bytes[i]! ^ 0xff; // flip a ciphertext/tag bit
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace', passphrase: PASS }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_CRYPTO'));
    expect(await dst.db.table('accounts').count()).toBe(0);
  });

  it('schema-invalid rows are rejected BEFORE any write (valid checksum!)', async () => {
    const bytes = await tamperPayload(await seededExport(), (p) => {
      p.tables.transactions[0].amountMinor = 'lots of money'; // string, not int
    });
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_FORMAT'));
    expect(await dst.db.table('accounts').count()).toBe(0);
    expect(await dst.db.table('transactions').count()).toBe(0);
  });

  it('unknown tables are rejected', async () => {
    const bytes = await tamperPayload(await seededExport(), (p) => {
      p.tables['evilTable'] = [];
    });
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_FORMAT'));
  });

  it('a NEWER format version is refused with a clear upgrade message', async () => {
    const bytes = await tamperPayload(await seededExport(), (p) => {
      p.formatVersion = 99;
    });
    const dst = freshTarget();
    await expect(dst.importBackup(bytes, { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_VERSION'));
    expect(await dst.db.table('accounts').count()).toBe(0);
  });
});
