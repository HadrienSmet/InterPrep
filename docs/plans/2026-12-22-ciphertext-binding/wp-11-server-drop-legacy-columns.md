---
id: WP-11
plan: ciphertext-binding
title: Server schema — migration dropping passwordHash, passwordAlgo, cryptoSalt; session without cryptoSalt
depends_on: [WP-03, ops-automation/WP-baseline]
parallel_group: C
status: done
---

# WP-11 — Server schema: drop the legacy auth columns

## Goal
Drop `User.passwordHash`, `User.passwordAlgo`, `User.cryptoSalt` through a Prisma migration created **after** the
ops-automation baseline, and remove their last uses: `signup` stops generating `cryptoSalt`, `changePassword` /
`completeRecovery` stop writing `passwordHash: null`, the session `user` payload loses `cryptoSalt`. Plan §4.4, §4.6,
G5, D16 (approved by the owner 2026-12-23).

## Precondition (check before starting — stop and report if it fails)
This branch must contain `ops-automation/WP-baseline` (branch `feat/ops-automation`):
`apps/server/prisma/migrations/0_init/migration.sql` and `migration_lock.toml` exist. If not, **do not create the
migrations folder yourself**: report to the orchestrator (owner decision Q7: wait for the baseline).

## Context for the implementer
- Read `AGENTS.md` (rule 5 as updated by ops-automation: migrations, never `db push` / `migrate` against a remote DB),
  `apps/server/AGENTS.md` ("Database (Prisma)" section from the baseline), `docs/prisma.notes.md`, plan §4.4, §4.6, §11.
- **Never run a Prisma command that connects to a database** (`migrate dev`, `migrate deploy`, `db push`, `migrate
  resolve`). Generate and check the SQL from schema files only:
  ```bash
  git show HEAD:apps/server/prisma/schema.prisma > <scratchpad>/schema.before.prisma   # before editing
  pnpm --filter app-server exec prisma migrate diff --from-schema-datamodel <scratchpad>/schema.before.prisma --to-schema-datamodel prisma/schema.prisma --script
  ```
  The output must be equivalent to
  `ALTER TABLE "User" DROP COLUMN "cryptoSalt", DROP COLUMN "passwordAlgo", DROP COLUMN "passwordHash";`
  Write it to `apps/server/prisma/migrations/<YYYYMMDDHHMMSS>_drop_legacy_auth_columns/migration.sql` (UTC timestamp of
  now, sorting after `0_init`; follow the naming convention of the baseline docs if it defines one).
- `User` model: remove the three fields; update the `kdfVersion` comment (v1 no longer exists: always 2 for accounts
  created by `signup`; the default stays `1`, schema default unchanged to avoid an extra migration step — tech debt
  noted by WP-13).
- `auth.service.ts`: `signup` (`cryptoSalt` generation), `changePassword` / `completeRecovery` (`passwordHash: null`),
  `toSessionUser` and the session user type (`cryptoSalt`), any `select` naming the columns. Run
  `pnpm --filter app-server exec prisma generate` after the schema edit so the client types compile.
- `apps/server/test/app.e2e-spec.ts` and the auth specs: remove `cryptoSalt` / `passwordHash` from fixtures and
  expectations; assert the session payload has no `cryptoSalt`.
- If the baseline added a schema-sync script (e.g. `db:check`) that runs **without** a remote database, run it.

## Files owned
| File | Change |
|---|---|
| `apps/server/prisma/schema.prisma` | drop 3 fields, `kdfVersion` comment |
| `apps/server/prisma/migrations/<timestamp>_drop_legacy_auth_columns/migration.sql` | create |
| `apps/server/src/modules/auth/{auth.service.ts,auth.service.spec.ts,auth.controller.spec.ts}` | last uses removed |
| `apps/server/test/app.e2e-spec.ts` | fixtures / expectations |
| Any other server file `tsc` flags after `prisma generate` (report it in your summary) | compile fixes |

## Steps
1. Check the precondition. 2. Save the old schema, edit the schema, `prisma generate`, `migrate diff`, write the
migration. 3. Service changes. 4. Specs / e2e spec. 5. `git grep -n "cryptoSalt\|passwordHash\|passwordAlgo" apps/server`
→ only the migration SQL (and the baseline `0_init`) may mention them.

## Tests to write
| Test file | Cases |
|---|---|
| `auth.service.spec.ts` | signup data has neither `cryptoSalt` nor `passwordHash`; session `user` keys = `id, email, kdfVersion, kdfSalt, kdfParams, recoveryKeyCreatedAt?, wrappedDek?`; password change / recovery data without `passwordHash` |
| `app.e2e-spec.ts` | signin response `user` has no `cryptoSalt` |

## Out of scope
Running any migration; the deploy workflow (ops-automation); docs (WP-13); web (it ignores `cryptoSalt` since WP-04).

## Verification
```bash
pnpm --filter app-server exec prisma validate
pnpm --filter app-server exec prisma generate
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
pnpm --filter app-server run test:e2e     # Prisma mocked, no DB needed
pnpm --filter app-server run build
```

## Acceptance criteria
- [ ] Migration folder sorts after `0_init`; SQL = the three drops, nothing else.
- [ ] No server code references the dropped columns; session payload without `cryptoSalt`.
- [ ] No command touched a database.
- [ ] All commands pass.

## Commit
`Drop the legacy auth columns [ciphertext-binding/WP-11]`

## Implementation notes (filled by the orchestrator)
- Migration `20261223071403_drop_legacy_auth_columns` (three `DROP COLUMN`, Prisma warning header kept), generated on a
  throwaway local PG17 container (stopped afterwards); never against a remote database. Checked: `db:check` no
  difference; `db-migrate.sh` on a DB at `0_init`, on an empty DB, and on a pre-Migrate DB (baseline then drop).
- Server tsc, lint, 693 tests, 11 e2e, build pass. Session payload no longer carries `cryptoSalt`.
- Single-release drop as accepted in §13; destructive (no rollback of the columns), followed by the wipe.
