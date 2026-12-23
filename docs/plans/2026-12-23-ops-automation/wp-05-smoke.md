---
id: WP-05
plan: ops-automation
title: Staging smoke suite + workflow + SQL cleanup
depends_on: [WP-baseline, WP-02, WP-03]
parallel_group: B
status: done
---

# WP-05 — Staging smoke suite + workflow + SQL cleanup

## Goal
An opt-in Playwright suite that drives the **real** staging app (throwaway account per run) through the key flows,
incl. folder drop of PDFs to real S3 and real DeepL translation, then deletes its data; a reusable workflow
`smoke-staging.yml` (dispatch + `workflow_call`) that waits until API and web serve the expected SHA, runs the suite and
cleans leftovers with a guarded SQL script through the DB tunnel. Implements plan §4.5, decisions D9–D11, Q5 (cleanup
by SQL until the account-deletion plan exists).

## Context for the implementer
- Normal e2e: `apps/web/playwright.config.ts` (testDir `e2e/specs`, `vite preview`, fake origins). Its fixtures
  `e2e/fixtures/test.ts` install `FakeBackend` automatically and fail on real network requests → **the smoke suite
  needs its own fixtures** (copy the console / CSP collector idea, not `FakeBackend`).
- Reusable: `e2e/support/dropFiles.ts` (synthetic folder drop with `webkitGetAsEntry`, used by
  `specs/preparation.spec.ts`), `e2e/fixtures/pdf.ts` (`makePdf`), page objects in `e2e/pages/` (AuthPage, AppShell,
  WorkspacesPage, PreparationPage, DictionaryPage, SettingsPage, RecoveryPage). `WorkspacesPage` has no delete helper:
  add `deleteWorkspace(name)`, following the existing style, without changing other methods.
- `e2e/tsconfig.json` includes `./**/*.ts` and `../playwright.config.ts`: add `../playwright.smoke.config.ts`.
  `eslint .` covers `e2e/`.
- Health / build markers: `GET <API_URL>/health` → `{ version }` (WP-02); web `index.html` has
  `<meta name="leonor-build" content="<sha>">` (WP-03).
- Tunnel action from WP-baseline: `.github/actions/alwaysdata-db-tunnel` (inputs `ssh-key`, `ssh-host`, `ssh-user`,
  `db-host`). Staging environment provides `MIGRATE_DATABASE_URL` (secret, via `localhost:15432`), `API_URL`, `WEB_URL`,
  `DB_HOST` (vars) and repository secrets `ALWAYSDATA_HOST`, `ALWAYSDATA_USER`, `ALWAYSDATA_SSH_KEY`.
- Production guard: the config **refuses to start** if the web or API host is `interpreter-app.eu` or
  `api.interpreter-app.eu`. Smoke accounts: `smoke-<GITHUB_RUN_ID|local-<timestamp>>-<random>@smoke.interpreter-app.eu`.
- Encryption: the suite only drives the UI; it asserts that no request body contains the password or the recovery key
  (a `requestBodies` recorder in the fixtures). Never log either (no `console.log` of credentials; Playwright traces on
  failure may contain typed values — the account is throwaway and deleted by the cleanup).
- Argon2 (64 MiB) and DeepL are slow: per-test timeout 180 s, `workers: 1`, `retries: 0` (a retry would create a
  second account), `test.describe.serial`.
- `deploy-server.yml` is **not** owned here (WP-04 in parallel; WP-06 wires the call).

## Files owned
| File | Change |
|---|---|
| `apps/web/playwright.smoke.config.ts` | create |
| `apps/web/e2e/smoke/fixtures.ts` | create — page objects, console/CSP collector, `requestBodies` recorder, no FakeBackend |
| `apps/web/e2e/smoke/staging.smoke.spec.ts` | create — serial flow, steps 1–9 of plan §4.5 |
| `apps/web/e2e/smoke/cleanup.sql` | create — guarded cleanup |
| `apps/web/e2e/pages/WorkspacesPage.ts` | modify — `deleteWorkspace` |
| `apps/web/e2e/tsconfig.json` | modify — include the smoke config |
| `apps/web/package.json` | modify — `"test:smoke": "playwright test -c playwright.smoke.config.ts"` |
| `.github/workflows/smoke-staging.yml` | create |
| `docs/development.md` | modify — new "Staging smoke test" section (after "Web e2e tests") |

## Steps
1. Config: `testDir: "./e2e/smoke"`, no `webServer`, `use.baseURL = process.env.SMOKE_WEB_URL ?? "https://stg.interpreter-app.eu"`,
   `SMOKE_API_URL` default `https://dev.interpreter-app.eu`, production host guard (throw at load), `workers: 1`,
   `retries: 0`, `timeout: 180_000`, `trace` / `video: "retain-on-failure"`, reporter list + html.
2. Fixtures + spec: steps 1–9 of plan §4.5 (sign up → recovery key; reload → unlock; workspace en/fr native fr;
   preparation with `dropFiles` of `Briefing/` + two `makePdf` PDFs, languages, highlight + note + term, DeepL
   translation non-empty, save without error; reload → unlock → restored; dictionary + Excel download; password change →
   sign out → old refused / new accepted; recovery with saved key → new key → data readable; delete workspace in the UI).
   Each step asserts no CSP violation and no password / recovery key in request bodies. Locale-prefixed routes
   (`/en/...`).
3. `cleanup.sql`: one transaction; `DO` block raising unless `current_database() = 'leonor-app-api_dev'`; delete
   vocabulary rows linked only to smoke users' workspaces (check the real model / table names in
   `apps/server/prisma/schema.prisma` and `docs/database.architecture.md`, quoted identifiers), then
   `DELETE FROM "User" WHERE email LIKE 'smoke-%@smoke.interpreter-app.eu'` (cascades); `RAISE NOTICE` the counts.
4. `smoke-staging.yml`: `on: workflow_dispatch` (inputs `sha` optional, `skip_wait` boolean) + `workflow_call`
   (input `sha` required string); `concurrency: smoke-staging`; job `environment: staging`, `timeout-minutes: 40`;
   checkout, pnpm, Node 22, install, build types, `playwright install --with-deps chromium`; "Wait for deploy" (≤ 15 min,
   every 15 s: `/health` version and `leonor-build` meta of `WEB_URL` both equal the expected SHA; dispatch without
   `sha` → `git rev-parse origin/staging` after fetching); "Smoke tests" → `pnpm --filter web run test:smoke` with
   `SMOKE_WEB_URL: ${{ vars.WEB_URL }}`, `SMOKE_API_URL: ${{ vars.API_URL }}`; `if: always()` → tunnel action → `psql
   "$MIGRATE_DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/web/e2e/smoke/cleanup.sql`; upload report on failure (same paths
   as `ci.yml`). Secrets through `env:` only.
5. `docs/development.md` "Staging smoke test": what it covers, how to run locally against staging
   (`SMOKE_WEB_URL=… pnpm --filter web run test:smoke`), never against production (guard), leftovers cleaned by the next
   workflow run, S3 objects of runs that failed before step 9 stay in `dev-files-bucket` (plan §10 follow-up).

## Tests to write
| Test file | Cases |
|---|---|
| `apps/web/e2e/smoke/staging.smoke.spec.ts` | the serial flow above (it is the test) |
| config guard | manual: `SMOKE_WEB_URL=https://interpreter-app.eu pnpm --filter web run test:smoke` fails immediately |

## Out of scope
- Calling the smoke workflow from `deploy-server.yml` (WP-06). App code changes (D9: no `FolderDropzone` change).
- An account-deletion endpoint (separate plan, Q5). S3 sweep of orphan objects.

## Verification
```bash
pnpm --filter @repo/types build
pnpm --filter web run tsc
pnpm --filter web run tsc:e2e
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run test:e2e          # normal suite unchanged (WorkspacesPage touched)
SMOKE_WEB_URL=https://interpreter-app.eu pnpm --filter web run test:smoke; echo "exit=$?"   # guard → non-zero, no test run
```
- Real run, once, by the implementing agent against staging (plan §8.2) **only after WP-02 / WP-03 are deployed to
  staging** (otherwise the wait step has nothing to wait for; locally the spec itself does not need the markers):
  `pnpm --filter web run test:smoke` → all green; the account stays until the next cleanup run. If staging does not yet
  run the needed code, report it and leave this check to the orchestrator.
- `cleanup.sql`: test locally on a Postgres 17 container (`docker run -d --name smoke-pg -e POSTGRES_PASSWORD=pg -p 55433:5432 postgres:17`):
  database named `leonor-app-api_dev` with the schema from `prisma migrate deploy` + a smoke user and a normal user →
  only the smoke user (and its data) is deleted; on a database with another name → raises, nothing deleted.
- The workflow itself can only run after the owner's one-time steps (plan §10) and once the file is on `staging`
  (`workflow_dispatch` lists only workflows on the default branch: trigger it via WP-06's `workflow_call` or the
  GitHub CLI `gh workflow run smoke-staging.yml --ref staging`).

## Acceptance criteria
- [ ] `test:smoke` runs only `e2e/smoke`, refuses production hosts, `workers: 1`, `retries: 0`.
- [ ] Spec covers steps 1–9, asserts no CSP violation and no secret in request bodies at each step.
- [ ] `cleanup.sql` double-guarded (DB name + email pattern), transactional, verified locally as described.
- [ ] Normal e2e suite, web tsc / tsc:e2e / lint / unit tests pass.
- [ ] `smoke-staging.yml` waits for both SHAs, runs the suite, always cleans, uploads the report on failure; no secret
      echoed.
- [ ] Docs updated: `docs/development.md` "Staging smoke test".

## Commit
`Add the staging smoke suite, its workflow and the SQL cleanup [ops-automation/WP-05]`

## Implementation notes (filled by the orchestrator)
- Never run against real staging. Verified: web tsc, tsc:e2e, lint, e2e 46/46 (smoke specs not picked up),
  `--list` shows the 9 smoke tests, the production guard refuses `interpreter-app.eu` / `api.` / `www.` (checked through
  `--list`); the 9 steps passed once locally with the fake backend wired in temporarily (reverted); `cleanup.sql`
  tested on a throwaway PG17 (staging name: only smoke data deleted, shared term kept, idempotent; other name: raises).
- Deviations accepted: step 9 creates a spare workspace (the last one cannot be deleted); the spec expands the dropped
  folder; video recording has no effect on the shared context (traces and screenshots do).
- Residual: failure artifacts (14 days) can show the throwaway account's credentials (account deleted by the same run).
