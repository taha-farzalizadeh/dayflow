import { it, expect } from 'vitest';
import { freshDb, seedAccount, TEST_KDF_ITERATIONS, TODAY } from '../../test/factories';
import { createFinanceService } from '../../modules/finance';
import { ledger, type Entry } from '../../modules/finance/services/ledger';
import { accountBalance } from '../../modules/finance/queries/balances';
import { oldReceipts, receiptUsage, migrateReceipts, receiptPrefix } from './receipts';
import { exportBackupBlob } from '../backup/export';
import { importBackup } from '../backup/import';
import { schemaRegistry } from '../../app/data';

const receipt = 'data:application/pdf;base64,' + btoa('%PDF-fixture');
const options = { passphrase: 'receipt example 984', iterations: TEST_KDF_ITERATIONS };
const restore = { registry: schemaRegistry, mode: 'replace' as const, passphrase: options.passphrase };
async function setup() {
  const db = freshDb(),
    finance = createFinanceService(db),
    a = await seedAccount(finance);
  const entry: Entry = {
    accountId: a.id,
    amountMinor: 500,
    kind: 'expense',
    tags: [],
    date: TODAY,
    time: '10:00',
    attachments: [receipt],
  };
  return { db, finance, entry, api: ledger(db) };
}
it('deduplicates files, keeps them out of the ledger and cleans only unreferenced copies', async () => {
  const { db, entry, api, finance } = await setup();
  await api.save(entry);
  await api.save(entry);
  expect(await receiptUsage(db, true)).toMatchObject({ count: 1, reclaimable: 0 });
  const rows = await finance.transactions.getAll();
  for (const row of rows) {
    expect(row.attachments![0]).toMatch(/^receipt:/);
    await api.save({ ...entry, attachments: [] }, row);
  }
  expect((await receiptUsage(db)).reclaimable).toBe(12);
  expect((await receiptUsage(db, true)).count).toBe(0);
  expect(await accountBalance(db, entry.accountId)).toBe(-1000);
});
it('rolls back both sides of a failed write', async () => {
  const { db, entry, api } = await setup();
  await expect(api.save({ ...entry, attachments: [receipt, receiptPrefix + 'missing'] })).rejects.toThrow();
  expect(await db.table('receipts').count()).toBe(0);
  expect(await db.table('transactions').count()).toBe(0);
});
it('migrates old receipts and plan references without changing record history', async () => {
  const { db, entry, finance } = await setup();
  const old = await finance.transactions.create({
    accountId: entry.accountId,
    amountMinor: -500,
    occurredAt: Date.now(),
    tags: [],
    date: TODAY,
    kind: 'expense',
    attachments: [receipt],
  });
  await db.table('settings').put({ key: 'finance.plan.test', value: { entry } });
  await migrateReceipts(db);
  await migrateReceipts(db);
  const updated = await finance.transactions.get(old.id);
  expect(updated).toEqual({ ...old, attachments: [expect.stringMatching(/^receipt:/)] });
  expect((await db.table('settings').get('finance.plan.test')).value.entry.attachments).toEqual(
    updated!.attachments
  );
  expect(await db.table('receipts').count()).toBe(1);
  expect(await (await db.table('receipts').toCollection().first()).blob.text()).toBe('%PDF-fixture');
});
it('round trips encrypted receipts and rejects corruption before replacing data', async () => {
  const { db, entry, api } = await setup();
  await api.save(entry);
  const backup = await exportBackupBlob(db, options);
  expect(await backup.text()).not.toContain('%PDF-fixture');
  const target = freshDb();
  await importBackup(target, backup, { ...restore, preview: true });
  expect(await target.table('transactions').count()).toBe(0);
  await importBackup(target, backup, restore);
  await importBackup(target, backup, { ...restore, mode: 'merge' });
  expect(await target.table('receipts').count()).toBe(1);
  expect(await (await target.table('receipts').toCollection().first()).blob.text()).toBe('%PDF-fixture');
  await expect(importBackup(target, backup.slice(0, -1), restore)).rejects.toThrow();
  const bytes = new Uint8Array(await backup.arrayBuffer());
  bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
  await expect(importBackup(target, bytes, restore)).rejects.toThrow();
  await expect(importBackup(target, backup, { ...restore, passphrase: 'wrong' })).rejects.toThrow();
  expect(await accountBalance(target, entry.accountId)).toBe(-500);
  const compact = await exportBackupBlob(db, { ...options, omitReceipts: true });
  expect(compact.size).toBeLessThan(backup.size);
  const replaced = await importBackup(target, compact, { ...restore, blobSafetyCopy: true });
  expect(await target.table('receipts').count()).toBe(0);
  expect((await target.table('transactions').toCollection().first()).attachments).toEqual([]);
  await importBackup(target, backup, { ...restore, mode: 'merge' });
  expect((await target.table('transactions').toCollection().first()).attachments[0]).toMatch(/^receipt:/);
  await importBackup(target, replaced.safetyFile!, restore);
  expect(await target.table('receipts').count()).toBe(1);
  expect((await db.table('transactions').toCollection().first()).attachments[0]).toMatch(/^receipt:/);
});
it('preserves local files when merging newer data from a lightweight backup', async () => {
  const { db, api, entry, finance } = await setup();
  await api.save(entry);
  const target = freshDb();
  await importBackup(target, await exportBackupBlob(db, options), restore);
  const [row] = await finance.transactions.getAll();
  await api.save({ ...entry, payee: 'New title' }, row!);
  const file = await exportBackupBlob(db, { ...options, omitReceipts: true });
  const result = await importBackup(target, file, { ...restore, mode: 'merge' });
  expect(result.omittedReceipts).toBe(true);
  const changed = await target.table('transactions').get(row!.id);
  expect(changed.payee).toBe('New title');
  expect(changed.attachments).toEqual(row!.attachments);
});

it('restores legacy inline files and migrates more than one batch without changing totals', async () => {
  const { db, finance, entry } = await setup();
  for (let i = 0; i < 35; i++)
    await finance.transactions.create({
      accountId: entry.accountId,
      amountMinor: -500,
      occurredAt: Date.now(),
      tags: [],
      date: TODAY,
      kind: 'expense',
      attachments: [receipt],
    });
  const old = await exportBackupBlob(db, options);
  const dst = freshDb();
  await importBackup(dst, old, restore);
  await migrateReceipts(db);
  for (const source of [db, dst]) {
    expect(await accountBalance(source, entry.accountId)).toBe(-17500);
    expect(await source.table('receipts').count()).toBe(1);
    expect(
      (await source.table('transactions').toArray()).every((row) =>
        row.attachments[0].startsWith(receiptPrefix)
      )
    ).toBe(true);
  }
});

it('previews and removes only old exclusive receipts while preserving balances and shared files', async () => {
  const { db, api, entry, finance } = await setup();
  const pdf = (name: string) => 'data:application/pdf;base64,' + btoa(name);
  const files = [pdf('old'), pdf('shared'), pdf('scheduled'), pdf('contract')];
  await api.save({ ...entry, date: '2025-01-01', attachments: files });
  await api.save({ ...entry, date: '2025-01-02', attachments: [pdf('old')] });
  await api.save({ ...entry, date: '2025-02-01', attachments: [pdf('shared')] });
  const old = (await finance.transactions.getAll()).find((t) => t.date === '2025-01-01')!;
  await db
    .table('settings')
    .put({ key: 'finance.plan.future', value: { entry: { attachments: [old.attachments![2]] } } });
  await db.table('debts').put({ id: 'contract', attachments: [old.attachments![3]] });
  const preview = await oldReceipts(db, '2025-02-01');
  expect(preview).toMatchObject({ files: 1, bytes: 3, records: 2 });
  expect(await db.table('receipts').count()).toBe(4);
  await oldReceipts(db, preview.cutoff, preview);
  expect(await db.table('receipts').count()).toBe(3);
  expect((await finance.transactions.get(old.id))?.attachments).toEqual(old.attachments!.slice(1));
  expect(await accountBalance(db, entry.accountId)).toBe(-1500);
  expect(await db.table('transactions').count()).toBe(3);
  expect((await oldReceipts(db, preview.cutoff)).files).toBe(0);
});
it('rejects a stale cleanup if another transaction starts using the file', async () => {
  const { db, api, entry } = await setup();
  await api.save({ ...entry, date: '2024-01-01' });
  const plan = await oldReceipts(db, '2025-01-01');
  await api.save(entry);
  await expect(oldReceipts(db, plan.cutoff, plan)).rejects.toThrow('changed');
  expect(await db.table('receipts').count()).toBe(1);
});
