# 04 · Shared Domain Models

**Zod-first:** every entity has one Zod schema in its module's
`domain/schemas.ts`; TS types are `z.infer<typeof Schema>`. The same schema
validates forms (RHF + zodResolver), service inputs, and backup imports.
Types below are the readable projection of those schemas.

## Shared kernel (`core/domain` + `core/sync`)

```ts
type ID = string;                          // UUIDv7
type EpochMs = number;                     // instants
type DateKey = string;                     // 'YYYY-MM-DD' (calendar-agnostic)
type CurrencyCode = 'IRR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'TRY';
type CalendarSystem = 'gregorian' | 'jalali';

interface SyncMeta {
  id: ID;
  createdAt: EpochMs;
  updatedAt: EpochMs;          // bumped on every write (sync stamp)
  deletedAt: EpochMs | null;   // tombstone; queries filter these out
  rev: number;                 // local revision counter, starts 1
  dirty: 0 | 1;                // 1 = unsynced change (future outbox)
}

// Money helpers — the ONLY place money math exists
// toMinor('12,500', 'IRR') -> 12500 ; formatMoney(minor, currency, unit, locale)
// sumMinor(...amounts) with Number.isSafeInteger guard
```

## Finance

```ts
type AccountKind = 'cash' | 'bank' | 'credit' | 'savings' | 'wallet';
interface Account extends SyncMeta {
  name: string; kind: AccountKind; currency: CurrencyCode;
  bankName?: string; last4?: string;          // NEVER full PAN/CVV
  creditLimitMinor?: number;                  // credit only
  includeInNetWorth: boolean; color: string; icon: string;
  archivedAt: EpochMs | null;
}

type TxKind = 'income' | 'expense' | 'transfer' | 'opening';
interface Transaction extends SyncMeta {
  accountId: ID; kind: TxKind;
  amountMinor: number;            // SIGNED delta; expense < 0, income > 0
  date: DateKey; occurredAt: EpochMs;
  categoryId?: ID; payee?: string; note?: string; tags: string[];
  transferId?: ID;                // pairs the two legs
  installmentId?: ID; debtId?: ID; shoppingItemId?: ID;
}

interface Category extends SyncMeta {
  name: string; kind: 'income' | 'expense';
  parentId: ID | null; icon: string; color: string; sortOrder: number;
  systemKey?: string;             // seeded defaults, i18n by key
}

interface Budget extends SyncMeta {
  periodKey: string;              // 'jalali:1405-07' | 'gregorian:2026-12'
  categoryId: ID | null;          // null = whole-month envelope
  limitMinor: number; rollover: boolean;
}

type DebtType = 'loan' | 'installment' | 'personal';
type DebtDirection = 'i_owe' | 'owed_to_me';
interface Debt extends SyncMeta {
  type: DebtType; direction: DebtDirection; name: string;
  counterparty?: string; principalMinor: number; currency: CurrencyCode;
  accountId?: ID;                 // account payments flow through
  startDate: DateKey; calendar: CalendarSystem;
  status: 'active' | 'settled' | 'archived';
  schedule?: { count: number; installmentMinor: number;
               dueDayOfMonth: number; interestMinor?: number };
}
interface Installment extends SyncMeta {
  debtId: ID; idx: number; dueDate: DateKey; amountMinor: number;
  paidTransactionId: ID | null;   // 'paid' is derived from this link
}
```

## Planning / Calendar / Notes

```ts
interface Project extends SyncMeta { name: string; color: string;
  icon: string; sortOrder: number; archivedAt: EpochMs | null; }

interface Task extends SyncMeta {
  title: string; projectId: ID | null; parentId: ID | null;
  status: 'open' | 'done'; priority: 0 | 1 | 2 | 3;
  dueDate: DateKey | null; dueTime?: string;   // 'HH:mm' local
  planDate: DateKey | null;                    // daily plan membership
  recurrence?: RecurrenceRule; notes?: string; tags: string[];
  completedAt: EpochMs | null; sortOrder: number;
}

interface CalendarEvent extends SyncMeta {
  title: string; start: EpochMs; end: EpochMs; allDay: boolean;
  tz: string;                                  // IANA, e.g. 'Asia/Tehran'
  recurrence?: RecurrenceRule; exdates: DateKey[];
  reminders: number[];                         // minutes-before
  taskId?: ID; notes?: string; color?: string;
}
interface EventOverride extends SyncMeta {
  eventId: ID; instanceKey: DateKey;           // original occurrence date
  cancelled: boolean; patch?: Partial<Pick<CalendarEvent,
    'title' | 'start' | 'end' | 'reminders' | 'notes'>>;
}

interface Note extends SyncMeta {
  title: string | null; body: string;          // markdown
  status: 'inbox' | 'filed'; pinned: boolean; tags: string[]; color?: string;
}
```

## Shopping / Medications / Settings

```ts
interface ShoppingList extends SyncMeta { name: string;
  archivedAt: EpochMs | null; }
interface ShoppingItem extends SyncMeta {
  listId: ID; name: string; qty?: number; unit?: string;
  estimatedPriceMinor?: number; checked: boolean; sortOrder: number;
  transactionId?: ID;             // set when purchase is recorded
}

interface Medication extends SyncMeta {
  name: string; dose: string; form?: string;   // '500mg', 'tablet'
  schedule:
    | { type: 'daily_times'; times: string[] }               // 'HH:mm'
    | { type: 'weekly_days'; days: number[]; times: string[] } // 0=Sun
    | { type: 'interval_hours'; hours: number; anchor: string };
  startDate: DateKey; endDate: DateKey | null;
  active: boolean; remindersEnabled: boolean;
  stockCount?: number; refillThreshold?: number;
}
interface DoseLog extends SyncMeta {
  medicationId: ID; scheduledAt: EpochMs;
  status: 'taken' | 'skipped'; takenAt: EpochMs | null; note?: string;
}
// 'missed' is DERIVED (scheduledAt past + no log), never stored.

interface AppSettings {           // settings table, key='app'
  locale: 'en' | 'fa'; calendar: CalendarSystem;
  theme: 'light' | 'dark' | 'system';
  currencyDisplay: 'rial' | 'toman'; defaultCurrency: CurrencyCode;
  weekStart: 0 | 6;               // Sun (en) / Sat (fa) default by locale
  persianDigits: boolean; lockEnabled: boolean;
}
```

**Sensitive material (PIN verifier, wrapped keys) lives in a separate
`secure` settings row — never in `AppSettings`, never in localStorage.**
