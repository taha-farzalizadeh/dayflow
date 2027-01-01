import { stampUpdate } from '../sync/meta';
import Dexie from 'dexie';
import { fromBase64, sha256Hex } from '../crypto/cipher';
import type { DayflowDB } from './database';
import { rwTransaction } from './transaction';

export const receiptTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const receiptPrefix = 'receipt:';
export const inlineReceipt = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,/;
export type Receipt = { id: string; blob: Blob; size: number };
export const owners = ['transactions', 'debts', 'settings'] as const;
export function attachmentList(table: string, record: unknown): string[] | undefined {
  const row = record as {
    key?: string;
    attachments?: unknown;
    value?: { entry?: { attachments?: unknown } };
  };
  const files =
    table === 'settings'
      ? row.key?.startsWith('finance.plan.')
        ? row.value?.entry?.attachments
        : undefined
      : row.attachments;
  return Array.isArray(files) ? files : undefined;
}

// Run inside the owner's write transaction. If the browser cannot persist
// the bytes, the financial change and file insertion both roll back.
export async function storeReceipts(db: DayflowDB, files?: string[]) {
  if (!files) return;
  const refs: string[] = [];
  const table = db.table<Receipt, string>('receipts');
  for (const file of files) {
    const match = inlineReceipt.exec(file);
    if (!match || !crypto.subtle) {
      if (file.startsWith(receiptPrefix) && !(await table.where(':id').equals(file).count()))
        throw Error('fileError');
      refs.push(file);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(file.slice(match[0].length));
    } catch {
      // Preserve malformed legacy fields without blocking other records.
      refs.push(file);
      continue;
    }
    if (!bytes.length || bytes.length > 2 * 1024 * 1024) {
      refs.push(file);
      continue;
    }
    const id = receiptPrefix + (await Dexie.waitFor(sha256Hex(bytes)));
    if (!(await table.get(id))) {
      const blob = new Blob([bytes.slice().buffer], { type: match[1] });
      await table.add({ id, blob, size: blob.size });
      const stored = await table.get(id);
      if (!stored || stored.blob.size !== bytes.length) throw Error('fileError');
      const check = await Dexie.waitFor(stored.blob.arrayBuffer().then((b) => sha256Hex(new Uint8Array(b))));
      if (receiptPrefix + check !== id) throw Error('fileError');
    }
    refs.push(id);
  }
  return refs;
}

// Small resumable batches keep the version upgrade itself independent of
// available disk space. No change to accounting fields or edit timestamps.
export async function migrateReceipts(db: DayflowDB) {
  if (!crypto.subtle) return;
  for (const name of owners) {
    const key = 'receiptMigration.' + name;
    const table = db.table(name);
    while (db.isOpen()) {
      const cursor = (await db.table('meta').get(key))?.value;
      if (cursor === true) break;
      const keys = await (cursor ? table.where(':id').above(cursor) : table.orderBy(':id'))
        .limit(32)
        .primaryKeys();
      await rwTransaction(db, [name, 'meta', 'receipts'], async () => {
        for (const id of keys) {
          const row = await table.get(id);
          if (!row) continue;
          const files = attachmentList(name, row);
          if (!files?.some((f) => inlineReceipt.test(f))) continue;
          const refs = await storeReceipts(db, files);
          files.splice(0, files.length, ...refs!);
          await table.put(row);
        }
        await db.table('meta').put({ key, value: keys.length < 32 ? true : keys.at(-1) });
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

export async function receiptUsage(db: DayflowDB, clean = false) {
  return rwTransaction(db, [...owners, 'receipts'], async () => {
    const used = new Set<string>();
    for (const name of owners)
      await db.table(name).each((row) => {
        for (const f of attachmentList(name, row) ?? []) if (f.startsWith(receiptPrefix)) used.add(f);
      });
    const files = db.table<Receipt, string>('receipts');
    const unused: string[] = [];
    let bytes = 0,
      reclaimable = 0,
      count = 0;
    await files.orderBy('size').eachKey((key, cursor) => {
      const size = Number(key),
        id = String(cursor.primaryKey);
      if (!used.has(id)) {
        unused.push(id);
        reclaimable += size;
        if (clean) return;
      }
      bytes += size;
      count++;
    });
    if (clean) await files.bulkDelete(unused);
    return { count, bytes, reclaimable: clean ? 0 : reclaimable };
  });
}

export interface ReceiptCleanup {
  cutoff: string;
  files: number;
  bytes: number;
  records: number;
  snapshot: string;
}

// Only remove a file if every owner is a transaction strictly before the cutoff.
// Recompute the preview under the same write lock as deletion to protect other tabs.
export function oldReceipts(db: DayflowDB, cutoff: string, confirmed?: ReceiptCleanup) {
  return rwTransaction(db, [...owners, 'receipts'], async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff) || new Date(cutoff).toISOString().slice(0, 10) !== cutoff)
      throw Error('invalid cutoff');
    const protectedIds = new Set<string>();
    const candidates = new Map<string, string[]>();
    for (const name of owners) {
      await db.table(name).each((row) => {
        for (const ref of attachmentList(name, row) ?? []) {
          if (!ref.startsWith(receiptPrefix)) continue;
          if (name !== 'transactions' || !row.date || row.date >= cutoff) {
            protectedIds.add(ref);
          } else {
            const ids = candidates.get(ref) ?? [];
            ids.push(row.id);
            candidates.set(ref, ids);
          }
        }
      });
    }
    const files = db.table<Receipt, string>('receipts');
    const ids = new Set<string>(),
      records = new Set<string>();
    let bytes = 0;
    await files.orderBy('size').eachKey((key, cursor) => {
      const id = String(cursor.primaryKey);
      const links = candidates.get(id);
      if (!links || protectedIds.has(id)) return;
      ids.add(id);
      bytes += Number(key);
      for (const record of links) records.add(record);
    });
    const snapshot = JSON.stringify([...ids].map((id) => [id, candidates.get(id)]));
    const plan = { cutoff, files: ids.size, bytes, records: records.size, snapshot };
    if (confirmed) {
      if (confirmed.cutoff !== cutoff || confirmed.snapshot !== snapshot || confirmed.bytes !== bytes)
        throw Error('changed');
      const transactions = db.table('transactions');
      for (const id of records) {
        const row = await transactions.get(id);
        const attachments = row.attachments.filter((ref: string) => !ids.has(ref));
        await transactions.update(id, { attachments, ...stampUpdate(row) });
      }
      await files.bulkDelete([...ids]);
    }
    return plan;
  });
}
