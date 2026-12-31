import {schemaRegistry} from '../../app/data';
import {importBackup} from './import';
import { describe, expect, it } from 'vitest';
import { createData } from '../../app/data';
import { createRepository } from '../db/repository';
import { noteSchema, type Note } from '../../modules/notes/domain/schemas';
import { accountBalance } from '../../modules/finance';
import { setupLock } from '../crypto/keys';
import { parseBackupFile } from './format';
import { seedAccount, TEST_KDF_ITERATIONS, TODAY } from '../../test/factories';

const PASS = 'backup passphrase 42';

async function seedSource() {
  const data = createData(`backup-src-${Math.random().toString(36).slice(2)}`);
  const acc = await seedAccount(data.finance, { name: 'Main' });
  await data.finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 100_000, date: TODAY });
  const expense = await data.finance.recordEntry({ accountId: acc.id, kind: 'expense', amountMinor: 25_000, date: TODAY });
  await data.finance.deleteTransaction(expense.id); // tombstone must survive
  const notes = createRepository<Note>(data.db, 'notes', noteSchema);
  await notes.create({ title: 'hello', body: 'world', status: 'inbox', pinned: false, tags: ['x'] });
  return { data, accId: acc.id };
}

describe('backup export & restore', () => {
  it('plaintext round-trip: replace restore preserves rows, tombstones and balances', async () => {
    const { data: src, accId } = await seedSource();
    const bytes = await src.exportBackup();
    const dst = createData(`backup-dst-${Math.random().toString(36).slice(2)}`);
    const result = await dst.importBackup(bytes, { mode: 'replace' });
    expect(result.counts['transactions']).toBe(2); // incl. tombstoned expense
    expect(result.counts['accounts']).toBe(1);
    expect(await accountBalance(dst.db, accId)).toBe(100_000);
    const raw = await dst.db.table('transactions').toArray();
    expect(raw.filter((r) => (r as { deletedAt: number | null }).deletedAt !== null)).toHaveLength(1);
    expect(result.safetyBackup).toBeDefined(); // pre-import safety net exists
  });

  it('replace produces a restorable safety backup of the prior state', async () => {
    const { data: src } = await seedSource();
    const bytes = await src.exportBackup();
    const dst = createData(`backup-safety-${Math.random().toString(36).slice(2)}`);
    const own = await seedAccount(dst.finance, { name: 'Pre-existing' });
    const result = await dst.importBackup(bytes, { mode: 'replace' });
    expect(await dst.finance.accounts.get(own.id)).toBeUndefined(); // replaced
    await dst.importBackup(result.safetyBackup!, { mode: 'replace' }); // undo!
    expect(await dst.finance.accounts.get(own.id)).toBeDefined();
  });

  it('merge keeps the newer revision and adds missing rows', async () => {
    const { data: src } = await seedSource();
    const bytes = await src.exportBackup();
    const dst = createData(`backup-merge-${Math.random().toString(36).slice(2)}`);
    await dst.importBackup(bytes, { mode: 'replace' });
    const notes = createRepository<Note>(dst.db, 'notes', noteSchema);
    const [note] = await notes.allLive();
    await notes.update(note!.id, { body: 'newer local edit' }); // rev 2
    await dst.importBackup(bytes, { mode: 'merge' }); // source is rev 1
    expect((await notes.get(note!.id))?.body).toBe('newer local edit');
    const extra = await notes.create({ title: null, body: 'local only', status: 'filed', pinned: false, tags: [] });
    await dst.importBackup(bytes, { mode: 'merge' });
    expect(await notes.get(extra.id)).toBeDefined(); // merge never deletes
  });

  it('encrypted round-trip with passphrase (PBKDF2 + AES-GCM)', async () => {
    const { data: src, accId } = await seedSource();
    const bytes = await src.exportBackup({ passphrase: PASS, iterations: TEST_KDF_ITERATIONS });
    const { header } = parseBackupFile(bytes);
    expect(header.encrypted).toBe(true);
    expect(header.kdf?.iterations).toBe(TEST_KDF_ITERATIONS);
    const dst = createData(`backup-enc-${Math.random().toString(36).slice(2)}`);
    await dst.importBackup(bytes, { mode: 'replace', passphrase: PASS });
    expect(await accountBalance(dst.db, accId)).toBe(100_000);
  });

  it('encrypted round-trip with the unlocked session key', async () => {
    const { data: src, accId } = await seedSource();
    const key = await setupLock(src.db, PASS, { iterations: TEST_KDF_ITERATIONS });
    const bytes = await src.exportBackup({ key });
    const dst = createData(`backup-key-${Math.random().toString(36).slice(2)}`);
    await dst.importBackup(bytes, { mode: 'replace', key });
    expect(await accountBalance(dst.db, accId)).toBe(100_000);
  });

  it('NEVER exports the secure table (wrapped keys stay device-local)', async () => {
    const { data: src } = await seedSource();
    await setupLock(src.db, PASS, { iterations: TEST_KDF_ITERATIONS });
    const bytes = await src.exportBackup();
    const { header } = parseBackupFile(bytes);
    expect(header.counts['secure']).toBeUndefined();
    expect(Object.keys(header.counts)).not.toContain('secure');
  });
});

it('validates encrypted previews without touching existing data or local credentials',async()=>{
 const {data:src}=await seedSource();
 const dst=createData('preview-'+crypto.randomUUID());
 const own=await seedAccount(dst.finance,{name:'Local'});
 await setupLock(dst.db,PASS,{iterations:TEST_KDF_ITERATIONS});
 const before=await dst.db.table('secure').get('lock');
 const file=await src.exportBackup({passphrase:PASS,iterations:TEST_KDF_ITERATIONS});
 const result=await importBackup(dst.db,file,{registry:schemaRegistry,mode:'replace',passphrase:PASS,preview:true});
 expect(result.counts['notes']).toBe(1);
 expect(await dst.db.table('notes').count()).toBe(0);
 expect(await dst.finance.accounts.get(own.id)).toBeDefined();
 await dst.importBackup(file,{mode:'replace',passphrase:PASS});
 expect(await dst.db.table('notes').count()).toBe(1);
 expect(await dst.db.table('secure').get('lock')).toEqual(before);
});
