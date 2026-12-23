---
id: WP-03
plan: ciphertext-binding
title: Server auth — remove legacy (v1) signin, unlock and upgrade
depends_on: []
parallel_group: A
status: done
---

# WP-03 — Server auth: remove the legacy (v1) signin, unlock and upgrade

## Goal
Make the auth API v2 only (plan §4.6 "Auth", §3.8, decision D10): no route accepts or verifies a password any more,
`POST /auth/upgrade` disappears, `account_not_upgraded` / `already_upgraded` disappear. The `User` columns
`passwordHash`, `passwordAlgo`, `cryptoSalt` stay in the schema until WP-11 (which also removes `cryptoSalt` from the
session payload and from `signup`).

## Context for the implementer
- Read `AGENTS.md`, `apps/server/AGENTS.md`, `docs/security-and-encryption.md` §1, plan §3.8, §4.6.
- Module `apps/server/src/modules/auth/`: `auth.service.ts` (`prelogin`, `signup`, `signin`, `upgrade`, `unlock`,
  `changePassword`, `replaceRecoveryKey`, `getUpgradedUserOrThrow`, `toSessionUser`, `LEGACY_KDF_VERSION`,
  `V2_KDF_VERSION`, `verifyHash`, `verifyHashOrDummy`), `auth.controller.ts` (route `upgrade`), `dto/signin.dto.ts`,
  `dto/unlock.dto.ts` (`password` alternatives via `ValidateIf`), `dto/upgrade.dto.ts`, `dto/index.ts`.
- After the wipe every account is created by the v2 `signup`, so a row with `kdfVersion ≠ 2` "cannot exist"; the code
  must still fail safely on one: `prelogin` answers it exactly like an unknown email (fake v2 answer, deterministic
  salt), `signin` / `unlock` / password change / recovery key fail like a wrong secret (same status, same timing path
  as today's wrong secret: `verifyHashOrDummy`, `sleep` on signin).
- The global `ValidationPipe` rejects unknown fields (`forbidNonWhitelisted`): once `password` is removed from the
  DTOs, a body with `password` is a 400 by construction.
- `apps/server/test/app.e2e-spec.ts` (supertest + Prisma mock, no DB) uses a legacy user and password signin: rewrite
  its fixture as a v2 user (`kdfVersion: 2`, `authKeyHash = argon2(authKey)`, `kdfSalt`, `kdfParams`, `wrappedDek`)
  and sign in with `authKey`; keep every scenario it covers. It is type-checked by `tsc --noEmit -p tsconfig.json`.
  It also creates a workspace: leave that test as is (WP-06 adapts it).
- `signup` keeps writing `cryptoSalt` (column still required until WP-11) but stops writing `passwordHash`.

## Files owned
| File | Change |
|---|---|
| `apps/server/src/modules/auth/auth.service.ts` | remove `upgrade`, password branches of `signin` / `unlock`, `LEGACY_KDF_VERSION`, `already_upgraded`, `account_not_upgraded` (non-v2 → wrong-secret failure), `prelogin` non-v2 → fake answer; `unlock` returns `{ wrappedDek }` only; `signup` without `passwordHash` |
| `apps/server/src/modules/auth/auth.controller.ts` | remove the `upgrade` route |
| `apps/server/src/modules/auth/dto/signin.dto.ts`, `dto/unlock.dto.ts` | `authKey` required, `password` removed |
| `apps/server/src/modules/auth/dto/upgrade.dto.ts` | delete |
| `apps/server/src/modules/auth/dto/index.ts` | drop the upgrade export |
| `apps/server/src/modules/auth/auth.service.spec.ts`, `auth.controller.spec.ts` | delete legacy cases, add the cases below |
| `apps/server/test/app.e2e-spec.ts` | v2 fixture and signin (see context) |

## Steps
1. DTOs, then service, then controller (as in the table).
2. Grep the auth module for `password`, `LEGACY`, `upgrade`, `kdfVersion: 1` leftovers (the v2 `changePassword` /
   recovery flows legitimately keep their names). Keep `passwordHash: null` writes in `changePassword` /
   `completeRecovery` for now (removed with the column in WP-11).
3. Update specs and `app.e2e-spec.ts`.

## Tests to write
| Test file | Cases |
|---|---|
| `auth.service.spec.ts` | prelogin of a `kdfVersion: 1` row = same shape and salt as an unknown email; signin of a non-v2 row → 403 `wrong_credentials` (+ sleep); unlock of a non-v2 row → 400 `wrong_credentials`; password change / recovery-key replacement on a non-v2 row → same failure as a wrong `authKey` (no 409); signup data has no `passwordHash`; v2 flows unchanged |
| `auth.controller.spec.ts` | signin body with `password` (with or without `authKey`) → 400; unlock body with `password` → 400; no `upgrade` handler on the controller |
| `app.e2e-spec.ts` | existing scenarios with the v2 fixture; `POST /auth/upgrade` → 404 |

## Out of scope
Schema, `cryptoSalt` in the session payload and in `signup`, `passwordHash: null` writes (WP-11); web (WP-04); docs (WP-13).

## Verification
```bash
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
pnpm --filter app-server run test:e2e     # Prisma mocked, no DB needed
```
Web e2e not affected (the web still calls `/auth/upgrade` only for v1 accounts, which the fake backend serves).

## Acceptance criteria
- [ ] No server code verifies a password or reads `passwordHash`; `/auth/upgrade` is gone.
- [ ] Non-v2 rows fail exactly like wrong secrets / unknown emails (no distinguishing status or body).
- [ ] All four commands pass.

## Commit
`Remove the legacy password auth path from the API [ciphertext-binding/WP-03]`

## Implementation notes (filled by the orchestrator)
- Server tsc, lint, 624 tests, 10 e2e, build pass. `getUpgradedUserOrThrow` renamed `getVerifiedUserOrThrow`; `verifyHash`
  removed (every check goes through `verifyHashOrDummy`, so non-v2 rows fail with the same timing).
- Password change / recovery-key replacement on a non-v2 row now fail like a wrong authKey (400) instead of 409.
- Web code still calling the removed paths (`services/upgrade.ts`, `unlockLegacy`, legacy signin, `kdfVersion === 1`
  branches, `account_not_upgraded`) is removed by WP-04; API docs by WP-13.
