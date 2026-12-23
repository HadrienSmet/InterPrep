---
id: WP-05
plan: ciphertext-binding
title: Wipe script — every table (owner's row included) and the database's S3 objects
depends_on: []
parallel_group: A
status: done
---

# WP-05 — Wipe script: every table and the database's S3 objects

## Goal
A one-off script `apps/server/src/scripts/wipe-database.ts` that empties **every table** of the target database (the
owner's `User` row included, owner decision Q6) and deletes the S3 objects belonging to that database, with a dry run
by default and an explicit confirmation naming the database. Implements plan §4.8; decisions D11, D12, D13.
The script is **never run by an agent** against any database: the owner runs it at deploy time (plan §10).

## Context for the implementer
- Read `AGENTS.md` (golden rules 4, 5, 7), `apps/server/AGENTS.md`, plan §4.8, §10, D11–D13.
- Server tsconfig has no `include`: a file under `src/` is type-checked, linted and unit-tested (jest `rootDir` = `src`,
  `testRegex` `.spec.ts`) with no config change. Do not add a `package.json` script or any dependency
  (`@prisma/client`, `@aws-sdk/client-s3`, `ts-node` are already there).
- Run command (documented at the top of the file, not executed by you):
  `pnpm --filter app-server exec ts-node --transpile-only src/scripts/wipe-database.ts [--execute --confirm <database name>]`
  with `DATABASE_URL`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` [`S3_ENDPOINT`] exported in the shell.
- Build the S3 client exactly like `PresignService` (`apps/server/src/modules/storage/presign.service.ts`: region,
  endpoint default `https://s3.<region>.scw.cloud`, `forcePathStyle: true`). Object keys are
  `pdf/<YYYY-MM-DD>/<userId>/<uuid>.pdf`. The dev bucket `dev-files-bucket` is **shared** by staging and local dev:
  only delete (a) the `PdfFile.s3Key` values of the target database and (b) objects under `pdf/` whose user segment
  is the id of a `User` row of the target database (`ListObjectsV2Command`, paginated). Never any other key.
- Models (`apps/server/prisma/schema.prisma`): `User`, `Workspace`, `ColorPanel`, `ColorSwatch`, `Preparation`,
  `PdfFile`, `VocabularyTerm` (no FK to a user), `PreparationVocabularyTerm`, `WorkspaceVocabularyTerm`,
  `VocabularyOccurrence`. Delete order inside **one** interactive `$transaction`: `VocabularyOccurrence` →
  `PreparationVocabularyTerm` → `WorkspaceVocabularyTerm` → `VocabularyTerm` → `PdfFile` → `Preparation` → `Workspace`
  → `ColorSwatch` → `ColorPanel` → `User` (`deleteMany()` without filter each).
- Testability: export pure functions and a `runWipe(deps)` taking injected `prisma`, `s3`, `bucket`, `argv`,
  `databaseUrl` and a `log` function; `main()` builds the real clients and runs only when
  `require.main === module`. Specs can reuse `src/test-utils/prisma.mock.ts` (`createPrismaMock`) read-only and a
  hand-written S3 mock (`send: jest.fn()` dispatching on the command class).
- Privacy: output = database name and host (parsed from `DATABASE_URL` with `new URL`, never user / password), bucket
  name, counts and byte totals only. Never print ids, emails, keys, names or any value. Exit codes: 0 success / dry run,
  1 refusal or failure.

## Files owned
| File | Change |
|---|---|
| `apps/server/src/scripts/wipe-database.ts` | create |
| `apps/server/src/scripts/wipe-database.spec.ts` | create |

## Steps
1. `parseArgs(argv)`: no args → dry run; `--execute --confirm <name>`; unknown arg, `--execute` without `--confirm`,
   `--confirm` without value → error.
2. `parseDatabaseTarget(databaseUrl)` → `{ name, host }`; refuse a URL without a database name.
3. Before any connection: if `--execute` and `confirm !== name` → refuse (exit 1).
4. `collectPlan(prisma, s3, bucket)`: counts of the 10 tables, user ids, `PdfFile.s3Key` values, listed keys under `pdf/`
   filtered by `isWipeableKey(key, userIds)` (exact shape `pdf/<date>/<userId>/<file>`), de-duplicated, with sizes.
5. Dry run → print the plan's counts. Execute → `DeleteObjectsCommand` in batches of 1000 (count `Errors`); any error →
   print the failure count, exit 1 without touching the DB; then the transaction; then print deleted counts and a fresh
   plan (all 0). A run on an empty database / no keys is a successful no-op.

## Tests to write
| Test file | Cases |
|---|---|
| `wipe-database.spec.ts` | args (default dry run, unknown arg, missing / wrong confirm refused **before** any Prisma or S3 call); target parsed without credentials; `isWipeableKey` accepts only `pdf/<date>/<known user>/<file>` (other user, other prefix, extra segments refused); dry run makes no delete call; execute deletes S3 then runs one `$transaction` with `deleteMany` in the exact order (`User` last); S3 per-key error → exit 1 and no DB delete; batches of 1000; second run on empty data → no delete call, exit 0; captured log contains no id, email or key from the fixtures |

## Out of scope
Running the script; docs (`docs/development.md` line added by WP-13); Redis.

## Verification
```bash
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
```
Never run the script itself (no database access from agents). Web e2e not affected.

## Acceptance criteria
- [ ] Dry run by default; `--execute` requires `--confirm` equal to the database name parsed from `DATABASE_URL`.
- [ ] Only S3 keys of the target database are deleted; S3 failures stop before the DB.
- [ ] One transaction, FK order, `User` last, re-runnable.
- [ ] Output limited to counts, database name / host, bucket.
- [ ] The three commands pass.

## Commit
`Add the one-off database wipe script [ciphertext-binding/WP-05]`

## Implementation notes (filled by the orchestrator)
- 35 unit tests with mocked Prisma / S3; the script was never run against a database or bucket.
- Stricter than the package: `PdfFile.s3Key` values also go through `isWipeableKey` (client-sent, could name an object
  of the other environment in a shared bucket); `--confirm` without `--execute` and a URL without host are refused;
  interactive transaction timeout 5 min. Errors print only name + code, never the message.
- If the transaction fails after the S3 deletion, re-running the script finishes the wipe.
