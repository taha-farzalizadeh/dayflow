# 06 · Offline Architecture, Sync-Readiness & Migrations

## Offline model

The app has **no runtime network dependency**. All reads/writes hit IndexedDB.
Network is used only for: fetching the app shell/updates, and (optionally,
later) sync. "Offline" is the normal case, not a degraded mode — there are no
offline banners blocking work, only a subtle sync-status dot when relevant.

## PWA (vite-plugin-pwa / Workbox)

- `registerType: 'prompt'` — user confirms updates; a bad auto-reload must
  never interrupt a half-entered transaction.
- Precache: app shell, JS/CSS chunks, **self-hosted fonts** (Inter,
  Vazirmatn), icons. No runtime CDN caching → nothing can fail offline.
- `navigateFallback: 'index.html'`; route-level code splitting keeps first
  load small; module chunks precached so every feature works offline.
- Install prompt UX + iOS "Add to Home Screen" hint (Safari has no
  `beforeinstallprompt`).

## Durability (the real offline risk)

- On first run: `navigator.storage.persist()` request; show persistence
  status in Settings → Data.
- Safari evicts script-writable storage after ~7 days of non-use **unless
  installed to Home Screen / Dock** — onboarding nudges install, and the
  backup nudge (below) is the safety net.
- Settings → Data shows: storage estimate (`storage.estimate()`), last
  backup date, persistence grant.
- **Backup nudge:** if `meta.lastBackupAt` > 14 days and row count > 50,
  dashboard shows a dismissible export card.

## Multi-tab

Dexie `liveQuery` observes changes across tabs (BroadcastChannel-based
signaling) — no custom coordination. Writes that must be atomic across
tables (transfer legs, installment payment) run in one Dexie `rw`
transaction; IndexedDB serializes them for us.

## Sync-ready now, sync later (no engine built in v1)

Every synced entity already carries: `id (UUIDv7)`, `updatedAt`, `rev`,
`deletedAt` (tombstone), `dirty` (indexed). `meta.deviceId` identifies the
device. This is the entire v1 "sync architecture" — **data shape, not code**.

When cloud sync arrives (v2+), the plan is pre-decided:
- Outbox = `where('dirty').equals(1)`; push, then clear `dirty`.
- Conflict policy: row-level last-write-wins on `(updatedAt, rev, deviceId)`;
  money rows are append-only in practice (edits are rare), so LWW is safe;
  field-level merge only if real conflicts prove painful.
- Tombstones GC only after all devices ack (server-era concern).
- No schema reshape needed — that is the point of doing this now.

## Schema migration strategy

Two independent versioned artifacts:

**1. Live DB — Dexie versions.**
```ts
db.version(1).stores({ /* doc 03 */ });
db.version(2).stores({ /* changed indexes */ })
  .upgrade(tx => /* data backfill, chunked, idempotent */);
```
Rules: never destructive without an automatic pre-migration export offer;
upgrade functions are pure data transforms, unit-tested with
`fake-indexeddb` against fixture DBs of every prior version; additive-first
(new optional fields need no upgrade fn — Zod defaults fill on read).

**2. Backup format — `formatVersion` + Zod migration chain.**
Import pipeline: sniff version → migrate JSON stepwise (v1→v2→…) → Zod-parse
every row → write in one Dexie transaction. A backup from any older app
version remains restorable forever; migration chain is append-only.

`meta.schemaVersion` records the live DB version for diagnostics/support.

## Testing strategy for this layer

- Vitest + fake-indexeddb: migrations, tombstone filtering, transfer
  atomicity (fail second leg → both legs absent), meta stamping.
- Playwright: `context.setOffline(true)` → full CRUD flows, reload persistence,
  SW update prompt, install-safe navigation.
