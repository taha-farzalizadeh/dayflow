# Security Limitations — Honest Disclosure

This document states what Dayflow's security **does and does not** do.
No fake security: every claim below matches the implementation.

## What client-side encryption CANNOT do

**Client-side encryption does not protect against malicious scripts running
in the same origin.** If an attacker achieves XSS, installs a malicious
browser extension with page access, or compromises a dependency, they can:

- read decrypted data directly from memory or IndexedDB while the app is unlocked,
- *use* the in-memory `CryptoKey` (non-extractable prevents exporting the key
  bytes — it does **not** prevent calling `encrypt`/`decrypt` with it),
- capture the passphrase at entry time via keylogging.

Our defenses against that class of attack are **preventive**, not cryptographic:
strict CSP (`script-src 'self'`, no eval, no external origins), zero
third-party runtime scripts, React/textContent rendering (no `innerHTML`),
Zod validation of all imported data, pinned/audited dependencies, and only
two runtime dependencies (dexie, zod) to minimize supply-chain surface.

## IndexedDB is not encrypted at rest in v1

Data in IndexedDB is plaintext on disk. Anyone with OS-level access to the
browser profile (or forensic access to the device) can read it. The app lock
gates the **UI**, not the storage. This is a deliberate tradeoff: encrypting
indexed fields would break balance/date range queries (ADR-011, risk R6).
Mitigations shipped: data minimization (no PAN/CVV/credentials ever stored),
encrypted backups, and this disclosure. Field-level envelope encryption for
non-indexed sensitive fields is planned for v1.1.

## Key handling facts

- Passphrase → PBKDF2-SHA256, 600,000 iterations, random 16-byte salt → KEK.
  Web Crypto has no Argon2; PBKDF2 at OWASP-recommended iterations is the
  strongest available primitive. A weak passphrase remains brute-forceable
  offline if the wrapped key is stolen — the UI must enforce ≥ 8 chars and
  encourage long passphrases.
- The data key is stored **only** AES-GCM-wrapped by the KEK. Session keys
  are re-imported as non-extractable and held in memory only.
- `lock()` drops the key reference, but JavaScript cannot zero the underlying
  key memory; the browser may retain it until GC. Auto-lock (idle + tab-hidden
  grace) reduces the exposure window; it cannot eliminate it.
- There is **no passphrase recovery**. Forgotten passphrase + locked data =
  unrecoverable, by design. Encrypted exports made while unlocked are the
  escape hatch.

## CSP delivery limits

The `<meta>` CSP cannot enforce `frame-ancestors`, `report-uri`, or
`sandbox`. Production hosting must send the policy as an HTTP response
header adding `frame-ancestors 'none'`. `style-src 'unsafe-inline'` is
retained for CSS-in-JS-free inline style attributes; it is a minor,
documented relaxation (style injection can deface, not execute).

## Backup file facts

- Encrypted backups use AES-256-GCM (authenticated) with a fresh IV; the
  SHA-256 checksum covers the plaintext payload and is verified after
  decryption. Tampering is detected; confidentiality holds only as long as
  the passphrase is strong.
- The `secure` table (wrapped keys, verifier) is never included in backups.
- A plaintext export is readable by anyone who obtains the file — the export
  UI must label this clearly.

## Out of scope for v1 (stated, not silently assumed)

Malware with OS access, compromised browsers, physical attacks on an
unlocked device, side-channel attacks, and multi-user/shared-device
isolation beyond the app lock. Dayflow v1 protects privacy primarily by
**having no server, no telemetry, and no mandatory account** — there is no
central honeypot of user data to breach.
