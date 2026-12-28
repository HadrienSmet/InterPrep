---
title: CI/CD hardening and multi-agent local environment
slug: ci-cd-local-env
status: monitoring       # draft | approved | in-progress | monitoring | archived | abandoned
created: 2026-12-22
approved: 2026-12-22
implemented: 2026-12-28
archived:
branch: feat/ci-cd-local-env
owner_approvals_needed: [ci, hosting, docker-images, ci-tooling]
---

# CI/CD hardening and multi-agent local environment

## 1. Context and problem
The owner wants a safer pipeline before merging the pending work (UI restyle, CSP, key-management…) into `staging`,
and a local setup where several AI agents can work and test in parallel. State on 2026-12-22:

- **Deployment is not gated by CI.** `ci.yml` and `deploy-server.yml` both start on the same push to `main` / `staging`
  and run in parallel: a push that breaks tests still deploys the API, to production for `main`.
- **The web app deploys on its own.** Netlify's Git integration builds on push, outside GitHub, with no CI gate and no
  coordination with the API deploy (the key-management and translation-privacy plans need "server and web together").
- **No branch protection** on a **public** repository: anyone with write access (or a stolen token) can push to `main`.
- **No restart and no check after deploy.** rsync replaces files under the running process; the site has to be restarted
  by hand in the alwaysdata admin, and nothing verifies that the API answers afterwards. There is no health endpoint.
- **Entry point drift.** `nest build` emits `dist/src/main.js` (`composite: true` in `apps/server/tsconfig.json`, so
  `rootDir` is the project folder). `docs/deployment.md` says the alwaysdata command is `node dist/main.js` and
  `apps/server/package.json` → `start:prod` runs `node dist/main` (broken). The owner confirmed the alwaysdata command
  itself is right: only the repo is out of date.
- **Node versions diverge**: server CI, deploy and alwaysdata on Node 20 (**end of life since April 2026**), web CI,
  Netlify and the Dockerfile on 22. No `.nvmrc` / `engines`.
- **Supply chain**: the deploy uses a third-party action (`Burnett01/rsync-deployments@v8`, mutable tag) that receives the
  SSH private key; `ssh-keyscan` trusts whatever host key it sees; workflows have the default token permissions.
- **Local environment**: `docker-compose.yml` only starts Redis; Postgres and S3 come from whatever `apps/server/.env`
  points to. Several agents cannot run the stack at once (fixed ports 3000 / 5173 / 4179 for e2e, one database), and an
  agent working against a remote database or bucket is a risk for real data.
- **Branches**: `develop` is fully merged into `staging` and unused; `feat/security-encryption-tests`,
  `feat/reintegrate-develop` and `worktree-agent-af48989fd2622af6b` are merged. `main` is 6 commits behind `staging`
  (PR #2 not promoted). The owner works alone.

Related: [backlog](../backlog.md) item 10 (integrity of the served web app: protected branches, locked CI secrets).

## 2. Goals and non-goals
Goals
- G1: nothing is deployed (API or web) unless type-check, lint, unit tests, builds and e2e passed on that commit.
- G2: server and web deploy from the same pipeline, server first, then web; production needs the owner's click.
- G3: after a deploy the API is restarted automatically and the pipeline fails unless `/health` answers with the new version.
- G4: the exact server bundle that is deployed is started and health-checked in CI before deploying.
- G5: one Node version (22) everywhere: local, CI, alwaysdata, Netlify build, Docker.
- G6: `main` and `staging` only change through pull requests with green checks.
- G7: one command (`pnpm verify`) runs locally exactly what CI runs.
- G8: any number of git worktrees (up to 16) can each run the full stack (API, web, e2e) at the same time on one machine,
  against a **local** Postgres / Redis / S3 shared by all, isolated per worktree, set up with one command.

Non-goals
- Changing hosts (alwaysdata and Netlify stay — owner decision 2026-12-22).
- Prisma migrations (schema changes stay manual, owner only).
- Atomic releases on alwaysdata (`releases/<sha>` + symlink) — rollback by re-running the deploy of an earlier commit is
  enough for now (backlog).
- Validating the Docker image in CI (it is not used by any deployment; backlog).
- Seed data: data is encrypted in the browser, so a seeded account needs the web crypto code; agents create an account
  through the UI or the API (backlog).
- Node 24 (see D2).
- Pull request preview environments (the refresh cookie needs web and API on the same site; `*.netlify.app` previews
  cannot keep a session).

## 3. Current state (investigation)
- [.github/workflows/ci.yml](../../../.github/workflows/ci.yml): jobs `server` (Node 20: install, types build,
  `prisma generate`, `tsc --noEmit`, lint, `test:cov`, build), `web` (Node 22: types, `tsc`, lint, `test:cov`, build),
  `web-e2e` (Node 22: `tsc:e2e`, Chromium, `test:e2e`). Triggers: every PR, push to `main` / `staging`, manual.
- [.github/workflows/deploy-server.yml](../../../.github/workflows/deploy-server.yml): push to `main` / `staging` or manual;
  builds, `pnpm deploy --prod --legacy` into `.deploy_bundle/server`, copies `dist/`, `prisma/` and the generated
  `.prisma/client`, picks `ALWAYSDATA_PATH_PRD` or `_DEV` from the branch name, `ssh-keyscan`, `rsync -az --delete`
  through `Burnett01/rsync-deployments@v8`. Secrets: `ALWAYSDATA_HOST`, `_USER`, `_SSH_KEY`, `_PATH_PRD`, `_PATH_DEV`.
- [netlify.toml](../../../netlify.toml): build `pnpm --filter web... run build`, publish `apps/web/dist`, Node 22, plus
  security headers (CSP `frame-ancestors`). `VITE_API_URL` / `VITE_S3_URL` are set in the Netlify UI and baked at build time.
- Server runtime config: `PORT` / `HOST` ([main.ts](../../../apps/server/src/main.ts)), `DATABASE_URL` (Prisma),
  `REDIS_URL` ([redis.provider.ts](../../../apps/server/src/modules/files/redis.provider.ts), any `redis://host:port/<db>`),
  `S3_ENDPOINT` + `forcePathStyle: true` already supported
  ([presign.service.ts](../../../apps/server/src/modules/storage/presign.service.ts)) → a local S3-compatible server works
  without code change. `CLIENT_URL` is the single CORS origin ([cors.ts](../../../apps/server/src/common/utils/cors.ts)).
  No health endpoint, no global guard that would block one (guards are per controller).
- Web: Vite dev server on the default port 5173 ([vite.config.ts](../../../apps/web/vite.config.ts)); the CSP plugin only
  applies to builds. e2e: [playwright.config.ts](../../../apps/web/playwright.config.ts) serves a build on the port of
  `APP_ORIGIN = "http://localhost:4179"` ([fakeBackend.ts](../../../apps/web/e2e/fixtures/fakeBackend.ts)) with
  `--strictPort`: two worktrees running e2e at once collide.
- Root [package.json](../../../package.json): only `dd` / `dev:deps*` scripts (Redis). [docker-compose.yml](../../../docker-compose.yml): `redis:7`.
- Claude Code sub-agents already use worktrees under `.claude/worktrees/` (ignored by git); the
  [implement-plan](../../../.claude/skills/implement-plan/SKILL.md) skill tells them to run install + types build there.

## 4. Proposed design

### 4.1 One Node version
`.nvmrc` at the root with `22`; root `package.json` → `"engines": { "node": ">=22.13" }` (pdf.js 6 minimum). Every
`actions/setup-node` uses `node-version-file: .nvmrc`. Owner switches both alwaysdata sites to Node 22 (staging first).
Dockerfile already on 22.

### 4.2 `pnpm verify` — the CI, runnable locally
`scripts/verify.mjs` (plain Node, no dependency) runs the same steps as CI, stops at the first failure and prints a
summary. Flags: `--server`, `--web`, `--e2e`, `--bundle` (default: server + web; `--all` = everything).
Server steps: types build → `prisma generate` → `typecheck` (new script `tsc --noEmit -p tsconfig.json` in
`apps/server/package.json`) → lint → `test:cov` → build. Web: types → `tsc` → lint → `test:cov` → build.
E2e: `tsc:e2e` → `test:e2e`. Bundle: see 4.4. It loads `.worktree.env` (4.7) when present, so ports don't collide.
Root scripts: `verify`, `verify:server`, `verify:web`, `verify:e2e`, `verify:bundle`. **CI jobs call these scripts**,
so local and CI cannot drift.

### 4.3 Health endpoint
`GET /health` in a new `HealthModule` (`apps/server/src/modules/health/`): no auth, no CSRF header, answers
`200 { status: "ok", version }` when Prisma (`SELECT 1`) and Redis (`PING`) respond within 2 s, otherwise
`503 { status: "error", version }` — no error details, no hostnames. `version` = content of `APP_VERSION` env var or of a
`version.txt` file next to `package.json` written by the bundle script (commit SHA, public anyway since the repo is
public), `"dev"` otherwise.

### 4.4 Server bundle built once, smoke-tested, then deployed
The bundle steps move from the YAML to `scripts/build-server-bundle.sh` (runnable locally in Git Bash and on the
runner): same steps as today + `version.txt`. CI job `server-bundle` (after `server`): builds the bundle, starts
`node dist/src/main.js` **from the bundle folder** against Postgres 17 + Redis 7 service containers (schema applied
with `prisma db push` on that throw-away CI database only), polls `/health` until 200 with the expected version,
then uploads the bundle as a workflow artifact. The deploy job downloads that artifact: what is deployed is exactly
what was started. `start:prod` becomes `node dist/src/main.js`; docs say `dist/src/main.js`.

### 4.5 Deploy pipeline
```mermaid
flowchart LR
  push[push to staging / main] --> server & web & e2e[web-e2e]
  server --> bundle[server-bundle: build + smoke test]
  bundle & web & e2e --> deployApi[deploy-api: rsync + restart + /health]
  deployApi --> deployWeb[deploy-web: build + Netlify deploy]
```
- `ci.yml` keeps the check jobs; on `push` to `main` / `staging` it calls a reusable workflow
  `.github/workflows/deploy.yml` (`on: workflow_call` + `workflow_dispatch` with an environment input for manual
  re-deploys) with `needs:` on every check job. `deploy-server.yml` is deleted.
- **GitHub Environments** `staging` (branch `staging` only) and `production` (branch `main` only, **required reviewer:
  the owner**). Each holds its own values, so the "which branch → which path" script disappears:
  secret `ALWAYSDATA_PATH`; variables `ALWAYSDATA_SITE_ID`, `NETLIFY_SITE_ID`, `API_URL`, `VITE_API_URL`, `VITE_S3_URL`.
  Repository secrets: `ALWAYSDATA_HOST`, `ALWAYSDATA_USER`, `ALWAYSDATA_SSH_KEY`, `ALWAYSDATA_KNOWN_HOSTS`,
  `ALWAYSDATA_API_TOKEN`, `NETLIFY_AUTH_TOKEN`.
- `deploy-api`: download the bundle artifact → `rsync -az --delete` with the runner's own `rsync`/`ssh` (no third-party
  action), host key from `ALWAYSDATA_KNOWN_HOSTS` (no `ssh-keyscan`) → restart the site through the alwaysdata API
  (`POST https://api.alwaysdata.com/v1/site/<id>/restart/`, token auth) → poll `${API_URL}/health` (up to ~2 min) until
  `version` equals the commit SHA; fail otherwise.
- `deploy-web`: build `web` with the environment's `VITE_API_URL` / `VITE_S3_URL`, then
  `npx --yes netlify-cli@<pinned version> deploy --prod --dir apps/web/dist --site $NETLIFY_SITE_ID`
  (tool fetched in CI only, not a repo dependency). Netlify's own Git builds are switched off ("Stop builds");
  `netlify.toml` keeps the headers (still applied to CLI deploys) and its build block for manual builds.
- Hygiene in every workflow: `permissions: contents: read` at the top (deploy job: same + `deployments: write` if needed),
  third-party actions pinned to a commit SHA (`pnpm/action-setup`), `concurrency` group per environment for deploys
  (`cancel-in-progress: false`: never cut a deploy in the middle).

### 4.6 Branch protection and branch policy
- Repository ruleset on `main` and `staging`: changes only through pull requests (0 approvals required: the owner works
  alone), required status checks `server`, `server-bundle`, `web`, `web-e2e`, branch up to date not required,
  no force push, no deletion. Owner bypass allowed (emergencies), never used by agents.
- Merge method: **merge commits only** (squash / rebase disabled) — keeps one commit per work package and avoids
  `staging` / `main` diverging after a promotion.
- Flow: `feat|fix|docs/*` → PR → `staging` (deploys staging) → PR `staging` → `main` (deploys production after approval).
- Cleanup: delete `develop`, `feat/security-encryption-tests`, `feat/reintegrate-develop` (and its worktree),
  `worktree-agent-af48989fd2622af6b`, after re-checking they are fully merged.

### 4.7 Local environment for parallel agents
- `docker-compose.yml` (project name `interprep`): `postgres:17` (volume, port 5432), `redis:7` (port 6379, as today),
  an S3-compatible server on port 9000 (MinIO, tag pinned — see D7), all with healthchecks. Started once:
  `pnpm stack:up` / `stack:down` / `stack:logs` (`dd` kept as an alias).
- `pnpm wt:setup` (`scripts/wt-setup.mjs`), run in the main checkout or any worktree:
  1. Allocates a **slot** `n` (0–15): registry `interprep-slots.json` in the shared git directory
     (`git rev-parse --git-common-dir`), worktree path → slot, first free slot; idempotent.
  2. Writes `.worktree.env` (git-ignored) at the worktree root: `API_PORT=3000+n`, `WEB_PORT=5173+n`, `E2E_PORT=4179+n`, slot.
  3. Writes `apps/server/.env` and `apps/web/.env.local` from the `.env.example` files with local values: database
     `interprep_wt<n>`, `REDIS_URL=redis://localhost:6379/<n>`, bucket `interprep-wt<n>` on `S3_ENDPOINT=http://localhost:9000`,
     `CLIENT_URL` / `VITE_API_URL` with the slot's ports, random JWT secrets, `COOKIE_SECURE=false`, translation keys
     empty. **Never overwrites an existing file** unless `--force`, and refuses to run if the target `DATABASE_URL`,
     `REDIS_URL` or `S3_ENDPOINT` is not on `localhost`.
  4. `pnpm install --frozen-lockfile`, types build, `prisma generate`, creates the database and runs
     `prisma db push` (local only, guarded by the same localhost check), creates the bucket.
- `pnpm wt:teardown`: drops the database and the bucket, flushes Redis db `n`, frees the slot.
- `pnpm dev` (root): starts API and web on the slot's ports. Ports come from `.worktree.env`: Vite reads `WEB_PORT`
  (`server.port` + `strictPort` in `vite.config.ts`), the API reads `PORT` from its `.env`, Playwright reads `E2E_PORT`
  (`APP_ORIGIN` built from it in `fakeBackend.ts`, default 4179 unchanged for CI).
- The [implement-plan](../../../.claude/skills/implement-plan/SKILL.md) skill: sub-agents in worktrees run
  `pnpm wt:setup`, verify with `pnpm verify`, and the orchestrator runs `pnpm wt:teardown` when removing a worktree.
  The [plan template](../../../.claude/skills/plan-feature/templates/plan.md) §8.3 lists `pnpm verify` commands.

### 4.8 Layers not concerned
Shared types, Prisma schema, encryption, i18n, web UI: N/A — no change. The only server code is the health module.

### 4.9 Docs to update
`docs/deployment.md` (pipeline, environments, secrets, restart, health, rollback, Node 22, entry point),
`docs/development.md` (stack, worktrees, `wt:*`, `verify`, Node 22), `docs/contributing.md` (branch policy, PRs, merge
commits), `docs/api.md` (`GET /health`), root `AGENTS.md` §3 commands, `apps/server/AGENTS.md` if it lists commands,
`docs/known-issues.md` (remove fixed items if listed), [backlog](../backlog.md) item 10 (link this plan for the parts covered).

## 5. Decisions and alternatives
| # | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| D1 | Deploy as jobs called from `ci.yml` with `needs:` | `workflow_run` trigger on CI completion; keep two independent workflows | `workflow_run` runs the workflow file of the default branch and loses the link to the commit; `needs:` is explicit and shows the whole pipeline in one run |
| D2 | Node 22 everywhere | Node 24 (current LTS); keep 20 for the server | 22 is already validated by web CI, Netlify and Docker; 20 is EOL. Node 22 ends in April 2027 → move to 24 in a later plan (backlog) |
| D3 | Web deployed by GitHub Actions with Netlify CLI, Netlify Git builds stopped | Netlify build hooks triggered after CI (+ `ignore` script to skip push builds); leave Netlify as is | Same gate, same pipeline, deploy order server → web guaranteed, environment values versioned in GitHub. Hooks would keep the build outside the pipeline and need an `ignore` trick |
| D4 | GitHub Environments with a required reviewer on `production` | Branch name `if` in the script (today); manual `workflow_dispatch` for prod | Approval and secrets per environment are native, free on public repos, and logged |
| D5 | Smoke-test the real deploy bundle with service containers | Test the Docker image; no smoke test | The bundle is what runs on alwaysdata (and is where the `dist/src` drift lives); the Docker image is used nowhere |
| D6 | Restart via the alwaysdata REST API + `/health` version check | Restart over SSH (no command for sites); keep manual restart | Only supported way; the version check proves the new code runs, not just "something answers" |
| D7 | Local S3: MinIO, image tag pinned | Remote Scaleway dev bucket with per-worktree prefixes; SeaweedFS / LocalStack | Local only → no agent near real data. MinIO's community distribution is in maintenance mode: the WP pins an existing tag and falls back to SeaweedFS if it is unavailable (decision logged) |
| D8 | One shared stack, isolated by database / Redis db index / bucket / ports per worktree | One full stack per worktree (compose project per worktree) | Owner decision 2026-12-22: lighter on RAM, one command to start; 16 Redis dbs cap is plenty for one person |
| D9 | `verify` as a Node script, called by CI | Long `&&` chains in `package.json`; `act` to run workflows locally | Readable, cross-platform (Windows), loads `.worktree.env`; no new tool |
| D10 | Replace `Burnett01/rsync-deployments` with plain `rsync`, known hosts in a secret, actions pinned, read-only token | Keep as is | The action receives the production SSH key; `ssh-keyscan` trusts any host key. Cheap, matches the security target (backlog item 10) |
| D11 | Merge commits only, PR required, owner bypass allowed | Squash merges; no protection; no bypass | Keeps WP commits; avoids main/staging divergence; the owner can still fix an emergency |
| D12 | Rollback = re-run `deploy.yml` (manual) on an earlier commit | Releases folder + symlink on alwaysdata | ~3 min, no change on the server layout; atomic releases go to the backlog |

## 6. Assumptions, risks and open questions
Assumptions
- A1: alwaysdata's site command already starts `dist/src/main.js` (owner, 2026-12-22: "le placeholder était bon").
- A2: the alwaysdata REST API restart endpoint and token work as documented (checked in WP-04 on staging first).
- A3 (checked in the Netlify UI on 2026-12-22): one site per environment, all linked to this repository, Node 22,
  build `pnpm --filter web... run build`, Deploy Previews on for PRs:
  `stg-interpreter-app` (stg.interpreter-app.eu, production branch `staging`) → environment `staging`;
  `interpretor-app` (interpreter-app.eu, production branch `main`) → environment `production`;
  `leonor-app` (Netlify subdomain only, also builds `main`) → legacy, see Q4. PR Deploy Previews disappear when Git
  builds are stopped (accepted: they cannot keep a session anyway, see non-goals).
- A4: translation keys are not needed by agents locally (translation calls are mocked in tests).
- A5: alwaysdata's PostgreSQL major version ≥ 17-compatible for what Prisma generates; CI and local use 17 (WP-03 checks
  the alwaysdata version and aligns the image tag if needed).

Risks and mitigation
- R1: switching alwaysdata to Node 22 breaks a native module (argon2). → staging first; argon2 has Node 22 prebuilds;
  rollback = switch back to 20 in the admin.
- R2: the first pipeline deploy fails half-way (rsync done, restart fails). → staging first; the job fails loudly;
  manual restart in the admin as before.
- R3: Netlify builds stopped but GitHub deploy not working → web not updated. → stop Netlify builds only after a
  successful CLI deploy on staging.
- R4: a protection rule blocks the owner. → owner bypass (D11).
- R5: `wt:setup` overwrites a real `.env`. → never overwrites without `--force`; refuses non-localhost targets.
- R6: CI time grows (service containers + bundle smoke ≈ +1–2 min). Acceptable.

Open questions for the owner
- Q1 (answered): one Netlify site per environment — see A3.
- Q2 (answered): merge commits only and an owner bypass — yes.
- Q3 (answered): Node 22 now, Node 24 in a later plan (added to the backlog in WP-06).
- Q5: this branch starts from `docs/plan-workflow`, which also holds unmerged app work (pdf.js 6, CSP, UI restyle).
  Before opening the PR to `staging`: either merge `docs/plan-workflow` first, or rebase this branch onto `staging`
  keeping only the docs it needs. Decided with the owner before the PR (deferred on 2026-12-22: `staging` untouched for now).
- Q4 (answered): `leonor-app` is legacy → stop its builds.

## 7. Impacted files
| File | Change | WP |
|---|---|---|
| `.nvmrc`, `package.json` (engines, `verify*` scripts) | create / modify | [WP-01](wp-01-node22-verify.md) |
| `scripts/verify.mjs` | create | WP-01 |
| `apps/server/package.json` (`typecheck`, `start:prod`) | modify | WP-01 |
| `.github/workflows/ci.yml` | modify (Node from `.nvmrc`, jobs call `pnpm verify:*`, permissions) | WP-01 |
| `docs/development.md` (Node 22, `pnpm verify`) | modify | WP-01 |
| `apps/server/src/modules/health/*` (module, controller, service, spec), `app.module.ts` | create / modify | [WP-02](wp-02-health-endpoint.md) |
| `docs/api.md` | modify | WP-02 |
| `scripts/build-server-bundle.sh`, `ci.yml` (`server-bundle` job), `scripts/verify.mjs` (`--bundle`) | create / modify | [WP-03](wp-03-server-bundle-smoke.md) |
| `.github/workflows/deploy.yml` (create), `deploy-server.yml` (delete), `ci.yml` (deploy calls) | | [WP-04](wp-04-gated-deploy.md) |
| `docs/deployment.md` | modify | WP-03, WP-04 |
| `docker-compose.yml`, `scripts/wt-setup.mjs`, `scripts/wt-teardown.mjs`, `scripts/lib/slots.mjs` (+ test), `package.json` (`stack:*`, `wt:*`, `dev`), `.gitignore` (`.worktree.env`) | create / modify | [WP-05](wp-05-local-stack.md) |
| `apps/web/vite.config.ts` (`WEB_PORT`), `apps/web/e2e/fixtures/fakeBackend.ts` (`E2E_PORT`) | modify | WP-05 |
| `docs/development.md`, `AGENTS.md` §3, `.claude/skills/implement-plan/SKILL.md`, `.claude/skills/plan-feature/templates/plan.md` | modify | WP-05 |
| `docs/contributing.md`, `docs/plans/backlog.md` | modify | [WP-06](wp-06-branch-policy-settings.md) |

## 8. Test plan
### 8.1 Unit / integration tests
| Test file | Cases | WP |
|---|---|---|
| `apps/server/src/modules/health/health.controller.spec.ts` | 200 + version when DB and Redis answer; 503 without details when Prisma throws, when Redis throws, when a check exceeds the timeout; version from `APP_VERSION`, from `version.txt`, `"dev"` fallback | WP-02 |
| `scripts/lib/slots.test.mjs` (`node --test`, built-in) | first free slot; idempotent for the same path; freed slot reused; error when 16 slots are taken; registry file missing / corrupt | WP-05 |
| `scripts/lib/env.test.mjs` (`node --test`) | env generation from the example; refuses to overwrite; refuses non-localhost `DATABASE_URL` / `REDIS_URL` / `S3_ENDPOINT` | WP-05 |

The `node --test` suites run in `pnpm verify` and in CI (`server` job, cheap).

### 8.2 End-to-end tests
No new scenario. The existing suite must pass with `E2E_PORT` unset (CI) and set (two worktrees at once, WP-05 check).
The `server-bundle` job is the integration test of the deploy artifact (4.4).

### 8.3 Verification commands
Until WP-01 lands: the commands of `AGENTS.md` §3. After: `pnpm verify --all`; workflow changes are checked by running
them (PR on the plan branch, then `workflow_dispatch` of `deploy.yml` on `staging`).

## 9. Real-conditions tests
1. PR from `feat/ci-cd-local-env` → `staging`: all checks green, including `server-bundle`; no deploy job runs on a PR.
2. Before merging, owner actions of §10 for **staging** done (Node 22, environment, secrets, API token, Netlify site id).
3. Merge → staging pipeline: checks → `deploy-api` (rsync, restart, `/health` shows the merge SHA) → `deploy-web`.
   Open the staging web app: sign in, reload (unlock), open a preparation, save, Dictionary loads (regressions 1, 4, 6 of
   `docs/development.md` → "Manual test checklist").
4. Gate test: a throw-away PR with a failing unit test cannot be merged (required check), and a `workflow_dispatch`
   of `deploy.yml` from a branch other than `staging` / `main` is refused by the environment rules.
5. Stop Netlify Git builds for staging only after step 3 succeeded; push a doc-only change to staging through a PR →
   web redeployed by GitHub only.
6. Production: PR `staging` → `main`; the deploy waits for the owner's approval; approve; same checks as 3 on production.
7. Local: in the main checkout and two worktrees, `pnpm stack:up` once, `pnpm wt:setup` in each, `pnpm dev` in two of
   them at once (different ports, sign up in both, upload a PDF in both: files land in different buckets),
   `pnpm verify:e2e` in two worktrees at once, then `pnpm wt:teardown` (database and bucket gone, slot freed).

## 10. Deployment and follow-up
Prerequisites (staging first, then production). Who does what (owner decision 2026-12-22: the agent applies the
settings itself by driving the owner's browser):
- **Agent, in the browser, after asking the owner to confirm each change at that moment** (account settings):
  - alwaysdata: read the site ids, the command (A1) and the PostgreSQL version (A5); switch each site to Node.js 22
    (staging, then production after §9 step 3).
  - GitHub: environments `staging` / `production` (branch rules, required reviewer on production), non-secret
    environment variables (`API_URL`, `VITE_API_URL`, `VITE_S3_URL`), `ALWAYSDATA_KNOWN_HOSTS` (public host key, checked
    against the fingerprint shown by alwaysdata), the ruleset of 4.6, merge settings, stale branch deletion.
  - Netlify: read the site ids and the `VITE_*` values; "Stop builds" after §9 step 5.
- **Owner only — secret values never go through the agent** (repo rule: agents never read or handle secrets):
  create the alwaysdata API token and the Netlify personal access token, and paste them, together with the
  existing SSH deploy key if it has to move, into the GitHub secrets the agent lists (names and where).
  The agent opens the right pages and waits.

Follow-up
| When | What to check | How | Expected |
|---|---|---|---|
| Each deploy, first week | Pipeline duration and result, no manual restart needed | GitHub Actions run, alwaysdata admin | green, < 10 min, `/health` version = SHA |
| D+1 after first production deploy | API errors since the restart | alwaysdata logs | no new error type |
| D+7 | Agents used `wt:setup` / `verify` in parallel worktrees | owner feedback, `.claude/worktrees` | no port / database collision |
| First dependency upgrade PR | Pinned actions / `netlify-cli` version still fine | CI | green |

Archiving criteria: three successful pipeline deploys to staging and one to production without a manual step; one
parallel multi-worktree session without collision; stale branches deleted; docs up to date.

## 11. Rollback
- Pipeline: revert the workflow commits (restores `deploy-server.yml`), re-enable Netlify Git builds; secrets and
  environments can stay (unused).
- Node: switch the alwaysdata site back to Node 20 (the code doesn't need 22 to run on the server).
- Health module: harmless if left; revertible on its own.
- Local tooling: revert; developers fall back to their own `.env`.
- A bad deploy (not the pipeline itself): `workflow_dispatch` of `deploy.yml` on the previous good commit (D12).
No data is touched by this plan.

## 12. Work packages
| WP | Title | Depends on | Parallel group | Status |
|---|---|---|---|---|
| [WP-01](wp-01-node22-verify.md) | Node 22 alignment, `pnpm verify`, CI calls it | — | A | done |
| [WP-02](wp-02-health-endpoint.md) | `GET /health` with version | — | A | done |
| [WP-03](wp-03-server-bundle-smoke.md) | Server bundle script + CI smoke test | WP-01, WP-02 | B | done |
| [WP-04](wp-04-gated-deploy.md) | Gated deploy pipeline (API + web), environments, hardening | WP-03 | C | done |
| [WP-05](wp-05-local-stack.md) | Shared local stack + `wt:setup` / `wt:teardown` + skill updates | WP-01 | B | done |
| [WP-06](wp-06-branch-policy-settings.md) | Branch policy docs, owner checklist (rulesets, environments, secrets), stale branch cleanup | WP-04 | D | done |

Status: `todo` | `in-progress` | `done` | `dropped`. Commits are tagged `[ci-cd-local-env/WP-NN]`.

## 13. Decision log
- 2026-12-22 — Owner: keep alwaysdata and Netlify; shared local stack isolated per worktree; the owner works alone;
  the alwaysdata command was right (only the repo docs / `start:prod` are stale).
- 2026-12-22 — Owner: merge commits only with owner bypass (Q2); Node 22 now, Node 24 later (Q3); the agent performs
  the hosting / GitHub settings through the browser, secret values stay with the owner (§10). Netlify layout checked
  in the UI (A3), new question Q4 on the legacy `leonor-app` site.
- 2026-12-22 — Plan approved by the owner; split into WP-01…WP-06. Server `test:e2e` (never run in CI so far) added
  to `verify:server` in WP-01. Netlify / alwaysdata site ids are variables, not secrets.
- 2026-12-22 — Baseline: `apps/web/src/workers/pdfConfig.test.ts` failed in a fresh Windows worktree (`core.autocrlf`
  rewrote the pdf.js LICENSE files). Fixed before WP-01 with a root `.gitattributes` (`-text` on the copied pdf.js
  assets): every new agent worktree would have hit it.
- 2026-12-22 — Owner: `staging` is not touched for now (another agent is working; Q5 deferred): no PR, merge or
  deploy, and no ruleset on `main` / `staging` until the owner says so (it would block direct pushes of that agent).
  Code packages continue on `feat/ci-cd-local-env`; WP-06 part B stops before anything that affects `staging` / `main`.
  Q4: the legacy Netlify site `leonor-app` is to be stopped (Git builds stopped; deletion later, owner's call).
- 2026-12-22 — Done in the Netlify UI by the agent (owner approved): `leonor-app` → Build status "Stopped builds".
  The site keeps serving its last deploy; re-enable or delete it from the same screen.
- 2026-12-22 — Review of WP-03: web unit tests with heavy key derivation (`UnAuth.test.tsx`, `compression.test.ts`)
  hit vitest's 5 s timeout in the full suite when several agents load the machine (20 threads); they pass alone and
  in CI. Pre-existing; to be recorded in `docs/known-issues.md` in WP-06 (fix out of scope: per-test timeouts or
  fewer vitest threads when `WT_SLOT` is set).
- 2026-12-22 — Code and docs of WP-01…WP-05 and WP-06 part A committed. Final local verification (Windows, slot 1):
  tooling, server (typecheck, lint, unit, e2e, build), web (typecheck, lint, build), e2e (28 Playwright tests) and
  bundle (build + smoke) green; web unit tests 65/65 on rerun after one T13 timeout. Plan stays `in-progress`:
  WP-06 part B (settings) and the first CI / deploy runs wait for the owner's go on `staging`.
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
  projects**, switch alwaysdata to Node 22. Work package statuses unchanged: WP-06 part B (settings) still waits for the owner; WP-04 is superseded in part by this combination (see docs/deployment.md).

- 2026-12-24 — WP-06 part B status (read from GitHub): done — environments, per-environment variables, repository
  secrets (`ALWAYSDATA_API_TOKEN`, `NETLIFY_AUTH_TOKEN`), first green pipeline on `staging` (run 51361977586).
  Left: merge commits only (squash and rebase still allowed), rulesets on `main` / `staging` (none), stopping Netlify
  Git builds (not checked from here), production rollout (§10 step 7), deletion of `develop`,
  `feat/security-encryption-tests`, `feat/reintegrate-develop` (+ worktree) and `docs/plan-workflow` (all four already
  in `main` and `staging`). `ALWAYSDATA_PATH_DEV` / `_PRD` stay: the combined pipeline uses them. local verification at `b6b9136` (Windows): `pnpm verify` tooling + server + web + e2e, 14/14 steps green (web 653 unit tests, Playwright 50/50).

- 2026-12-27 — follow-up: staging still runs `e963932` (`/health` and `leonor-build` meta), production still `main` = `c06223e` (no `/health`, 404); no CI run since 2026-12-23. WP-06 part B unchanged: rulesets on `main` / `staging`, merge commits only, stale branch deletion and Netlify Git builds stop still wait for the owner's decision; production rollout waits for the push to `main`.

- 2026-12-28 — production rollout: `main` = `6fe2f31` (CI run 52108531406, owner approved the `production` environment), migrations applied by the pipeline without baseline reconcile, `api.interpreter-app.eu/health` and the `interpreter-app.eu` `leonor-build` meta = `6fe2f31`. Archiving criteria: pipeline deploys met (staging ≥ 3, production 1, the only manual step being the required review); still open: WP-06 part B owner decisions (rulesets on `main` / `staging`, merge commits only, stale branch deletion, Netlify Git builds stop).

- 2026-12-28 — owner: apply the remaining settings. Done by the agent (gh API + browser): merge commits only (squash / rebase disabled); ruleset "Protect main and staging" (id 30678936: pull request with 0 approvals and merge method `merge`, the four required checks, no force push, no deletion, bypass = repository admin); branches `develop`, `docs/plan-workflow`, `feat/reintegrate-develop`, `feat/security-encryption-tests` deleted on GitHub and locally (all ancestors of `main`) with the `agent-af48989fd2622af6b` worktree and its branch; Netlify Git builds checked "Stopped" on `stg-interpreter-app` and `interpretor-app`. WP-06 done, plan in monitoring. Archiving criteria left: one parallel multi-worktree session without collision (owner feedback).

## 14. Outcome (filled when archiving)
