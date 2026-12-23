# Local development

## Prerequisites
- Node.js 20+ (server CI and hosting use 20; web CI uses 22, required by pdf.js `Promise.withResolvers` in the tests; 22 works locally).
- pnpm 10 (`packageManager` pins `pnpm@10.30.3` — use `corepack enable` to get it).
- Docker (for the local Redis) — or any Redis 7 reachable through `REDIS_URL`.
- A PostgreSQL database (local install, container, or a personal dev database). It is **not** in `docker-compose.yml`.
- Access to a Scaleway S3 bucket (the dev bucket is `dev-files-bucket`, region `nl-ams`) with CORS allowing
  `http://localhost:5173` (see [bucket.notes.md](bucket.notes.md)).
- Optional: a DeepL API key for automatic translation.

## First setup
```bash
pnpm install
pnpm --filter @repo/types build                 # shared types must be built before anything else
cp apps/server/.env.example apps/server/.env    # then fill it in
cp apps/web/.env.example apps/web/.env
pnpm dd                                         # starts redis-dev (docker compose up -d)
cd apps/server
pnpm exec prisma generate
pnpm exec prisma migrate deploy                 # ONLY against your local database: applies prisma/migrations
```

**Existing local database created with `db push`** (before Prisma Migrate): if it matches the schema, mark the
baseline as applied with `pnpm exec prisma migrate resolve --applied 0_init`; otherwise `pnpm exec prisma migrate reset`
(recreates the database from the migrations, **local data lost**).

**Changing the schema**: edit `prisma/schema.prisma`, then `pnpm run db:migrate --name <change>` (creates and applies
the migration, regenerates the client) and commit the migration folder. `pnpm run db:check "<shadow db url>"` (an
empty throwaway database) exits 2 if the schema and the migrations differ; CI runs it on every PR. Migrations reach
staging/production through the deploy workflow only. Rules: [apps/server/AGENTS.md](../apps/server/AGENTS.md#database-prisma).

## Run
```bash
pnpm --filter app-server run start:dev          # API  → http://localhost:3000
pnpm --filter web run dev                       # SPA  → http://localhost:5173
```
Root helpers: `pnpm dd` (start Redis), `pnpm run dev:deps:down` (stop), `pnpm run dev:redis:logs` (logs).

## Environment variables

### Server (`apps/server/.env`, loaded by `ConfigModule.forRoot()`)
| Variable | Required | Used by | Description |
|---|---|---|---|
| `DATABASE_URL` | ✅ | Prisma | PostgreSQL connection string |
| `REDIS_URL` | ✅ | `files/redis.provider.ts` | Redis URL; the server throws at start if missing |
| `JWT_SECRET` | ✅ | auth | Access token secret |
| `JWT_REFRESH_SECRET` | ✅ | auth | Refresh token secret |
| `CLIENT_URL` | ✅ | `common/utils/cors.ts` | Exact origin of the web app, allowed by CORS with credentials (local: `http://localhost:5173`) |
| `COOKIE_SECURE` | ❌ (local: ✅ `false`) | `auth/refresh-token.cookie.ts` | `Secure` attribute of the refresh token cookie, on unless `false`. Set `false` for local http; leave unset in production |
| `COOKIE_DOMAIN` | ❌ | `auth/refresh-token.cookie.ts` | `Domain` attribute of the refresh token cookie; unset = host-only (recommended) |
| `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | ✅ | `storage/presign.service.ts` | Scaleway Object Storage |
| `S3_ENDPOINT` | ❌ | `storage/presign.service.ts` | S3 endpoint URL; empty/unset → `https://s3.<S3_REGION>.scw.cloud` (Scaleway, used in prod) |
| `DEEPL_API_KEY`, `DEEPL_BASE_URL` | for `/translate` | `translate/deepL` | 500 on `/translate` if missing |
| `GOOGLE_TRANSLATE_API_KEY` | optional | `translate/google` | Languages unsupported by DeepL answer 400 on `/translate` |
| `PORT`, `HOST` | ❌ | `main.ts` | Defaults `3000`, `0.0.0.0` |
| `NODE_ENV` | ❌ | — | Present in env files, not read by the code |
| `REDISCLI_AUTH` | ❌ | redis-cli | Convenience for the CLI only |

### Web (`apps/web/.env`, Vite)
| Variable | Required | Description |
|---|---|---|
| `VITE_API_URL` | ✅ | API base URL without trailing slash (`call()` builds `${VITE_API_URL}/${route}`). Production: the API subdomain of the web app (e.g. `https://api.example.com`) |
| `VITE_S3_URL` | — | Production builds only: bucket URL allowed by the CSP `connect-src` (path-style, trailing slash, e.g. `https://s3.nl-ams.scw.cloud/files-bucket/`). Default `https://s3.nl-ams.scw.cloud`. Must match the server's `S3_ENDPOINT` / `S3_BUCKET` or uploads and downloads are blocked |

### Local auth (refresh token cookie)
The refresh token is an httpOnly cookie (`SameSite=Lax`, `Path=/auth`) and the access token lives in memory
(see [security-and-encryption.md](security-and-encryption.md#4-authentication-tokens)). Locally:
- `http://localhost:5173` ↔ `http://localhost:3000` are **same-site** (the port is ignored), so the cookie works.
  Use `localhost` on both sides: `127.0.0.1` vs `localhost` are different sites and refresh would fail.
- The API runs over http, so set `COOKIE_SECURE=false` in `apps/server/.env` (Safari drops `Secure` cookies on http).
- Check in DevTools → Application → Cookies (`http://localhost:3000`): `refresh_token`, HttpOnly, Path `/auth`.
  After a reload you should stay signed in (locked until the password is typed).

When adding a variable: update the `.env.example`, this table, and the hosting configuration
(alwaysdata site environment / Netlify environment) — see [deployment.md](deployment.md).

## Everyday commands
| Goal | Command |
|---|---|
| Rebuild shared types | `pnpm --filter @repo/types build` |
| Type-check web | `pnpm --filter web run tsc` |
| Type-check server | `cd apps/server && npx tsc --noEmit -p tsconfig.json` |
| Server unit tests | `pnpm --filter app-server run test` |
| Web unit tests | `pnpm --filter web run test` (coverage: `test:cov`) |
| Web e2e tests | `pnpm --filter web run test:e2e` (first time: `pnpm --filter web exec playwright install chromium`) |
| Build web | `pnpm --filter web run build` |
| Build server | `pnpm --filter app-server run build` |
| Prisma studio | `cd apps/server && pnpm exec prisma studio` |
| Prisma cheatsheet | [prisma.notes.md](prisma.notes.md) |

Server e2e: `pnpm --filter app-server run test:e2e` (boots the real auth + workspace modules with a mocked Prisma; no DB/Redis).
Lint: `pnpm --filter <app> run lint` (check only) must pass with zero errors: it gates CI. It covers specs, test
helpers and `apps/web/e2e`; generated folders (`dist-e2e/`, `playwright-report/`, `test-results/`) are ignored.
Test files have a few relaxed rules, each justified in the app's ESLint config (`apps/server/eslint.config.mjs`:
`no-unsafe-*`, `require-await`, `unbound-method` in specs / test doubles; `apps/web/eslint.config.js`: `require-await`
in tests, `rules-of-hooks` in Playwright fixtures, fast-refresh hints off for contexts and test helpers).

## Server unit tests
Jest + ts-jest, specs co-located with the code (`x.service.ts` → `x.service.spec.ts`). Run from `apps/server`:
`pnpm run test` (all), `npx jest src/modules/files` (one folder), `pnpm run test:watch`.
Coverage: `pnpm run test:cov` (v8 provider). e2e: `pnpm run test:e2e` (`test/`, Prisma mocked, no DB needed).

Conventions:
- No real DB, Redis, S3, DeepL or network. Helpers in `apps/server/src/test-utils/`:
  `createPrismaMock()` (typed Prisma mock; `$transaction` runs callbacks against the same mock),
  `RedisFake` (in-memory hashes + TTLs), `createHttpTestApp()` (boots one controller with the real JWT strategies and
  the global `ValidationPipe` from `main.ts`, services mocked, requests sent with supertest) and `signAccessToken()` / `signRefreshToken()`.
  HTTP tests of a body DTO use payload shapes copied from the web services, plus an unknown field → 400.
- Ownership checks are pinned on both paths: owned → works; other user's resource → `NotFoundException` / `ForbiddenException`
  **and** no write call. Assert Prisma `where` clauses only when they are the security property (`{ id, userId }`).
- The `src/*` alias is mapped in the jest config (`moduleNameMapper`); ts-jest runs with `isolatedModules`
  (no type-check during tests, `tsc --noEmit` does it).
- Known bugs are documented with `it.failing(...)` + the known-issue id; flip them to `it` when fixed.

## Web unit tests
Vitest + Testing Library + jsdom, configured in `apps/web/vite.config.ts` (`test` block). Tests are co-located
(`x.ts` → `x.test.ts`). Run from the root: `pnpm --filter web run test`, `test:watch`, `test:cov` (v8 coverage).
Helpers live in `apps/web/src/test/` (`setup.ts`, `renderWithProviders`, fixed crypto test vectors, fixtures).
Conventions (details in [apps/web/AGENTS.md](../apps/web/AGENTS.md)): no network (stub `fetch`), test user-visible
behaviour, crypto vectors pin the encryption contract (fix the code, never the vector), known bugs are recorded with
`it.todo` / `it.skip` + a short description.

## Web e2e tests
Playwright (`@playwright/test`, Chromium only), in `apps/web/e2e/`, configured by `apps/web/playwright.config.ts`.
They drive the real SPA in a browser **without backend, database, Redis, S3 or DeepL**:
- `webServer` builds the app with `VITE_API_URL=http://api.leonor.test` and `VITE_S3_URL=http://s3.leonor.test` (into `apps/web/dist-e2e/`, `dist/` is untouched)
  and serves it with `vite preview` on port 4179 (a build rather than the dev server: no dependency re-optimisation reload mid-test).
  The build carries the production Content Security Policy: any CSP violation logged by the page fails the test (`fixtures/test.ts`).
- `e2e/fixtures/fakeBackend.ts` answers every API call and the presigned S3 PUT/GET in memory through `context.route`,
  following [api.md](api.md): bearer access tokens, CSRF header on `/auth/*`, the refresh cookie (simulated by a session
  flag), chunk reassembly with checksum, vocabulary bulk upsert, `/translate` (deterministic `"<text> [<locale>]"`).
  Any other non-local request is aborted and fails the test. Faults can be injected (`backend.failNext(method, path)`)
  and requests held until released (`const release = backend.holdNext(method, path)`, to act while a save is in flight).
- The browser console and page errors of each test are collected (`browserLogs`, automatic fixture) and attached to the
  report of a failed test (`browser-console`), to diagnose flaky failures.
- The fake stores exactly what the browser sent, and `e2e/fixtures/crypto.ts` re-implements the encryption contract
  (v2 keys: Argon2id via `hash-wasm` → HKDF → `authKey` / KEK, `dek:v1:` wrapped keys, recovery key; `enc:v2:`
  envelopes and `iv ‖ ciphertext ‖ tag` PDFs bound to their location by AAD, `AAD.*` builders) with Node's web crypto:
  specs decrypt what was stored with the user's key for its row and check that no title / file name / note / term /
  password reached the API or S3 in clear and that no request carried a v1 envelope or an `{iv, payload}` JSON
  (`expectNothingInClear`), and that neither a password nor a recovery key was ever sent (`expectSentNowhere`,
  `e2e/support/encryption.ts`). It also seeds encrypted data (`seedPreparation`, v2 only). The fake enforces the API
  contract: client ids on every create (409 `id_conflict` on a taken id), only `""` / `enc:v2:` in encrypted columns,
  `invalid_actions`, the colour panel PATCH and bulk term rules. Accounts: `backend.seedAccount` (the default `user`
  fixture) creates a v2 account with the minimum accepted Argon2id parameters (`SEED_KDF_PARAMS`, 19 456 KiB, so
  parallel workers stay within timeouts; accounts created by the browser use the defaults) and returns its recovery key.
- Layout: `specs/` (auth, recovery, password change, workspace, preparation create / edit, save failures, i18n,
  dictionary, PDF viewer, ciphertext binding: values swapped or injected in the fake show the placeholder / the PDF
  error and are never laundered by a save), `pages/` (page objects),
  `fixtures/` (fake backend, crypto, generated PDF via pdf-lib, `test` with the `backend`, `user`, `signIn` and page fixtures),
  `support/` (drop helper, translations from `src/i18n`, encryption assertions). Labels come from `en.ts` / `fr.ts`.
- Commands (from the root): `pnpm --filter web run test:e2e`, `test:e2e:ui` (Playwright UI), `tsc:e2e` (type-check,
  `e2e/tsconfig.json`). Reports: `apps/web/playwright-report/` (HTML), traces / screenshots of failures in
  `apps/web/test-results/` (both git-ignored). `E2E_REUSE_SERVER=1` reuses an already running server on port 4179.
- CI: job `web-e2e` in `.github/workflows/ci.yml` (2 retries, report uploaded as an artifact on failure).

Conventions: each test starts from a fresh fake backend and browser context and seeds what it needs; query by role /
label / text, CSS only where the UI has no accessible name yet (icon buttons); no fixed waits (`expect` polls).
Dropping files uses a stand-in `DataTransfer` (the drop handler reads the File System Entries API, which Chromium only
fills for real OS drags) and text is selected with the Selection API (`PreparationPage.selectText`). Known bugs are
recorded with `test.fixme` / `test.fail` + their known-issue id.

## Staging smoke test
An opt-in Playwright suite that drives the **deployed staging app** (real API, database, S3 bucket and DeepL) with a
throwaway account, configured by `apps/web/playwright.smoke.config.ts` (specs in `apps/web/e2e/smoke/`, never picked
up by `test:e2e`). One serial run (`workers: 1`, `retries: 0`: a retry would create a second account, 180 s per step):
1. sign up → recovery key saved; 2. reload → unlock; 3. workspace (English + French, French native);
4. preparation from a dropped `Briefing/` folder with two generated PDFs → languages, highlight, note, vocabulary term
   translated by DeepL (non-empty, not compared verbatim) → save; 5. reload → unlock → everything restored;
6. dictionary + Excel export; 7. password change → sign out → old password refused, new one accepted, data readable;
8. recovery with the saved key → new key shown → data readable; 9. workspace deleted in the UI (API + S3 deletion).

After every step it checks that the page logged no Content Security Policy violation and that no request body
contained a password or a recovery key (`e2e/smoke/fixtures.ts`; failure messages never print them). The account is
`smoke-<GITHUB_RUN_ID or local-<timestamp>>-<random>@smoke.interpreter-app.eu` with generated passwords.

- Run locally (from the root, after `pnpm --filter web exec playwright install chromium`):
  `SMOKE_WEB_URL=https://stg.interpreter-app.eu SMOKE_API_URL=https://dev.interpreter-app.eu pnpm --filter web run test:smoke`
  (these are the defaults). `SMOKE_API_URL` must be the API the deployed web build talks to.
- `SMOKE_SKIP_TRANSLATION=true` (GitHub variable of the `staging` environment, set since 2026-12-23 because the DeepL
  account has no API access and the owner chose not to pay for one yet): the DeepL translation cell is not checked
  (steps 4 and 5, reported as a "skipped check" annotation); everything else still runs. Delete the variable once
  staging has a DeepL API key.
- **Never against production**: the config throws at load if either URL's host is `interpreter-app.eu`,
  `www.interpreter-app.eu` or `api.interpreter-app.eu`.
- CI: `.github/workflows/smoke-staging.yml` (manual `workflow_dispatch` with optional `sha` / `skip_wait`, or
  `workflow_call` with `sha`), environment `staging`. It waits (≤ 15 min) until `GET <API_URL>/health` and the
  `<meta name="leonor-build">` of `<WEB_URL>` both report the expected commit, runs the suite, uploads the report on
  failure, then **always** opens the DB tunnel and runs `apps/web/e2e/smoke/cleanup.sql`.
- Cleanup: `cleanup.sql` (one transaction) refuses any database other than `leonor-app-api_dev`, deletes the
  vocabulary terms reachable only from smoke workspaces, then every user matching `smoke-%@smoke.interpreter-app.eu`
  (the rest cascades). An account created by a local run stays until the next workflow run.
- Leftovers: the S3 objects of a run that failed before step 9 stay in `dev-files-bucket` (no sweep yet, plan
  ops-automation §10). Failure traces and screenshots may show the typed passwords and the recovery key of the
  throwaway account, which the cleanup of the same run deletes.

## Manual test checklist (PDF editor and flows not covered by unit tests)
The e2e suite covers the happy paths below (except brush drawing, redo, colour panels, folder drops, file renaming
and the ZIP export); still check in the browser after changes touching the main flows:
1. Sign up (`/:locale/auth?mode=signup`) → recovery key modal (copy, download, can't continue before ticking
   "I have saved my recovery key") / sign in / sign out; reload the page → unlock modal → unlock with password.
   DevTools network: no request body contains the password (only `authKey`), and every create request carries an `id`.
2. Settings: change the password (wrong current password → error, session kept), sign out, the old password fails, the
   new one works and the data is readable; generate a new recovery key (asks the current password) → shown once.
3. Forgotten password (sign in modal → "Forgot your password?"): email + recovery key + new password → signed in, data
   readable, a new recovery key is shown; the used recovery key is refused afterwards.
4. Create a workspace (languages + native language) and a color panel.
5. Create a preparation: drop a folder of PDFs, set file languages, annotate (highlight, underline, brush, note),
   create vocabulary terms (with translation), undo/redo, save.
6. Reload, unlock, reopen the preparation: files, annotations and vocabulary are restored.
7. Edit the preparation (rename, add a file, change annotations), save, reload again.
8. Dictionary view lists the workspace vocabulary; exports (Excel, ZIP of PDFs) work.

## One-off wipe script
`apps/server/src/scripts/wipe-database.ts` empties **every** table of a database (every `User` row included) and
deletes the S3 objects of its users (`PdfFile.s3Key` values and keys shaped `pdf/<date>/<userId>/<file>` whose user is
a row of that database; other keys of the shared `dev-files-bucket` are never touched). Written for the
ciphertext-binding release (per environment: deploy, which applies the migration → wipe → the owner signs up again).
**Run by the owner only, with explicit approval at that moment — never by an agent.** From the repo root, with the
target's `DATABASE_URL`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (and `S3_ENDPOINT` if any)
exported in the shell, never written in a file:
```bash
pnpm --filter app-server exec ts-node --transpile-only src/scripts/wipe-database.ts                                  # dry run (default): counts only
pnpm --filter app-server exec ts-node --transpile-only src/scripts/wipe-database.ts --execute --confirm <db name>     # wipe
```
For a deployed environment, [apps/server/scripts/wipe-environment.sh](../apps/server/scripts/wipe-environment.sh)
does the same without exporting anything by hand: `bash apps/server/scripts/wipe-environment.sh staging|production`
asks for the alwaysdata API token, reads `DATABASE_URL` and `S3_*` from the site environment (never printed), runs the
dry run, then wipes only if the database name is typed.

`--confirm` must equal the database name parsed from `DATABASE_URL` (checked before any connection). S3 objects are
deleted first; if one deletion fails the database is left untouched and a re-run finishes the job. Output: database
name / host, bucket, counts and sizes only (never ids, emails, keys or values). Re-running on an empty database does
nothing.
