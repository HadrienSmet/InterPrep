---
title: Key management v2 (zero-knowledge auth, data key, recovery key, password change)
slug: key-management
status: archived         # draft | approved | in-progress | monitoring | archived | abandoned
created: 2026-12-22
approved: 2026-12-22
implemented: 2026-12-22
archived: 2026-12-28
branch: feat/key-management
owner_approvals_needed: [schema, dependency, encryption, auth, api-contract]
---

# Key management v2 (zero-knowledge auth, data key, recovery key, password change)

## 1. Context and problem
Security review of 2026-12-22 (points 1, 2, 5, 6 + password policy). Today
(`docs/security-and-encryption.md` §1, `apps/web/src/utils/crypto/userKey.ts`, `apps/server/src/modules/auth/auth.service.ts`):
- **The server receives the password** (`/auth/signup`, `/auth/signin`, `/auth/unlock` — the latter twice per sign
  in, `AuthProvider.signin` calls `unlock`) and stores `User.cryptoSalt`: it can compute
  `PBKDF2(password, cryptoSalt)` = the AES key of all the user's data. The encryption protects against a database / bucket
  leak, not against a compromised API process, a misplaced log or a malicious host. It is not zero-knowledge.
- **The data key is the password-derived key.** Changing the password would mean re-encrypting every PDF, annotation
  and field; there is no password change, and a forgotten password loses every document (no recovery).
- **PBKDF2-SHA-256 × 250 000** is below the current OWASP recommendation (600 000, or Argon2id). A database leak gives
  salt + ciphertexts + `argon2(password)`: two offline targets for the same password.
- **No associated data (AAD)**: a ciphertext is not bound to its field, so someone able to write the database can swap two
  encrypted values of the same user without decryption failing.
- **Password policy**: `SignupDto` uses `IsStrongPassword` (≥ 8 chars, upper, lower, digit, symbol). Once the server
  no longer sees the password, it cannot enforce any policy: it must move to the client.

## 2. Goals and non-goals
- Goals:
  - G1 (zero-knowledge): for an upgraded account, no request ever carries the password or anything from which the
    data key can be derived without the password (e2e assertion over every request body).
  - G2 (data key): data is encrypted with a **data key (DEK)** that is independent of the password and stored on the
    server only wrapped (encrypted) by a key derived from the password (KEK).
  - G3 (password change): a signed-in user changes their password in Settings without re-encrypting any data.
  - G4 (recovery): each account has a **recovery key** shown once (copy / download), regenerable in Settings; with it
    and their email a user who forgot their password sets a new one and keeps all their data.
  - G5 (KDF): new derivations use Argon2id (or PBKDF2 600 000, see Q1) with parameters stored per user so they can be raised later.
  - G6 (migration): existing accounts are upgraded transparently at their next sign in, **without re-encrypting
    any data** and without the user doing anything except saving the recovery key they are shown.
  - G7 (password policy): enforced in the browser (signup, password change, recovery): ≥ 12 characters, ≤ 128, different from the email.
  - G8 (AAD): out of this plan — a dedicated plan with row-level binding follows this one (owner decision Q3, see §13).
- Non-goals:
  - Re-encrypting existing data with a fresh DEK ("key rotation"). Upgraded accounts keep their current key as DEK
    (G6). Only relevant if the server is believed to have captured passwords in the past; possible in a later plan.
  - Account reset without recovery key (would need e-mail verification, which the app doesn't have). Without the recovery key a forgotten password still loses the data — the UI says so.
  - Removing the legacy (v1) endpoints: kept until every active account is upgraded (follow-up, separate change).
  - Rate limiting of `/auth/*` beyond the existing 2 s delay (separate topic).
  - Sharing / multi-device key exchange.

## 3. Current state (investigation)
- **Sign up** `UnAuth.tsx` (`SignupForm`) → `AUTH.signup({email, password})` → `POST /auth/signup` →
  `AuthService.signup` (argon2id(password), random `cryptoSalt`) → session; web stores `cryptoSalt` and `userId` in
  `localStorage`, then `AuthProvider.signin(password)` → `unlock(password)` → `POST /auth/unlock` → `deriveKey(password, cryptoSalt)`.
- **Sign in** same shape: `POST /auth/signin {email, password}` then `unlock` again (password sent twice).
- **Reload** `AuthProvider` → `POST /auth/refresh` (cookie) → `{access_token, user:{id,email,cryptoSalt}}` → locked →
  `UnlockLayout` → `unlock(password)` (server verifies the password, 400 `wrong_credentials` → sign out).
- **Key use**: `userKey: CryptoKey` (AES-GCM 256, non-extractable) from `useAuth()` is the only key used by every helper in
  `apps/web/src/utils/crypto` (`encryptPdfFile`, `encryptActions`, `encryptField`, …). Nothing else depends on how it was obtained.
- **Server**: `apps/server/src/modules/auth/` (`auth.service.ts`, `auth.controller.ts`, DTOs `signin/signup/unlock`),
  `CsrfGuard` on cookie routes, `JwtAuthGuard` on `unlock`, refresh token rotation (`updateRefreshToken`).
- **Prisma `User`**: `email`, `passwordHash`, `passwordAlgo`, `cryptoSalt`, `hashedRefreshToken`, `refreshTokenAlgo`.
- **Tests**: crypto vectors `apps/web/src/test/crypto.ts`, `userKey.test.ts`; server `auth.service.spec.ts`,
  `auth.controller.spec.ts`; e2e `apps/web/e2e/fixtures/{fakeBackend,crypto,seeds}.ts`, `specs/auth.spec.ts`.
- **Constraints**: encryption contract invariants (§3 of the security doc) — the data layouts do not change here;
  `call()` refreshes and retries on 401/403 (wrong-secret errors must stay 400, like `unlock` today); CSP `script-src`
  already allows `'wasm-unsafe-eval'` (needed by an Argon2 WASM build).

## 4. Proposed design

### 4.1 Key hierarchy (account version 2)
```mermaid
flowchart TD
  P[password] -->|"Argon2id(kdfSalt, kdfParams)"| M[master 32 B]
  M -->|"HKDF info=leonor/v2/auth"| A[authKey → sent to server, stored argon2id-hashed]
  M -->|"HKDF info=leonor/v2/kek"| K[KEK, never leaves the browser]
  K -->|AES-GCM wrap| W[wrappedDek, stored on server]
  R[recovery key 128 bits] -->|"HKDF info=leonor/v2/recovery-auth"| RA[recoveryAuth → stored argon2id-hashed]
  R -->|"HKDF info=leonor/v2/recovery-kek"| RK[recovery KEK]
  RK -->|AES-GCM wrap| WR[wrappedDekRecovery, stored on server]
  W --> D[DEK: AES-GCM 256, the existing userKey]
  WR --> D
```
- `kdfSalt`: 16 random bytes generated by the browser at signup / password change. `kdfParams`:
  `{ algo: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 }` (benchmark in WP-01; target ≤ 1 s on a
  mid-range laptop), or `{ algo: "pbkdf2-sha256", iterations: 600000 }` if Q1 = no dependency.
- `authKey`: 32 bytes, base64. High entropy, so the server hash (argon2id, existing lib) gives an attacker nothing
  cheaper than running the client KDF on each guess — the "second offline target" disappears.
- Wrapped key format: `dek:v1:` + base64url(iv 12 B ‖ AES-GCM(raw DEK 32 B) ‖ tag), AAD `leonor/dek/v1`,
  via `crypto.subtle.wrapKey` / `unwrapKey`. The DEK used daily is imported **non-extractable**; it is unwrapped as
  extractable only transiently to re-wrap it (password change, recovery key regeneration).
- Recovery key: 16 random bytes shown as 26 Crockford base32 characters in groups of 4 (`ABCD-EFGH-…`), parse tolerant to
  case, spaces and hyphens. High entropy: HKDF only, no slow KDF.
- **New accounts**: random DEK. **Upgraded accounts**: DEK = the 32 bytes of the current
  `PBKDF2-SHA-256(password, cryptoSalt, 250 000)` (`deriveBits`, bit-identical to today's `deriveKey`), so every
  existing ciphertext stays readable as is (G6).

### 4.2 Database (`User`, applied by hand by the owner)
| Column | Type | Meaning |
|---|---|---|
| `kdfVersion` | `Int @default(1)` | 1 = legacy (password sent, key = PBKDF2-250k), 2 = this plan |
| `passwordHash` | `String?` (was required) | legacy only; kept during monitoring for rollback (§11), cleared on password change / recovery and at archiving |
| `kdfSalt` | `String?` | base64, v2 |
| `kdfParams` | `Json?` | v2 |
| `authKeyHash` | `String?` | argon2id(authKey), v2 |
| `wrappedDek` | `String?` | `dek:v1:…`, v2 |
| `recoveryAuthHash` | `String?` | argon2id(recoveryAuth), v2 |
| `wrappedDekRecovery` | `String?` | `dek:v1:…`, v2 |
| `recoveryKeyCreatedAt` | `DateTime?` | shown in Settings |
`cryptoSalt` stays (still generated for new accounts, unused by v2; avoids a nullable change). Invariant: `kdfVersion = 2` ⇒ all v2 columns non-null.

### 4.3 API (`/auth`, all bodies validated with class-validator; secrets checked as base64 of 32 bytes, envelopes by regex)
| Route | Guard | Body → Response | Notes |
|---|---|---|---|
| `POST /auth/prelogin` | Csrf | `{email}` → `{kdfVersion, kdfSalt?, kdfParams?}` | Unknown email → a fake v2 answer: salt = HMAC-SHA256(HMAC-SHA256(JWT_SECRET, "leonor/prelogin"), email)[0..16], default params, so it looks like any v2 account. A legacy account answers `{kdfVersion:1}` (existence is already revealed by signup's `already_exists`) |
| `POST /auth/signup` | Csrf | `{email, authKey, kdfSalt, kdfParams, wrappedDek, recoveryAuth, wrappedDekRecovery}` → session | Replaces the password signup (new accounts are always v2) |
| `POST /auth/signin` | Csrf | `{email, authKey}` (v2) **or** `{email, password}` (only for a v1 account) → session + `user.{kdfVersion, wrappedDek?}` | Same `wrong_credentials` 403 + 2 s delay for every failure; a password for a v2 account is a failure |
| `POST /auth/upgrade` | JWT | `{password, authKey, kdfSalt, kdfParams, wrappedDek, recoveryAuth, wrappedDekRecovery}` → `{kdfVersion:2}` | Re-checks the legacy password (so a stolen access token cannot replace the keys), compare-and-swap `where {id, kdfVersion:1}`. Last time the password is sent |
| `POST /auth/unlock` | JWT | v2 `{authKey}` → `{wrappedDek}`; v1 `{password}` → `{isPasswordValid}` (unchanged) | 400 `wrong_credentials` (not 401/403, see `call()`) |
| `POST /auth/refresh` | Csrf + cookie | unchanged → `user` gains `{kdfVersion, kdfSalt?, kdfParams?}` | Lets the lock screen derive without `localStorage` and stays correct after a password change on another device; never returns `wrappedDek` |
| `POST /auth/password` | JWT | `{currentAuthKey, authKey, kdfSalt, kdfParams, wrappedDek}` → session (refresh cookie rotated) | v2 only; clears `passwordHash` |
| `PUT /auth/recovery-key` | JWT | `{authKey, recoveryAuth, wrappedDekRecovery}` → `{recoveryKeyCreatedAt}` | Replaces the previous recovery key |
| `POST /auth/recovery/start` | Csrf | `{email, recoveryAuth}` → `{wrappedDekRecovery}` | 403 `recovery_failed` + 2 s delay for any failure (unknown email, v1 account, wrong key) |
| `POST /auth/recovery/complete` | Csrf | `{email, recoveryAuth, authKey, kdfSalt, kdfParams, wrappedDek, newRecoveryAuth, newWrappedDekRecovery}` → session | Re-checks `recoveryAuth`; the used recovery key is replaced by a new one (shown to the user); clears `passwordHash`, revokes the previous refresh token |

### 4.4 Web
- `apps/web/src/utils/crypto/keys.ts` (new): `deriveMaster(password, salt, params)`, `deriveAuthKey`, `deriveKek`,
  `generateDek`, `wrapDek` / `unwrapDek` (non-extractable by default), `deriveLegacyDekBytes(password, cryptoSalt)`,
  `generateRecoveryKey` / `formatRecoveryKey` / `parseRecoveryKey`, `deriveRecoverySecrets`.
  `userKey.ts` (`deriveKey`) stays for legacy and is pinned by its vectors.
- `apps/web/src/utils/password.ts` (new): `checkPasswordPolicy(password, email)` → error key or null (G7).
- `apps/web/src/modules/auth/services/`: `prelogin`, `signin` (v2 + legacy bodies), `signup` (v2), `upgrade`,
  `unlock` (v2 + legacy), `changePassword`, `regenerateRecoveryKey`, `startRecovery`, `completeRecovery`.
- `AuthProvider` / `AuthContext`: `signin(email, password)` and `signup(email, password)` orchestrate the whole flow
  (`UnAuth.tsx` forms become thin); `unlock(password)` branches on the `kdfVersion` returned by refresh; legacy sign in →
  derive legacy DEK → `upgrade` (a failed upgrade is logged and retried at the next sign in, the session works with the
  legacy key meanwhile); new `changePassword(current, next)`, `regenerateRecoveryKey()`, and
  `pendingRecoveryKey` (string shown once, cleared when acknowledged).
- `RecoveryKeyModal` (new, `modules/auth/components/recoveryKeyModal/`): shown after signup, after an upgrade and after
  a recovery or regeneration: the key, "Copy", "Download (.txt)", checkbox "I have saved my recovery key" required to close.
- `views/recovery/` (new, unauthenticated route `/:locale/recover`): email + recovery key + new password ×2 → signed
  in and unlocked, then `RecoveryKeyModal` with the new key. Link "Forgot your password?" on the sign in form.
- `views/settings/Settings.tsx`: "Change password" (current, new ×2) and "Recovery key: created on … — Generate a new one"
  (asks the current password).
- i18n (en + fr): recovery modal, recovery page, settings sections, policy errors, new server error codes
  (`recovery_failed`), the warning "Without your password or recovery key, your documents cannot be recovered".

### 4.5 Encryption contract
Data layouts (PDF, actions, `{iv,payload}`, `enc:v1:`) **unchanged**. New invariants added to the security doc: the
key hierarchy above, HKDF `info` strings, `dek:v1:` layout and AAD, recovery key encoding, `kdfParams` schema,
and the legacy derivation kept forever for upgrades. Pinned by vectors computed independently with Node crypto (+ the
Argon2 reference vectors) in `apps/web/src/test/crypto.ts`.

### 4.6 AAD (G8, depends on Q3)
- Option A (recommended): **don't**, and document it as accepted residual risk. A row-level binding needs the row id at
  encryption time, which the client does not have on create (server-generated ids): every create would become
  create-then-patch, or ids would move to the client — a large change for an attacker who, with database write access,
  can already delete everything. A field-kind-only binding (`enc:v2` with AAD `leonor/<table>.<column>`) only prevents
  cross-field swaps, and still needs a migration of every value, a version marker for PDFs (they have no prefix) and
  keeping v1 readable until the migration is complete (downgrade possible meanwhile).
- Option B: field-kind AAD as above, as WP-07 (new `enc:v2:` writer, readers accept v1 + v2, background migration v1 → v2
  reusing `modules/encryption`, `PdfFile.cipherVersion Int @default(1)`, server regexes accept v2). Removing v1 reading
  would be a later change once a DB query shows no v1 value left.

### 4.7 Wire formats (shared by every work package)
| Value | Format | Server validation |
|---|---|---|
| `authKey`, `recoveryAuth`, `currentAuthKey`, `newRecoveryAuth` | standard base64 of 32 bytes (44 chars) | `^[A-Za-z0-9+/]{43}=$` |
| `kdfSalt` | standard base64 of 16 bytes (24 chars) | `^[A-Za-z0-9+/]{22}==$` |
| `kdfParams` | `{ algo: "argon2id", memoryKiB, iterations, parallelism }` | `algo` = `"argon2id"`, `memoryKiB` ∈ [19456, 1048576], `iterations` ∈ [2, 10], `parallelism` ∈ [1, 4] (integers) |
| `wrappedDek`, `wrappedDekRecovery`, `newWrappedDekRecovery` | `dek:v1:` + base64url without padding of `iv (12) ‖ AES-GCM(raw DEK 32 B) ‖ tag (16)` = 80 chars | `^dek:v1:[A-Za-z0-9_-]{80}$` |
| Recovery key (shown to the user, never sent) | 16 random bytes → Crockford base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), 26 chars, groups of 4 joined by `-` | — |

- Master: `argon2id(password.normalize("NFC") UTF-8, kdfSalt, memoryKiB, iterations, parallelism, hashLength 32)`
  (`hash-wasm`). The browser refuses `kdfParams` outside the bounds above **before** deriving (a compromised server
  must not be able to downgrade the KDF of a victim and receive a cheap-to-crack `authKey`). The legacy derivation is not normalised.
- HKDF-SHA-256 with an empty salt: `authKey` = 256 bits, `info` = `leonor/v2/auth`; KEK = AES-GCM 256 (`wrapKey` /
  `unwrapKey`, non-extractable), `info` = `leonor/v2/kek`; recovery: same with `leonor/v2/recovery-auth` /
  `leonor/v2/recovery-kek` from the 16 recovery bytes.
- Wrap: `crypto.subtle.wrapKey("raw", dek, kek, { name: "AES-GCM", iv, additionalData: UTF-8("leonor/dek/v1") })`.
- Legacy DEK: `deriveBits(PBKDF2-SHA-256, cryptoSalt, 250 000, 256)` imported as AES-GCM 256 (identical to `deriveKey`).
- Default params: `{ algo: "argon2id", memoryKiB: 65536, iterations: 3, parallelism: 1 }`.
- Session `user` payload (signin, signup, refresh, password, recovery/complete): `{ id, email, cryptoSalt, kdfVersion,
  kdfSalt?, kdfParams?, recoveryKeyCreatedAt? }`, plus `wrappedDek` only in signin / signup / recovery/complete answers
  of a v2 account. The web app keeps `{kdfVersion, kdfSalt, kdfParams}` in `localStorage` like `cryptoSalt` today
  (non-secret), overwritten by every refresh, so a password changed on another device is picked up at the next reload.

### 4.8 Docs to update
`security-and-encryption.md` (§1, §3, §4 rewritten; residual risks), `api.md` (auth routes), `database.architecture.md`,
`architecture.md` (sign in / unlock flow), `development.md` (manual checklist: recovery, password change),
`known-issues.md` (legacy v1 path still open until every account is upgraded), `apps/web/AGENTS.md` (crypto section).

## 5. Decisions and alternatives
| # | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| D1 | Split master → `authKey` / KEK with HKDF | OPAQUE / SRP (PAKE) | Same server-blindness for this threat model, no new protocol library, used by Bitwarden-like systems; PAKE adds complexity for marginal gain here |
| D2 | Random DEK wrapped by KEK and by recovery KEK | keep key = f(password) | Only way to change password / recover without re-encrypting everything |
| D3 | Upgraded accounts reuse their current key as DEK | generate a new DEK and re-encrypt everything | Zero data rewrite, no risk of half-migrated data; the old key was only exposed if the server captured passwords in the past (non-goal) |
| D4 | Argon2id via a WASM library (Q1) | PBKDF2-SHA-256 600 000 (WebCrypto, no dependency) | Memory-hard, OWASP first choice, faster for the user at equal cost to an attacker; PBKDF2 600k is the fallback if no dependency is allowed |
| D5 | KDF params stored per user | constants in code | Lets us raise the cost later (rewrap at next sign in) without a new version |
| D6 | Recovery key mandatory for v2 accounts, 128 bits | optional; 256 bits | One invariant (every v2 account has one); 128 bits is out of brute-force reach and fits on one line (26 chars) |
| D7 | Prelogin returns fake params for unknown emails | no prelogin (salt = f(email)) | A per-user random salt is better; fake answers avoid making prelogin an enumeration oracle (signup still is) |
| D8 | Upgrade re-sends the legacy password | trust the access token | A stolen access token could otherwise overwrite the wrapped key (data loss); the password is sent at that moment anyway |
| D9 | Refresh returns KDF params (cached in localStorage, overwritten by every refresh), not the wrapped DEK | localStorage only; return wrappedDek on refresh | Correct after a password change elsewhere; the wrapped DEK is only given to whoever proves `authKey` (keeps the server's 2 s delay between guesses) |
| D10 | Password policy in the browser: 12–128 chars, ≠ email, no composition rules | keep `IsStrongPassword` | The server no longer sees the password; length beats composition rules (NIST SP 800-63B) |
| D11 | Keep `passwordHash` of upgraded accounts until archiving | clear at upgrade | Allows a code rollback for upgraded accounts (§11); it's a slow hash, never the password itself |
| D12 | AAD in a dedicated plan, row-level binding (Q3) | option A (residual risk); option B (field kind only, WP-07) | Government customers: the strongest option; independent of this plan and large (client-generated ids, full re-encryption) |

## 6. Assumptions, risks and open questions
- Assumptions: one session per user stays the model (password change rotates the refresh token, other tabs sign in
  again); Argon2 64 MiB is acceptable in every target browser (desktop use); recovery is self-service (no support flow).
- Risks and mitigation:
  - **Data loss by a wrong wrap** (new account or upgrade saving a wrapped DEK that doesn't open): the client unwraps
    and test-decrypts before sending; upgrade also checks that the DEK decrypts one existing value (like the A11 migration's key check) and aborts otherwise.
  - **Partial upgrade** (crash between signin and upgrade): the account stays v1 until a successful upgrade (CAS on `kdfVersion = 1`).
  - **Lost recovery key + forgotten password** = data loss, as today; the UI warns twice (modal, settings).
  - **Recovery key in the download folder**: it's the user's choice; the modal says to store it like a password.
  - **XSS** can still read the DEK in memory while the page is open (unchanged; mitigated by the CSP shipped on 2026-12-22).
  - **Rollback** after v2 signups (§11).
- Open questions for the owner:
  - Q1: Approve the dependency `hash-wasm` (Argon2id, WASM, MIT, no transitive dependency)? Otherwise PBKDF2 600 000.
  - Q2: OK to make the recovery key mandatory (shown at signup / upgrade, user must tick "I saved it")?
  - Q3: AAD: option A (document as residual risk, recommended) or option B (WP-07)?
  - Q4: OK for the 12-character minimum (existing shorter passwords keep working, only new ones are checked)?

## 7. Impacted files
| File | Change | Work package |
|---|---|---|
| `apps/web/package.json`, `pnpm-lock.yaml` | `hash-wasm` (if Q1) | WP-01 |
| `apps/web/src/utils/crypto/keys.ts` + `keys.test.ts`, `index.ts` | key hierarchy | WP-01 |
| `apps/web/src/test/crypto.ts` | new vectors | WP-01 |
| `apps/web/src/utils/password.ts` + test | policy | WP-01 |
| `apps/server/prisma/schema.prisma` | `User` columns | WP-02 |
| `apps/server/src/modules/auth/dto/*` | new DTOs (prelogin, signup v2, signin, upgrade, unlock) | WP-02 |
| `apps/server/src/modules/auth/auth.{service,controller}.ts` + specs | prelogin, signup, signin, upgrade, unlock, refresh payload | WP-02 |
| `docs/api.md`, `docs/database.architecture.md` | auth routes, schema | WP-02 / WP-03 |
| `apps/server/src/modules/auth/*` | password change, recovery key, recovery start/complete + specs | WP-03 |
| `apps/web/src/modules/auth/services/*` | new services | WP-04 / WP-05 |
| `apps/web/src/modules/auth/context/{AuthProvider,AuthContext}.tsx` + tests | v2 flows, upgrade | WP-04 |
| `apps/web/src/modules/auth/components/recoveryKeyModal/*` | new | WP-04 |
| `apps/web/src/views/unauth/UnAuth.tsx` | thin forms, policy, "forgot password" link | WP-04 |
| `apps/web/e2e/fixtures/{fakeBackend,crypto,seeds,test}.ts`, `specs/auth.spec.ts` | v2 fake + legacy seed + upgrade spec | WP-04 |
| `apps/web/src/views/recovery/*`, `modules/router/components/Router.tsx` | recovery page | WP-05 |
| `apps/web/src/views/settings/Settings.tsx` (+ scss) | password change, recovery key | WP-05 |
| `apps/web/e2e/specs/{recovery,password-change}.spec.ts` | new | WP-05 |
| `apps/web/src/i18n/translations/{en,fr}.ts` | keys | WP-04 / WP-05 |
| `docs/security-and-encryption.md`, `architecture.md`, `development.md`, `known-issues.md`, `apps/web/AGENTS.md` | docs | WP-06 |
| `apps/web/src/views/{auth,unauth,recovery}/*`, `Router.tsx`, `ProtectedRoute.tsx`, `layout/UnAuthLayout.tsx` + `UnAuthHeader` + `footer` (deleted), e2e page objects | single `/:locale/auth?mode=` page in a modal | WP-08 |
| (option B) `utils/crypto/field.ts`, `pdf.ts`, `actions.ts`, `vocabularyTerms.ts`, `modules/encryption/*`, server migration + regexes | AAD | WP-07 |

## 8. Test plan
### 8.1 Unit / integration tests
| Test file | Cases | Work package |
|---|---|---|
| `apps/web/src/utils/crypto/keys.test.ts` | Argon2id / PBKDF2 vectors; HKDF auth ≠ kek; wrap/unwrap round trip; wrong password → unwrap fails; unwrapped DEK non-extractable; legacy DEK bytes decrypt `LEONOR_CIPHERTEXT_HEX` made with `deriveKey`; recovery key format/parse (case, spaces, hyphens accepted; wrong length or characters outside the alphabet rejected) | WP-01 |
| `apps/web/src/utils/password.test.ts` | 11 chars rejected, 12 ok, 129 rejected, equal to email rejected | WP-01 |
| `apps/server/src/modules/auth/auth.service.spec.ts` | prelogin v1 / v2 / unknown (stable fake salt); signup v2 stores hashes not secrets; signin v2 ok / wrong; password on v2 account refused; legacy signin; upgrade: wrong password, already v2 (CAS), success clears nothing but sets v2; unlock both versions; refresh payload has params and no wrappedDek | WP-02 |
| `apps/server/src/modules/auth/auth.controller.spec.ts` | DTO validation (base64 lengths, `dek:v1:` regex), guards | WP-02 / WP-03 |
| `auth.service.spec.ts` (cont.) | password change: wrong current, success rotates refresh + clears `passwordHash`; recovery key regenerate; recovery start: unknown / v1 / wrong → same 403; complete: success replaces recovery hash and revokes the old refresh token | WP-03 |
| `apps/web/src/modules/auth/context/AuthProvider.test.tsx` | v2 sign in never sends the password; legacy sign in → upgrade body; failed upgrade keeps session; unlock v2 wrong password → sign out | WP-04 |
| `recoveryKeyModal/RecoveryKeyModal.test.tsx` | cannot close before ticking; copy; download | WP-04 |
| `views/settings/Settings.test.tsx`, `views/recovery/Recovery.test.tsx` | forms, policy errors, server errors mapped | WP-05 |

### 8.2 End-to-end tests (Playwright)
- `auth.spec.ts` (WP-04): signup shows the recovery key modal; **no request body contains the password** (all
  requests from `backend.requests`); reload → unlock; seeded **legacy** account signs in, gets upgraded, sees the
  modal, its existing (seeded, legacy-key-encrypted) preparation is still readable, next sign in sends no password.
- `recovery.spec.ts` (WP-05): forgot password with the recovery key → new password → data readable, new recovery key
  shown, the old one no longer works; wrong recovery key → error.
- `password-change.spec.ts` (WP-05): change password → sign out → old password fails, new one works, data readable.
- Existing specs keep passing (seeds move to v2 accounts).

### 8.3 Verification commands
```bash
pnpm --filter web run tsc && pnpm --filter web run lint && pnpm --filter web run test && pnpm --filter web run test:e2e
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../.. && pnpm --filter app-server run lint && pnpm --filter app-server run test
```

## 9. Real-conditions tests (staging)
1. Setup: schema applied on staging; one **existing** account with workspaces, preparations (PDF + annotations + notes),
   vocabulary, colour panels; Chrome + Firefox (+ Safari if available).
2. Existing account: sign in → recovery key modal → save → everything readable; DevTools network: the second sign in
   sends no `password` field; DB: `kdfVersion = 2`, `wrappedDek` set.
3. New account: signup → modal → create a preparation → reload → unlock → readable.
4. Password change in Settings → sign out → sign in with the new one → readable; the old one fails.
5. Forgot password with the recovery key → readable; old recovery key refused afterwards.
6. Regenerate the recovery key in Settings → the previous one refused at recovery.
7. Time of sign in / unlock with Argon2 on the slowest machine available (target ≤ 1–2 s).
8. Regression: the whole "Manual test checklist" of `docs/development.md` (auth, save, reload, unlock, export).

## 10. Deployment and follow-up
- Prerequisites: owner applies the `User` columns on staging then production (all nullable / defaulted: old code keeps
  working); web and server deployed together (an old tab signs up with a password → error, reload fixes it).
- Follow-up:
  | When | What to check | How | Expected |
  |---|---|---|---|
  | D+1 | auth errors (upgrade, unlock, recovery) | alwaysdata logs, browser console | no 5xx; upgrade failures rare and retried |
  | D+1 | upgraded accounts | `SELECT kdfVersion, count(*) FROM "User" GROUP BY 1` | growing share of v2 |
  | D+7 | owner feedback on sign in time and modal | owner | acceptable |
  | D+30 | legacy accounts left | same query | only inactive accounts |
- Archiving criteria: no auth regression for 30 days; then the owner clears `passwordHash` of v2 accounts
  (`UPDATE "User" SET "passwordHash" = NULL WHERE "kdfVersion" = 2`) and the removal of the v1 path is added to
  `known-issues.md` as the next step.

## 11. Rollback
- Code revert works for **upgraded** accounts as long as `passwordHash` is kept (D11) and their password was not
  changed: the old code derives the same key (D3).
- Accounts **created** after deployment (random DEK) and accounts whose password was changed / recovered cannot be
  served by the old code: their data stays intact in the database but they can't sign in until the code is re-deployed.
  So: roll forward (fix) rather than back once v2 signups exist; announce the deployment on staging first.

## 12. Work packages
| WP | Title | Depends on | Parallel group | Status |
|---|---|---|---|---|
| WP-01 | Web crypto primitives (KDF, HKDF, wrap, recovery key, policy) + vectors | Q1 | A | done |
| WP-02 | Server: schema + prelogin / signup / signin / upgrade / unlock / refresh + docs | schema applied | A | done |
| WP-03 | Server: password change, recovery key, recovery start / complete + docs | WP-02 | B | done |
| WP-04 | Web: sign up / sign in / unlock / upgrade, recovery key modal, e2e fake v2 | WP-01, WP-02 | B | done |
| WP-05 | Web: recovery page, Settings (password, recovery key), e2e | WP-03, WP-04 | C | done |
| WP-08 | Web: one auth page (`/:locale/auth?mode=`) in a modal, old URLs redirect | WP-05 | D | done |
| WP-06 | Docs: security model, architecture, checklist, known issues | WP-08 | E | done |
| WP-07 | (option B only) AAD `enc:v2` + migration | WP-06, Q3 | E | dropped |

Implemented **first**, before the translation-privacy plan (owner's request, 2026-12-22).

## 13. Decision log
- 2026-12-22 — draft.
- 2026-12-22 — owner: this plan is implemented first, translation-privacy last. Q1 approved (`hash-wasm`, Argon2id),
  Q2 approved (recovery key mandatory, "I have saved it" checkbox required to continue), Q4 approved (12–128 chars,
  ≠ email). Q3 (AAD) pending: owner asked for details, with the goal of selling to government institutions
  ("as much security as possible"). Items left out of this plan are tracked in [../backlog.md](../../backlog.md).
- 2026-12-22 — owner: Q3 decided — AAD with row-level binding gets its **own plan**, implemented right after this one
  and before translation-privacy. WP-07 dropped. Plan approved; wire formats fixed in §4.7; branch
  `feat/key-management` created from `docs/plan-workflow` (which holds the CSP and the UI work not yet on `staging`).
- 2026-12-22 — WP-01 review: the client enforces the server's `kdfParams` bounds before deriving (KDF downgrade by a
  compromised server), and v2 passwords are NFC-normalised (the same password typed on another OS keyboard derives
  the same key). Added to §4.7.

- 2026-12-22 — owner: the sign in, sign up and recovery pages become one page `/:locale/auth?mode=signin|signup|recover`
  whose only content is a modal on a blurred veil (no header / footer). Done after WP-05 as WP-08 (WP-07 id already
  used); WP-06 now depends on it so the docs describe the final routes.
- 2026-12-22 — implementation: §6 planned that the upgrade also checks that the legacy key decrypts one existing value;
  the code only round-trips the new wraps against a probe. Accepted: the legacy key is derived from the password the
  server has just verified, and the upgrade keeps `passwordHash` (rollback). Legacy accounts are also upgraded at
  unlock (WP-04 review). All work packages done; status `monitoring` until the follow-up of §10.
- 2026-12-23 — deployment: `User` columns applied by hand (phpPgAdmin) on `leonor-app-api_dev` (staging) and
  `leonor-app-api_prd`; `VITE_S3_URL` set on both Netlify projects; branch fast-forwarded to `staging`. The deploy
  workflow does not restart the alwaysdata site: the staging API kept serving the old code until a manual restart.
  Staging run (§9) on `stg.interpreter-app.eu` with a fresh account: sign up + mandatory recovery key, reload → locked →
  unlock, workspace created and decrypted, password change (old refused, new accepted), sign out / in, recovery with
  the key typed loosely in FR → new key shown, dark theme, old URLs redirect. DB check: `kdfVersion` 2, no
  `passwordHash`, `wrappedDek` `dek:v1:`, 64 MiB Argon2id, workspace name `enc:v1:`. Not covered: PDF upload / S3 /
  annotations (drag and drop only, cannot be simulated) and the legacy upgrade (no legacy account on staging).

- 2026-12-24 — follow-up: production (`api.interpreter-app.eu`) still runs `main` = `c06223e` (this plan, no `/health` yet);
  staging runs `e963932`, where ciphertext-binding has since removed the legacy v1 path this plan kept. local verification at `b6b9136` (Windows): `pnpm verify` tooling + server + web + e2e, 14/14 steps green (web 653 unit tests, Playwright 50/50).
  §10 D+1 / D+30 checks (alwaysdata logs, `kdfVersion` counts) need the owner's access to the logs and the database:
  not done. Production is superseded by the ciphertext-binding rollout (wipe + re-registration), which makes the v1
  follow-up moot once it reaches `main`.

- 2026-12-27 — follow-up: staging still runs `e963932` (`/health` and `leonor-build` meta), production still `main` = `c06223e` (no `/health`, 404); no CI run since 2026-12-23. Nothing left to verify on staging for this plan (§9 done on 2026-12-23); its production follow-up (§10) is superseded by the ciphertext-binding rollout (legacy path and `passwordHash` removed, wipe + re-registration). Proposed to the owner: archive this plan as soon as ciphertext-binding reaches production, without waiting for the 30-day v1 criteria.

- 2026-12-28 — production rollout: `main` = `6fe2f31` (CI run 52108531406, owner approved the `production` environment), migrations applied by the pipeline without baseline reconcile, `api.interpreter-app.eu/health` and the `interpreter-app.eu` `leonor-build` meta = `6fe2f31`. ciphertext-binding is now in production (wipe + re-registration done, owner smoke test passed): the condition proposed on 2026-12-27 for archiving this plan is met; waiting for the owner's go.

- 2026-12-28 — owner: archive now (condition of 2026-12-27 met: ciphertext-binding in production, wipe and re-registration done, smoke test passed); the 30-day v1 criterion no longer applies since the v1 path and `passwordHash` were removed.

## 14. Outcome (filled when archiving)
- Implemented 2026-12-22 (WP-01…WP-05, WP-08; WP-06 docs; WP-07 dropped, its AAD binding became the
  [ciphertext-binding plan](../../2026-12-22-ciphertext-binding/plan.md)). Deployed to staging 2026-12-23 and to
  production 2026-12-28 (`6fe2f31`) together with ciphertext-binding.
- Result: zero-knowledge auth (only `authKey` is sent; Argon2id + HKDF), random browser-generated data key wrapped by
  the password KEK and by a mandatory recovery key, password change and recovery without data loss, single auth modal.
- Deviations: the v1 → v2 upgrade path and the rollback guarantee of §11 (D11, `passwordHash` kept) were superseded by
  the v2-only decision of ciphertext-binding: legacy columns dropped (`drop_legacy_auth_columns`), staging and
  production wiped, owner re-registered. The 30-day archiving criterion was waived by the owner for that reason.
- Remaining work: out-of-scope items stay in [../../backlog.md](../../backlog.md); no new known issue.
