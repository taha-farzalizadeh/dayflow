# Dayflow — Architecture Package

Status: **Approved-for-review draft v1** · No implementation has started.
Scope: offline-first personal life management PWA. No backend in v1.

Dayflow is a single-page, offline-first PWA where **IndexedDB is the system of
record**. Every feature works with zero network. Cloud sync is a *future
capability the data model is ready for*, not a v1 dependency.

## Documents

| # | Document | Covers |
|---|----------|--------|
| 01 | [Product architecture](01-product-architecture.md) | Vision, capability map, layering, v1 scope |
| 02 | [Modules & folder structure](02-modules-and-folders.md) | Module boundaries, dependency rules, tree |
| 03 | [Data model](03-data-model.md) | Storage decisions, ERD, Dexie schema + indexes |
| 04 | [Domain models](04-domain-models.md) | Shared kernel + entity types (Zod-first) |
| 05 | [State management](05-state-management.md) | Dexie as truth, Zustand roles, read models |
| 06 | [Offline & migrations](06-offline-and-migrations.md) | PWA, durability, sync-readiness, migrations |
| 07 | [Security & backup](07-security-and-backup.md) | Threat model, crypto design, backup format |
| 08 | [Calendar & recurrence](08-calendar-recurrence.md) | Jalali/Gregorian engine, RRULE, reminders |
| 09 | [Design system](09-design-system.md) | Tokens, RTL, typography, component inventory |
| 10 | [Risks & decisions](10-risks-and-decisions.md) | Risk register, ADR log, deferred questions |

## Non-negotiable invariants

1. **Balances are never stored.** `balance(account) = Σ transaction deltas`.
2. **Money is integer minor units** (Rials for IRR). Floats never touch money.
3. **No sensitive data in `localStorage`** — ever. Keys live in memory only.
4. **Business logic lives in `domain/` and `services/`**, never in components.
5. **Every row carries sync metadata** (`updatedAt`, `deletedAt`, `rev`,
   `dirty`) so future sync needs no reshape.
6. **Deletes are tombstones**, not hard deletes (sync + undo + audit).
7. **One Zod schema per entity** is the single source of truth for types,
   form validation, and backup/import validation.
8. **Modules talk only through their public `index.ts` API.**

## Reading order

Product → Data model → Calendar (the three highest-risk areas), then the rest.
