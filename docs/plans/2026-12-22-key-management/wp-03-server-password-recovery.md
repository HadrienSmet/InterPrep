---
id: WP-03
plan: key-management
title: Add password change, recovery key regeneration and account recovery to the API
depends_on: [WP-02]
parallel_group: B
status: done
---

# WP-03 — Add password change, recovery key regeneration and account recovery to the API

## Goal
Server side of plan §4.3 for `POST /auth/password`, `PUT /auth/recovery-key`, `POST /auth/recovery/start`,
`POST /auth/recovery/complete` (G3, G4), formats of §4.7.

## Context for the implementer
- Builds on WP-02 (v2 columns, DTO regex constants, `kdf-params.dto.ts`, session `user` payload helper). Read its diff
  (`git log --grep "key-management/WP-02"`).
- Session issuing: `generateTokens` + `updateRefreshToken` + controller `sendSession` (sets the cookie). Issuing a new
  session replaces the stored refresh hash, so the previous refresh token stops working (one session per user).
- Errors: `password` / `recovery-key` with a wrong `authKey` → **400** `wrong_credentials` (+ `sleep(2000)`);
  `recovery/start` and `recovery/complete` → 403 `recovery_failed` (+ `sleep(2000)`) for unknown email, v1 account or
  wrong `recoveryAuth`, indistinguishable from each other. v1 accounts → `password` / `recovery-key` answer 409 `account_not_upgraded`.

## Files owned
| File | Change |
|---|---|
| `apps/server/src/modules/auth/dto/*` | `change-password.dto.ts`, `recovery-key.dto.ts`, `recovery-start.dto.ts`, `recovery-complete.dto.ts`, `index.ts` |
| `apps/server/src/modules/auth/auth.service.ts` | `changePassword`, `replaceRecoveryKey`, `startRecovery`, `completeRecovery` |
| `apps/server/src/modules/auth/auth.controller.ts` | the four routes (JWT for the first two, Csrf for recovery) |
| `apps/server/src/modules/auth/auth.service.spec.ts`, `auth.controller.spec.ts` | tests |
| `docs/api.md` | the four routes |

## Steps
1. `changePassword(userId, {currentAuthKey, authKey, kdfSalt, kdfParams, wrappedDek})`: verify `currentAuthKey`,
   write new `authKeyHash`, `kdfSalt`, `kdfParams`, `wrappedDek`, `passwordHash = null`; return a new session (cookie rotated).
   Recovery columns unchanged (the DEK does not change).
2. `replaceRecoveryKey(userId, {authKey, recoveryAuth, wrappedDekRecovery})`: verify `authKey`, write
   `recoveryAuthHash`, `wrappedDekRecovery`, `recoveryKeyCreatedAt = now` → `{ recoveryKeyCreatedAt }`.
3. `startRecovery({email, recoveryAuth})` → `{ wrappedDekRecovery }`.
4. `completeRecovery({email, recoveryAuth, authKey, kdfSalt, kdfParams, wrappedDek, newRecoveryAuth, newWrappedDekRecovery})`:
   re-verify `recoveryAuth`, write the new auth + recovery material (`recoveryKeyCreatedAt = now`,
   `passwordHash = null`) with a compare-and-swap on the `recoveryAuthHash` read (a concurrent recovery → 403), return a
   new session (`wrappedDek` included in `user`).
5. Docs: `api.md` rows (bodies, guards, errors, "rotates the refresh cookie").

## Tests to write
| Test file | Cases |
|---|---|
| `auth.service.spec.ts` | password: wrong current 400 + sleep, v1 → 409, success writes columns, clears `passwordHash`, rotates refresh hash; recovery key: wrong authKey 400, success updates hash and date; recovery start: unknown / v1 / wrong → same 403 + sleep, success returns the wrapped key; complete: wrong → 403, CAS lost → 403, success writes everything and issues a session |
| `auth.controller.spec.ts` | validation of the four bodies; guards; cookie set on password / complete |

## Out of scope
Web code; v1 routes; rate limiting (backlog).

## Verification
```bash
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
```

## Acceptance criteria
- [ ] Every failure of the recovery routes is indistinguishable (same status, code and delay).
- [ ] A password change or recovery invalidates the previous refresh token.
- [ ] `docs/api.md` updated.

## Commit
`Add password change and account recovery to the auth API [key-management/WP-03]`

## Implementation notes (filled by the orchestrator)
- Implemented in a worktree, cherry-picked onto `feat/key-management`.
- `PUT /auth/recovery-key` answers 200 (Nest default for PUT), the POST routes 201.
- `password` / `recovery-key` use a plain `update` (a concurrent change still needs a valid authKey); only
  `recovery/complete` is a compare-and-swap (on the verified `recoveryAuthHash`).
- Review round 1 (government target): `verifyHashOrDummy` makes every failure of `signin`, `recovery/start` and
  `recovery/complete` run exactly one argon2 verification (no timing difference between unknown email, legacy
  account and wrong secret); `recovery/complete` refuses `newRecoveryAuth === recoveryAuth`.
- Accepted residuals: access tokens issued before a password change / recovery stay valid until they expire
  (15 min, documented in `api.md`); `unlock` (behind JWT) skips the verification when a v2 account sends a password.
