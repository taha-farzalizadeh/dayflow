import { z } from 'zod/v4';

/** UUIDv7 string id. */
export type ID = string;
/** Instant in milliseconds since epoch. */
export type EpochMs = number;
/** Canonical business date 'YYYY-MM-DD' (Gregorian proleptic). */
export type DateKey = string;

export const currencyCodes = ['IRR', 'USD', 'EUR', 'GBP', 'AED', 'TRY'] as const;
export type CurrencyCode = (typeof currencyCodes)[number];
export const currencySchema = z.enum(currencyCodes);

export type CalendarSystem = 'gregorian' | 'jalali';
export const calendarSchema = z.enum(['gregorian', 'jalali']);

export const idSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

export const dateKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const epochMsSchema = z.number().int().nonnegative();

/**
 * Sync metadata carried by every persisted entity (ADR-006).
 * `dirty` + tombstones make the data sync-ready without a sync engine.
 */
export interface SyncMeta {
  id: ID;
  createdAt: EpochMs;
  updatedAt: EpochMs;
  deletedAt: EpochMs | null;
  rev: number;
  dirty: 0 | 1;
}

export const syncMetaShape = {
  id: idSchema,
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
  deletedAt: epochMsSchema.nullable(),
  rev: z.number().int().positive(),
  dirty: z.union([z.literal(0), z.literal(1)]),
} satisfies Record<keyof SyncMeta, z.ZodTypeAny>;

/** Time 'HH:mm' in local wall-clock. */
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * Materialize a mapped/inferred type into a flat object type once.
 * Large z.infer shapes otherwise re-expand inside every generic use
 * (Omit, Repository<T>, …) and blow TypeScript's instantiation depth
 * (TS2589). Entity types are declared as Simplify<z.infer<…>>.
 */
export type Simplify<T> = { [K in keyof T]: T[K] } & {};
