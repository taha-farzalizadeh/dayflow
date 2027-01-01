import { DomainError } from '../domain/errors';
import { decryptBytes, encryptBytes, fromBase64, sha256Hex, toBase64 } from '../crypto/cipher';
import { receiptTypes, receiptPrefix, type Receipt } from '../db/receipts';

const magic = 'DAYFLOW2';
export type Descriptor = { id: string; type: string; length: number; iv?: string };
export type Progress = (done: number, total: number) => void;
export function pack(body: Uint8Array, parts: Blob[]) {
  if (!parts.length) return new Blob([body.slice().buffer]);
  const prefix = new Uint8Array(12);
  prefix.set(new TextEncoder().encode(magic));
  new DataView(prefix.buffer).setUint32(8, body.length, true);
  return new Blob([prefix, body.slice().buffer, ...parts]);
}
function invalid(): never {
  throw new DomainError('BACKUP_FORMAT', 'Invalid receipt collection');
}
export async function unpack(file: Blob) {
  const prefix = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (new TextDecoder().decode(prefix.subarray(0, 8)) !== magic)
    return { body: new Uint8Array(await file.arrayBuffer()), tail: new Blob() };
  if (prefix.length !== 12) invalid();
  const end = 12 + new DataView(prefix.buffer).getUint32(8, true);
  if (end >= file.size) invalid();
  return { body: new Uint8Array(await file.slice(12, end).arrayBuffer()), tail: file.slice(end) };
}

export async function encodeFiles(files: Receipt[], key?: CryptoKey, progress?: Progress) {
  const descriptors: Descriptor[] = [],
    parts: Blob[] = [];
  for (const { id, blob } of files) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (receiptPrefix + (await sha256Hex(bytes)) !== id) invalid();
    const encrypted = key ? await encryptBytes(key, bytes) : undefined;
    const part = encrypted ? new Blob([encrypted.ciphertext.slice().buffer]) : blob;
    parts.push(part);
    descriptors.push({ id, type: blob.type, length: part.size, iv: encrypted && toBase64(encrypted.iv) });
    progress?.(parts.length, files.length);
  }
  return { parts, descriptors };
}

export async function decodeFiles(
  tail: Blob,
  descriptors: Descriptor[],
  expected: Set<string>,
  preview: boolean,
  key?: CryptoKey,
  progress?: Progress
) {
  if (!Array.isArray(descriptors) || descriptors.length !== expected.size) invalid();
  const files: Receipt[] = [];
  let offset = 0;
  for (const { id, type, length, iv } of descriptors) {
    if (
      !expected.delete(id) ||
      !receiptTypes.includes(type) ||
      !Number.isSafeInteger(length) ||
      length < 1 ||
      length > 2 * 1024 * 1024 + 16 ||
      offset + length > tail.size ||
      Boolean(key) !== Boolean(iv)
    )
      invalid();
    const bytes = new Uint8Array(await tail.slice(offset, offset + length).arrayBuffer());
    const data = key ? await decryptBytes(key, fromBase64(iv!), bytes) : bytes;
    if (receiptPrefix + (await sha256Hex(data)) !== id) invalid();
    if (!preview) files.push({ id, blob: new Blob([data.slice().buffer], { type }), size: data.length });
    offset += length;
    progress?.(descriptors.length - expected.size, descriptors.length);
  }
  if (offset !== tail.size) invalid();
  return files;
}
