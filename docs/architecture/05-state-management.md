# 05 · State Management Strategy

## The one rule

**Dexie is the single source of truth for persisted data. Zustand never
caches entities.** Two caches of the same entity = drift, stale UI, and
duplicated business logic. We refuse that class of bug entirely.

## State taxonomy

| State kind | Home | Example |
|---|---|---|
| Persisted entities | Dexie tables | transactions, tasks, notes |
| Derived data | `liveQuery` read models (pure fns) | balances, budget progress, agenda |
| Ephemeral UI | Zustand `uiStore` | sidebar, dialogs, command palette, selection |
| Session/security | Zustand `sessionStore` (memory only) | lock state, unwrapped CryptoKey |
| Preferences | Dexie `settings` → Zustand `prefsStore` mirror | locale, theme, calendar |
| Form state | React Hook Form (local) | expense form, event editor |
| Server state | — none exists (offline-first) | — |

## Read path: `useLiveQuery` (Dexie's reactive layer)

```ts
// modules/finance/queries/accountBalance.ts
export const accountBalanceQuery = (accountId: ID) =>
  liveQuery(async () => {
    const txs = await db.transactions
      .where('[accountId+date]').between([accountId, Dexie.minKey],
                                       [accountId, Dexie.maxKey])
      .filter(t => !t.deletedAt).toArray();
    return sumMinor(txs.map(t => t.amountMinor));   // pure domain fn
  });

// component
const balance = useLiveQuery(() => accountBalanceQuery(id), [id]);
```

- Reactive on any write, **including other tabs** (Dexie cross-tab signaling).
- Components stay declarative; no manual refetch, no cache invalidation code.
- Heavy derivations memoize inside the query closure; dashboard queries
  compose module queries rather than re-reading tables.

## Write path: services only

```
Component → RHF submit (Zod-validated) → finance.service.recordExpense(input)
  → domain rules (pure) → db.transaction('rw', …) { stamp meta; put rows }
  → liveQuery auto-updates every subscriber
```

Services stamp `SyncMeta` via `core/sync/meta.ts` (`stamp()`, `tombstone()`)
so no write path can forget sync metadata. Optimistic UI is unnecessary:
IndexedDB writes are ~ms; we show the real result immediately.

## Zustand stores (deliberately tiny)

```ts
uiStore:      { activeDialog, paletteOpen, sidebarCollapsed, toasts }
sessionStore: { locked, cryptoKey: CryptoKey | null, lastActivity }  // memory only
prefsStore:   { …AppSettings }  // hydrated once from settings table;
                              // writes go settings.service → Dexie → mirror
plannerStore: { dragState, visibleRange }  // ephemeral planning UI
```

No middleware beyond `subscribeWithSelector` where needed. No persistence
middleware for session state — **security keys must die with the tab**.

## Performance rules

- Paginate transaction lists (`offset/limit` on `[accountId+date]`), never
  load full history into a component.
- One liveQuery per view-model, not per row (avoid N subscriptions).
- Recharts fed by pre-aggregated query results (monthly buckets), not raw rows.
- React Compiler-friendly code per Vercel React best practices: no manual
  `useMemo` sprinkling; stable query factories instead.

## Error handling

Services throw typed `DomainError` (e.g. `AccountHasTransactionsError`,
`UnsafeMoneyError`); the UI layer maps codes → localized toasts. Validation
errors never leave RHF/Zod. No silent catches in services.
