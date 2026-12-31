# 01 · Product Architecture

## Vision

One private, offline app that answers daily life questions: *What can I spend?
What must I do today? What did I take, buy, plan, pay?* Simple surface,
progressive depth: a beginner records an expense in ≤ 3 taps; a power user gets
budgets, debt schedules, recurrence, multi-account transfers, and analytics.

## Personas

- **Everyday user (fa, Jalali, Toman):** quick expense, shopping list, meds.
- **Planner (en or fa):** budgets, installments, weekly plan, calendar.
- **Power user:** multi-account, transfers, debts, exports, keyboard-first.

## Capability → module map

| Product capability | Module |
|---|---|
| Finance, accounts & cards, income/expense | `finance` |
| Monthly budgeting | `finance` (budget subdomain) |
| Installments, loans, debts | `finance` (debt subdomain) |
| Tasks & projects, daily/weekly planning | `planning` |
| Calendar & reminders | `calendar` + `core/reminders` |
| Notes & quick capture | `notes` |
| Shopping lists | `shopping` |
| Medication reminders | `medications` |
| Home overview / insights | `dashboard` (read-only aggregation) |

## Layering (strict, one direction)

```
routes/pages (React)
  → module components (React, no business rules)
    → queries/  (Dexie liveQuery read models, pure derivations)
    → services/ (write orchestration, Dexie transactions)
      → domain/ (pure TS: rules, calculations, Zod schemas — no React, no Dexie)
        → core/  (db, calendar engine, money, crypto, i18n, reminders, backup)
```

- `domain/` is 100% unit-testable without a browser.
- Components never import Dexie directly; they call queries/services.
- Cross-module reads (e.g. dashboard) use the other module's public queries.

## Cross-cutting concerns (owned by `core/`)

| Concern | Decision |
|---|---|
| Persistence | Dexie/IndexedDB only; `settings` table for prefs |
| Identity | Local UUIDv7 ids; no accounts, no login |
| i18n | Typed in-house dictionaries (en/fa), no i18n dependency |
| Calendars | Gregorian + Jalali, one engine, per-user preference |
| Money | Integer minor units; IRR display in Rial or Toman (setting) |
| Time | Epoch-ms instants + IANA timezone + `YYYY-MM-DD` business dates |
| Security | Optional app lock (Web Crypto), encrypted backups |
| Updates | vite-plugin-pwa, prompt-based SW updates |

## v1 scope

**In:** all 11 capabilities above, fa/en + RTL/LTR, dual calendar, dark mode,
encrypted export/import, optional app lock, PWA install, desktop+mobile.

**Out (explicitly deferred):** cloud sync/accounts, bank import/OCR, FX
conversion between currencies, shared lists/multi-user, native apps,
server push notifications, reporting beyond Recharts dashboards.

## Simplicity contract (guards feature-richness from bloating UX)

- Primary actions (add expense / task / note) reachable in ≤ 2 interactions
  from anywhere (quick-add bar + command palette `Cmd/Ctrl+K`).
- Advanced fields (recurrence, transfers, debt links) are progressive
  disclosure, never shown by default.
- Every list has a useful empty state with a single obvious action.
- Destructive actions are undoable (tombstones) rather than confirm-heavy.
