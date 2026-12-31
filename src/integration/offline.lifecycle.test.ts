import { describe, expect, it } from 'vitest';
import { createData } from '../app/data';
import { DayflowDB } from '../core/db/database';
import { CURRENT_SCHEMA_VERSION } from '../core/db/migrations';
import { sha256Hex } from '../core/crypto/cipher';
import { buildBackupFile, parseBackupFile } from '../core/backup/format';
import { isDomainError } from '../core/domain/errors';
import { seedAccount, TODAY } from '../test/factories';
import { PlanningService } from '../modules/planning';
import { createNotesService } from '../modules/notes';
import { createMedicationsService, snoozeReminder } from '../modules/medications';

/**
 * Offline-first lifecycle review. IndexedDB requires NO network, so "offline"
 * is the default state of this app — these tests prove the lifecycle claims:
 * first install boots clean, data survives browser restarts, edits made while
 * "disconnected" persist with correct revision semantics, and a corrupted
 * backup is rejected WITHOUT touching the database (with a working recovery
 * path from the pristine copy).
 */

const encoder = new TextEncoder();

function uniqueName(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2)}`;
}

describe('first load & installation', () => {
  it('a fresh database boots at the current schema with device identity', async () => {
    const db = new DayflowDB(uniqueName('first-load'));
    await db.open();
    expect(db.verno).toBe(CURRENT_SCHEMA_VERSION);
    expect(await db.table('meta').get('schemaVersion')).toMatchObject({ value: CURRENT_SCHEMA_VERSION });
    const deviceId = await db.table<{ key: string; value: string }, string>('meta').get('deviceId');
    expect(deviceId?.value).toMatch(/^[0-9a-f-]{36}$/);
    // All tables exist and are empty on a clean install.
    expect(await db.table('accounts').count()).toBe(0);
    expect(await db.table('reminderStates').count()).toBe(0);
    db.close();
  });
});

describe('browser restart persistence', () => {
  it('records created in one session are fully intact after close + reopen', async () => {
    const name = uniqueName('restart');
    // Session 1: create records across three modules through service doors.
    const db1 = new DayflowDB(name);
    await db1.open();
    const planning = new PlanningService(db1);
    const task = await planning.createTask({ title: 'Survive restart', dueDate: '2026-06-05' });
    const notes = createNotesService(db1);
    const note = await notes.capture({ body: 'typed offline', tags: ['offline'] });
    await notes.updateNote(note.id, { body: 'typed offline v2' });
    const meds = createMedicationsService(db1);
    const med = await meds.create({
      name: 'Restart med', dose: '1', schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-06-01', endDate: null, active: true, remindersEnabled: true,
    });
    db1.close(); // ← "browser closed"

    // Session 2: same database name → everything must be exactly as left.
    const db2 = new DayflowDB(name);
    await db2.open();
    const reloadedTask = await db2.table<{ title: string }, string>('tasks').get(task.id);
    expect(reloadedTask?.title).toBe('Survive restart');
    const reloadedNote = await db2.table<{ body: string; rev: number }, string>('notes').get(note.id);
    expect(reloadedNote?.body).toBe('typed offline v2');
    expect(reloadedNote?.rev).toBe(2); // one content update stamped
    expect(await db2.table('medications').get(med.id)).toBeDefined();
    db2.close();
  });
});

describe('offline create/edit reliability', () => {
  it('many rapid edits while disconnected land atomically with monotonic revs', async () => {
    const db = new DayflowDB(uniqueName('offline-edits'));
    await db.open();
    const notes = createNotesService(db);
    const note = await notes.capture({ body: 'v0' });

    let previousRev = note.rev;
    for (let i = 1; i <= 8; i++) {
      const updated = await notes.updateNote(note.id, { body: `v${i}` });
      expect(updated.rev).toBe(previousRev + 1); // every save persisted
      previousRev = updated.rev;
    }
    const final = await notes.notes.get(note.id);
    expect(final?.body).toBe('v8');
    expect((final?.history?.length ?? 0)).toBeGreaterThan(0); // autosave snapshots kept
    db.close();
  });
});

describe('corrupted backup recovery (targeted: reminderStates)', () => {
  /** Rebuild a backup whose payload was edited, with a VALID checksum. */
  async function tamperPayload(bytes: Uint8Array, edit: (p: Record<string, unknown>) => void): Promise<Uint8Array> {
    const { header, payload } = parseBackupFile(bytes);
    const parsed = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
    edit(parsed);
    const plaintext = encoder.encode(JSON.stringify(parsed));
    header.checksum = await sha256Hex(plaintext);
    return buildBackupFile(header, plaintext);
  }

  async function seededWithReminderState() {
    const src = createData(uniqueName('corrupt-src'));
    await src.db.open();
    const acc = await seedAccount(src.finance);
    await src.finance.recordEntry({ accountId: acc.id, kind: 'opening', amountMinor: 5_000, date: TODAY });
    const meds = createMedicationsService(src.db);
    const med = await meds.create({
      name: 'M', dose: '1', schedule: { type: 'daily_times', times: ['08:00'] },
      startDate: '2026-06-01', endDate: null, active: true, remindersEnabled: true,
    });
    await snoozeReminder(src.db, { medicationId: med.id, occurrenceKey: '2026-06-02T08:00', minutes: 10 });
    return { src, bytes: await src.exportBackup() };
  }

  it('an invalid reminderStates row is rejected before ANY write; the pristine backup restores cleanly', async () => {
    const { src, bytes } = await seededWithReminderState();

    const tampered = await tamperPayload(bytes, (p) => {
      const tables = p['tables'] as { reminderStates: Array<Record<string, unknown>> };
      tables.reminderStates[0]!.status = 'not-a-real-status';
    });

    const dst = createData(uniqueName('corrupt-dst'));
    await dst.db.open();
    await expect(dst.importBackup(tampered, { mode: 'replace' }))
      .rejects.toSatisfy((e: unknown) => isDomainError(e, 'BACKUP_FORMAT'));
    expect(await dst.db.table('reminderStates').count()).toBe(0); // nothing written
    expect(await dst.db.table('medications').count()).toBe(0);

    // Recovery path: the ORIGINAL backup imports without complaint.
    await dst.importBackup(bytes, { mode: 'replace' });
    expect(await dst.db.table('reminderStates').count()).toBe(1);
    expect(await dst.db.table('medications').count()).toBe(1);
    src.db.close();
    dst.db.close();
  });
});