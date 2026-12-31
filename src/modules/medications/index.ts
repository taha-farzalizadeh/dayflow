/** Public API of the medications module — the only door (dependency rule 1). */

export {
  medicationSchema,
  doseLogSchema,
  reminderStateSchema,
  type Medication,
  type DoseLog,
  type ReminderState,
} from './domain/schemas';

export {
  expandOccurrences,
  withDoseStatuses,
  occurrenceKey,
  weekdayOfDateKey,
  dosesPerDay,
  isLowStock,
  estimateDaysLeft,
  applyStockDelta,
  type Occurrence,
  type OccurrenceWithStatus,
  type DoseStatus,
  type RangeKeys,
} from './domain/dose-rules';

export {
  createMedicationsService,
  type MedicationsService,
  type CreateMedicationInput,
  type MedicationPatch,
  type LogDoseInput,
} from './services/medications.service';

export {
  processDueReminders,
  snoozeReminder,
  clearReminderState,
  MAX_DELIVERY_ATTEMPTS,
  DEFAULT_LOOKBACK_MS,
  type ReminderNotifier,
  type DueReminderResult,
  type ReminderAction,
  type ProcessOptions,
} from './services/reminder.engine';

export {
  daySchedule,
  medicationHistory,
  refillAlerts,
  type DayScheduleEntry,
  type HistoryEntry,
  type AdherenceSummary,
  type RefillAlert,
} from './queries/medications.queries';