import { DomainError } from '../domain/errors';

/**
 * AES-256-GCM authenticated encryption. Fresh 96-bit random IV per
 * operation (never reused with the same key). GCM's auth tag makes
 * tampering detectable — decryption of modified ciphertext throws.
 *
 * LIMITATION (honest, see docs/security-limitations.md): this protects
 * data at rest in files/backups. It does NOT protect against malicious
 * code executing in the same origin — such code can use the unlocked
 * key or read decrypted data directly.
 */
const IV_BYTES = 12;

export interface EncryptedBlob {
  iv: Uint8Array;
  ciphertext: Uint8Array;
}

export async function encryptBytes(key: CryptoKey, data: Uint8Array): Promise<EncryptedBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data as BufferSource);
  return { iv, ciphertext: new Uint8Array(ct) };
}

export async function decryptBytes(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array> {
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return new Uint8Array(plain);
  } catch {
    // Wrong key OR tampered data — deliberately indistinguishable.
    throw new DomainError('BACKUP_CRYPTO', 'Decryption failed: wrong key or corrupted data');
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
