# 02 · Modular Architecture & Folder Structure

## Module contract

Each module owns its **tables, domain rules, services, queries, components,
routes**. It exposes a public API via `index.ts` only. Internals are private.

| Module | Owns tables | Public API (examples) |
|---|---|---|
| `finance` | accounts, transactions, categories, budgets, debts, installments | `recordExpense()`, `transfer()`, `payInstallment()`, `accountBalanceQuery()`, `budgetProgressQuery()` |
| `planning` | projects, tasks | `createTask()`, `completeTask()`, `dayPlanQuery()`, `weekPlanQuery()` |
| `calendar` | events, eventOverrides | `createEvent()`, `expandRangeQuery()`, `agendaQuery()` |
| `notes` | notes | `capture()`, `searchNotesQuery()` |
| `shopping` | shoppingLists, shoppingItems | `addItem()`, `checkItem()`, `recordPurchase()` |
| `medications` | medications, doseLogs | `logDose()`, `todayScheduleQuery()` |
| `dashboard` | — (read-only) | composes other modules' queries |

## Dependency rules (enforced by ESLint `no-restricted-imports`)

1. `modules/A` may import `modules/B` **only** via `B/index.ts`.
2. `domain/` imports nothing from React, Dexie, or other modules' internals.
3. `core/` never imports from `modules/`.
4. Cross-module *writes* go through the owning module's service
   (e.g. shopping "record purchase" calls `finance.recordExpense`).
5. Cross-module *reads* for aggregate views (calendar/dashboard) use a
   **read-model aggregator** that calls public queries — no table poaching.

Interop links are **optional foreign keys** (`transaction.installmentId`,
`event.taskId`, `transaction.shoppingItemId`) — modules stay usable alone.

## Folder structure

```
dayflow/
├─ docs/architecture/            # this package
├─ public/                       # icons, fonts (self-hosted), manifest assets
├─ src/
│  ├─ app/                       # shell, providers, router, route registry
│  │  ├─ routes/                 # lazy route pages per module
│  │  └─ providers/              # theme, locale, lock-gate, SW-update
│  ├─ core/
│  │  ├─ db/                     # dexie.ts, schema.ts, migrations/, repos/
│  │  ├─ domain/                 # money.ts, ids.ts, dates.ts, errors.ts
│  │  ├─ calendar/               # jalali.ts, gregorian.ts, format.ts,
│  │  │  └─ recurrence/          # model.ts, expandGregorian.ts, expandJalali.ts
│  │  ├─ crypto/                 # keys.ts, cipher.ts, lock.ts
│  │  ├─ backup/                 # format.ts, export.ts, import.ts
│  │  ├─ reminders/              # scheduler.ts, notifications.ts
│  │  ├─ i18n/                   # t.ts, locales/en.ts, locales/fa.ts
│  │  ├─ settings/               # settings.service.ts, settings.query.ts
│  │  └─ sync/                   # meta.ts (stamp/tombstone helpers only)
│  ├─ modules/
│  │  └─ finance/                # same shape for every module:
│  │     ├─ domain/              # schemas.ts, rules.ts, calc.ts (pure)
│  │     ├─ services/            # writes, Dexie transactions
│  │     ├─ queries/             # liveQuery read models
│  │     ├─ components/          # module-only UI
│  │     ├─ routes.tsx
│  │     └─ index.ts             # public API — the only door
│  ├─ components/
│  │  ├─ ui/                     # shadcn/ui primitives (owned, editable)
│  │  └─ shared/                 # AmountInput, DateField, RecurrenceEditor,
│  │                             # EntityPicker, EmptyState, MoneyText…
│  ├─ hooks/                     # useMediaQuery, useHotkeys, useOnline…
│  ├─ stores/                    # Zustand: ui, session, prefs (see doc 05)
│  ├─ lib/                       # cn(), misc pure utils
│  └─ styles/                    # tokens.css, globals.css
├─ tests/e2e/                    # Playwright specs + fixtures
├─ vite.config.ts                # + vite-plugin-pwa
├─ vitest.config.ts              # fake-indexeddb setup
└─ playwright.config.ts
```

## Why feature-folders, not layer-folders

A change to "installments" touches one directory. Layer-first (`components/`,
`hooks/`, `utils/` at top level) scatters every feature and invites coupling.
Shared code earns its place in `core/` or `components/shared/` only when a
**second** consumer exists (rule of two — no speculative abstractions).
