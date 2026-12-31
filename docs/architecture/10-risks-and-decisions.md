# 10 · Technical Risks & Decision Log

## Risk register

| # | Risk | L×I | Resolution / mitigation |
|---|------|-----|-------------------------|
| R1 | **Browser storage eviction** (Safari 7-day rule) wipes life data | M×Critical | `storage.persist()`, install-PWA onboarding, 14-day backup nudge, one-tap encrypted export (doc 06) |
| R2 | **Reminders unreliable with app closed** (no backend push) | H×High | Honest capability matrix in UI; catch-up inbox on open; never market as alarm-grade (doc 08) |
| R3 | **Jalali monthly recurrence drift** if forced through Gregorian RRULE | H×High | Dedicated Jalali expander + clamping + property tests (doc 08) |
| R4 | **Rial/Toman confusion** corrupts amounts by 10× | M×Critical | Store integer Rials only; Toman is display-only; unit always visible in inputs (doc 03) |
| R5 | **Float money errors** | M×High | Integer minor units + `isSafeInteger` guards; IRR magnitudes ≪ 2^53 |
| R6 | **Full at-rest encryption breaks indexes** (balance/date queries) | H×Medium | v1: lock + encrypted backups + honest disclosure; v1.1 field-level envelope encryption on non-indexed fields (doc 07) |
| R7 | **liveQuery recompute cost** at 50k+ transactions | M×Medium | Compound-index range reads, windowed queries (month/period), pre-aggregated chart buckets; benchmark fixture in CI |
| R8 | **Multi-tab write races** (transfer legs, dose double-log) | M×Medium | All multi-row writes in one Dexie rw transaction; unique business keys (`[medicationId+scheduledAt]` check before put) |
| R9 | **SW update serves stale/mismatched chunks** | M×Medium | Prompt-based updates, versioned precache, `skipWaiting` only on user confirm; chunk-load-error → reload prompt |
| R10 | **Import corrupts live data** | L×Critical | Checksum + Zod per row + preview + single-transaction commit + auto safety-export before replace (doc 07) |
| R11 | **Migration bugs strand users mid-version** | M×High | fake-indexeddb tests from every prior fixture version; additive-first changes; pre-migration export offer |
| R12 | **Scope creep → 11 modules ship half-done** | H×High | v1 scope frozen (doc 01); build order below; each module ships usable alone |
| R13 | **RTL bidi bugs in money/charts** | M×Medium | Lint-ban physical direction classes; 4-mode visual smoke tests (doc 09) |
| R14 | **Forgotten passphrase = data loss** | L×Critical | Explicit no-recovery warning at lock setup; encourage encrypted-export escrow |

## Architecture Decision Records (summary)

| ADR | Decision | Key rationale |
|---|---|---|
| 001 | IndexedDB (Dexie) is system of record; no backend v1 | Offline-first, privacy, zero infra |
| 002 | Balances derived from signed transaction deltas; opening balance is a tx | Constraint compliance; one math path |
| 003 | Integer minor units; Toman display-only | R4/R5 |
| 004 | Cards modeled within accounts (credit = account kind) | Avoids parallel ledger duplication |
| 005 | Loans/installments/debts unified as `debts` + `installments` | One settlement/payment path; three UIs |
| 006 | Tombstones + SyncMeta on every row; no sync engine in v1 | Sync-ready shape without speculative code |
| 007 | Zustand for UI/session only; liveQuery for entity reads | Single source of truth; cross-tab free |
| 008 | Zod schema per entity = types + forms + import validation | No duplicated validation logic |
| 009 | Canonical Gregorian date keys + epoch-ms; Jalali at engine layer | One storage truth; dual display |
| 010 | `rrule` for Gregorian, custom expander for Jalali | Correctness > library purity (R3) |
| 011 | PBKDF2(600k)+AES-GCM wrapped-key lock; encrypted `.dayflow` backups; no localStorage secrets | Web Crypto only, no deps; honest v1 limits |
| 012 | In-house typed i18n (en/fa) instead of i18next | Two locales don't justify the dependency |
| 013 | Feature-module folders with public `index.ts` APIs; rule-of-two shared code | Independence + interop, no abstraction creep |
| 014 | Read-model aggregation for calendar/dashboard cross-module views | No cross-module table writes |

## Build order (when implementation is approved)

1. `core` (db+meta, money, calendar engine, i18n) + design tokens + shell
2. `finance` accounts/transactions (the ledger proves the architecture)
3. budgets → debts/installments
4. `planning` + `calendar` (recurrence engine lands here)
5. `notes`, `shopping` (fast wins, reuse shared components)
6. `medications` + reminders scheduler + catch-up inbox
7. `dashboard`, backup/restore, app lock, PWA polish, e2e hardening

## Deferred questions (need product input before their phase)

- Budget rollover semantics: carry overspend, underspend, or both?
- Multi-currency net worth: hide, or manual FX rate table? (v1: per-currency)
- Week-plan UX: explicit weekly goals entity vs. derived from tasks? (v1: derived)
- Note encryption opt-in granularity: per-note flag vs. global setting?
