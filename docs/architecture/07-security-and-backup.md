# 07 · Security Architecture & Backup/Restore

## Threat model (honest scope)

| Threat | v1 stance |
|---|---|
| Lost/stolen unlocked device | Optional app lock (passphrase) gates UI |
| Casual snooping on shared device | App lock + auto-lock on idle/visibility |
| Malicious browser extension / XSS | Strict CSP, no third-party scripts, no eval; React escaping; markdown rendered sanitized (no raw HTML) |
| Cloud provider / server breach | **No server, no telemetry, no analytics** — nothing to breach |
| Backup file theft | Encrypted backups (AES-256-GCM) |
| IndexedDB file-level forensics | Documented limitation of v1 (see below) |

**Data minimization is the primary control:** never store full card numbers
(PAN), CVV, bank credentials, or national IDs. Cards keep `last4` + label only.
No account numbers beyond an optional user-typed label.

## Storage classification

| Class | Where | Examples |
|---|---|---|
| Sensitive secrets | **Memory only** (Zustand session) | unwrapped `CryptoKey`, passphrase |
| Sensitive-at-rest | `secure` row in IndexedDB | PBKDF2 salt, wrapped data key, verifier |
| Personal data | IndexedDB tables | transactions, meds, notes |
| Non-sensitive prefs | `settings` table (mirrored to Zustand) | theme, locale |
| localStorage | **UI trivia only, or nothing** | never tokens, keys, PINs, personal data |

## App lock & key hierarchy (Web Crypto, no libraries)

```
passphrase ──PBKDF2-SHA256(600k iters, 16B random salt)──▶ KEK
random 256-bit Data Key (DK) ──AES-GCM wrap with KEK──▶ wrappedDK (stored)
verifier = AES-GCM(DK, fixed plaintext) stored → unlock check
```

- Unlock: derive KEK → unwrap DK → decrypt verifier → hold DK in
  `sessionStore` **in memory only**; auto-lock on idle (configurable) and
  `document.visibilitychange` timeout. Lock state never persisted.
- v1 uses DK for **backups** and optionally sensitive note bodies. Full
  at-rest DB encryption is deliberately deferred: encrypting indexed fields
  breaks range queries (balances, dates). The tradeoff is stated in Settings
  → Privacy so users aren't misled. v1.1 option: field-level envelope
  encryption for non-indexed sensitive fields (`note.body`, `tx.note`).
- No "recover passphrase" — impossible by design; UI says so explicitly.
  Forgetting it with lock on ⇒ data unrecoverable; backups made while
  unlocked can be exported unencrypted by explicit choice.

## CSP & app hygiene

`default-src 'self'; img-src 'self' data: blob:; style-src 'self'
'unsafe-inline'; font-src 'self'; connect-src 'self'; worker-src 'self';
object-src 'none'; base-uri 'self'` — fonts self-hosted, zero external
origins. Dependencies pinned + audited (`npm audit` in CI).

## Backup format (`.dayflow`)

```
bytes 0..7    magic "DAYFLOW1"
byte  8       flags (bit0: encrypted)
bytes 9..12   headerLen (u32 LE) → JSON header
header        { formatVersion, appVersion, exportedAt, counts,
                salt?, iv?, checksum (SHA-256 of plaintext payload) }
payload       JSON { tables: { name: rows[] }, meta } — raw or AES-GCM ct
```

- Export: gather all tables **including tombstones** (sync/merge fidelity),
  Zod-serialize, checksum, optionally encrypt with DK (or a one-off
  passphrase chosen at export time when no lock is set).
- Delivery: File System Access API where available; `<a download>` fallback
  (iOS). Filename `dayflow-YYYY-MM-DD.dayflow`.

## Restore pipeline

1. Parse header → detect formatVersion → run backup migration chain (doc 06).
2. Decrypt if flagged (passphrase prompt) → verify SHA-256 checksum.
3. Zod-validate **every row**; report per-table counts + errors before commit.
4. User chooses **Replace** (wipe + bulk put, one Dexie transaction, with a
   safety auto-export of current data first) or **Merge** (per-row: keep
   higher `(updatedAt, rev)`; tombstones respected).
5. Post-import: recompute nothing (all balances derived), refresh liveQueries.

Restore is all-or-nothing: any failure inside the transaction rolls back.
