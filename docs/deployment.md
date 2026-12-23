# Deployment & CI/CD

## Overview
| Component | Host | Trigger | Config |
|---|---|---|---|
| API (`apps/server`) | alwaysdata (account `leonor-app-api`) | green CI on a push to `main` (production, owner approval) / `staging` (staging), or manual run | [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) (called by [ci.yml](../.github/workflows/ci.yml)) |
| Web (`apps/web`) | Netlify (`interpretor-app` production, `stg-interpreter-app` staging) | same pipeline, right after the API | [deploy.yml](../.github/workflows/deploy.yml), [netlify.toml](../netlify.toml), [apps/web/public/_redirects](../apps/web/public/_redirects) |
| Database | alwaysdata PostgreSQL | Prisma migrations applied by the same pipeline, before the API | [apps/server/prisma/migrations](../apps/server/prisma/migrations), [db-migrate.sh](../apps/server/scripts/db-migrate.sh) |
| Redis | alwaysdata service (compiled from source) | manual | — |
| PDF storage | Scaleway Object Storage (`files-bucket` prod, `dev-files-bucket` dev/staging, region `nl-ams`) | manual (CORS) | [bucket.notes.md](bucket.notes.md) |

Quality gate: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every PR and on pushes to `main` /
`staging`: server (repo script tests, migrations applied to an empty Postgres and checked against `schema.prisma`,
type-check, lint, unit and e2e tests, build), server bundle (builds the deployable bundle, starts it against Postgres +
Redis, checks `/health`, see "Server bundle"), web (type-check, lint, unit tests with coverage, build) and web e2e
(Playwright). Nothing is deployed unless all four passed on that commit; run `pnpm verify` locally before pushing
(see [contributing.md](contributing.md)).

# Deploy pipeline

```mermaid
flowchart LR
  push[push to staging / main] --> server & web & e2e[web-e2e]
  server --> bundle[server-bundle: build + smoke test]
  bundle & web & e2e --> check[check: still the branch head?]
  check --> deployApi[deploy-api: migrations + rsync + restart + /health]
  deployApi --> deployWeb[deploy-web: build + Netlify deploy]
  deployWeb --> smoke[smoke: staging only]
```

- On a **push** to `staging` or `main` (never on a pull request), the `deploy` job of `ci.yml` runs once `server`,
  `server-bundle`, `web` and `web-e2e` are green. It calls the reusable workflow `deploy.yml` with the GitHub environment
  `staging` (branch `staging`) or `production` (branch `main`); `production` waits for the owner's approval.
- **Concurrency**: CI runs of pushes are never cancelled and do not wait for each other (one group per commit; pull
  request runs are still cancelled by newer commits). `deploy.yml` holds the lock `deploy-<environment>`
  (`cancel-in-progress: false`): two deploys (hence two migrations) of one environment never overlap, a newer one waits.
  Inside the lock, the `check` job skips a run whose commit is no longer the branch head (CI runs can finish out of
  order), so an older commit never replaces a newer one. The staging smoke test runs after `deploy.yml`, outside the lock.
- `check`: compares `GITHUB_SHA` with the branch head (`gh api`, read-only token); manual runs always deploy.
- `deploy-api` (environment `staging` / `production`, `postgres:17` service container as shadow database):
  1. refuses to run unless the ref is `refs/heads/staging` for `staging` and `refs/heads/main` for `production`
     (the environments' branch rules enforce it too) and picks the target folder (`$ALWAYSDATA_PATH_DEV/server` /
     `$ALWAYSDATA_PATH_PRD/server`);
  2. checks out the commit (on a manual run, the chosen one), exports the web settings of the environment for
     `deploy-web` (`NETLIFY_SITE_ID`, `VITE_API_URL`, `VITE_S3_URL`: fails here, before anything is deployed, if one is
     missing), `pnpm install` (Prisma CLI);
  3. takes the `server-bundle` artifact of the same CI run (`server-bundle.tgz`, unpacked into `.deploy_bundle/server`):
     what is deployed is exactly what was smoke-tested; on a manual run it rebuilds it with
     `scripts/build-server-bundle.sh`;
  4. checks the bundle (`dist/src/main.js`, `prisma/migrations`, `node_modules/.prisma/client`, `build-info.json`) and
     that `build-info.json` holds the commit being deployed;
  5. opens an SSH tunnel `localhost:15432` → `DB_HOST:5432` through the alwaysdata SSH host
     ([.github/actions/alwaysdata-db-tunnel](../.github/actions/alwaysdata-db-tunnel/action.yml)); fails with an
     explicit error if forwarding is refused or the database is unreachable;
  6. applies the migrations: `bash apps/server/scripts/db-migrate.sh` with `DATABASE_URL = MIGRATE_DATABASE_URL`, the
     service container as shadow database and `RECONCILE_BASELINE` from the manual input (see "Database schema").
     Runs **before** the upload: a failed migration stops the job while the old code keeps serving;
  7. `rsync -az --delete` of the bundle over SSH with the runner's own `rsync` / `ssh` (no third-party action), then
     deletes the keys;
  8. restarts the site through the alwaysdata API: `POST https://api.alwaysdata.com/v1/site/<ALWAYSDATA_SITE_ID>/restart/`
     (synchronous), HTTP basic auth with user `<ALWAYSDATA_API_TOKEN> account=leonor-app-api` and an empty password,
     passed to `curl` on stdin ([API usage](https://help.alwaysdata.com/en/docs/development/api/usage/));
  9. polls `<API_URL>/health` every 5 s for up to 180 s until `version` equals the deployed commit SHA. A failure here
     does not always mean the code is not live (slow boot): open `<API_URL>/health` before redeploying.
- `deploy-web` (after `deploy-api`): checks out the same commit, builds with `pnpm --filter web... run build`, the
  environment's `VITE_API_URL` / `VITE_S3_URL` and `COMMIT_REF` = the commit (→ `<meta name="leonor-build">`), checks
  the marker, then `npx --yes netlify-cli@27.33.0 deploy --prod --no-build --dir apps/web/dist --site $NETLIFY_SITE_ID
  --message <sha>` (Netlify CLI fetched in CI only, exact version pinned, not a repo dependency). The headers of
  `netlify.toml` still apply. This job has **no** `environment:`: a second job on `production` would ask for a second
  approval after the API is already live. It gets the environment's (non-secret) variables from `deploy-api`;
  `NETLIFY_AUTH_TOKEN` is a repository secret.
- `smoke` (`ci.yml`, staging only, when `deploy.yml` deployed): `smoke-staging.yml` waits until the API `/health` and
  the web `leonor-build` meta both report the commit, runs the Playwright smoke suite and deletes the smoke accounts
  ([development.md "Staging smoke test"](development.md#staging-smoke-test)). A red smoke run blocks promotion to `main`
  by convention; it does not roll back.
- Workflows run with a read-only token (`permissions: contents: read`); `pnpm/action-setup` is pinned to a commit SHA.
  No step prints a secret (no `set -x`; tokens reach `curl` through stdin, not its command line).

## Environments, secrets and variables
Names only; values are never written in the repository. Set by
[setup-deploy-environments.sh](../apps/server/scripts/setup-deploy-environments.sh) (see "One-time setup").

| Name | Kind | Scope | Value |
|---|---|---|---|
| `ALWAYSDATA_HOST` | secret | repository | `ssh-leonor-app-api.alwaysdata.net` |
| `ALWAYSDATA_USER` | secret | repository | `leonor-app-api` (SSH user) |
| `ALWAYSDATA_SSH_KEY` | secret | repository | private deploy key; its public key is in `~/.ssh/authorized_keys` on the server |
| `ALWAYSDATA_PATH_PRD` / `ALWAYSDATA_PATH_DEV` | secret | repository | `/home/leonor-app-api/prd` / staging base path (the bundle goes to `<path>/server`) |
| `ALWAYSDATA_API_TOKEN` | secret | repository | alwaysdata API token `github-deploy` (dedicated profile restricted to account `leonor-app-api`) |
| `NETLIFY_AUTH_TOKEN` | secret | repository | Netlify personal access token (**new**) |
| `MIGRATE_DATABASE_URL` | secret | environment (`staging`, `production`) | `postgresql://<deploy user>:<password>@localhost:15432/leonor-app-api_dev` (staging) / `…_prd` (production): goes through the tunnel |
| `ALWAYSDATA_SITE_ID` | variable | environment | id of the staging / production site (admin URL of the site, or `GET /v1/site/`) |
| `API_URL` | variable | environment | `https://dev.interpreter-app.eu` / `https://api.interpreter-app.eu` (no trailing slash) |
| `DB_HOST` | variable | environment | `postgresql-leonor-app-api.alwaysdata.net` |
| `NETLIFY_SITE_ID` | variable | environment | Netlify site id of `stg-interpreter-app` / `interpretor-app` (**new**) |
| `VITE_API_URL` | variable | environment | `https://dev.interpreter-app.eu` / `https://api.interpreter-app.eu`, baked into the web build (**new**, formerly `netlify.toml`) |
| `VITE_S3_URL` | variable | environment | `https://s3.nl-ams.scw.cloud/dev-files-bucket/` / `https://s3.nl-ams.scw.cloud/files-bucket/`, CSP `connect-src` of the web build (**new**, formerly `netlify.toml`) |
| `WEB_URL` | variable | environment `staging` | `https://stg.interpreter-app.eu` (smoke test) |
| `SMOKE_SKIP_TRANSLATION` | variable | environment `staging` | optional, skips the DeepL check of the smoke test ([known-issues.md](known-issues.md)) |

## Manual re-deploy, rollback and reconcile
Actions → **Deploy** → "Run workflow" (or `gh workflow run deploy.yml --ref <branch> -f environment=<env> ...`): pick
the branch (`staging` for `staging`, `main` for `production`; any other combination is refused), the environment and
optionally:
- **commit**: a commit of that branch (full or short SHA; empty = branch head). The workflow checks out that commit,
  rebuilds the bundle with `scripts/build-server-bundle.sh` (`build-info.json` = that commit), applies the migrations of
  that commit (normally none: they are already applied and migrations have no down step) and deploys API then web as
  above (production still waits for approval). **Rollback** = run it with the last good commit. Only commits that
  contain this pipeline (`scripts/build-server-bundle.sh`, `GET /health` reading `build-info.json`) can be deployed this
  way. A manual run does not start the smoke test: run `smoke-staging.yml` by hand if needed.
- **reconcile_baseline**: see "Database schema" (first baseline of a database that predates `0_init`).

Re-running the `deploy` job of an earlier CI run also works while its `server-bundle` artifact exists (7 days), but it
is skipped by `check` if that commit is no longer the branch head: use the manual run instead.

## Failed deploy
- Fails before the migrations (ref check, missing variable, bundle, tunnel): nothing changed.
- Fails in the migrations: nothing was uploaded, the old code keeps serving (`migrate deploy` stops at the first failed
  migration, see "Database schema").
- Fails at restart or `/health`: the new files are in place. Restart the site from the alwaysdata admin and check
  `<API_URL>/health`; if the new code is broken, re-deploy the previous good commit (above). `deploy-web` does not run,
  so the web app stays on its previous version.
- Fails in `deploy-web`: the API is new, the web app old. Fix and re-run the failed job (or a manual run).

# Server

Hosted on alwaysdata, account `leonor-app-api` (Small plan).

## Infrastructure (alwaysdata admin)
- **Sites**: production `api.interpreter-app.eu` (also `leonor-app-api.alwaysdata.net`), working dir
  `/home/leonor-app-api/prd/server` (`$ALWAYSDATA_PATH_PRD/server`); staging `dev.interpreter-app.eu`, working dir
  `$ALWAYSDATA_PATH_DEV/server`. Type Node.js (20 until switched to 22, see "One-time setup"), command `node dist/src/main.js` (the Nest build emits
  `dist/src/main.js`; same as `start:prod`). The working dir must stay the bundle root: `GET /health` reads
  `build-info.json` from it. Environment variables (incl. secrets) are set in Web → Sites → ⚙ → Environnement.
- **PostgreSQL**: databases `leonor-app-api_prd` (production) and `leonor-app-api_dev` (staging) on
  `postgresql-leonor-app-api.alwaysdata.net`, user `leonor-app-api` (the app); the deploy workflow uses the user of
  the `MIGRATE_DATABASE_URL` secret (see "One-time setup").
- **Redis**: alwaysdata does not provide Redis; it is compiled from source in `/home/leonor-app-api/redis/`
  and run as a service (Avancé → Services) on `services-leonor-app-api.alwaysdata.net:8300`.

## Deployment
The `deploy-api` job of the [deploy pipeline](#deploy-pipeline) applies the migrations, rsyncs the server bundle to
`<ALWAYSDATA_PATH_PRD|DEV>/server`, restarts the site through the alwaysdata API and waits for `/health` to report the
deployed commit. No manual restart is needed.

### Server bundle (`scripts/build-server-bundle.sh`)
The bundle steps as a script, run by CI (and by a manual deploy) and locally (Git Bash on Windows), after
`pnpm install`: `bash scripts/build-server-bundle.sh` builds `@repo/types`, runs `prisma generate` and `nest build`,
then assembles `.deploy_bundle/server` (git-ignored): `pnpm deploy --prod --legacy`, `dist/`, `prisma/` (schema and
migrations), the generated `node_modules/.prisma/client`, and `build-info.json` (`{"sha": "<$GITHUB_SHA, else git
rev-parse HEAD>", "builtAt": "<ISO date>"}`) at its root, read by `GET /health`. It fails if one of them is missing.
The entry point is `node dist/src/main.js`, started from the bundle folder (`build-info.json` is read from the working
directory).

`node scripts/smoke-server-bundle.mjs [--env-file <file>]` starts that entry point with the environment it receives
(`--env-file` is loaded if it exists, without overriding variables already set), polls
`http://127.0.0.1:$PORT/health` (`PORT` default 3000, checked free first) for at most 60 s until it answers 200 with
`version` = `EXPECTED_VERSION` (default `$GITHUB_SHA`, else `git rev-parse HEAD`), then always stops the server
(`SIGTERM`, `SIGKILL` after 5 s; `taskkill /T /F` on Windows) and exits 0 or 1.

`pnpm verify:bundle` runs both (smoke with `--env-file apps/server/.env`): locally it needs the local stack and a
`pnpm wt:setup` checkout (Postgres with the migrations applied, Redis), and the API port of `apps/server/.env` must be
free (override with `PORT=<port> pnpm verify:bundle`).

CI job `server-bundle` (after `server`): Postgres 17 and Redis 7 service containers, `prisma migrate deploy` on that
throw-away database only, dummy secrets, `pnpm verify:bundle` with `EXPECTED_VERSION` = the commit SHA, then uploads the
bundle as the workflow artifact `server-bundle` (a single `server-bundle.tgz`, kept 7 days: a tarball keeps the pnpm
symlinks of `node_modules`, which `upload-artifact` would replace by copies).

## One-time setup
Done once (and again whenever a name below is missing), by
[apps/server/scripts/setup-deploy-environments.sh](../apps/server/scripts/setup-deploy-environments.sh) (idempotent;
run from the repo root with `gh` logged in as a repository admin):

```bash
bash apps/server/scripts/setup-deploy-environments.sh               # asks for the missing secrets (hidden input)
bash apps/server/scripts/setup-deploy-environments.sh --no-secrets  # environments + variables only, lists what is missing
```

It creates the GitHub environments `staging` (deployment branch `staging`) and `production` (deployment branch `main`,
required reviewer = owner), sets the variables `API_URL`, `DB_HOST`, `VITE_API_URL`, `VITE_S3_URL` and (staging)
`WEB_URL`, then, for what is still missing:
- asks for the alwaysdata API token (Profile → Tokens, 2FA: token `github-deploy` of a dedicated profile restricted to
  account `leonor-app-api`), stores it as the repository secret `ALWAYSDATA_API_TOKEN` and sets each environment's
  `ALWAYSDATA_SITE_ID` from `GET /v1/site/` (the site whose address is the host of `API_URL`);
- stores each environment's `MIGRATE_DATABASE_URL` (`postgresql://<user>:<password>@localhost:15432/<db>`), derived
  through the same token from the site's own `DATABASE_URL` (alwaysdata site environment, host swapped for the tunnel
  end, never printed); if that fails, it asks for the database user and password instead;
- asks for a Netlify personal access token (User settings → Applications → Personal access tokens), stores it as the
  repository secret `NETLIFY_AUTH_TOKEN` and sets each environment's `NETLIFY_SITE_ID` from the Netlify API (site
  `stg-interpreter-app` for staging, `interpretor-app` for production); if a site is not found, it asks for its id
  (Site configuration → Site details → Site ID).

Secrets are read without echo and piped to `gh` / `curl` on stdin, never printed or passed as arguments. Existing
secrets and variables of the ones it asks for are kept; `API_URL`, `DB_HOST`, `VITE_*` and `WEB_URL` are (re)written.

Owner steps outside the script (browser):
- **Netlify, both projects** (`stg-interpreter-app`, `interpretor-app`): Site configuration → Build & deploy →
  Continuous deployment → **Stop builds** (no Git auto-builds, no auto-publishing), **before** the first push that
  carries this pipeline: `netlify.toml` no longer holds `VITE_API_URL` / `VITE_S3_URL`, so a Git build would publish an
  app without them and race with the pipeline. Then delete `VITE_API_URL` / `VITE_S3_URL` from the Netlify UI
  environment, if still there (the GitHub variables are the only source).
- **alwaysdata**: switch both sites to Node.js 22 (staging first) to match CI (`.nvmrc`).

The migration user is `leonor-app-api`: it owns every table, and PostgreSQL only lets the table owner run `ALTER TABLE`
(`db-migrate.sh` refuses any user that does not own every table). Transferring ownership to a dedicated user per
database needs the current owner to be a member of the new role, which alwaysdata users are not; isolation therefore
relies on the environment secrets and the production reviewer.

If the SSH tunnel is ever refused (step "Open DB tunnel" fails with an explicit error), the fallback (direct connection
to `postgresql-leonor-app-api.alwaysdata.net:5432` with `sslmode=require`, no tunnel step) is decided with the agent
before any other deploy; the old code keeps serving.

First deploy of each environment: the log shows "baselined 0_init" (the existing database matched the baseline), the
restart and a green health check; `SELECT migration_name, finished_at FROM _prisma_migrations;` returns `0_init` and
the later migrations.

## Rotating secrets
[apps/server/scripts/rotate-secrets.sh](../apps/server/scripts/rotate-secrets.sh) renews the server secrets of both
environments through the alwaysdata API (`bash apps/server/scripts/rotate-secrets.sh [--dry-run]`, asks for the API token
without echo, shows the plan with names only and applies it only after `rotate` is typed):
- new `JWT_SECRET` / `JWT_REFRESH_SECRET` per site (every session is signed out);
- new password for the PostgreSQL user of `DATABASE_URL` (shared by both databases), written into the `DATABASE_URL` of
  every site using it and into the GitHub `MIGRATE_DATABASE_URL` secrets;
- new Redis password when the redis service holds it (command, environment or health check), replaced in the service
  and in the site environments (`REDIS_URL`, `REDISCLI_AUTH`); otherwise it is reported and left to the owner;
- restarts the redis service and both sites, then checks both APIs answer.

Not covered (by hand): Scaleway S3 keys (`S3_ACCESS_KEY` / `S3_SECRET_KEY`, Scaleway console → IAM → API keys, then the
site environments), DeepL / Google keys. The deploy SSH private key only lives in GitHub secrets (the server holds the
public key), so a leak of the alwaysdata servers does not expose it.

When to run it: after any suspected exposure of the server environment (e.g. the alwaysdata intrusion of
2026-12-15/16, see [known-issues.md](known-issues.md)) and when someone with access leaves.

## Docker image of the API (optional)

[apps/server/Dockerfile](../apps/server/Dockerfile) (context: repo root, [.dockerignore](../.dockerignore) excludes
`apps/web`, `.env` files and tests) builds `@repo/types`, generates the Prisma client and builds the API, then runs
`node dist/src/main.js` as the non-root `node` user on port 3000 with production dependencies only:

```bash
docker build -f apps/server/Dockerfile -t leonor-api .
docker run --rm -p 3000:3000 --env-file apps/server/.env leonor-api
```

It is not used by the alwaysdata deployment (GitHub Actions) and has not been run in CI. Environment variables are
passed at run time, never baked into the image. `main.ts` enables shutdown hooks so `docker stop` (SIGTERM) closes
Prisma / Redis connections cleanly.

## Database schema
Schema changes ship as Prisma migrations (`apps/server/prisma/migrations`, created locally with
`pnpm --filter app-server run db:migrate --name <change>`, see [development.md](development.md)) and are applied by the
deploy workflow, staging first, then production. Nobody runs `prisma db push` against a remote database any more, and
agents never run any migration command against a remote database.

What `apps/server/scripts/db-migrate.sh` does on every deploy:
1. **Preflight**: aborts if the database user does not own every table of schema `public` (migrations would fail on
   `ALTER TABLE`).
2. **Auto-baseline** (once per database): a database created before Prisma Migrate (tables but no `_prisma_migrations`)
   is compared with `0_init` through the shadow database; if it matches exactly, `0_init` is marked as applied
   ("baselined 0_init"); if not, the script prints the SQL difference and aborts without writing anything — the owner
   reconciles the database first. An empty database gets `0_init` applied normally. When the difference only touches
   constraints, indexes or nullable columns, the reconciliation is scripted: run the deploy workflow manually
   (`gh workflow run deploy.yml --ref <staging|main> -f environment=<staging|production> -f reconcile_baseline=<database name>`); the script then
   applies that SQL in one transaction, refuses any statement that could lose data (`DROP TABLE/COLUMN`, type
   changes, `RENAME`, `TRUNCATE`, `DELETE FROM`, `UPDATE`, `NOT NULL`), checks that no difference remains and baselines.
3. `prisma migrate deploy` applies the pending migrations (advisory lock; stops at the first failure).

Rules for migrations:
- They run **while the old code still serves** (before rsync / restart): every migration must work with the previous
  code (expand / contract). Add nullable or defaulted columns, backfill, tighten in a later release; never rename or drop
  in the same release as the code change.
- **Dropping a column takes two releases**: the old Prisma client selects every scalar field of its schema, so it breaks
  between the migration and the restart if the column is gone. Release N marks the field `@ignore` (column nullable or
  defaulted), release N+1 removes the field and ships the `DROP` migration.
- Migration files are never edited once merged to `staging`. Destructive SQL (DROP, type change, NOT NULL on an existing
  column) needs the owner's explicit approval in the plan.
- There are no down migrations: fix a bad migration with a new forward migration. If a migration failed midway, the
  owner repairs the database, then marks it with
  `pnpm exec prisma migrate resolve --rolled-back <migration name>` (from `apps/server`, `DATABASE_URL` pointing at
  that database) so the next deploy applies it again.

## Connect to the server
```
ssh leonor-app-api@ssh-leonor-app-api.alwaysdata.net
```

# Web

- Built by the `deploy-web` job of the [deploy pipeline](#deploy-pipeline) from the repo root:
  `pnpm --filter web... run build` (builds `@repo/types` then `web`), Node 22 (`.nvmrc`; pdf.js 6 requires Node ≥ 22.13),
  then `apps/web/dist` is published with the Netlify CLI. Netlify Git builds are stopped (see "One-time setup"); the
  `[build]` block of `netlify.toml` only serves a manual build in Netlify (which then needs the `VITE_*` values in the
  Netlify UI).
- `VITE_API_URL` and `VITE_S3_URL` (public, baked in at build time; `VITE_S3_URL` narrows the CSP `connect-src` to the
  bucket) are variables of the GitHub environments, the single source:

  | GitHub environment | Branch | Netlify project | Web | `VITE_API_URL` | `VITE_S3_URL` |
  |---|---|---|---|---|---|
  | `production` | `main` | `interpretor-app` | `interpreter-app.eu` | `https://api.interpreter-app.eu` | `https://s3.nl-ams.scw.cloud/files-bucket/` |
  | `staging` | `staging` | `stg-interpreter-app` | `stg.interpreter-app.eu` | `https://dev.interpreter-app.eu` | `https://s3.nl-ams.scw.cloud/dev-files-bucket/` |

- The built `index.html` carries `<meta name="leonor-build" content="<commit sha>">` (`COMMIT_REF`, set by `deploy-web`;
  `local` for a local build), so the deployed commit can be checked without a Netlify token:
  `curl -s https://stg.interpreter-app.eu | grep leonor-build`.
- Still manual (Netlify UI): custom domains and certificates.
- Security headers come from `netlify.toml` (`frame-ancestors`, `X-Frame-Options`, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy`, `COOP`); the rest of the CSP is a `<meta>` tag injected by `vite.config.ts` at build time.
  Changing the S3 endpoint, the bucket or the API URL without updating these variables blocks the app's requests.
- SPA routing relies on `public/_redirects` (`/* /index.html 200`).
- The web origin must match the API's `CLIENT_URL` (CORS) and be allowed in the S3 bucket CORS rules.

# Domains (required by the refresh token cookie)

The refresh token is an httpOnly `SameSite=Lax` cookie set by the API
([security-and-encryption.md](security-and-encryption.md#4-authentication-tokens)). Browsers only send it on
**same-site** requests: the web app and the API must share a registrable domain. The default hosts
(`*.netlify.app` and `*.alwaysdata.net`) are cross-site: with them, every reload signs the user out.

Target layout (replace `example.com` with the real domain):

| | Production | Staging |
|---|---|---|
| Web (Netlify) | `https://app.example.com` (or `https://example.com`) | `https://staging.example.com` |
| API (alwaysdata) | `https://api.example.com` | `https://api-staging.example.com` |

## Owner TODO (one-time)
1. **DNS** (at the domain registrar / DNS host):
   - `api` → `CNAME` to the alwaysdata site host (or the A/AAAA records alwaysdata gives for custom domains);
     same for `api-staging`.
   - Web: follow Netlify's instructions for the custom domain (`CNAME app → <site>.netlify.app`, or apex `A`/`ALIAS`
     records); same for `staging`.
2. **alwaysdata**: Web → Sites → add the address `api.example.com` to the production site (and `api-staging.example.com`
   to the staging site); enable the Let's Encrypt SSL certificate for each address and force HTTPS.
3. **Netlify**: Domain management → add the custom domain(s), wait for the certificate (HTTPS forced).
4. **Environment variables**:
   - alwaysdata prod: `CLIENT_URL=https://app.example.com`; `COOKIE_SECURE` **unset** (or `true`); `COOKIE_DOMAIN` unset.
   - alwaysdata staging: `CLIENT_URL=https://staging.example.com`, same cookie settings.
   - Web: `VITE_API_URL` (and `VITE_S3_URL`) of the GitHub environments (see "Web"); baked at build time, so it
     takes effect with the next deploy.
5. **S3 bucket CORS**: add the new web origins ([bucket.notes.md](bucket.notes.md)).
6. Keep the old hosts working during the switch only if needed; once the custom domains work, the old
   `*.netlify.app` origin can no longer sign in durably (cross-site cookie).

## Deploy order for the auth change (cookie refresh token)
The auth contract changed on both sides (refresh token moved from the JSON body / `Authorization` header to a cookie,
new `X-Requested-With` header required on `/auth/signin|signup|refresh|logout`, `POST /auth/logout` added):
an old web build cannot sign in against the new API (403 `csrf_header_missing`) and a new web build cannot keep a
session against the old API. Therefore:
1. Do the domain/DNS/env steps above first and check `https://api.example.com` answers.
2. Deploy server and web **together** (staging first, then prod): the deploy pipeline publishes the API, then the web
   app built with the new `VITE_API_URL`.
3. Existing users are signed out once (their old `localStorage` tokens are deleted and never sent); they sign in again.
4. Manual check: sign in, reload (stays authenticated, locked → unlock), wait > 15 min or delete the access token by
   reloading and make an API call, sign out (cookie gone in DevTools, reload → sign in modal).

# Checklist when a change needs infra work
- New server env var → alwaysdata site environment (prod and staging) + `.env.example` + [development.md](development.md).
- New web env var → GitHub environment variables (`staging`, `production`, and `setup-deploy-environments.sh`) + the
  "Export the web settings" step of `deploy.yml` + `apps/web/.env.example`.
- Schema change → commit a migration with the change; the deploy pipeline applies it (staging, then prod). It must stay
  compatible with the previous code (see "Database schema").
- New alwaysdata site, site id, API URL or database host → update the `ALWAYSDATA_SITE_ID` / `API_URL` / `DB_HOST`
  variables of the matching GitHub environment (and `MIGRATE_DATABASE_URL` if the database or its user changes).
- New web origin → update `CLIENT_URL` and bucket CORS. The web and API hosts must stay on the same site (see "Domains").
