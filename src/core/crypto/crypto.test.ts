import { describe, expect, it } from 'vitest';
import { freshDb, TEST_KDF_ITERATIONS } from '../../test/factories';
import { isDomainError } from '../domain/errors';
import { decryptBytes, encryptBytes, fromBase64, sha256Hex } from './cipher';
import { getLockRecord, setupLock, unlock } from './keys';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const PASS = 'correct horse battery staple';

describe('AES-GCM cipher', () => {
  it('round-trips data and uses a fresh IV every time', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const data = encoder.encode('سلام — sensitive financial data');
    const a = await encryptBytes(key, data);
    const b = await encryptBytes(key, data);
    expect(decoder.decode(await decryptBytes(key, a.iv, a.ciphertext))).toBe(decoder.decode(data));
    expect(a.iv.join(',')).not.toBe(b.iv.join(','));
    expect(a.ciphertext.join(',')).not.toBe(b.ciphertext.join(','));
  });

  it('rejects tampered ciphertext (GCM authentication)', async () => {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const blob = await encryptBytes(key, encoder.encode('payload'));
    blob.ciphertext[0] = blob.ciphertext[0]! ^ 0xff; // flip a bit
    await expect(decryptBytes(key, blob.iv, blob.ciphertext)).rejects.toSatisfy(
      (e: unknown) => isDomainError(e, 'BACKUP_CRYPTO'),
    );
  });

  it('rejects decryption with the wrong key', async () => {
    const k1 = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const k2 = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const blob = await encryptBytes(k1, encoder.encode('payload'));
    await expect(decryptBytes(k2, blob.iv, blob.ciphertext)).rejects.toThrow(/Decryption failed/);
  });
});

describe('key hierarchy & app lock', () => {
  it('setup → unlock round-trip yields a NON-extractable session key', async () => {
    const db = freshDb();
    const created = await setupLock(db, PASS, { iterations: TEST_KDF_ITERATIONS });
    expect(created.extractable).toBe(false);
    const unlocked = await unlock(db, PASS);
    expect(unlocked.extractable).toBe(false);
    // Both keys operate on the same data:
    const blob = await encryptBytes(created, encoder.encode('probe'));
    expect(decoder.decode(await decryptBytes(unlocked, blob.iv, blob.ciphertext))).toBe('probe');
  });

  it('wrong passphrase is rejected with a typed error', async () => {
    const db = freshDb();
    await setupLock(db, PASS, { iterations: TEST_KDF_ITERATIONS });
    await expect(unlock(db, 'wrong passphrase')).rejects.toSatisfy(
      (e: unknown) => isDomainError(e, 'INVALID_PASSPHRASE'),
    );
  });

  it('stores NO plaintext passphrase and NO raw key material', async () => {
    const db = freshDb();
    await setupLock(db, PASS, { iterations: TEST_KDF_ITERATIONS });
    const record = await getLockRecord(db);
    expect(record).toBeDefined();
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain(PASS);
    // All key-ish fields are opaque base64 blobs, not raw JSON key objects:
    for (const field of [record!.wrappedKey, record!.verifierCt, record!.salt]) {
      expect(() => fromBase64(field)).not.toThrow();
    }
    // The wrapped key must NOT decrypt without the KEK (it is AES-GCM ct):
    const bogus = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await expect(
      decryptBytes(bogus, fromBase64(record!.wrapIv), fromBase64(record!.wrappedKey)),
    ).rejects.toThrow(/Decryption failed/);
    // Nothing sensitive in localStorage (Node has none; assert policy anyway):
    expect(typeof (globalThis as Record<string, unknown>)['localStorage']).toBe('undefined');
  });

  it('rejects short passphrases and unlock without a configured lock', async () => {
    const db = freshDb();
    await expect(setupLock(db, 'short')).rejects.toThrow(/at least 8/);
    await expect(unlock(db, PASS)).rejects.toSatisfy((e: unknown) => isDomainError(e, 'LOCK_REQUIRED'));
  });

  it('sha256Hex is stable and sensitive to change', async () => {
    const a = await sha256Hex(encoder.encode('abc'));
    expect(a).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await sha256Hex(encoder.encode('abd'))).not.toBe(a);
  });
});
