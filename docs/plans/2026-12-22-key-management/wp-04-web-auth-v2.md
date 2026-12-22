---
id: WP-04
plan: key-management
title: Sign up, sign in, unlock and upgrade with v2 keys in the web app
depends_on: [WP-01, WP-02]
parallel_group: B
status: done
---

# WP-04 — Sign up, sign in, unlock and upgrade with v2 keys in the web app

## Goal
Web side of plan §4.4 for sign up, sign in (v2 and legacy + transparent upgrade), unlock, and the mandatory
recovery key modal (G1, G2, G4 display, G6, G7), with the e2e fake backend and specs updated.

## Context for the implementer
- Primitives from WP-01 (`@/utils`: `deriveMasterKey`, `deriveAccountSecrets`, `generateDataKey`, `wrapDataKey`,
  `unwrapDataKey`, `deriveLegacyDataKey`, `toNonExtractable`, `generateKdfSalt`, `DEFAULT_KDF_PARAMS`,
  `generateRecoveryKey`, `deriveRecoverySecrets`, `checkPasswordPolicy`). API from WP-02 (`docs/api.md`, plan §4.3, §4.7).
- Today: `apps/web/src/views/unauth/UnAuth.tsx` (`Signin`, `Signup`, `storeTokens`) calls `AUTH.signin/signup`, then
  `useAuth().signin(password)` → `unlock(password)` (sends the password a second time). `AuthProvider`
  (`apps/web/src/modules/auth/context/`) holds `userKey`; `refreshAccessToken` (`modules/auth/utils/refreshToken.ts`)
  stores `cryptoSalt` / `userId` in `localStorage` (keys in `src/utils/localStorage.ts`, `LOCAL_STORAGE`).
- Target flows (all crypto in `AuthProvider` or a `modules/auth/utils/accountKeys.ts` helper, forms stay thin):
  - **Sign up**: policy check → salt, master, secrets, DEK, wrap; recovery key, recovery secrets, wrap → `POST /auth/signup`
    → store session → `userKey = toNonExtractable(dek)` → `pendingRecoveryKey = formatted`.
  - **Sign in**: `POST /auth/prelogin` → v2: master → `signin {email, authKey}` → `unwrapDataKey(wrappedDek, kek)`.
    v1: `signin {email, password}` → `deriveLegacyDataKey` → build v2 material around that DEK (test the wrap: unwrap
    and decrypt a probe before sending) → `POST /auth/upgrade` → `pendingRecoveryKey`. A failed upgrade is logged
    (`console.error`, no secret in the message) and the session goes on with the legacy key (retried at next sign in).
  - **Unlock** (after reload): read `{kdfVersion, kdfSalt, kdfParams}` from `localStorage` (written at sign in and by every
    refresh) → v2: `unlock {authKey}` → unwrap; v1: today's flow. Wrong password → sign out (as today).
  - The password is **never** sent for a v2 account; for a v1 account only to `signin` and `upgrade`.
- `RecoveryKeyModal`: uses `Modal` (`persistant`), shows the formatted key in a monospace block, `Button`s "Copy"
  (`navigator.clipboard.writeText`) and "Download" (a `.txt` via `Blob` + object URL, file name `interprep-recovery-key.txt`,
  content: key + one sentence explaining what it is), `Checkbox` "I have saved my recovery key" required before
  "Continue". Mounted once where both signed-in pages and the post-signup page see it (e.g. in `ProtectedRoute`
  next to `UnlockLayout`).
- e2e: `apps/web/e2e/fixtures/fakeBackend.ts` must implement prelogin / signup / signin v1+v2 / upgrade / unlock v1+v2 /
  refresh payload exactly as WP-02. `fixtures/seeds.ts` `seedAccount` creates **v2** accounts by default (random DEK,
  hash-wasm in Node for the master; keep the DEK so `fixtures/crypto.ts` can decrypt for assertions) and gains
  `seedLegacyAccount` (today's derivation). Signing in now shows the recovery key modal only after signup / upgrade:
  `signIn()` in `fixtures/test.ts` must not be slowed by it for v2 seeds. Use labels from `e2e/support/i18n.ts`.
- UI rules: `apps/web/AGENTS.md` (design-system controls, `FormActions`, i18n in both files, no raw `<button>`).

## Files owned
| File | Change |
|---|---|
| `apps/web/src/modules/auth/services/*` | `prelogin.ts`, `signin.ts` (v2 + legacy bodies), `signup.ts` (v2), `upgrade.ts`, `unlock.ts` (v2 + legacy), `index.ts` |
| `apps/web/src/modules/auth/types.ts` | session `user` payload §4.7 |
| `apps/web/src/modules/auth/utils/accountKeys.ts` (+ test), `refreshToken.ts` (+ test), `index.ts` | flows, KDF info cache |
| `apps/web/src/modules/auth/context/AuthProvider.tsx`, `AuthContext.tsx`, `AuthProvider.test.tsx` | `signin(email, password)`, `signup(email, password)`, `unlock`, `pendingRecoveryKey`, `acknowledgeRecoveryKey()` |
| `apps/web/src/modules/auth/components/recoveryKeyModal/*` (+ test), `components/index.ts` | create |
| `apps/web/src/modules/auth/components/unlockLayout/UnlockLayout.tsx` (+ test) | only if its call changes |
| `apps/web/src/modules/router/**/ProtectedRoute.tsx` | mount the modal |
| `apps/web/src/views/unauth/UnAuth.tsx` (+ scss, + test if any) | thin forms, policy errors, requirements text (12–128, ≠ email) |
| `apps/web/src/utils/localStorage.ts` | `kdf` key |
| `apps/web/src/i18n/translations/en.ts`, `fr.ts` | modal, policy errors (`auth.errors.password_too_short` …), upgrade notice, warning "without your password or recovery key your documents cannot be recovered" |
| `apps/web/e2e/fixtures/{fakeBackend,seeds,crypto,test}.ts`, `apps/web/e2e/pages/AuthPage.ts`, `apps/web/e2e/specs/auth.spec.ts` | v2 fake, legacy seed, specs |
| `apps/web/e2e/specs/*.spec.ts` | only adjustments forced by the new sign up / sign in |

## Steps
1. Services and types. 2. `accountKeys.ts` (pure orchestration of WP-01 primitives, unit-tested). 3. `AuthProvider` /
`AuthContext` + `refreshToken.ts` KDF cache. 4. `RecoveryKeyModal` + mount. 5. `UnAuth.tsx` forms. 6. i18n.
7. e2e fake, seeds, specs.

## Tests to write
| Test file | Cases |
|---|---|
| `accountKeys.test.ts` | sign up material: wrappedDek opens with the KEK and with the recovery KEK to the same DEK; upgrade material keeps the legacy DEK (decrypts a `deriveKey` ciphertext) |
| `AuthProvider.test.tsx` | v2 sign in: no request body contains the password; legacy sign in → `upgrade` called with v2 material, `pendingRecoveryKey` set; failed upgrade → still signed in with a working key; unlock v2 wrong password → signed out; sign up sets `pendingRecoveryKey` |
| `RecoveryKeyModal.test.tsx` | "Continue" disabled until the checkbox is ticked; copy calls the clipboard; download creates a text file; acknowledging clears it |
| `UnAuth` test (existing or new) | policy errors shown in both locales |
| `e2e/specs/auth.spec.ts` | sign up → modal → continue; **no request body contains the password** (`backend.requests`); reload → unlock; legacy seed signs in → upgraded (fake now v2) → modal → its seeded preparation still opens and is readable; next sign in sends no password |

## Out of scope
Password change, recovery key regeneration, recovery page (WP-05); security docs (WP-06).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run tsc:e2e
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run test:e2e
```
Manual: `pnpm --filter web run dev` against a local server with the WP-02 schema: sign up, reload, unlock.

## Acceptance criteria
- [ ] G1 asserted by unit and e2e tests.
- [ ] Legacy accounts upgraded at sign in without any data rewrite; their data stays readable.
- [ ] The recovery key modal cannot be dismissed without ticking the checkbox.
- [ ] New strings in both `en.ts` and `fr.ts`.

## Commit
`Sign up, sign in and unlock with v2 keys [key-management/WP-04]`

## Implementation notes (filled by the orchestrator)
- `AuthContext`: `signin` / `signup` return `AuthOutcome` and never throw; `pendingRecoveryKey` is `{ formatted, reason }`
  (`signup` | `upgrade`, WP-05 adds its own reasons); `unlock` keeps its signature.
- Sign up / upgrade material is re-opened and test-decrypted before being sent (`createAccountKeysMaterial`).
- Unlock never falls back to sending the password: missing / malformed KDF cache → `false` (sign out).
- Review round 1: legacy accounts are also upgraded **at unlock** (an account that only ever unlocks after reloads
  must migrate too); e2e password guard tightened to the legacy routes (`signin|upgrade|unlock`).
- e2e seeds use the minimum accepted Argon2id params (`SEED_KDF_PARAMS`, 19456 KiB) to keep parallel workers within
  timeouts; browser sign ups use the defaults.
- Extra files touched (forced by the new `AuthContext` / texts): `src/test/render.tsx`,
  `src/i18n/translations/translations.test.ts`, `e2e/support/encryption.ts`, `e2e/pages/AppShell.ts`, `e2e/specs/workspace.spec.ts`.
- Manual check against a local server not done by the sub-agent (no server available): part of the staging checklist (§9).
