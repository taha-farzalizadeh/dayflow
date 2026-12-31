# Notes & Shopping Modules

Two independent modules (doc 02 module contract), each exposing a public API
via `index.ts` and owning its tables. They interoperate only through optional
foreign keys — both stay fully usable alone.

```text
src/modules/notes/          src/modules/shopping/
├── domain/schemas.ts       ├── domain/schemas.ts
├── domain/note-rules.ts    ├── domain/shopping-rules.ts   (pure)
├── services/notes.service  ├── services/shopping.service
├── *.test.ts ×2            ├── *.test.ts ×2
└── index.ts                └── index.ts
```

## Notes (`notes` table)

| Feature | Implementation |
|---|---|
| Quick notes | `capture({ body })` — title auto-derived from line one, blank bodies rejected |
| Folders | Lightweight `folder` label on the note (no folder table — groups by name) |
| Tags | Normalized (trim/case-insensitive dedupe); `addTag`/`removeTag` |
| Pinned | `setPinned`; `pinnedNotes()` excludes archived |
| Archive | `archiveNote`/`unarchiveNote` (`archivedAt` marker; hidden from listings unless `includeArchived`) |
| Search | `searchNotes(query)` — tokenized AND across title/body/tags, title hits ranked first |
| Markdown + checklists | Body is Markdown; `parseChecklist()` counts `- [ ]` / `* [x]` lines with progress % |
| Attachments | Reference array (paths/IDs) — never full documents |
| Autosave | `updateNote` — every call lands atomically and bumps `rev`; tested keystroke-style |
| Note history | Capped inline snapshots (last 20 content edits); metadata edits never pollute it |
| Links to tasks/events | Optional FKs `taskIds` / `eventIds` (deduped via `setTaskLinks`/`setEventLinks`) |

## Shopping (`shoppingLists` + `shoppingItems` tables)

| Feature | Implementation |
|---|---|
| Multiple lists | `createList` / rename / archive / delete (cascades items atomically) |
| Very fast entry | `addItem(listId, { name })` — name is the ONLY required field |
| Autocomplete | `suggestions('lav')` — favorites + purchase-history pool, prefix ranks > substring |
| Recent items | `recentItems()` — live checked items by `purchasedAt` desc |
| Favorites | Settings-KV backed (`shopping.favorites`): add/remove/list, auto-categorized, no new table |
| Auto categorization | Bilingual (en/fa) keyword map → dairy/produce/bakery/meat/pantry/household/beverages/spices |
| Quantity & units | `qty` + `unit` per item |
| Estimated prices / totals | Per-unit `estimatedPriceMinor`; `listSummary()` → total vs remaining (qty-aware) |
| Purchased status | One-tap `checkItem(id)` stamps/clears `purchasedAt` |
| Purchase recording | `recordPurchase(id, { totalPriceMinor?, transactionId?, taskId? })` — links to finance ledger & planning task (optional FKs) |
| History | `purchaseHistory()` — includes cleared/tombstoned rows (`clearPurchased` keeps history alive) |
| Duplicate detection | Unchecked same-name items in a list → `DUPLICATE_ITEM` unless `force: true` (checked re-buys always allowed) |
| Templates | `saveAsTemplate(listId)` → read-only blueprint; `applyTemplate` clones (duplicates allowed by design) |

## UX requirements mapping

- **Fast entry / keyboard-first:** minimal-field APIs, autocomplete ranking, atomic bulk adds.
- **One-tap completion:** `checkItem` is a single call; timestamps drive recents/history.
- **Mobile shopping mode:** unordered flat reads (`listItems`, `listSummary`) need no layout deps.
- **Offline:** everything is local IndexedDB — no network paths exist in either module.
- **Reliable autosave:** single-writer Dexie puts + rev bumping; tested with rapid-fire updates.

## Cross-module linking (deliberately light)

Per doc 02, interop links are **optional foreign keys**, never validated
against other modules' tables (modules stay independent):

- `note.taskIds` / `note.eventIds` → planning tasks / calendar events
- `shoppingItem.transactionId` → finance ledger entry paying for the item
- `shoppingItem.taskId` → planning task ("buy X for the trip")
- Finance side already had `transaction.shoppingItemId`.

UI/aggregators resolve these IDs at render time; a dangling link is harmless.

## Tests (47 new)

- `note-rules.test.ts` (12): titles, tags, checklist parsing, search ranking, history cap.
- `notes.service.test.ts` (12): capture, autosave rev semantics, history snapshots,
  pin/archive/folder/tag flows, tombstones, ranked search.
- `shopping-rules.test.ts` (7): normalization, dupes, categorization (en+fa), cost math, suggestions.
- `shopping.service.test.ts` (16): lists lifecycle, fast entry + dupe guard, one-tap
  completion, purchase links, totals, clear/history survival, templates, favorites, suggestions.