import type { DayflowDB } from '../../../core/db/database';
import { createRepository, type NewEntity, type Repository } from '../../../core/db/repository';
import { rwTransaction } from '../../../core/db/transaction';
import { DomainError } from '../../../core/domain/errors';
import type { ID } from '../../../core/domain/types';
import { isLive } from '../../../core/sync/meta';
import { doseLogSchema, medicationSchema, type DoseLog, type Medication } from '../domain/schemas';
import { applyStockDelta } from '../domain/dose-rules';

/**
 * Medications service — user-entered medication data, inventory and dose
 * logs. PRIVACY: local-only storage; this module contains no network code
 * and never transmits health data. The service records WHAT THE USER took
 * or skipped — it never recommends dosages or modifies medical schedules.
 */

export interface CreateMedicationInput extends NewEntity<Medication> {}

export interface MedicationPatch extends Pick<Medication,'unit'|'instructions'|'doctor'|'completed'|'image'|'lead'|'amounts'> {
  name?: string;
  kind?: Medication['kind'];
  dose?: string;
  form?: string;
  schedule?: Medication['schedule'];
  startDate?: string;
  endDate?: string | null;
  timeZone?: string;
  stockCount?: number;
  refillThreshold?: number;
  notes?: string;
  active?: boolean;
  remindersEnabled?: boolean;
}

export interface LogDoseInput {
  medicationId: ID;
  status: 'taken' | 'skipped';
  /** Occurrence identity `${dateKey}T${HH:mm}` (strongly recommended). */
  occurrenceKey?: string;
  scheduledAt: number;
  actualDose?:string;
  takenAt?: number | null;
  note?: string;
}

/** Explicit contract keeps TS resolution shallow (codebase convention). */
export interface MedicationsService {
  medications: Repository<Medication>;
  doseLogs: Repository<DoseLog>;
  create(input: CreateMedicationInput): Promise<Medication>;
  update(id: ID, patch: MedicationPatch): Promise<Medication>;
  setActive(id: ID, active: boolean): Promise<Medication>;
  setRemindersEnabled(id: ID, enabled: boolean): Promise<Medication>;
  /** Manual inventory adjustment (clamped at zero). */
  adjustStock(id: ID, delta: number): Promise<Medication>;
  /** Taken/skipped log; duplicate-guarded; decrements tracked stock on 'taken'. */
  logDose(input: LogDoseInput): Promise<DoseLog>;
  /** Undo a log (tombstone). Inventory is NOT auto-restored — adjust manually. */
  undoDose(logId: ID): Promise<void>;
  listMedications(opts?: { activeOnly?: boolean }): Promise<Medication[]>;
  historyFor(medicationId: ID): Promise<DoseLog[]>;
}

/** Sort/dedupe times & weekday lists so equivalent configs canonicalize. */
function normalizeSchedule(schedule: Medication['schedule']): Medication['schedule'] {
  if (schedule.type === 'interval_hours') return schedule;
  return {
    ...schedule,
    times: [...new Set(schedule.times)].sort(),
    ...(schedule.type === 'weekly_days'
      ? { days: [...new Set(schedule.days)].sort((a, b) => a - b) }
      : {}),
  };
}

export function createMedicationsService(db: DayflowDB): MedicationsService {
  const medications = createRepository<Medication>(db, 'medications', medicationSchema);
  const doseLogs = createRepository<DoseLog>(db, 'doseLogs', doseLogSchema);

  async function requireMed(id: ID): Promise<Medication> {
    const med = await medications.get(id);
    if (!med) throw new DomainError('NOT_FOUND', `Medication ${id} not found`);
    return med;
  }

  function validateDates(startDate: string, endDate: string | null | undefined): void {
    if (endDate && endDate < startDate) {
      throw new DomainError('INVALID_SCHEDULE', 'End date cannot precede start date');
    }
  }

  return {
    medications,
    doseLogs,

    async create(input): Promise<Medication> {
      validateDates(input.startDate, input.endDate);
      return medications.create({
        ...input,
        schedule: normalizeSchedule(input.schedule),
        active: input.active ?? true,
        remindersEnabled: input.remindersEnabled ?? true,
      });
    },

    async update(id, patch): Promise<Medication> {
      const existing = await requireMed(id);
      const nextStart = patch.startDate ?? existing.startDate;
      const nextEnd = patch.endDate !== undefined ? patch.endDate : existing.endDate;
      validateDates(nextStart, nextEnd);
      return medications.update(id, {
        ...patch,
        ...(patch.schedule ? { schedule: normalizeSchedule(patch.schedule) } : {}),
      });
    },

    async setActive(id, active): Promise<Medication> {
      await requireMed(id);
      return medications.update(id, { active });
    },

    async setRemindersEnabled(id, enabled): Promise<Medication> {
      await requireMed(id);
      return medications.update(id, { remindersEnabled: enabled });
    },

    async adjustStock(id, delta): Promise<Medication> {
      const existing = await requireMed(id);
      const stock = existing.stockCount ?? 0;
      return medications.update(id, { stockCount: applyStockDelta(stock, delta) });
    },

    /**
     * Atomic: log write + inventory decrement + reminder-state cleanup for
     * the same occurrence. Duplicates (same occurrence key or instant) are
     * rejected instead of silently double-stored.
     */
    async logDose(input): Promise<DoseLog> {
      const med = await requireMed(input.medicationId);
      return rwTransaction(db, ['doseLogs', 'medications', 'reminderStates'], async () => {
        const existingLogs = await db.table<DoseLog, ID>('doseLogs')
          .where('medicationId').equals(med.id).filter(isLive).toArray();
        const dupe = existingLogs.find((log) =>
          input.occurrenceKey !== undefined
            ? log.occurrenceKey === input.occurrenceKey
            : log.scheduledAt === input.scheduledAt,
        );
        if (dupe) {
          throw new DomainError(
            'DUPLICATE_DOSE_LOG',
            `A ${dupe.status} log already exists for this dose occurrence`,
            { existingLogId: dupe.id },
          );
        }

        const log = await doseLogs.create({
          medicationId: med.id,
          scheduledAt: input.scheduledAt,
          occurrenceKey: input.occurrenceKey,
          status: input.status,
          takenAt: input.takenAt ?? (input.status === 'taken' ? Date.now() : null),
          note: input.note,
          actualDose:input.status==='taken'?input.actualDose??[med.amounts?.[input.occurrenceKey?.slice(-5)??'']||med.dose,med.unit].filter(Boolean).join(' '):undefined,
        });

        // Tracked inventory: one unit consumed per taken dose (floor at 0).
        if (input.status === 'taken' && med.stockCount !== undefined) {
          await medications.update(med.id, { stockCount: applyStockDelta(med.stockCount, -1) });
        }

        // A handled dose cancels any pending reminder for that occurrence.
        if (input.occurrenceKey !== undefined) {
          const states = await db.table<{ id: string; deletedAt: number | null }, string>('reminderStates')
            .where('[medicationId+occurrenceKey]')
            .equals([med.id, input.occurrenceKey])
            .toArray();
          for (const state of states) {
            if (state.deletedAt === null) {
              await db.table('reminderStates').delete(state.id);
            }
          }
        }
        return log;
      });
    },

    async undoDose(logId): Promise<void> {
      await doseLogs.softDelete(logId);
    },

    async listMedications(opts): Promise<Medication[]> {
      const all = await medications.getAll();
      const filtered = opts?.activeOnly ? all.filter((m) => m.active) : all;
      return filtered.sort((a, b) => a.name.localeCompare(b.name));
    },

    async historyFor(medicationId): Promise<DoseLog[]> {
      await requireMed(medicationId);
      const logs = await db.table<DoseLog, ID>('doseLogs')
        .where('medicationId').equals(medicationId).filter(isLive).toArray();
      return logs.sort((a, b) => b.scheduledAt - a.scheduledAt);
    },
  };
}