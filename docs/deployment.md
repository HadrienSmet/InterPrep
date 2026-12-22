# Deployment & CI/CD

## Overview
| Component | Host | Trigger | Config |
|---|---|---|---|
| API (`apps/server`) | alwaysdata (account `leonor-app-api`) | green CI on a push to `main` (production, owner approval) / `staging` (staging), or manual run | [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) (called by [ci.yml](../.github/workflows/ci.yml)) |
| Web (`apps/web`) | Netlify (`interpretor-app` production, `stg-interpreter-app` staging) | same pipeline, right after the API | [deploy.yml](../.github/workflows/deploy.yml), [netlify.toml](../netlify.toml), [apps/web/public/_redirects](../apps/web/public/_redirects) |
| Database | alwaysdata PostgreSQL | manual `prisma db push` | [apps/server/prisma/schema.prisma](../apps/server/prisma/schema.prisma) |
| Redis | alwaysdata service (compiled from source) | manual | — |
| PDF storage | Scaleway Object Storage (`files-bucket` prod, `dev-files-bucket` dev/staging, region `nl-ams`) | manual (CORS) | [bucket.notes.md](bucket.notes.md) |

Quality gate: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every PR and on pushes to `main` /
`staging`: server (repo script tests, type-check, lint, unit tests with coverage, build), server bundle (builds the
deployable bundle, starts it against Postgres + Redis, checks `/health`, see below), web (type-check, lint, unit tests
with coverage, build) and web e2e (Playwright). Nothing is deployed unless all four passed on that commit; run
`pnpm verify` locally before pushing (see [contributing.md](contributing.md)).

# Deploy pipeline

```mermaid
flowchart LR
  push[push to staging / main] --> server & web & e2e[web-e2e]
  server --> bundle[server-bundle: build + smoke test]
  bundle & web & e2e --> deployApi[deploy-api: rsync + restart + /health]
  deployApi --> deployWeb[deploy-web: build + Netlify deploy]
```

- On a **push** to `staging` or `main` (never on a pull request), the `deploy` job of `ci.yml` runs once `server`,
  `server-bundle`, `web` and `web-e2e` are green. It calls the reusable workflow `deploy.yml` with the GitHub environment
  `staging` (branch `staging`) or `production` (branch `main`); `production` waits for the owner's approval.
- A newer push to the same branch waits for the running pipeline (no cancellation on pushes, `concurrency`
  `deploy-<environment>` with `cancel-in-progress: false`); pull request runs are still cancelled by newer commits.
- `deploy-api` (environment `staging` / `production`):
  1. refuses to run unless the ref is `refs/heads/staging` for `staging` and `refs/heads/main` for `production`
     (the environments' branch rules enforce it too);
  2. takes the `server-bundle` artifact of the same run (`server-bundle.tgz`, unpacked into `.deploy_bundle/server`): what
     is deployed is exactly what was smoke-tested; on a manual run it rebuilds it with `scripts/build-server-bundle.sh`;
  3. checks that the bundle's `version.txt` is the commit being deployed;
  4. writes the SSH key and the pinned host key (`ALWAYSDATA_KNOWN_HOSTS`, `StrictHostKeyChecking=yes`, no
     `ssh-keyscan`), `mkdir -p "$ALWAYSDATA_PATH/server"`, then `rsync -az --delete` with the runner's own `rsync` / `ssh`
     (no third-party action) and deletes the key;
  5. restarts the site through the alwaysdata API: `POST https://api.alwaysdata.com/v1/site/<ALWAYSDATA_SITE_ID>/restart/`,
     HTTP basic auth with user `<ALWAYSDATA_API_TOKEN> account=<ALWAYSDATA_USER>` and an empty password
     ([API usage](https://help.alwaysdata.com/en/docs/development/api/usage/),
     [examples](https://help.alwaysdata.com/en/docs/development/api/examples/)); fails on a non-2xx answer;
  6. polls `$API_URL/health` every 5 s for at most 2 min until it answers 200 with `version` = the deployed commit SHA;
     fails otherwise (the files are in place but the new code is not proven to run: see "Failed deploy" below).
- `deploy-web` (after `deploy-api`): checks out the same commit, builds with `pnpm --filter web... run build` and the
  environment's `VITE_API_URL` / `VITE_S3_URL`, then
  `npx --yes netlify-cli@27.33.0 deploy --prod --no-build --dir apps/web/dist --site $NETLIFY_SITE_ID --message <sha>`
  (Netlify CLI fetched in CI only, exact version pinned, not a repo dependency). The headers of `netlify.toml` still
  apply. This job has **no** `environment:`: a second job on `production` would ask for a second approval after the API is
  already live. It gets the environment's (non-secret) variables from `deploy-api`; `NETLIFY_AUTH_TOKEN` is a repository
  secret.
- Workflows run with a read-only token (`permissions: contents: read`); third-party actions are pinned to a commit SHA.
  No step prints a secret (no `set -x`; the alwaysdata credentials reach `curl` through stdin, not its command line).

## Environments, secrets and variables
| Name | Kind | Where | Value |
|---|---|---|---|
| `ALWAYSDATA_PATH` | secret | environments `staging` and `production` | site folder, e.g. `/home/leonor-app-api/prd` (the bundle goes to `$ALWAYSDATA_PATH/server`) |
| `ALWAYSDATA_SITE_ID` | variable | environments | numeric alwaysdata site id (Web → Sites) |
| `API_URL` | variable | environments | public API base URL, without `/health` (e.g. `https://api.example.com`) |
| `NETLIFY_SITE_ID` | variable | environments | Netlify site id (Site configuration → Site ID) of `stg-interpreter-app` (staging) / `interpretor-app` (production) |
| `VITE_API_URL` | variable | environments | API URL baked into the web build |
| `VITE_S3_URL` | variable | environments | bucket URL baked into the web build's CSP (optional) |
| `ALWAYSDATA_HOST` | secret | repository | `ssh-leonor-app-api.alwaysdata.net` |
| `ALWAYSDATA_USER` | secret | repository | `leonor-app-api` (SSH user, also the `account=` of the API auth) |
| `ALWAYSDATA_SSH_KEY` | secret | repository | private deploy key; its public key is in `~/.ssh/authorized_keys` on the server |
| `ALWAYSDATA_KNOWN_HOSTS` | secret | repository | `known_hosts` line(s) of `ALWAYSDATA_HOST`, checked against the fingerprint shown by alwaysdata |
| `ALWAYSDATA_API_TOKEN` | secret | repository | alwaysdata API token (Profile → API tokens), created by the owner |
| `NETLIFY_AUTH_TOKEN` | secret | repository | Netlify personal access token, created by the owner |

The former secrets `ALWAYSDATA_PATH_PRD` / `ALWAYSDATA_PATH_DEV` are no longer used (each environment holds its own
`ALWAYSDATA_PATH`).

## Required owner settings (one-time)
- GitHub → Settings → Environments: `staging` (deployment branches: `staging` only) and `production` (deployment
  branches: `main` only, required reviewer: the owner), each with the secret and variables above.
- Repository secrets above (secret values are pasted by the owner only).
- alwaysdata: both sites on Node.js 22; API token created.
- Netlify: "Stop builds" on both sites once a pipeline deploy succeeded on that environment (Git builds would otherwise
  deploy unchecked code and race with the pipeline).

## Manual re-deploy and rollback
Actions → **Deploy** → "Run workflow": pick the branch (`staging` for `staging`, `main` for `production`; any other
combination is refused), the environment and optionally a **commit** of that branch (full or short SHA; empty = branch
head). The workflow checks out that commit, rebuilds the bundle with `scripts/build-server-bundle.sh` (`version.txt` =
that commit) and deploys API then web as above (production still waits for approval). Rollback = run it with the last
good commit. Only commits that contain this pipeline (`scripts/build-server-bundle.sh`, `GET /health`) can be deployed
this way. Re-running the `deploy` job of an earlier CI run also works while its `server-bundle` artifact exists (7 days).

## Failed deploy
- Fails before rsync (ref check, bundle, SSH): nothing changed on the server.
- Fails at restart or `/health`: the new files are in place. Restart the site from the alwaysdata admin and check
  `$API_URL/health`; if the new code is broken, re-deploy the previous good commit (above). `deploy-web` does not run, so
  the web app stays on its previous version.

# Server

Hosted on alwaysdata, account `leonor-app-api` (Small plan).

## Infrastructure (alwaysdata admin)
- **Site**: `leonor-app-api.alwaysdata.net`, type Node.js 20, command `node dist/src/main.js`, working dir `/home/leonor-app-api/prd/server`.
  Environment variables (incl. secrets) are set in Web → Sites → ⚙ → Environnement.
- **PostgreSQL**: database `leonor-app-api_prd` on `postgresql-leonor-app-api.alwaysdata.net`, user `leonor-app-api`.
- **Redis**: alwaysdata does not provide Redis; it is compiled from source in `/home/leonor-app-api/redis/`
  and run as a service (Avancé → Services) on `services-leonor-app-api.alwaysdata.net:8300`.

## Deployment
The `deploy-api` job of the [deploy pipeline](#deploy-pipeline) rsyncs the server bundle to `$ALWAYSDATA_PATH/server`,
restarts the site through the alwaysdata API and waits for `/health` to report the deployed commit. No manual restart
is needed.

### Server bundle (`scripts/build-server-bundle.sh`)
The same bundle steps as a script, run by CI and locally (Git Bash on Windows), after `pnpm install`:
`bash scripts/build-server-bundle.sh` builds `@repo/types`, runs `prisma generate` and `nest build`, then assembles
`.deploy_bundle/server` (git-ignored): `pnpm deploy --prod --legacy`, `dist/`, `prisma/`, the generated
`node_modules/.prisma/client`, and `version.txt` = `$GITHUB_SHA` (else `git rev-parse HEAD`), read by `GET /health`.
The entry point is `node dist/src/main.js`, started from the bundle folder (`version.txt` is read from the working
directory).

`node scripts/smoke-server-bundle.mjs [--env-file <file>]` starts that entry point with the environment it receives
(`--env-file` is loaded if it exists, without overriding variables already set), polls
`http://127.0.0.1:$PORT/health` (`PORT` default 3000, checked free first) for at most 60 s until it answers 200 with
`version` = `EXPECTED_VERSION` (default `$GITHUB_SHA`, else `git rev-parse HEAD`), then always stops the server
(`SIGTERM`, `SIGKILL` after 5 s; `taskkill /T /F` on Windows) and exits 0 or 1. `APP_VERSION` is removed from the
server's environment so that `version.txt` is what gets checked.

`pnpm verify:bundle` runs both (smoke with `--env-file apps/server/.env`): locally it needs the local stack and a
`pnpm wt:setup` checkout (Postgres with the schema applied, Redis), and the API port of `apps/server/.env` must be free
(override with `PORT=<port> pnpm verify:bundle`).

CI job `server-bundle` (after `server`): Postgres 17 and Redis 7 service containers, `prisma db push --skip-generate`
on that throw-away database only, dummy secrets, `pnpm verify:bundle` with `EXPECTED_VERSION` = the commit SHA, then
uploads the bundle as the workflow artifact `server-bundle` (a single `server-bundle.tgz`, kept 7 days: a tarball keeps
the pnpm symlinks of `node_modules`, which `upload-artifact` would replace by copies).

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
There are no Prisma migrations: apply the schema from `apps/server` with
```
DATABASE_URL="postgresql://leonor-app-api:<password>@postgresql-leonor-app-api.alwaysdata.net:5432/leonor-app-api_prd" pnpm exec prisma db push
```
This is done **by the owner only**. Agents must never run it against a remote database.
`db push` may refuse (or, with flags, drop data) on destructive changes (removed columns, new required columns without
default): plan such changes with the owner (add nullable/defaulted columns first, backfill, then tighten).

## Connect to the server
```
ssh leonor-app-api@ssh-leonor-app-api.alwaysdata.net
```

# Web

- Built by the `deploy-web` job of the [deploy pipeline](#deploy-pipeline) from the repo root:
  `pnpm --filter web... run build` (builds `@repo/types` then `web`), Node 22 (`.nvmrc`; pdf.js 6 requires Node ≥ 22.13),
  then `apps/web/dist` is published with the Netlify CLI. Netlify Git builds are stopped; the `[build]` block of
  `netlify.toml` only serves a manual build in Netlify.
- `VITE_API_URL` must be set in the GitHub environment variables (it is baked in at build time). `VITE_S3_URL` (optional,
  recommended: the bucket of that environment, e.g. `https://s3.nl-ams.scw.cloud/files-bucket/`) narrows the CSP to it.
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
   - Netlify prod: `VITE_API_URL=https://api.example.com`; staging: `VITE_API_URL=https://api-staging.example.com`
     (baked at build time: trigger a new deploy after changing it).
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
   reloading and make an API call, sign out (cookie gone in DevTools, reload → signin page).

# Checklist when a change needs infra work
- New server env var → alwaysdata site environment (prod and staging) + `.env.example` + [development.md](development.md).
- New web env var → GitHub environment variables (`staging`, `production`) + the `Build web` step of `deploy.yml` + `apps/web/.env.example`.
- Schema change → owner runs `prisma db push` on staging, then prod, **before** deploying code that depends on it.
- New web origin → update `CLIENT_URL` and bucket CORS. The web and API hosts must stay on the same site (see "Domains").
