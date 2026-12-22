# Deployment & CI/CD

## Overview
| Component | Host | Trigger | Config |
|---|---|---|---|
| API (`apps/server`) | alwaysdata (account `leonor-app-api`) | push to `main` (prod) / `staging` (staging), or manual run | [.github/workflows/deploy-server.yml](../.github/workflows/deploy-server.yml) |
| Web (`apps/web`) | Netlify | Netlify Git integration (branch ↔ site mapping is configured in the Netlify UI) | [netlify.toml](../netlify.toml), [apps/web/public/_redirects](../apps/web/public/_redirects) |
| Database | alwaysdata PostgreSQL | manual `prisma db push` | [apps/server/prisma/schema.prisma](../apps/server/prisma/schema.prisma) |
| Redis | alwaysdata service (compiled from source) | manual | — |
| PDF storage | Scaleway Object Storage (`files-bucket` prod, `dev-files-bucket` dev/staging, region `nl-ams`) | manual (CORS) | [bucket.notes.md](bucket.notes.md) |

Quality gate: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every PR and on pushes to `main` /
`staging`: server (repo script tests, type-check, lint, unit tests with coverage, build), server bundle (builds the
deployable bundle, starts it against Postgres + Redis, checks `/health`, see below), web (type-check, lint, unit tests
with coverage, build) and web e2e (Playwright). The deploy workflow itself only builds: verify locally before pushing (see
[contributing.md](contributing.md)).

# Server

Hosted on alwaysdata, account `leonor-app-api` (Small plan).

## Infrastructure (alwaysdata admin)
- **Site**: `leonor-app-api.alwaysdata.net`, type Node.js 20, command `node dist/src/main.js`, working dir `/home/leonor-app-api/prd/server`.
  Environment variables (incl. secrets) are set in Web → Sites → ⚙ → Environnement.
- **PostgreSQL**: database `leonor-app-api_prd` on `postgresql-leonor-app-api.alwaysdata.net`, user `leonor-app-api`.
- **Redis**: alwaysdata does not provide Redis; it is compiled from source in `/home/leonor-app-api/redis/`
  and run as a service (Avancé → Services) on `services-leonor-app-api.alwaysdata.net:8300`.

## Deployment
Pushing to `main` (production) or `staging` runs `.github/workflows/deploy-server.yml`, which builds the server
and rsyncs it to `$ALWAYSDATA_PATH_PRD/server` (or `$ALWAYSDATA_PATH_DEV/server`) over SSH.
It can also be started manually from the GitHub Actions tab ("Run workflow").

Workflow steps: checkout → Node 20 + pnpm → `pnpm install --frozen-lockfile` → build `@repo/types` →
`prisma generate` → `nest build` → `pnpm deploy --prod --legacy` into `.deploy_bundle/server` → copy `dist/`, `prisma/`
and the generated `.prisma/client` into the bundle → pick target path from the branch → `rsync -az --delete` over SSH.
The workflow does not restart the site itself; if a deploy doesn't seem to be picked up, restart the site from the alwaysdata admin.

Required GitHub secrets: `ALWAYSDATA_HOST` (`ssh-leonor-app-api.alwaysdata.net`), `ALWAYSDATA_USER` (`leonor-app-api`),
`ALWAYSDATA_SSH_KEY` (private deploy key; its public key is in `~/.ssh/authorized_keys` on the server),
`ALWAYSDATA_PATH_PRD` (`/home/leonor-app-api/prd`), `ALWAYSDATA_PATH_DEV`.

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

- Netlify builds from the repo root: `pnpm --filter web... run build` (builds `@repo/types` then `web`), publishes
  `apps/web/dist`, Node 22 (`netlify.toml`; pdf.js 6 requires Node ≥ 22.13).
- `VITE_API_URL` must be set in the Netlify site environment (it is baked in at build time). `VITE_S3_URL` (optional,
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
- New web env var → Netlify environment + `apps/web/.env.example`.
- Schema change → owner runs `prisma db push` on staging, then prod, **before** deploying code that depends on it.
- New web origin → update `CLIENT_URL` and bucket CORS. The web and API hosts must stay on the same site (see "Domains").
