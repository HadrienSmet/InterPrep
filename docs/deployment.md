# Deployment & CI/CD

## Overview
| Component | Host | Trigger | Config |
|---|---|---|---|
| API (`apps/server`) | alwaysdata (account `leonor-app-api`) | push to `main` (prod) / `staging` (staging), or manual run | [.github/workflows/deploy-server.yml](../.github/workflows/deploy-server.yml) |
| Web (`apps/web`) | Netlify | Netlify Git integration (branch ↔ site mapping is configured in the Netlify UI) | [netlify.toml](../netlify.toml), [apps/web/public/_redirects](../apps/web/public/_redirects) |
| Database | alwaysdata PostgreSQL | Prisma migrations applied by the deploy workflow | [apps/server/prisma/schema.prisma](../apps/server/prisma/schema.prisma) |
| Redis | alwaysdata service (compiled from source) | manual | — |
| PDF storage | Scaleway Object Storage (`files-bucket` prod, `dev-files-bucket` dev/staging, region `nl-ams`) | manual (CORS) | [bucket.notes.md](bucket.notes.md) |

Quality gate: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every PR and on pushes to `main` /
`staging`: server (type-check, lint, unit tests with coverage, build), web (type-check, lint, unit tests with coverage,
build) and web e2e (Playwright). The deploy workflow does not run the tests (it builds, migrates, deploys, restarts and
checks `/health`): verify locally before pushing (see [contributing.md](contributing.md)).

# Server

Hosted on alwaysdata, account `leonor-app-api` (Small plan).

## Infrastructure (alwaysdata admin)
- **Sites**: production `api.interpreter-app.eu` (also `leonor-app-api.alwaysdata.net`), working dir
  `/home/leonor-app-api/prd/server` (`$ALWAYSDATA_PATH_PRD/server`); staging `dev.interpreter-app.eu`, working dir
  `$ALWAYSDATA_PATH_DEV/server`. Type Node.js 20, command `node dist/src/main.js` (the Nest build emits
  `dist/src/main.js`; same as `start:prod`). The working dir must stay the bundle root: `GET /health` reads
  `build-info.json` from it. Environment variables (incl. secrets) are set in Web → Sites → ⚙ → Environnement.
- **PostgreSQL**: databases `leonor-app-api_prd` (production) and `leonor-app-api_dev` (staging) on
  `postgresql-leonor-app-api.alwaysdata.net`, user `leonor-app-api` (the app); the deploy workflow uses the user of
  the `MIGRATE_DATABASE_URL` secret (see "One-time setup").
- **Redis**: alwaysdata does not provide Redis; it is compiled from source in `/home/leonor-app-api/redis/`
  and run as a service (Avancé → Services) on `services-leonor-app-api.alwaysdata.net:8300`.

## Deployment
Pushing to `main` (production) or `staging` runs `.github/workflows/deploy-server.yml`. It can also be started manually
from the GitHub Actions tab ("Run workflow"); any other branch is refused.

- The job is bound to the GitHub environment `production` (`main`, required reviewer: the run waits for the owner's
  approval) or `staging` (`staging`), which provides the per-environment secrets / variables below.
- `concurrency: deploy-<branch>` (no cancellation): two deploys of the same branch never run (or migrate) at the same
  time; the later one waits.

Workflow steps:
1. checkout → Node 20 + pnpm → `pnpm install --frozen-lockfile` → build `@repo/types` → `prisma generate` →
   `nest build` → `pnpm deploy --prod --legacy` into `.deploy_bundle/server` → copy `dist/`, `prisma/` and the generated
   `.prisma/client` into the bundle.
2. Write `build-info.json` (`{ "sha": "<GITHUB_SHA>", "builtAt": "<ISO date>" }`) at the bundle root.
3. Pick the target path from the branch (fails for any other branch).
4. Open an SSH tunnel `localhost:15432` → `DB_HOST:5432` through the alwaysdata SSH host
   ([.github/actions/alwaysdata-db-tunnel](../.github/actions/alwaysdata-db-tunnel/action.yml)); fails with an explicit
   error if forwarding is refused or the database is unreachable.
5. Apply the migrations: `bash apps/server/scripts/db-migrate.sh` with `DATABASE_URL = MIGRATE_DATABASE_URL` and a
   throwaway `postgres:17` service container of the job as shadow database (see "Database schema"). Runs **before**
   the upload: a failed migration stops the job while the old code keeps serving.
6. `rsync -az --delete` of the bundle over SSH.
7. Restart the site through the alwaysdata API (`POST https://api.alwaysdata.com/v1/site/<ALWAYSDATA_SITE_ID>/restart/`,
   synchronous).
8. Health check: poll `<API_URL>/health` every 5 s for up to 180 s until `version` equals the deployed commit SHA.
   A failure here does not always mean the code is not live (slow boot): re-run the job's check or open
   `<API_URL>/health` before redeploying.

On `staging`, a successful deploy triggers the smoke suite (`smoke-staging.yml`, see
[development.md "Staging smoke test"](development.md#staging-smoke-test)); a red smoke run blocks promotion to `main`
by convention, it does not roll back.

There is no automatic rollback: to undo a deploy, revert the commit and push (see [known-issues.md](known-issues.md)).

Secrets and variables (names only; values are never written in the repository):

| Name | Kind | Scope | Value |
|---|---|---|---|
| `ALWAYSDATA_HOST` | secret | repository | `ssh-leonor-app-api.alwaysdata.net` |
| `ALWAYSDATA_USER` | secret | repository | `leonor-app-api` |
| `ALWAYSDATA_SSH_KEY` | secret | repository | private deploy key; its public key is in `~/.ssh/authorized_keys` on the server |
| `ALWAYSDATA_PATH_PRD` / `ALWAYSDATA_PATH_DEV` | secret | repository | `/home/leonor-app-api/prd` / staging base path |
| `ALWAYSDATA_API_TOKEN` | secret | repository | alwaysdata API token `github-deploy` (dedicated profile restricted to account `leonor-app-api`) |
| `MIGRATE_DATABASE_URL` | secret | environment (`staging`, `production`) | `postgresql://<deploy user>:<password>@localhost:15432/leonor-app-api_dev` (staging) / `…_prd` (production): goes through the tunnel |
| `ALWAYSDATA_SITE_ID` | variable | environment | id of the staging / production site (admin URL of the site, or `GET /v1/site/`) |
| `API_URL` | variable | environment | `https://dev.interpreter-app.eu` / `https://api.interpreter-app.eu` (no trailing slash) |
| `DB_HOST` | variable | environment | `postgresql-leonor-app-api.alwaysdata.net` |

## One-time setup (ops automation)
Done once before the first deploy with this workflow, by
[apps/server/scripts/setup-deploy-environments.sh](../apps/server/scripts/setup-deploy-environments.sh) (idempotent;
run from the repo root with `gh` logged in as a repository admin):

```bash
bash apps/server/scripts/setup-deploy-environments.sh               # asks for the missing secrets (hidden input)
bash apps/server/scripts/setup-deploy-environments.sh --no-secrets  # environments + variables only, lists what is missing
```

It creates the GitHub environments `staging` (deployment branch `staging`) and `production` (deployment branch `main`,
required reviewer = owner), sets the variables `API_URL`, `DB_HOST` and (staging) `WEB_URL`, then, for what is still
missing:
- asks for the alwaysdata API token (Profile → Tokens, 2FA: token `github-deploy` of a dedicated profile restricted to
  account `leonor-app-api`), stores it as the repository secret `ALWAYSDATA_API_TOKEN` and sets each environment's
  `ALWAYSDATA_SITE_ID` from `GET /v1/site/` (the site whose address is the host of `API_URL`);
- stores each environment's `MIGRATE_DATABASE_URL` (`postgresql://<user>:<password>@localhost:15432/<db>`), derived
  through the same token from the site's own `DATABASE_URL` (alwaysdata site environment, host swapped for the tunnel
  end, never printed); if that fails, it asks for the database user and password instead.

Secrets are read without echo and piped to `gh` / `curl` on stdin, never printed or passed as arguments. The existing
`ALWAYSDATA_*` repository secrets stay unchanged.

The migration user is `leonor-app-api`: it owns every table, and PostgreSQL only lets the table owner run `ALTER TABLE`
(`db-migrate.sh` refuses any user that does not own every table). Transferring ownership to a dedicated user per
database needs the current owner to be a member of the new role, which alwaysdata users are not; isolation therefore
relies on the environment secrets and the production reviewer.

The SSH tunnel is tested by the first staging deploy (step "Open DB tunnel" fails with an explicit error if forwarding is
refused). If it is refused, the fallback (direct connection to `postgresql-leonor-app-api.alwaysdata.net:5432` with
`sslmode=require`, no tunnel step) is decided with the agent before any other deploy; the old code keeps serving.

After the first verified deploy of each Netlify project: delete `VITE_API_URL` / `VITE_S3_URL` from the Netlify UI
(see "Web").

First deploy of each environment: the log shows "baselined 0_init" (the existing database matched the baseline), the
restart and a green health check; `SELECT migration_name, finished_at FROM _prisma_migrations;` returns one row `0_init`.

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
   (`gh workflow run deploy-server.yml --ref <staging|main> -f reconcile_baseline=<database name>`); the script then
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

- Netlify builds from the repo root: `pnpm --filter web... run build` (builds `@repo/types` then `web`), publishes
  `apps/web/dist`, Node 22 (`netlify.toml`; pdf.js 6 requires Node ≥ 22.13).
- Two Netlify projects build the same repo. `VITE_API_URL` and `VITE_S3_URL` (public, baked in at build time; `VITE_S3_URL`
  narrows the CSP `connect-src` to the bucket) are set per branch context in `netlify.toml`, which overrides the
  Netlify UI:

  | Netlify project | Branch | Web | `VITE_API_URL` | `VITE_S3_URL` |
  |---|---|---|---|---|
  | `interpretor-app` | `main` | `interpreter-app.eu` | `https://api.interpreter-app.eu` | `https://s3.nl-ams.scw.cloud/files-bucket/` |
  | `stg-interpreter-app` | `staging` | `stg.interpreter-app.eu` | `https://dev.interpreter-app.eu` | `https://s3.nl-ams.scw.cloud/dev-files-bucket/` |

  The same variables still defined in the Netlify UI are to be deleted by the owner after the first verified deploy
  from `netlify.toml`.
- The built `index.html` carries `<meta name="leonor-build" content="<commit sha>">` (Netlify's `COMMIT_REF`, `local`
  for a local build), so the deployed commit can be checked without a Netlify token:
  `curl -s https://stg.interpreter-app.eu | grep leonor-build`.
- Still manual (Netlify UI): the Git repository ↔ project / production branch mapping, custom domains and certificates.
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
   - Web: `VITE_API_URL` per branch in `netlify.toml` (`[context.main.environment]` /
     `[context.staging.environment]`, see "Web"); baked at build time, so it takes effect with the next deploy.
5. **S3 bucket CORS**: add the new web origins ([bucket.notes.md](bucket.notes.md)).
6. Keep the old hosts working during the switch only if needed; once the custom domains work, the old
   `*.netlify.app` origin can no longer sign in durably (cross-site cookie).

## Deploy order for the auth change (cookie refresh token)
The auth contract changed on both sides (refresh token moved from the JSON body / `Authorization` header to a cookie,
new `X-Requested-With` header required on `/auth/signin|signup|refresh|logout`, `POST /auth/logout` added):
an old web build cannot sign in against the new API (403 `csrf_header_missing`) and a new web build cannot keep a
session against the old API. Therefore:
1. Do the domain/DNS/env steps above first and check `https://api.example.com` answers.
2. Deploy server and web **together** (staging first, then prod): push the server, then immediately trigger the Netlify
   deploy with the new `VITE_API_URL`.
3. Existing users are signed out once (their old `localStorage` tokens are deleted and never sent); they sign in again.
4. Manual check: sign in, reload (stays authenticated, locked → unlock), wait > 15 min or delete the access token by
   reloading and make an API call, sign out (cookie gone in DevTools, reload → sign in modal).

# Checklist when a change needs infra work
- New server env var → alwaysdata site environment (prod and staging) + `.env.example` + [development.md](development.md).
- New web env var → `netlify.toml` (`[context.<branch>.environment]`, both branches) + `apps/web/.env.example`.
- Schema change → commit a migration with the change; the deploy workflow applies it (staging, then prod). It must stay
  compatible with the previous code (see "Database schema").
- New alwaysdata site, site id, API URL or database host → update the `ALWAYSDATA_SITE_ID` / `API_URL` / `DB_HOST`
  variables of the matching GitHub environment (and `MIGRATE_DATABASE_URL` if the database or its user changes).
- New web origin → update `CLIENT_URL` and bucket CORS. The web and API hosts must stay on the same site (see "Domains").
