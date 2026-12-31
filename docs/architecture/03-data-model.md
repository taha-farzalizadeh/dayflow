# 03 · Database Schema & Entity Relationships

## Storage decisions (resolved before implementation)

| Decision | Resolution | Why |
|---|---|---|
| Money | `amountMinor: integer` (Rials for IRR). Toman is a **display** setting (÷10) | No float errors; no Rial/Toman data corruption |
| Balances | **Never stored.** Derived: `Σ tx.amountMinor` per account | Constraint: no independently editable balances |
| Opening balance | A transaction `kind:'opening'` | One code path for all balance math |
| Transfers | Two tx rows sharing `transferId`; out-leg negative, in-leg positive | Atomic in one Dexie transaction; per-account sums stay correct |
| Sign convention | `amountMinor` is a **signed delta**: income `+`, expense `−` | `balance = sum()` with zero branching |
| Cards | Debit card = fields on bank account (`last4`). Credit card = account `kind:'credit'` with `creditLimitMinor` | Cards are payment instruments, not a parallel ledger |
| Loans/installments/debts | **One `debts` aggregate** (`type: loan\|installment\|personal`) + child `installments` when scheduled | One payment/settlement code path; UI presents three flavors |
| Deletes | Tombstone `deletedAt`, purge job later | Undo, backup integrity, future sync |
| IDs | UUIDv7 (time-ordered), generated client-side | Index locality, sync-safe, no server |
| Business dates | `YYYY-MM-DD` string keys; instants as epoch-ms | Clean range indexes; calendar-agnostic storage |
| Budget periods | `periodKey = 'jalali:1405-07' \| 'gregorian:2026-12'` | Jalali and Gregorian budgets coexist |

## Entity relationships

```mermaid
erDiagram
  accounts ||--o{ transactions : "ledger"
  categories ||--o{ transactions : "classifies"
  categories ||--o{ budgets : "limits"
  debts ||--o{ installments : "schedules"
  installments |o--o| transactions : "paid by"
  debts |o--o{ transactions : "settlements"
  transactions |o--o| transactions : "transferId pair"
  projects ||--o{ tasks : "contains"
  tasks ||--o{ tasks : "subtasks"
  events ||--o{ eventOverrides : "exceptions"
  tasks |o--o| events : "optional link"
  shoppingLists ||--o{ shoppingItems : "contains"
  shoppingItems |o--o| transactions : "purchase link"
  medications ||--o{ doseLogs : "adherence"
```

No hard FK enforcement in IndexedDB — **services enforce integrity inside
Dexie transactions** (e.g. deleting an account is blocked while it has
non-tombstoned transactions; archive instead).

## Dexie schema — version 1

```ts
db.version(1).stores({
  accounts:      'id, kind, currency, archivedAt, updatedAt, dirty',
  transactions:  'id, accountId, kind, date, categoryId, transferId, debtId,'
               + 'installmentId, updatedAt, dirty, [accountId+date],'
               + '[categoryId+date], [kind+date], *tags',
  categories:    'id, kind, parentId, sortOrder',
  budgets:       'id, periodKey, categoryId, [periodKey+categoryId]',
  debts:         'id, type, direction, status, updatedAt, dirty',
  installments:  'id, debtId, dueDate, status, [debtId+idx]',
  projects:      'id, archivedAt, sortOrder',
  tasks:         'id, projectId, status, dueDate, planDate, parentId,'
               + '[status+dueDate], [projectId+status], *tags',
  events:        'id, start, end, taskId, updatedAt, dirty',
  eventOverrides:'id, eventId, instanceKey, [eventId+instanceKey]',
  notes:         'id, status, pinned, updatedAt, *tags',
  shoppingLists: 'id, archivedAt, updatedAt',
  shoppingItems: 'id, listId, checked, sortOrder',
  medications:   'id, active, updatedAt',
  doseLogs:      'id, medicationId, scheduledAt, status,'
               + '[medicationId+scheduledAt]',
  settings:      'key',            // non-sensitive prefs only
  meta:          'key',            // schemaVersion, deviceId, lastBackupAt…
});
```

Notes:
- Unindexed fields still persist (Dexie stores whole objects); indexes exist
  only for actual query paths. `*tags` = multiEntry.
- Every sync-relevant table carries `updatedAt, dirty` (see doc 06).
- `transactions.date` is the user-chosen business date; range queries use
  `[accountId+date]` / `[categoryId+date]` compound indexes.
- Event range query: `where('start').below(windowEnd)` then filter
  `end >= windowStart` in memory (event volume is small).

## Derived read models (pure functions, never persisted)

- `accountBalance(accountId)` → sum of deltas (opening included).
- `netWorth(currency)` → Σ balances of accounts with `includeInNetWorth`.
- `budgetProgress(periodKey)` → limit vs Σ expenses in period date window.
- `debtRemaining(debtId)` → principal − Σ settlements − Σ paid installments.
- `overdueInstallments(today)` / `todayDoses(today)` / `dayPlan(date)`.

Persisting any of these would violate the derived-balance constraint and
create drift; liveQuery recomputation is cheap at personal-data scale
(see risk R7 for the 50k+ transactions mitigation).
