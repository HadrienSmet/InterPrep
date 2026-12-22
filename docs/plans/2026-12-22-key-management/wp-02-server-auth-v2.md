---
id: WP-02
plan: key-management
title: Add v2 accounts to the API (schema, prelogin, signup, signin, upgrade, unlock, refresh)
depends_on: []
parallel_group: A
status: done
---

# WP-02 — Add v2 accounts to the API

## Goal
Server side of plan §4.2 and §4.3 for the routes `prelogin`, `signup`, `signin`, `upgrade`, `unlock`, `refresh`,
with the wire formats of §4.7. Legacy (v1) accounts keep working exactly as today.

## Context for the implementer
- Module: `apps/server/src/modules/auth/` (`auth.service.ts`, `auth.controller.ts`, `dto/`). Guards from `src/common`:
  `CsrfGuard` (cookie routes), `JwtAuthGuard` + `@UserId()`. `sendSession` in the controller moves the refresh token into the cookie.
- Tests mock Prisma (`src/test-utils/prisma.mock.ts`) and `argon2` (see the top of `auth.service.spec.ts`); follow that style.
- Errors: wrong secret on `signin` → 403 `wrong_credentials` after `sleep(2000)` (same for unknown email, wrong
  version); on `unlock` / `upgrade` → **400** `wrong_credentials` (the web `call()` refreshes and retries on 401/403).
- Prisma schema: the owner applies it to the databases by hand; you only edit `schema.prisma` and run
  `pnpm --filter app-server exec prisma generate` so the client types compile. Never run `prisma db push`.
- Fake prelogin salt: `HMAC-SHA256(key = HMAC-SHA256(JWT_SECRET, "leonor/prelogin"), email)` → first 16 bytes, base64.
  Deterministic per email so repeated prelogins look like a real account.
- Global `ValidationPipe` is on (`whitelist`): every new body field needs a decorator.

## Files owned
| File | Change |
|---|---|
| `apps/server/prisma/schema.prisma` | `User`: `kdfVersion Int @default(1)`, `passwordHash String?`, `kdfSalt String?`, `kdfParams Json?`, `authKeyHash String?`, `wrappedDek String?`, `recoveryAuthHash String?`, `wrappedDekRecovery String?`, `recoveryKeyCreatedAt DateTime?` |
| `apps/server/src/modules/auth/dto/*` | `prelogin.dto.ts`, `kdf-params.dto.ts` (nested, validated bounds), `signup.dto.ts` (v2 body), `signin.dto.ts` (`email` + `authKey?` + `password?`), `upgrade.dto.ts`, `unlock.dto.ts` (`authKey?` / `password?`), shared regex constants, `index.ts` |
| `apps/server/src/modules/auth/auth.service.ts` | `prelogin`, v2 `signup`, `signin` (v1 / v2), `upgrade`, `unlock` (v1 / v2), session `user` payload |
| `apps/server/src/modules/auth/auth.controller.ts` | routes `prelogin` (Csrf), `upgrade` (JWT) |
| `apps/server/src/modules/auth/auth.service.spec.ts`, `auth.controller.spec.ts` | tests |
| `apps/server/test/**` (http / e2e tests of auth, if they exist and break) | adapt to the new bodies |
| `docs/api.md` (auth section), `docs/database.architecture.md` (`User`) | docs |

## Steps
1. Schema (above). Keep `cryptoSalt` required and still generated at signup.
2. `prelogin(email)`: v1 → `{ kdfVersion: 1 }`; v2 → `{ kdfVersion: 2, kdfSalt, kdfParams }`; unknown → fake v2 with default params.
3. `signup(dto)`: stores `argon2id(authKey)` in `authKeyHash`, `argon2id(recoveryAuth)` in `recoveryAuthHash`,
   `kdfSalt`, `kdfParams`, `wrappedDek`, `wrappedDekRecovery`, `recoveryKeyCreatedAt = now`, `kdfVersion = 2`,
   `passwordHash = null`. The password-based signup disappears (`IsStrongPassword` goes with it, D10).
4. `signin(dto)`: v2 account requires `authKey` (a `password` is a failure); v1 account requires `password`
   (unchanged verification). Response `user` per §4.7 (`wrappedDek` for v2).
5. `upgrade(userId, dto)`: verifies the legacy `password` against `passwordHash` and `kdfVersion = 1`, then
   `updateMany({ where: { id, kdfVersion: 1 }, data: {…v2 columns…} })`; 0 rows → 409 `already_upgraded`.
   **Keeps** `passwordHash` (D11).
6. `unlock(userId, dto)`: v2 → verify `authKey` → `{ wrappedDek }`; v1 → unchanged `{ isPasswordValid }`.
7. `refreshTokens`: `user` gains `kdfVersion`, `kdfSalt`, `kdfParams`, `recoveryKeyCreatedAt` (never `wrappedDek`).
8. Docs: `api.md` table rows for every changed / new route (bodies, errors), `database.architecture.md` columns
   and the `kdfVersion = 2 ⇒ v2 columns non-null` invariant.

## Tests to write
| Test file | Cases |
|---|---|
| `auth.service.spec.ts` | prelogin v1 / v2 / unknown (stable fake salt, distinct per email, default params); signup stores hashes (never the raw secrets), v2 columns, `passwordHash` null; signin v2 ok / wrong authKey / password sent for v2 → 403 + sleep; legacy signin unchanged; upgrade: wrong password 400, already v2 → 409, success writes every v2 column and keeps `passwordHash`; unlock v2 ok / wrong 400 / v1 unchanged; refresh payload has KDF fields and no `wrappedDek` |
| `auth.controller.spec.ts` | DTO validation: bad base64 lengths, bad `dek:v1:` envelope, `kdfParams` out of bounds / wrong algo → 400; guards on `prelogin` (Csrf) and `upgrade` (JWT) |

## Out of scope
Password change, recovery key regeneration, recovery routes (WP-03); any web code.

## Verification
```bash
pnpm --filter app-server exec prisma generate
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
```

## Acceptance criteria
- [ ] No v2 code path reads or stores a password; v1 paths behave exactly as before.
- [ ] Every new body field validated per §4.7.
- [ ] `docs/api.md` and `docs/database.architecture.md` updated.

## Commit
`Add v2 accounts to the auth API [key-management/WP-02]`

## Implementation notes (filled by the orchestrator)
- Implemented in a worktree, cherry-picked onto `feat/key-management`.
- Session building factored in `issueSession` / `toSessionUser` (signup, signin, refresh); `IssuedSession` exported.
- `signin` with an unknown email now also waits 2 s (it answered immediately before).
- `upgrade` checks the account version before the password: a v2 account gets 409 `already_upgraded`.
- `prelogin` answers 201 like the other auth POSTs. Server `DEFAULT_KDF_PARAMS` and `KDF_PARAMS_BOUNDS` checked
  identical to WP-01's (`apps/web/src/utils/crypto/keys.ts`): a mismatch would make fake prelogin answers recognisable.
- Stored `kdfParams` JSON is trusted on read (DB invariant), and re-validated by the browser before use (WP-01).
- `apps/server/test/app.e2e-spec.ts`: legacy fixture gets `kdfVersion: 1`.
- Schema to apply by hand by the owner (staging, then prod) before deploying: see `docs/database.architecture.md`.
