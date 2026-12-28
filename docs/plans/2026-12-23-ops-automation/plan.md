---
title: Ops automation (Prisma Migrate, automatic restart + health check, Netlify config as code, staging smoke test)
slug: ops-automation
status: monitoring         # draft | approved | in-progress | monitoring | archived | abandoned
created: 2026-12-23
approved: 2026-12-23     # <YYYY-MM-DD>, set when the owner approves
implemented: 2026-12-23        # <YYYY-MM-DD>, set when every work package is committed
archived:                # <YYYY-MM-DD>
branch: feat/ops-automation
owner_approvals_needed: [ci, hosting, schema-process, api-contract, agents-rules, infra-secrets]
---

# Ops automation (Prisma Migrate, automatic restart + health check, Netlify config as code, staging smoke test)

## 1. Context and problem
Owner's goal (2026-12-23): **"limit manual actions as much as possible and go through scripts"**. The key-management
deployment of 2026-12-23 ([key-management plan](../archives/2026-12-22-key-management/plan.md) §13, entry of 2026-12-23)
needed four manual interventions:

1. **Schema by hand.** There are no migrations: the `User` columns were applied in phpPgAdmin on `leonor-app-api_dev`
   and `leonor-app-api_prd` (`postgresql-leonor-app-api.alwaysdata.net`). `AGENTS.md` rule 5 and
   [deployment.md](../../deployment.md#database-schema) forbid agents to touch remote databases, so every schema change
   is an owner task, error-prone (typo in a type or default = drift nobody detects) and not reproducible.
2. **No restart.** [deploy-server.yml](../../../.github/workflows/deploy-server.yml) rsyncs the bundle to alwaysdata
   but never restarts the site: staging kept serving the old code until a manual restart in the alwaysdata admin
   (sites `api.interpreter-app.eu` prod, `dev.interpreter-app.eu` staging). Nothing tells the workflow that the new
   version is not served: the job is green either way.
3. **Netlify variables by hand.** `VITE_API_URL` / `VITE_S3_URL` are typed in the Netlify UI of two projects
   (`stg-interpreter-app` → `stg.interpreter-app.eu` from branch `staging`; `interpretor-app` → `interpreter-app.eu`
   from `main`). They are public values (baked into the JS bundle), so nothing requires them to live outside the repo.
4. **Manual staging checklist.** §9 of each plan is run by hand in a browser; the PDF upload (folder drop) was declared
   "cannot be simulated" by the agent, so S3 / annotations were not checked on staging.

## 2. Goals and non-goals
- Goals:
  - G1 (migrations): the schema is versioned in `apps/server/prisma/migrations/`; a baseline `0_init` matches the
    current production schema exactly; staging and production DBs are marked baselined **by the workflow** (drift
    checked first); afterwards every push to `staging` / `main` runs `prisma migrate deploy` before the new code is
    served. Agents write migrations, never run them against a remote DB; the workflow does.
  - G2 (CI sync): CI fails if `schema.prisma` and `migrations/` disagree, and applies all migrations to an empty
    Postgres (a broken SQL file fails the PR, not the deploy).
  - G3 (restart + verification): the deploy workflow restarts the alwaysdata site through the alwaysdata REST API and
    fails unless `GET <api>/health` returns the deployed commit SHA within 3 minutes.
  - G4 (Netlify): `VITE_API_URL` / `VITE_S3_URL` of both projects come from `netlify.toml` branch contexts; the built
    `index.html` carries the commit SHA (`<meta name="leonor-build">`) so a script can tell which commit is live.
  - G5 (smoke test): an opt-in Playwright suite runs against real staging (throwaway account per run), covering the
    key-management §9 flows and the "Manual test checklist" incl. folder drop of PDFs, annotation, vocabulary with real
    DeepL, save / reload / unlock, dictionary + Excel export, password change, recovery, then deletes its data.
    Triggered after every staging deploy and by `workflow_dispatch`.
  - G6 (manual steps): the only manual actions left are one-time secret / variable creation (§10 checklist).
- Non-goals:
  - Automatic rollback of a failed deploy (rsync `--delete` replaces the bundle; rollback = revert + push, §11).
    Possible follow-up: keep `server.prev` on the server.
  - An account-deletion feature for users (GDPR erasure): product feature with auth implications, **separate plan
    later** (Q5, approved 2026-12-23; see §10 follow-ups). The smoke cleanup uses a staging-only SQL script meanwhile.
  - Production smoke test with writes (production only gets the `/health` check).
  - Migrating Redis / S3 CORS / DNS configuration to code (rarely changed, alwaysdata/Scaleway UI only).
  - Netlify deploy previews (`deploy-preview` context): not configured today, left as is.
  - Changing the alwaysdata site, Node version or start command.

## 3. Current state (investigation)
- **Schema**: `apps/server/prisma/schema.prisma` (Prisma 6.19, `prisma` CLI is a **devDependency** of `app-server`,
  `@prisma/client` a dependency). No `migrations/` folder. Docs say `db push` by the owner only
  (`docs/deployment.md` "Database schema", `docs/development.md` "First setup", `apps/server/AGENTS.md` "Database",
  `docs/database.architecture.md` line 4, `docs/prisma.notes.md`, `docs/contributing.md` approvals list).
- **Deploy** (`.github/workflows/deploy-server.yml`): on push `main`/`staging` + `workflow_dispatch`; Node 20 →
  `pnpm install` (devDeps included, so the Prisma CLI exists on the runner) → build types → `prisma generate` →
  `nest build` → `pnpm deploy --prod --legacy` into `.deploy_bundle/server` (**no Prisma CLI in the bundle**) → copy
  `dist/`, `prisma/`, `.prisma/client` → choose path from branch (`ALWAYSDATA_PATH_PRD|DEV` secrets) → SSH key from
  `ALWAYSDATA_SSH_KEY` → `rsync -az --delete` (`Burnett01/rsync-deployments@v8`). No GitHub environment, no
  concurrency group, no restart, no check.
- **Server env on alwaysdata** is set in the site configuration (Web → Sites → ⚙ → Environnement); it is **not**
  exported to SSH sessions, so "run migrations over SSH where the env exists" would still need a second copy of
  `DATABASE_URL` on the server.
- **alwaysdata** (docs checked 2026-12-23): REST API `https://api.alwaysdata.com/v1/`, HTTP Basic, user
  `"<TOKEN> account=<account>:"` (empty password, trailing colon), restart a site with
  `POST /v1/site/<id>/restart/` ([examples](https://help.alwaysdata.com/en/api/examples),
  [restart](https://help.alwaysdata.com/en/sites/restart-a-site)); header `alwaysdata-synchronous: yes` makes the call
  synchronous; rate limit 50 req/min authenticated. Tokens are created in Profile (2FA required) and carry **all the
  permissions of the profile** (no per-token scope). The Apache-wide restart caveat applies to Apache sites only, not
  to this Node.js site. PostgreSQL: public host `postgresql-<account>.alwaysdata.net:5432` (pgBouncer on 5433);
  the docs show connections from SSH sessions and do not document IP filtering for Public Cloud — remote reachability
  from GitHub runners is **not confirmed** (Q1).
- **Server routes**: no unauthenticated health/version route (`apps/server/src/main.ts` sets CORS, timeout
  interceptor, global `ValidationPipe`; no global prefix). No account-deletion route (`auth.controller.ts` has
  refresh, prelogin, signup, signin, logout, unlock, upgrade, password, recovery-key, recovery/*, verify).
  `WorkspaceService.remove` deletes the workspace in a transaction, orphan vocabulary terms (A12), then S3 objects
  (best effort). S3 keys: `pdf/<date>/<tenantId>/<uuid>.pdf`.
- **Netlify**: `netlify.toml` has `[build]` + headers only; UI env vars override nothing that the file sets, and a
  `[context.<branch>]` block is the most specific context, even when that branch is the project's production branch
  ([Netlify file-based configuration](https://docs.netlify.com/configure-builds/file-based-configuration/)).
  `apps/web/vite.config.ts` reads `VITE_*` with `loadEnv` (includes `process.env`) and already injects a CSP
  `<meta>` with `transformIndexHtml`. Netlify exposes `COMMIT_REF` during the build.
- **e2e**: `apps/web/playwright.config.ts` (testDir `e2e/specs`, `vite preview` with fake origins); fixtures
  `e2e/fixtures/test.ts` install `FakeBackend` **automatically** and fail on any real network request → the smoke suite
  needs its own fixtures. `e2e/support/dropFiles.ts` already dispatches a synthetic `drop` whose `DataTransfer`
  implements `webkitGetAsEntry()` / directory readers (used by `preparation.spec.ts`): it works against the real app
  and real S3, so **no change to `FolderDropzone` is needed**. `e2e/fixtures/pdf.ts` (`makePdf`, pdf-lib, already a web
  dependency) generates PDFs. Page objects in `e2e/pages/` (AuthPage, AppShell, WorkspacesPage, PreparationPage,
  DictionaryPage, SettingsPage, RecoveryPage) are reusable; `WorkspacesPage` has no delete helper. `e2e/tsconfig.json`
  includes `./**/*.ts` and `../playwright.config.ts`; `eslint .` covers `e2e/`.
- **CI** (`.github/workflows/ci.yml`): server job (tsc, lint, unit tests, build), web job, web-e2e job. No database.
- **Doc inaccuracy found**: `docs/deployment.md` says the site command is `node dist/main.js`, but `nest build` emits
  `dist/src/main.js` (the Dockerfile uses that path) and the production site serves the new code after a restart, so the
  doc is wrong (Q8, confirmed 2026-12-23). WP-04 (owner of the server sections of `deployment.md`) fixes the doc;
  WP-baseline fixes `start:prod` (`node dist/main` → `node dist/src/main`) in `apps/server/package.json`. Nothing
  (health check, `build-info.json` lookup) may assume either path.
- **Parallel plan**: [ciphertext-binding](../2026-12-22-ciphertext-binding/plan.md) (draft) needs schema changes
  (`PdfFile` version columns, ids). See §4.1 "Coordination".

## 4. Proposed design

```mermaid
flowchart LR
  push["push staging / main"] --> build["build + bundle"]
  build --> tunnel["SSH tunnel runner → alwaysdata PG"]
  tunnel --> migrate["db-migrate.sh: auto-baseline (once) + prisma migrate deploy"]
  migrate --> rsync["rsync bundle (+ build-info.json)"]
  rsync --> restart["POST api.alwaysdata.com/v1/site/ID/restart/"]
  restart --> health["poll GET /health until version = SHA"]
  health -->|staging only| smoke["smoke-staging.yml: wait web meta = SHA → Playwright → SQL cleanup"]
```

### 4.1 Prisma Migrate (WP-baseline)
- **Baseline**: generated from the schema on `main` (= what is deployed) with
  `pnpm exec prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > prisma/migrations/0_init/migration.sql`,
  plus `prisma/migrations/migration_lock.toml` (`provider = "postgresql"`). Committed as is (no hand edits).
- **`apps/server/scripts/db-migrate.sh`** (bash, run by the workflow, never by agents against a remote DB). Inputs:
  `DATABASE_URL` (target), `SHADOW_DATABASE_URL` (empty throwaway Postgres). Steps:
  1. If the target has no `_prisma_migrations` table but has tables (probe:
     `psql -tAc "select to_regclass('public._prisma_migrations')"`; the PostgreSQL client is preinstalled on GitHub
     Ubuntu runners) — an empty DB skips to step 2, where `migrate deploy` applies `0_init`:
     a. **drift check**: copy only `0_init` into a temp migrations dir, run
        `prisma migrate diff --from-url "$DATABASE_URL" --to-migrations <tmp> --shadow-database-url "$SHADOW_DATABASE_URL" --exit-code`;
        exit 2 (differences) → print the diff script and **abort** (nothing written; the owner decides);
     b. `prisma migrate resolve --applied 0_init` (creates `_prisma_migrations`, records 0_init).
  2. `prisma migrate deploy` (applies pending migrations; advisory lock; a failed migration stops the job before rsync).
  0. **Preflight** (added at approval, see decision log): `select current_user` and the number of `public` tables whose
     owner is not `current_user`; if > 0, abort with a clear message (Postgres only lets the table **owner** run
     `ALTER TABLE`, so a dedicated deploy user that does not own the tables would fail on the first real migration).
  Idempotent: on the next runs step 1 is skipped. This removes the "run once per DB by hand" step entirely.
  `psql` is invoked as `${PSQL:-psql}` so a local dry run can use the client inside a Postgres container
  (`PSQL="docker exec -i <container> psql"`), no local install needed on Windows.
- **Local dev**: `prisma migrate dev --name <change>` against the local DB (creates the migration + applies it +
  regenerates the client). Existing local DBs created with `db push`: `pnpm exec prisma migrate resolve --applied 0_init`
  if in sync, else `prisma migrate reset` (local data lost). `db push` remains allowed **locally only** for quick
  experiments, never committed as a substitute for a migration.
- **package.json scripts** (`apps/server`): `db:migrate` = `prisma migrate dev`, `db:deploy` = `prisma migrate deploy`,
  `db:check` = `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --exit-code --shadow-database-url`
  (the shadow URL is passed as the last argument: `pnpm --filter app-server run db:check "<shadow url>"`; a `$VAR`
  inside a package script does not expand under Windows `cmd`).
- **CI** (`ci.yml`, server job): a `postgres:17` service container (alwaysdata runs PostgreSQL 17.12, Q6) (two DBs: `ci` and `ci_shadow`), then
  `prisma migrate deploy` on `ci` (every SQL file runs on an empty DB) and the `db:check` diff (exit 2 = schema and
  migrations out of sync → job fails with a hint "run `pnpm --filter app-server run db:migrate`").
- **Migration rules** (AGENTS.md, server AGENTS.md, deployment.md): migrations run **before** the new code starts, while
  the old code still serves → every migration must be compatible with the previous code (expand / contract: add nullable
  or defaulted columns, backfill, tighten in a later release; never rename/drop in the same release as the code change).
  Migration files are never edited once merged to `staging`. Destructive SQL (DROP, type change, NOT NULL on existing
  column) needs the owner's explicit approval in the plan. **Dropping a column takes two releases** with Prisma: the old
  client still `SELECT`s every scalar field of its schema, so it breaks between `migrate deploy` and the restart if the
  column is gone. Release N marks the field `@ignore` (excluded from the client, no SQL; the column must be nullable or
  defaulted), release N+1 removes the field and ships the `DROP` migration.
- **Script conventions**: `apps/server/scripts/` holds shell scripts run by workflows (not compiled, not shipped in
  `dist/`); one-off TypeScript data scripts (e.g. ciphertext-binding's `apps/server/src/scripts/wipe-except-owner.ts`)
  stay under `apps/server/src/scripts/`, are run by the owner only, and are never a substitute for a migration.
  Migrations carry schema changes; data deletion inside a migration only as part of an approved destructive migration.
  Migration folders: `0_init`, then `<YYYYMMDDHHMMSS>_<snake_name>` created by `prisma migrate dev [--create-only]`
  (sorted after `0_init`).
- **Reusable SSH tunnel** `.github/actions/alwaysdata-db-tunnel/action.yml` (composite): writes the SSH key, adds the
  host key, opens `ssh -f -N -o ExitOnForwardFailure=yes -L 15432:<DB_HOST>:5432 <user>@<ssh host>`, waits until
  `pg_isready -h localhost -p 15432` succeeds (≤ 30 s); on failure it prints `::error::` naming the cause (forwarding
  refused / DB unreachable) and the documented fallbacks (Q1), and fails the job before anything is written.
  Used by the deploy (migrations) and the smoke cleanup.
- **Coordination with ciphertext-binding**: this package is **`ops-automation/WP-baseline`**. If it ships first,
  ciphertext-binding's schema changes are delivered as migrations created after it
  (`prisma migrate dev --create-only --name ciphertext_binding_<step>` on a branch that contains WP-baseline), applied by
  the workflow, expand/contract-compatible. If ciphertext-binding's schema reaches the DBs first (applied by hand as
  today), `0_init` must be generated from the schema **actually deployed at baseline time**: the drift check of
  `db-migrate.sh` refuses to baseline otherwise. Either order works; never both a manual change and a migration for the
  same column. Known follow-up from ciphertext-binding (branch `feat/ciphertext-binding`): a migration
  `<timestamp>_drop_legacy_auth_columns` created after `0_init`. It is destructive: it needs the owner's approval in that
  plan and the two-release `@ignore` rule above (or an explicit owner decision to accept the short window during which
  the old code fails between migrate and restart).

### 4.2 Health endpoint (WP-02)
- `GET /health` (no guard, no CSRF, no DB access) → `200 { "status": "ok", "version": "<git sha>" }`.
- Version source: `build-info.json` (`{ "sha": "<GITHUB_SHA>", "builtAt": "<ISO date>" }`) written by the deploy
  workflow at the bundle root; read **once at module init** from `process.cwd()` (the site's working directory is the
  bundle root; **not** `__dirname`, whose depth depends on `dist/` vs `dist/src/`, Q8); missing or invalid file →
  `"unknown"` (local dev, Docker). Never echoes env vars, hostnames or anything
  user-related.
- Files: `apps/server/src/modules/health/{health.module.ts,health.controller.ts,health.service.ts,index.ts}` + spec;
  registered in `apps/server/src/modules/index.ts` and `app.module.ts`. Documented in `docs/api.md`.
- Why no DB ping: an unauthenticated route that queries the DB is a cheap amplification target (no rate limiting yet,
  backlog item 3), and the deploy already validates the DB through `migrate deploy`.

### 4.3 Deploy workflow (WP-04)
`deploy-server.yml` changes (structure kept, steps added):
- `concurrency: { group: deploy-${{ github.ref_name }}, cancel-in-progress: false }` (never two migrations at once).
- `environment: ${{ github.ref_name == 'main' && 'production' || 'staging' }}` on the job: per-environment secrets /
  variables, and an optional required-reviewer gate on `production` (Q3). `workflow_dispatch` on another branch keeps
  failing at "Select deployment target".
- `services: postgres:17` (shadow DB for the drift check).
- New steps, in order, after "Create deployable server package":
  1. write `.deploy_bundle/server/build-info.json` from `GITHUB_SHA`;
  2. `uses: ./.github/actions/alwaysdata-db-tunnel` → `bash apps/server/scripts/db-migrate.sh` with
     `DATABASE_URL: ${{ secrets.MIGRATE_DATABASE_URL }}` (points at `localhost:15432`) and the service shadow URL;
  3. existing rsync;
  4. restart: `curl -fsS -X POST --user "${ALWAYSDATA_API_TOKEN} account=leonor-app-api:" -H "alwaysdata-synchronous: yes" "https://api.alwaysdata.com/v1/site/${{ vars.ALWAYSDATA_SITE_ID }}/restart/"`
     (token through `env:`, never echoed);
  5. health check: poll `${{ vars.API_URL }}/health` every 5 s for 180 s; success when `.version == GITHUB_SHA`
     (`jq` preinstalled); failure prints the last response and fails the job.
- Docs: `docs/deployment.md` (server deployment, database schema, one-time checklist, infra checklist),
  `docs/known-issues.md` (no automatic rollback; migrations must be backward compatible).

### 4.4 Netlify (WP-03)
- `netlify.toml`:
  ```toml
  [context.main.environment]
    VITE_API_URL = "https://api.interpreter-app.eu"
    VITE_S3_URL = "https://s3.nl-ams.scw.cloud/files-bucket/"
  [context.staging.environment]
    VITE_API_URL = "https://dev.interpreter-app.eu"
    VITE_S3_URL = "https://s3.nl-ams.scw.cloud/dev-files-bucket/"
  ```
  Branch contexts select the values per project (each project builds one branch). Values to be confirmed against the
  current UI values (Q4: confirmed 2026-12-23 by the orchestrator; bucket names come from the docs and are verified on
  staging by the smoke test's PDF upload). After a verified deploy, the owner deletes the UI variables (the file wins anyway; removing
  them avoids a misleading second source).
- `apps/web/vite.config.ts`: a second build-only plugin injecting `<meta name="leonor-build" content="${process.env.COMMIT_REF ?? "local"}">`
  (Netlify sets `COMMIT_REF`). Public information, same as `/health`. Lets the smoke workflow wait until the web
  deploy of the same commit is live **without a Netlify token**.
- Stays manual (documented): Git ↔ project / branch mapping, custom domains + certificates, build minutes, and any
  future secret (none today). A Netlify API token is not needed.

### 4.5 Staging smoke test (WP-05)
- `apps/web/playwright.smoke.config.ts`: `testDir: "./e2e/smoke"`, no `webServer`, `baseURL = SMOKE_WEB_URL`
  (default `https://stg.interpreter-app.eu`), **refuses to start** if the host is `interpreter-app.eu` /
  `api.interpreter-app.eu` (production), `workers: 1`, `retries: 0` (a retry would create a second account), timeout
  180 s per test, trace + video on failure. Script `test:smoke` in `apps/web/package.json`. Added to
  `e2e/tsconfig.json` `include`. The normal `test:e2e` (testDir `e2e/specs`) is unchanged.
- `apps/web/e2e/smoke/fixtures.ts`: page objects + console/CSP collector like `e2e/fixtures/test.ts`, **without**
  `FakeBackend`; a `requestBodies` recorder used to assert that no request body contains the password or the recovery key.
- `apps/web/e2e/smoke/staging.smoke.spec.ts` (`test.describe.serial`, one account per run,
  email `smoke-<GITHUB_RUN_ID|local-timestamp>-<random>@smoke.interpreter-app.eu`, generated strong password):
  1. sign up → recovery key modal → save key; 2. reload → locked → unlock; 3. create workspace (en/fr, native fr);
  4. new preparation: `dropFiles` a folder `Briefing/` with two `makePdf` PDFs → assign languages → highlight + note +
  vocabulary term → translation from real DeepL appears (non-empty, not asserted verbatim) → save, no save error;
  5. reload → unlock → files, annotation pixels, note, term restored; 6. dictionary lists the term, Excel export fires a
  download; 7. settings: change password → sign out → old refused, new accepted, data readable; 8. recovery with the
  saved key → new key shown → data readable; 9. delete the workspace in the UI (exercises `WorkspaceService.remove`,
  deletes S3 objects). Each step asserts no CSP violation and no password / recovery key in request bodies.
  A step helper `deleteWorkspace` is added to `e2e/pages/WorkspacesPage.ts`.
- `apps/web/e2e/smoke/cleanup.sql`: in one transaction, guarded by `current_database() = 'leonor-app-api_dev'`
  (raises otherwise): delete `VocabularyTerm` rows linked only to workspaces of smoke users, then
  `DELETE FROM "User" WHERE email LIKE 'smoke-%@smoke.interpreter-app.eu'` (cascades). Catches leftovers of failed runs.
  S3 objects of a run that failed before step 9 stay in `dev-files-bucket` (documented; follow-up §10).
- `.github/workflows/smoke-staging.yml`: `on: workflow_dispatch` + `workflow_call` (input `sha`); `environment: staging`;
  Node 22, install, build types, `playwright install --with-deps chromium`; wait (≤ 15 min) until
  `${API_URL}/health` version and the `leonor-build` meta of `${WEB_URL}` both equal the expected SHA (dispatch:
  current `staging` head; input `skip_wait` to bypass); run `pnpm --filter web run test:smoke`; `if: always()` →
  tunnel action → `psql "$MIGRATE_DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/web/e2e/smoke/cleanup.sql`; upload the
  Playwright report on failure.
- Wiring (WP-06): `deploy-server.yml` job `smoke: needs: deploy, if: github.ref_name == 'staging', uses: ./.github/workflows/smoke-staging.yml, with: { sha: ${{ github.sha }} }, secrets: inherit`.
  `workflow_call` (not `workflow_run`) so it works from the `staging` branch before the file reaches `main`.

### 4.6 Per-layer summary
- Shared types: N/A — no contract shared with the web app (`/health` is for scripts).
- Database: no model change. New table `_prisma_migrations` created on both remote DBs by the workflow (Prisma-owned).
- API: `GET /health` (unauthenticated, constant response shape).
- Encryption: N/A — nothing encrypted is read or written by the new code; the smoke test only drives the real app.
- i18n: N/A — no user-facing string.
- Docs: `AGENTS.md`, `apps/server/AGENTS.md`, `docs/deployment.md`, `docs/development.md`, `docs/contributing.md`,
  `docs/database.architecture.md`, `docs/prisma.notes.md`, `docs/api.md`, `docs/known-issues.md`.

## 5. Decisions and alternatives
| # | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| D1 | Run `migrate deploy` **from the runner** through an **SSH tunnel** via the existing SSH host, `DATABASE_URL` as a GitHub **environment** secret | (a) direct connection runner → `postgresql-…:5432`; (b) run on the server over SSH | Works whether or not 5432 is reachable from the internet (unconfirmed, Q1) and keeps the DB port closable; the Prisma CLI is already on the runner (devDeps), whereas (b) needs `prisma` moved to `dependencies` (bundle +~40 MB, dependency change) **and** a copy of `DATABASE_URL` on the server anyway (site env is not exported to SSH). (a) kept as fallback if tunnelling is refused. |
| D2 | **Auto-baseline** inside `db-migrate.sh` with a drift check against `0_init` | One-time manual `migrate resolve` by the owner; a separate one-shot workflow | No manual step, no workflow that must exist on `main` first; the drift check makes it safe (aborts on any difference). |
| D3 | Shadow DB = Postgres service container in the job | `--from-schema-datamodel` comparison without shadow; shadow on alwaysdata | `--to-migrations` needs a shadow; a service container is free, disposable and never touches remote data. |
| D4 | Migrate **before** rsync/restart + expand/contract rule | Migrate after restart; maintenance window | A failed migration leaves the old code running untouched; new code never starts on an old schema. |
| D5 | Restart via alwaysdata REST API (`POST /v1/site/<id>/restart/`) | Touch a file / kill the process over SSH; rely on alwaysdata auto-reload | Documented, synchronous with `alwaysdata-synchronous`; no auto-reload exists for Node sites (observed 2026-12-23). |
| D6 | `/health` returns the SHA from `build-info.json`, no DB | Version in an env var; DB ping; reuse `/auth/verify` | Site env vars are set in the admin (not per deploy); a file in the bundle changes with every deploy. No DB = no unauthenticated DB load. |
| D7 | Netlify values in `netlify.toml` `[context.<branch>]` | Keep UI; Vite `--mode` env files; Netlify API token | Public values; branch context is the most specific and works for two projects sharing one repo; no token, no new file format. |
| D8 | Web build marker `<meta name="leonor-build">` | Netlify API deploy status (token); `version.json` asset | No secret; reuses the existing `transformIndexHtml` pattern; one HTTP GET to check. |
| D9 | Smoke suite reuses `dropFiles` (synthetic `webkitGetAsEntry` drop) | Add an `<input webkitdirectory>` fallback to `FolderDropzone` | Already proven in `preparation.spec.ts`, no app change, no UI change to review. |
| D10 | Cleanup by staging-only SQL guarded by DB name + email domain; data deleted through the UI first | New `DELETE /auth/account` endpoint | Account deletion is a product/auth feature (GDPR, re-authentication, S3 sweep) deserving its own plan (Q5); the UI deletion covers S3 in the happy path. |
| D11 | Smoke after staging deploy via `workflow_call` | `workflow_run` trigger | `workflow_run` only fires for workflow files on the default branch; `workflow_call` works from `staging` immediately. |
| D12 | Keep `ALWAYSDATA_PATH_PRD|DEV` secrets; add per-environment `vars` | Rewrite the target selection with environment vars | Minimal diff on a production workflow. |

## 6. Assumptions, risks and open questions
- Assumptions:
  - A1: both remote DBs currently match `schema.prisma` on `main` (key-management columns applied 2026-12-23). The drift
    check verifies it; if not, the first deploy fails before any change and the owner reconciles.
  - A2: the alwaysdata SSH account allows TCP forwarding (`-L`) to the PostgreSQL host — **unknown** (Q1); tested by the
    owner's one-time check (§10 step 0) and by the first deploy run, which fails clearly before any write if refused.
  - A3: alwaysdata PostgreSQL is 17 (17.12, seen in phpPgAdmin); CI and the deploy shadow use `postgres:17` (Q6).
  - A7: the dedicated deploy user of each DB (Q2) can own the existing tables (ownership transfer from
    `leonor-app-api`) or be granted that role. Not verified: alwaysdata users are not superusers. Fallback: the
    existing owner `leonor-app-api` in `MIGRATE_DATABASE_URL` (isolation then relies on environment secrets + the
    production reviewer gate). The preflight of `db-migrate.sh` detects a non-owner user.
  - A4: the site's working directory is the bundle root (`…/server`), so `process.cwd()` finds `build-info.json`.
  - A5: `dev.interpreter-app.eu` is the staging API, `api.interpreter-app.eu` production; buckets `dev-files-bucket` /
    `files-bucket` (`docs/deployment.md`).
  - A6: creating one throwaway account per staging deploy and a few DeepL calls is acceptable (no e-mail is sent: the
    app has no e-mail feature).
- Risks and mitigation:
  - R1 Migration breaks production: CI applies every migration to an empty DB; staging runs it first; expand/contract
    rule; `migrate deploy` stops on first failure before rsync. Recovery of a half-applied migration:
    `prisma migrate resolve --rolled-back <name>` by the owner (documented).
  - R2 Leaked GitHub secret = DB write access: environment secrets (only jobs bound to the environment), dedicated DB
    user per DB (Q2 = yes, see A7), production reviewer gate (Q3 = yes), never echoed (`::add-mask::` not needed for secrets).
  - R3 alwaysdata API token has full profile rights: dedicated token named `github-deploy`, revocable, on a dedicated
    alwaysdata profile limited to account `leonor-app-api` (Q7 = yes).
  - R4 Health check false negative (slow boot): 180 s window; failure message includes the last response. A false
    negative fails the job but the new code is live — re-run only the check, don't redeploy blindly.
  - R5 Smoke flakiness on real network (Argon2 64 MiB, DeepL latency): generous timeouts, serial, report + trace
    uploaded. A failing smoke run doesn't roll anything back; it blocks promotion to `main` by convention.
  - R6 Cleanup SQL deleting real users: double guard (DB name + `smoke-%@smoke.interpreter-app.eu`), staging environment
    only, in a transaction.
  - R7 Drift between `netlify.toml` and reality (custom domain change): documented in deployment.md "infra checklist".
  - R8 `cancel-in-progress: false` queues deploys: intended.
- Open questions for the owner — all answered 2026-12-23 (decision log):
  - Q1 SSH port forwarding allowed on alwaysdata (A2)? **Unknown.** The tunnel action fails clearly if forwarding is
    refused; §10 step 0 lets the owner test it before the first deploy. Fallbacks kept: direct connection with
    `sslmode=require` if 5432 is public; last resort D1(b).
  - Q2 Dedicated PostgreSQL user per DB for the workflow? **Yes** (owner one-time step; secrets use those users; see A7).
  - Q3 Required reviewer on the `production` environment? **Yes.**
  - Q4 Netlify values: **confirmed** — staging API `https://dev.interpreter-app.eu`, prod API
    `https://api.interpreter-app.eu`; `VITE_S3_URL` staging `https://s3.nl-ams.scw.cloud/dev-files-bucket/`, prod
    `https://s3.nl-ams.scw.cloud/files-bucket/` (bucket names from the docs; the smoke test verifies staging).
  - Q5 Account deletion: **separate plan later** (§2 non-goals, §10 follow-ups).
  - Q6 PostgreSQL version on alwaysdata: **17** (17.12) → `postgres:17` service images.
  - Q7 alwaysdata API token on a dedicated restricted profile: **yes.**
  - Q8 Start command: the build emits `dist/src/main.js` and production serves new code after restart, so
    `docs/deployment.md` (`node dist/main.js`) is **wrong**: fixed by WP-04; `start:prod` fixed by WP-baseline; the
    health check never assumes the path.

## 7. Impacted files
| File | Change | Work package |
|---|---|---|
| `apps/server/prisma/migrations/0_init/migration.sql` | create — generated baseline | WP-baseline |
| `apps/server/prisma/migrations/migration_lock.toml` | create | WP-baseline |
| `apps/server/scripts/db-migrate.sh` | create — auto-baseline + `migrate deploy` | WP-baseline |
| `.github/actions/alwaysdata-db-tunnel/action.yml` | create — composite SSH tunnel | WP-baseline |
| `apps/server/package.json` | modify — `db:migrate`, `db:deploy`, `db:check` scripts; `start:prod` → `node dist/src/main` (Q8) | WP-baseline |
| `.github/workflows/ci.yml` | modify — Postgres service, migrate deploy + diff check | WP-baseline |
| `AGENTS.md` | modify — rule 5 (migrations), §3 commands, §5 DoD | WP-baseline |
| `apps/server/AGENTS.md` | modify — layout line, "Database (Prisma)" section | WP-baseline |
| `docs/development.md` | modify — first setup / migrate dev / existing local DB | WP-baseline |
| `docs/contributing.md` | modify — approvals line (migrations instead of manual apply) | WP-baseline |
| `docs/database.architecture.md` | modify — line 4 and "to apply by hand" notes → migrations | WP-baseline |
| `docs/prisma.notes.md` | modify — migrate commands, `db push` local only | WP-baseline |
| `apps/server/src/modules/health/health.module.ts` / `health.controller.ts` / `health.service.ts` / `index.ts` | create | WP-02 |
| `apps/server/src/modules/health/health.service.spec.ts` | create | WP-02 |
| `apps/server/src/modules/index.ts`, `apps/server/src/app.module.ts` | modify — register `HealthModule` | WP-02 |
| `docs/api.md` | modify — `GET /health` | WP-02 |
| `netlify.toml` | modify — branch contexts | WP-03 |
| `apps/web/vite.config.ts` | modify — `leonor-build` meta plugin | WP-03 |
| `apps/web/.env.example` | modify — note: deployed values live in `netlify.toml` | WP-03 |
| `docs/deployment.md` | modify — Web section only | WP-03 |
| `.github/workflows/deploy-server.yml` | modify — environment, concurrency, shadow service, build-info, migrate, restart, health | WP-04 |
| `docs/deployment.md` | modify — Server (incl. start command `node dist/src/main.js`, Q8), Database schema, one-time checklist, infra checklist | WP-04 |
| `docs/known-issues.md` | modify — no automatic rollback | WP-04 |
| `apps/web/playwright.smoke.config.ts` | create | WP-05 |
| `apps/web/e2e/smoke/fixtures.ts`, `staging.smoke.spec.ts`, `cleanup.sql` | create | WP-05 |
| `apps/web/e2e/pages/WorkspacesPage.ts` | modify — `deleteWorkspace` | WP-05 |
| `apps/web/e2e/tsconfig.json` | modify — include smoke config | WP-05 |
| `apps/web/package.json` | modify — `test:smoke` script | WP-05 |
| `.github/workflows/smoke-staging.yml` | create | WP-05 |
| `docs/development.md` | modify — "Staging smoke test" section | WP-05 |
| `.github/workflows/deploy-server.yml` | modify — `smoke` job | WP-06 |
| `docs/deployment.md` | modify — one line on the smoke job | WP-06 |

## 8. Test plan
### 8.1 Unit / integration tests
| Test file | Cases | Work package |
|---|---|---|
| `apps/server/src/modules/health/health.service.spec.ts` | valid `build-info.json` → sha; missing file → `"unknown"`; malformed JSON / non-string sha → `"unknown"`; response has only `status` and `version` | WP-02 |
| `.github/workflows/ci.yml` (CI itself) | `migrate deploy` on empty Postgres succeeds; `migrate diff --exit-code` returns 0 on the PR; a deliberately out-of-sync schema change (tried locally, not committed) returns 2 | WP-baseline |
| `apps/server/scripts/db-migrate.sh` (local manual run, documented in the WP) | local DB created with `db push` → baselined; second run → no-op; DB with an extra column → aborts with diff; empty DB → `0_init` applied by `migrate deploy` | WP-baseline |

### 8.2 End-to-end tests (Playwright)
- Normal suite (`apps/web/e2e/specs/`): unchanged, must stay green (WP-03 changes the built `index.html`, WP-05 changes
  `WorkspacesPage`).
- New smoke suite `apps/web/e2e/smoke/staging.smoke.spec.ts` (WP-05), run only by `test:smoke` / `smoke-staging.yml`.
  Verified once locally by the implementing agent against staging (account left for the next cleanup run).

### 8.3 Verification commands
```bash
pnpm --filter @repo/types build
cd apps/server && npx tsc --noEmit -p tsconfig.json
pnpm --filter app-server run lint
pnpm --filter app-server run test
pnpm --filter app-server run build
pnpm --filter web run tsc
pnpm --filter web run tsc:e2e
pnpm --filter web run lint
pnpm --filter web run build            # WP-03: grep 'leonor-build' apps/web/dist/index.html
pnpm --filter web run test:e2e         # WP-03, WP-05
# WP-baseline (local Postgres only):
cd apps/server && pnpm exec prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url "$SHADOW_DATABASE_URL" --exit-code
# Workflows: actionlint is not installed (no new dependency); YAML reviewed by the orchestrator, validated by the first run
```

## 9. Real-conditions tests (staging)
1. Setup: §10 one-time checklist done for `staging`; branch merged into `staging` by the owner.
2. First staging deploy run (GitHub Actions log): tunnel opens; `db-migrate.sh` reports "baselined 0_init" (drift
   check clean); `migrate deploy` "No pending migrations"; rsync; restart call 200; health check matches the SHA.
   DB check by the owner: `SELECT migration_name, finished_at FROM _prisma_migrations;` → one row `0_init`.
3. Second push to `staging` (any commit): baseline skipped, health check green, no manual restart needed.
4. Smoke job: waits for Netlify (`leonor-build` = SHA), all steps green, cleanup reports deleted rows;
   `SELECT count(*) FROM "User" WHERE email LIKE 'smoke-%'` → 0; Netlify site still works with UI vars deleted.
5. Negative checks (once, on a throwaway branch deployed with `workflow_dispatch` → refused, or simulated): wrong
   `ALWAYSDATA_SITE_ID` → restart step fails; stopping the site → health check fails within 180 s.
6. Regression: owner opens `stg.interpreter-app.eu`, signs in with a real account, opens a preparation (the smoke test
   already covers the "Manual test checklist" items 1–8 except brush, redo, colour panels, ZIP export).
7. Production: same as 2–3 on the first `main` deploy (with reviewer approval if Q3 = yes); `/health` of
   `api.interpreter-app.eu` returns the SHA; `interpreter-app.eu` meta `leonor-build` = SHA.

## 10. Deployment and follow-up
- **Owner one-time checklist** (the only manual steps left):
  0. (Q1) Tunnel test from the owner's machine, no credentials or data involved:
     `ssh -N -o ExitOnForwardFailure=yes -L 15432:postgresql-leonor-app-api.alwaysdata.net:5432 leonor-app-api@ssh-leonor-app-api.alwaysdata.net`
     then, in another terminal, `pg_isready -h localhost -p 15432` → "accepting connections". If refused: tell the
     agent; WP-04 switches to the fallback (direct connection, `sslmode=require`) before the first deploy.
  1. GitHub → Settings → Environments: create `staging` (deployment branch `staging`) and `production` (branch `main`,
     required reviewer = owner, Q3).
  2. Environment secrets: `MIGRATE_DATABASE_URL` in each
     (`postgresql://<user>:<pw>@localhost:15432/leonor-app-api_dev` / `…_prd`, user per Q2).
  3. Environment variables: `ALWAYSDATA_SITE_ID` (id of the staging / production site, from the admin URL of the site or
     `GET /v1/site/`), `API_URL` (`https://dev.interpreter-app.eu` / `https://api.interpreter-app.eu`),
     `DB_HOST` (`postgresql-leonor-app-api.alwaysdata.net`); `staging` only: `WEB_URL` (`https://stg.interpreter-app.eu`).
  4. Repository secret `ALWAYSDATA_API_TOKEN`: alwaysdata Profile → Tokens (2FA), named `github-deploy`, created on a
     dedicated profile restricted to account `leonor-app-api` (Q7). Existing secrets `ALWAYSDATA_HOST`, `ALWAYSDATA_USER`, `ALWAYSDATA_SSH_KEY`,
     `ALWAYSDATA_PATH_PRD`, `ALWAYSDATA_PATH_DEV` unchanged.
  5. (Q2) alwaysdata → Databases → PostgreSQL → Users: create one deploy user per DB with rights on that DB only, then
     make it the owner of the existing tables (or grant it the owner role) — check with
     `SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public';` and
     `SELECT has_schema_privilege('<deploy user>', 'public', 'CREATE');`. If alwaysdata does not allow it, use
     `leonor-app-api` in `MIGRATE_DATABASE_URL` (A7); the `db-migrate.sh` preflight refuses a non-owner user.
  6. After the first verified deploy of each project: delete `VITE_API_URL` / `VITE_S3_URL` from the Netlify UI.
- Prerequisites before the first deploy: WP-baseline merged with `0_init` generated from `main`'s schema; no manual
  schema change pending on either DB.
- Follow-up after release:
  | When | What to check | How | Expected |
  |---|---|---|---|
  | D+0 | staging + prod first runs | Actions logs, `_prisma_migrations` query | baselined, health green |
  | D+1 | API errors after restart | alwaysdata logs | no new 5xx |
  | D+7 | smoke runs on every staging push | Actions history | green or failures explained by real bugs |
  | D+7 | orphan S3 objects from failed smoke runs | Scaleway console `dev-files-bucket` | none or few; else plan a sweep |
  | first schema change (e.g. ciphertext-binding) | migration applied by the workflow on staging then prod | Actions logs, DB | no manual SQL |
- Follow-up plans (not in `backlog.md`): **account deletion for users** (GDPR erasure, `DELETE /auth/account` or
  similar, S3 sweep); the smoke cleanup switches to it once it exists (Q5).
- Archiving criteria: one real migration shipped through the workflow on both environments, 10 consecutive deploys
  without manual restart, smoke suite green for 2 weeks, owner confirms no manual step besides the checklist.

## 11. Rollback
- Code: revert the WP commits and push → previous workflow (rsync only) and no `/health`; Netlify falls back to UI vars
  **if they still exist** (hence step 6 of the checklist only after verification).
- DB: `_prisma_migrations` is inert for the app; it can stay (or `DROP TABLE _prisma_migrations` by the owner). Going
  back to `db push` is always possible.
- A bad migration: no down migrations in Prisma. Write a corrective forward migration; if a migration failed midway,
  owner runs `prisma migrate resolve --rolled-back <name>` after fixing the DB (documented in deployment.md).
- A bad app deploy: revert + push redeploys the previous code (≈ 3 min). No data format change in this plan.

## 12. Work packages
Parallel groups: all packages of a group can run at the same time (disjoint files, no dependency between them); a group
starts when the previous one is merged. WP-04 and WP-05 never edit the same file: the line that makes the deploy call
the smoke workflow is isolated in WP-06.

| WP | Title | Depends on | Parallel group | Files | Status |
|---|---|---|---|---|---|
| WP-baseline | Prisma Migrate baseline, `db-migrate.sh`, DB tunnel action, CI sync check, agent rules | — | A | `apps/server/prisma/migrations/**`, `apps/server/scripts/db-migrate.sh`, `.github/actions/alwaysdata-db-tunnel/action.yml`, `apps/server/package.json`, `.github/workflows/ci.yml`, `AGENTS.md`, `apps/server/AGENTS.md`, `docs/development.md`, `docs/contributing.md`, `docs/database.architecture.md`, `docs/prisma.notes.md` | done |
| WP-02 | `GET /health` with build SHA | — | A | `apps/server/src/modules/health/**`, `apps/server/src/modules/index.ts`, `apps/server/src/app.module.ts`, `docs/api.md` | done |
| WP-03 | Netlify config as code + `leonor-build` meta | — | A | `netlify.toml`, `apps/web/vite.config.ts`, `apps/web/.env.example`, `docs/deployment.md` (Web section) | done |
| WP-04 | Deploy workflow: environments, migrations, restart, health check | WP-baseline, WP-02 | B | `.github/workflows/deploy-server.yml`, `docs/deployment.md` (server sections + checklist), `docs/known-issues.md` | done |
| WP-05 | Staging smoke suite + workflow + SQL cleanup | WP-baseline (tunnel action), WP-02, WP-03 | B | `apps/web/playwright.smoke.config.ts`, `apps/web/e2e/smoke/**`, `apps/web/e2e/pages/WorkspacesPage.ts`, `apps/web/e2e/tsconfig.json`, `apps/web/package.json`, `.github/workflows/smoke-staging.yml`, `docs/development.md` | done |
| WP-06 | Run the smoke suite after each staging deploy | WP-04, WP-05 | C | `.github/workflows/deploy-server.yml`, `docs/deployment.md` | done |

Package files: [wp-01-baseline.md](wp-01-baseline.md) (id `WP-baseline`), [wp-02-health.md](wp-02-health.md),
[wp-03-netlify.md](wp-03-netlify.md), [wp-04-deploy-workflow.md](wp-04-deploy-workflow.md),
[wp-05-smoke.md](wp-05-smoke.md), [wp-06-smoke-wiring.md](wp-06-smoke-wiring.md).

Status: `todo` | `in-progress` | `done` | `dropped`. Commits are tagged `[ops-automation/WP-NN]` (baseline:
`[ops-automation/WP-baseline]`): `git log --grep "ops-automation/WP-"` lists them.

## 13. Decision log
- 2026-12-23 — draft written (investigation of deploy-server.yml, ci.yml, e2e fixtures, alwaysdata and Netlify docs).
- 2026-12-23 — **owner approved the plan** and the answers to Q1–Q8 (§6): Q1 forwarding unknown → tested first
  (§10 step 0, tunnel action fails clearly), fallbacks kept; Q2 dedicated DB user per DB; Q3 production reviewer;
  Q4 Netlify values confirmed; Q5 account deletion in a separate plan later; Q6 PostgreSQL 17 → `postgres:17`;
  Q7 dedicated alwaysdata profile for the token; Q8 `docs/deployment.md` start command wrong → fixed by WP-04
  (`start:prod` by WP-baseline), no code assumes the `dist/` path.
- 2026-12-23 — design additions while splitting into work packages: (1) `db-migrate.sh` preflight refusing a deploy
  user that does not own the `public` tables (Postgres restricts `ALTER TABLE` to the owner; a consequence of Q2, A7);
  (2) `${PSQL:-psql}` override for local dry runs in a Postgres container; (3) `db:check` takes the shadow URL as an
  argument (Windows `cmd` does not expand `$VAR`); (4) two-release `@ignore` rule for dropped columns (the old Prisma
  client selects every column) and script-location conventions, relevant to ciphertext-binding's
  `<timestamp>_drop_legacy_auth_columns` migration and `apps/server/src/scripts/wipe-except-owner.ts`.

- 2026-12-23 — all work packages committed (WP-baseline, WP-02 … WP-06). Final verification: server tsc, lint,
  555 tests, build; web tsc, tsc:e2e, lint, build, e2e 46/46 (one flaky failure on the first run, green on re-run);
  web unit tests 623/627, the 4 failures being the worktree's pdf.js asset checkout (`pdfConfig.test.ts`), not this
  plan. Nothing ran against alwaysdata, GitHub environments or Netlify: the owner's one-time setup (§10) and the first
  staging deploy are the real test.
- 2026-12-23 — one-time setup scripted (owner: "limit manual actions"): `apps/server/scripts/setup-deploy-environments.sh`
  creates the environments, branch rules, reviewer and variables, and asks for the secrets (hidden input). The agent ran
  `--no-secrets` with the owner's gh account (environments `staging` / `production` and variables created); the owner
  runs it once for `ALWAYSDATA_API_TOKEN`, the site ids and `MIGRATE_DATABASE_URL`. Q2 changed: the migration user is
  `leonor-app-api` (the documented fallback), because transferring table ownership needs the current owner to be a
  member of the new role, which alwaysdata users are not. Q1: the tunnel is tested by the first staging deploy instead of
  a manual test (failure is explicit and leaves the old code serving). docs/deployment.md "One-time setup" updated.
- 2026-12-23 — first staging deploy (run 51309285741): build, tunnel and ownership preflight OK; the drift check
  stopped (nothing written): the staging database predates `0_init` (11 foreign keys without `ON DELETE CASCADE`, a
  unique index `ColorSwatch(panelId, name)` and an index `PdfFile(name)` too many, `VocabularyTerm.clientId` and two
  indexes missing). Added a manual, scripted reconciliation (`reconcile_baseline` input of deploy-server.yml →
  `RECONCILE_BASELINE` in db-migrate.sh): applies the diff in one transaction only if it cannot lose data, re-checks,
  baselines. Tested on a throwaway PostgreSQL 17 (no flag, wrong name, destructive diff refused, reconcile then
  `drop_legacy_auth_columns` applied, idempotent re-run). Local Windows note: `pnpm exec` turns prisma's exit code 2
  into 1, so the script is exercised on Linux (CI) or with prisma called directly.
- 2026-12-23 — reconcile deploy (run 51310933038) green: `leonor-app-api_dev` reconciled and baselined,
  `drop_legacy_auth_columns` applied, restart and health check OK. Smoke: steps 1–3 green, step 4 failed on DeepL 403
  (the DeepL account has no API access; the owner declined to buy an API plan for now). Added the opt-in
  `SMOKE_SKIP_TRANSLATION` staging variable so the other steps keep running; logged in known-issues.
- 2026-12-23 — **Owner: combine ci-cd-local-env and ops-automation** (merge of `feat/ci-cd-local-env` into
  `feat/ciphertext-binding`, uncommitted until reviewed). ops-automation was deployed and validated on staging, so its
  deploy steps are kept as they are; ci-cd-local-env brings the CI gate and the web deploy. Result:
  (1) one pipeline: `ci.yml` (migrations check + `pnpm verify:*` + `server-bundle` smoke) calls the reusable
  `deploy.yml` only after CI is green on a push to `staging` / `main`; `deploy-server.yml` is removed. `deploy.yml`
  keeps a manual `workflow_dispatch` with `environment`, `commit` (rollback) and `reconcile_baseline`; lock
  `deploy-<environment>` without cancellation, plus a `check` job that skips a commit no longer at the branch head
  (CI runs can finish out of order); CI runs of pushes get one concurrency group per commit, so the smoke test holds no
  lock. (2) `deploy-api` = ops steps (environment binding with the production reviewer, `postgres:17` shadow, tunnel
  action, `db-migrate.sh` before rsync, rsync, alwaysdata restart, `/health` poll on `version` = SHA, 180 s) on the
  bundle artifact of the CI run (rebuilt on a manual run); ops secrets kept (`ALWAYSDATA_PATH_PRD` / `_DEV`,
  `ssh-keyscan`; ci-cd's `ALWAYSDATA_PATH` per environment and `ALWAYSDATA_KNOWN_HOSTS` are not used — host key
  pinning moved to the backlog, item 10); the third-party rsync action is replaced by plain `rsync`. (3) `deploy-web`
  (ci-cd) right after the API, with `COMMIT_REF` = SHA so the ops `leonor-build` meta is set; `VITE_API_URL` /
  `VITE_S3_URL` / `NETLIFY_SITE_ID` are GitHub environment variables (the `netlify.toml` branch contexts are removed),
  `NETLIFY_AUTH_TOKEN` a repository secret; the staging smoke job (`ci.yml`) runs after both deploys.
  (4) one `GET /health` (ops module, `build-info.json`): ci-cd's duplicate module is dropped,
  `scripts/build-server-bundle.sh` writes `build-info.json` (and checks `prisma/migrations`) instead of `version.txt`.
  (5) `setup-deploy-environments.sh` also sets `VITE_*`, `NETLIFY_SITE_ID` (Netlify API, token on stdin) and
  `NETLIFY_AUTH_TOKEN`. (6) `pnpm wt:setup` applies the migrations (`migrate deploy`) instead of `db push`; the
  `server-bundle` CI job too. Owner steps before the first push: run the setup script, **stop Netlify builds on both
  projects**, switch alwaysdata to Node 22. The validated staging behaviour is unchanged in substance; the first pipeline run on `staging` re-validates it.

- 2026-12-24 — follow-up: the combined pipeline ran on `staging`: runs of `5093902` and `fecc444` failed (fixed by
  `fecc444`, smoke flag renamed, and `e963932`, Netlify CLI project), run 51361977586 of `e963932` green end to end;
  `/health` on staging returns `e963932`, web meta too. Production has no pipeline run yet (`main` = `c06223e`, no
  `/health`). GitHub: environments `staging` / `production` (required reviewer) with their variables and
  `MIGRATE_DATABASE_URL` are set. local verification at `b6b9136` (Windows): `pnpm verify` tooling + server + web + e2e, 14/14 steps green (web 653 unit tests, Playwright 50/50).

- 2026-12-27 — follow-up: staging still runs `e963932` (`/health` and `leonor-build` meta), production still `main` = `c06223e` (no `/health`, 404); no CI run since 2026-12-23. Archiving criteria not met yet: no production run, 3 green pipeline deploys on staging so far (not 10), smoke suite green on one run only. Next step: push to `main` (owner approval).

- 2026-12-28 — production rollout: `main` = `6fe2f31` (CI run 52108531406, owner approved the `production` environment), migrations applied by the pipeline without baseline reconcile, `api.interpreter-app.eu/health` and the `interpreter-app.eu` `leonor-build` meta = `6fe2f31`. Criterion "one real migration on both environments" met (`drop_legacy_auth_columns`, staging 2026-12-27, production 2026-12-28), no manual restart. Remaining: 10 consecutive deploys without manual restart (4 so far: 3 staging + 1 production), smoke suite green for 2 weeks (→ 2027-01-11 at the earliest). Manual step found: the production wipe needed a fix of `wipe-environment.sh` (`8210aa1`).

## 14. Outcome (filled when archiving)
