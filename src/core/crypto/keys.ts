import type { DayflowDB } from '../db/database';
import { DomainError } from '../domain/errors';
import { decryptBytes, encryptBytes, fromBase64, toBase64 } from './cipher';

/**
 * Key hierarchy (doc 07):
 *   passphrase --PBKDF2-SHA256(600k, random 16B salt)--> KEK (non-extractable)
 *   random 256-bit Data Key --AES-GCM wrap with KEK--> wrappedKey (stored)
 *   verifier = AES-GCM(DK, constant) (stored) — unlock sanity check
 *
 * Never stored: passphrase, raw KEK, raw DK. Session DK is re-imported as
 * NON-extractable and held in memory only. Web Crypto has no Argon2;
 * PBKDF2-SHA256 at 600k iterations follows current OWASP guidance.
 */
export const PBKDF2_ITERATIONS = 600_000;
const VERIFIER_PLAINTEXT = 'dayflow-lock-verifier-v1';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface LockRecord {
  key: 'lock'|'recovery'|'platform';
  salt: string;        // base64
  iterations: number;
  wrappedKey: string;  // base64, AES-GCM wrapped DK
  wrapIv: string;      // base64
  verifierCt: string;  // base64
  verifierIv: string;  // base64
  createdAt: number;
}

export async function deriveKek(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false, // KEK never extractable
    ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt'],
  );
}

/** Create the lock. Returns the session data key (non-extractable, memory only). */
export async function setupLock(
  db: DayflowDB,
  passphrase: string,
  options: { iterations?: number } = {},
): Promise<CryptoKey> {
  if (passphrase.length < 8) {
    throw new DomainError('VALIDATION', 'Passphrase must be at least 8 characters');
  }
  const {record,sessionKey}=await makeLock(passphrase,options);
  await db.table<LockRecord,string>('secure').put(record);
  return sessionKey;
}
export async function makeLock(passphrase:string,options:{iterations?:number}={}){
  if(passphrase.length<8)throw new DomainError('VALIDATION','Passphrase must be at least 8 characters');
  const iterations = options.iterations ?? PBKDF2_ITERATIONS;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const kek = await deriveKek(passphrase, salt, iterations);

  // DK must be extractable briefly so wrapKey can consume it; immediately
  // re-import as non-extractable and zero the raw copy.
  const dk = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt', 'decrypt',
  ]);
  const wrapIv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey('raw', dk, kek, { name: 'AES-GCM', iv: wrapIv });
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dk));
  const sessionKey = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
    'encrypt', 'decrypt',
  ]);
  raw.fill(0);

  const verifier = await encryptBytes(sessionKey, encoder.encode(VERIFIER_PLAINTEXT));
  const record: LockRecord = {
    key: 'lock',
    salt: toBase64(salt),
    iterations,
    wrappedKey: toBase64(new Uint8Array(wrapped)),
    wrapIv: toBase64(wrapIv),
    verifierCt: toBase64(verifier.ciphertext),
    verifierIv: toBase64(verifier.iv),
    createdAt: Date.now(),
  };
  return {record,sessionKey};
}

export async function getLockRecord(db: DayflowDB): Promise<LockRecord | undefined> {
  return db.table<LockRecord, string>('secure').get('lock');
}

/** Unlock: derive KEK, unwrap DK, verify. Wrong passphrase ⇒ typed error. */
export async function unlock(db: DayflowDB, passphrase: string,slot:LockRecord['key']='lock'): Promise<CryptoKey> {
  const record = await db.table<LockRecord,string>('secure').get(slot);
  if (!record) throw new DomainError('LOCK_REQUIRED', 'No lock is configured');
  const kek = await deriveKek(passphrase, fromBase64(record.salt), record.iterations);
  let sessionKey: CryptoKey;
  try {
    sessionKey = await crypto.subtle.unwrapKey(
      'raw',
      fromBase64(record.wrappedKey) as BufferSource,
      kek,
      { name: 'AES-GCM', iv: fromBase64(record.wrapIv) as BufferSource },
      { name: 'AES-GCM' },
      false, // session key non-extractable
      ['encrypt', 'decrypt'],
    );
  } catch {
    throw new DomainError('INVALID_PASSPHRASE', 'Incorrect passphrase');
  }
  const verifier = await decryptBytes(
    sessionKey, fromBase64(record.verifierIv), fromBase64(record.verifierCt),
  );
  if (decoder.decode(verifier) !== VERIFIER_PLAINTEXT) {
    throw new DomainError('INVALID_PASSPHRASE', 'Incorrect passphrase');
  }
  return sessionKey;
}
