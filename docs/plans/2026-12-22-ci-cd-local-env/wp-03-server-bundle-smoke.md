---
id: WP-03
plan: ci-cd-local-env
title: Build the server bundle with a script and smoke-test it in CI
depends_on: [WP-01, WP-02]
parallel_group: B
status: todo
---

# WP-03 — Server bundle script and CI smoke test

## Goal
The deployable server bundle is built by a script (same in CI and locally), started in CI against real Postgres and
Redis, health-checked with the expected version, and uploaded as an artifact for the deploy (WP-04).
Plan §4.4; decision D5.

## Context for the implementer
- Today's bundle steps are inline in [.github/workflows/deploy-server.yml](../../../.github/workflows/deploy-server.yml)
  ("Create deployable server package"). Reproduce them exactly (pnpm deploy `--prod --legacy`, copy of `dist/`,
  `prisma/`, generated `.prisma/client`), drop the debug `ls`. Do not modify `deploy-server.yml` (WP-04 deletes it).
- Entry point: `dist/src/main.js` (from the bundle root; alwaysdata runs from that root).
- `GET /health` (WP-02) reads `version.txt` from the current working directory.
- The server needs at boot: `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `CLIENT_URL`,
  `S3_BUCKET`, `S3_REGION` (+ dummy `S3_ACCESS_KEY` / `S3_SECRET_KEY`), `PORT`. See `apps/server/.env.example`.
  Never read `apps/server/.env`.
- `prisma db push` is allowed **only** against the throw-away CI service database (and a local `localhost` database).
  Run it from `apps/server` of the repo (the Prisma CLI is a dev dependency, absent from the bundle).

## Files owned
| File | Change |
|---|---|
| `scripts/build-server-bundle.sh` | create — `bash` (Git Bash locally): build types, `prisma generate`, `nest build`, assemble `.deploy_bundle/server`, write `.deploy_bundle/server/version.txt` = `${GITHUB_SHA:-$(git rev-parse HEAD)}` |
| `scripts/smoke-server-bundle.mjs` | create — start `node dist/src/main.js` in `.deploy_bundle/server` with the env it receives, poll `http://localhost:$PORT/health` (≤ 60 s) until 200 and `version` = expected SHA, always kill the process, exit 0/1 with a clear message |
| `scripts/verify.mjs` | add a `--bundle` group: build bundle + smoke (expects a local Postgres/Redis, documented); root script `verify:bundle` |
| `package.json` (root) | `verify:bundle` script |
| `.github/workflows/ci.yml` | new job `server-bundle` (`needs: server`): services `postgres:17` and `redis:7` with health options; install; `prisma db push --skip-generate` on the service DB; build + smoke; upload artifact `server-bundle` (path `.deploy_bundle/server`, `include-hidden-files: true` for `.prisma`, retention 7 days) |
| `docs/deployment.md` | entry point `dist/src/main.js` (fix the `node dist/main.js` mention), bundle script, smoke test |

## Steps
1. Write the bundle script; run it locally and check `.deploy_bundle/server/dist/src/main.js`,
   `node_modules/.prisma/client` and `version.txt` exist.
2. Write the smoke script (cross-platform, Node built-ins only; on Windows kill the process tree).
3. CI job. Service DB: `postgresql://postgres:postgres@localhost:5432/ci`; Redis `redis://localhost:6379`.
4. Verify group + docs.

## Tests to write
The CI job is the integration test. Locally: run the bundle + smoke against a local Postgres/Redis if available
(`docker compose up -d` gives Redis; Postgres arrives in WP-05) — if not available, say so in the report; the CI run
on the PR is the check.

## Out of scope
Deploying, restart, Netlify, environments (WP-04); docker-compose (WP-05).

## Verification
```bash
pnpm verify
bash scripts/build-server-bundle.sh && ls .deploy_bundle/server/dist/src/main.js .deploy_bundle/server/version.txt
```
`.deploy_bundle/` must stay git-ignored (add it to `.gitignore` only if it is not — then list `.gitignore` as touched).

## Acceptance criteria
- [ ] Bundle identical in content to what `deploy-server.yml` produces today, plus `version.txt`.
- [ ] `server-bundle` job green on the PR, artifact uploaded.
- [ ] Docs fixed for the entry point.

## Commit
`Build the server bundle with a script and smoke-test it in CI [ci-cd-local-env/WP-03]`

## Implementation notes (filled by the orchestrator)
