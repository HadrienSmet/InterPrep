---
id: WP-04
plan: ciphertext-binding
title: Web auth — remove the legacy path, the PBKDF2 key, the upgrade UI and their i18n keys
depends_on: []
parallel_group: A
status: done
---

# WP-04 — Web auth: remove the legacy path, the PBKDF2 key and the upgrade UI

## Goal
Make the web auth v2 only (plan §4.7 "Auth", §3.8, decision D10): no password is ever sent, no PBKDF2 key is derived,
no account upgrade exists. The session payload's `cryptoSalt` is no longer read or stored (the API still sends it
until WP-11: ignore it).

## Context for the implementer
- Read `AGENTS.md`, `apps/web/AGENTS.md`, `docs/security-and-encryption.md` §1, plan §3.8, §4.7 "Auth".
- `apps/web/src/modules/auth/context/AuthProvider.tsx`: `signinLegacy`, `unlockLegacy`, `upgradeLegacyAccount`,
  `upgradeWithLegacyKey`, `ACCOUNT_NOT_UPGRADED_ERROR_CODE`, the `kdfInfo.kdfVersion === 1` branches of `signin`,
  `unlock` and `openDataKeyForRewrap`, `localStorage.removeItem(LOCAL_STORAGE.cryptoSalt)` on sign out.
- `services/upgrade.ts` (delete), `services/unlock.ts` (`unlockLegacy`, `LegacyUnlockParams`), `services/signin.ts`
  (password variant), `services/index.ts`; `types.ts` (`KdfInfo` v1 variant, `SessionUser.cryptoSalt`);
  `utils/refreshToken.ts` (`toKdfInfo` v1 branch, `localStorage.setItem(LOCAL_STORAGE.cryptoSalt, …)`);
  `utils/accountKeys.ts` (doc comment about the upgrade; keep every function still used by signup / password change /
  recovery); `utils/legacyTokens.ts` (`clearLegacyAuthTokens`: also remove the stale `"cryptoSalt"` key, as a raw string
  since it leaves `LOCAL_STORAGE`); `context/AuthContext.tsx` (reason `"upgrade"`);
  `components/recoveryKeyModal/RecoveryKeyModal.tsx` (`upgrade` notice).
- `apps/web/src/utils/crypto/keys.ts`: delete `deriveLegacyDataKey` and `LEGACY_PBKDF2_ITERATIONS`;
  `userKey.ts`: delete `deriveKey` but **keep `toArrayBuffer`** (imported by `keys.ts`). Do not edit
  `utils/crypto/index.ts` (WP-02 / WP-10 own it; its header comment is fixed by WP-10).
- New behaviours: a prelogin answer with `kdfVersion !== 2` → the generic sign-in failure, **no** password and no
  `authKey` sent; a stored `kdfInfo` of version 1 (old tab / old localStorage) → treated as missing (the session is
  signed out, like a corrupt value today).
- `apps/web/src/utils/localStorage.ts`: remove `cryptoSalt`.
- i18n (`apps/web/src/i18n/translations/en.ts` **and** `fr.ts`): remove `auth.errors.account_not_upgraded` and
  `auth.recoveryKey.upgradeNotice`. Leave `encryption.migration.running` (WP-10).
- Keep `utils/legacyTokens.ts`'s pre-cookie token cleanup and `LEGACY_AUTH_ROUTES` in `Router.tsx` (not v1 crypto).
- e2e: `apps/web/e2e/specs/auth.spec.ts` references `EN.auth.recoveryKey.upgradeNotice`, so `tsc:e2e` turns red here.
  That is expected; WP-12 rewrites the e2e. Do not touch `apps/web/e2e/`.

## Files owned
| File | Change |
|---|---|
| `apps/web/src/modules/auth/context/{AuthProvider.tsx,AuthProvider.test.tsx,AuthContext.tsx}` | v2-only flows |
| `apps/web/src/modules/auth/services/{signin.ts,unlock.ts,index.ts}`, delete `services/upgrade.ts` | v2-only services |
| `apps/web/src/modules/auth/types.ts` | `KdfInfo` v2 only, no `cryptoSalt` |
| `apps/web/src/modules/auth/utils/{refreshToken.ts,refreshToken.test.ts,accountKeys.ts,accountKeys.test.ts,legacyTokens.ts}` (+ `legacyTokens` test if it exists) | as above |
| `apps/web/src/modules/auth/components/recoveryKeyModal/{RecoveryKeyModal.tsx,RecoveryKeyModal.test.tsx}` | no upgrade notice |
| `apps/web/src/utils/crypto/{keys.ts,keys.test.ts,userKey.ts,userKey.test.ts}` | legacy derivation removed (tests of `deriveLegacyDataKey` / `deriveKey` deleted; key-management vectors kept) |
| `apps/web/src/utils/localStorage.ts` | remove `cryptoSalt` |
| `apps/web/src/i18n/translations/{en,fr}.ts` | remove the two keys |

## Steps
1. Services and types, then `AuthProvider` / `AuthContext` / `RecoveryKeyModal`, then `refreshToken`, `legacyTokens`,
   `localStorage.ts`, crypto `keys.ts` / `userKey.ts`, i18n.
2. `git grep -n "Legacy\|legacy\|cryptoSalt\|kdfVersion === 1\|upgrade" apps/web/src` and justify every remaining hit
   (allowed: `legacyTokens.ts` pre-cookie cleanup, `LEGACY_AUTH_ROUTES`, v1 crypto of `utils/crypto/` handled by WP-10).
3. Tests.

## Tests to write
| Test file | Cases |
|---|---|
| `AuthProvider.test.tsx` | v2 signin / unlock / password change / recovery unchanged; prelogin `kdfVersion: 1` → generic failure and no `signin` call carrying a password; legacy tests deleted |
| `refreshToken.test.ts` | session without `cryptoSalt` stored; stored `kdfInfo` v1 → treated as missing; nothing written under `cryptoSalt` |
| `legacyTokens` test (create if absent, next to the file) | `clearLegacyAuthTokens` removes the stale `cryptoSalt` key |
| `accountKeys.test.ts`, `keys.test.ts`, `userKey.test.ts` | legacy blocks deleted, key-management vectors still pass |
| `RecoveryKeyModal.test.tsx` | reasons `signup` / `recovery` / `replacement` only |

## Out of scope
`apps/web/e2e/**` (WP-12), the A11 migration module and its i18n key (WP-10), crypto helpers other than `keys.ts` /
`userKey.ts` (WP-02 / WP-10), docs (WP-13).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
```
`tsc:e2e` / `test:e2e`: expected red from this package until WP-12 (removed i18n key, legacy e2e specs). Not a gate.

## Acceptance criteria
- [ ] No web code sends a password or derives a PBKDF2 key; `/auth/upgrade` is never called.
- [ ] Both keys removed from `en.ts` **and** `fr.ts`; no dangling `t(...)` reference.
- [ ] `cryptoSalt` neither read nor written; stale key cleaned by `clearLegacyAuthTokens`.
- [ ] The three commands pass.

## Commit
`Remove the legacy password auth path from the web app [ciphertext-binding/WP-04]`

## Implementation notes (filled by the orchestrator)
- Web tsc pass; auth / crypto / i18n / views tests 285/285; key-management v2 vectors untouched (only additions-free
  deletions in `keys.test.ts`). e2e red as planned until WP-12 (`auth.spec.ts` legacy scenarios use the removed
  `upgradeNotice`; other specs fail on v2 writes against the old fake backend).
- Choices: a non-v2 prelogin answer → `unknown` before anything is derived or sent; `SessionUser.kdfVersion` typed
  `number` and checked at runtime; a stored v1 KDF info makes `unlock` return false (sign out).
- Left for WP-10 / WP-13: crypto barrel header comment, `src/test/crypto.ts` comments mentioning PBKDF2 / upgrade,
  `Settings.test.tsx` title "for a legacy account".
