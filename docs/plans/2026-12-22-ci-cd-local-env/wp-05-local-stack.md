---
id: WP-05
plan: ci-cd-local-env
title: Shared local stack and per-worktree setup for parallel agents
depends_on: [WP-01]
parallel_group: B
status: done
---

# WP-05 — Shared local stack + `wt:setup` / `wt:teardown`

## Goal
One local Postgres / Redis / S3 stack shared by every worktree, and one command that gives a worktree its own ports,
database, Redis db, bucket and `.env` files, so several agents can run the app and the e2e suite at the same time
without touching any remote resource. Plan §4.7; decisions D7, D8.

## Context for the implementer
- Server config read from env: `PORT`, `DATABASE_URL`, `REDIS_URL` (`redis://localhost:6379/<db>` works),
  `S3_ENDPOINT` (+ `forcePathStyle: true` already), `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`,
  `CLIENT_URL`, `COOKIE_SECURE`, JWT secrets. Templates: `apps/server/.env.example`, `apps/web/.env.example`.
- Never read existing `.env` files (secrets). The scripts never overwrite them without `--force`.
- Web dev server: [apps/web/vite.config.ts](../../../apps/web/vite.config.ts) (default port today). e2e:
  [playwright.config.ts](../../../apps/web/playwright.config.ts) takes its port from `APP_ORIGIN` in
  `apps/web/e2e/fixtures/fakeBackend.ts` (`http://localhost:4179`).
- MinIO: its community distribution is in maintenance mode. Pick the most recent existing `minio/minio` release tag
  (check it pulls: `docker pull`), pin it. If no usable image, use SeaweedFS (`chrislusf/seaweedfs`, `server -s3`)
  instead and say so in the report. Bucket CORS must accept the web origins `http://localhost:5173-5188`
  (browser uploads with presigned URLs).
- Buckets are created by the setup script with `@aws-sdk/client-s3` from `apps/server`'s dependencies (run the script
  logic that needs it from `apps/server`, e.g. `pnpm --filter app-server exec node ../../scripts/lib/...`), or with the
  S3 server's own CLI inside the container — no new dependency.
- Node built-ins only for scripts; `node --test` for tests. Windows + Linux.
- The Docker daemon may not be running on this machine; if so, write and unit-test everything, and report that the
  live check (plan §9 step 7) is pending.

## Files owned
| File | Change |
|---|---|
| `docker-compose.yml` | `name: interprep`; services `postgres` (`postgres:17`, volume, 5432, healthcheck), `redis` (keep), `s3` (pinned image, 9000, volume, healthcheck) |
| `scripts/lib/slots.mjs` + `scripts/lib/slots.test.mjs` | slot registry in `$(git rev-parse --git-common-dir)/interprep-slots.json`: allocate (idempotent per worktree path, first free 0–15), release, error when full, tolerate missing/corrupt file |
| `scripts/lib/env.mjs` + `scripts/lib/env.test.mjs` | build `apps/server/.env`, `apps/web/.env.local`, `.worktree.env` contents for slot `n` from the examples; `assertLocal(url)` (only `localhost` / `127.0.0.1`); no overwrite without `force` |
| `scripts/wt-setup.mjs` | allocate slot → write env files → install, types build, `prisma generate` → create database `interprep_wt<n>` (via `docker compose exec postgres psql`) → `prisma db push` (after `assertLocal`) → create bucket `interprep-wt<n>` with CORS → print a summary (ports, URLs) |
| `scripts/wt-teardown.mjs` | drop the database, delete the bucket, `FLUSHDB` on Redis db `n`, release the slot (asks nothing, refuses non-local targets) |
| `scripts/dev.mjs` | start API (`start:dev`) and web (`dev`) together with the slot's ports, prefixed output, Ctrl+C stops both |
| `scripts/verify.mjs` | add a `tooling` step `node --test scripts/lib/` to the default group |
| `package.json` (root) | scripts `stack:up`, `stack:down`, `stack:logs` (keep `dd` / `dev:deps*` as aliases), `wt:setup`, `wt:teardown`, `dev` |
| `.gitignore` | `.worktree.env` |
| `apps/web/vite.config.ts` | `server: { port: Number(process.env.WEB_PORT) \|\| 5173, strictPort: true }` |
| `apps/web/e2e/fixtures/fakeBackend.ts` | `APP_ORIGIN` from `process.env.E2E_PORT` (default 4179) |
| `docs/development.md` | "Local stack and worktrees" section (commands, slots, ports, isolation, guarantees) |
| `AGENTS.md` | §3: `stack:up`, `wt:setup`, `dev`, `wt:teardown` |
| `.claude/skills/implement-plan/SKILL.md` | worktree sub-agents run `pnpm wt:setup` then `pnpm verify`; orchestrator runs `pnpm wt:teardown` before removing a worktree |
| `.claude/skills/plan-feature/templates/plan.md` | §8.3 lists `pnpm verify` / `verify:all` |

Slot `n` values: `API_PORT=3000+n`, `WEB_PORT=5173+n`, `E2E_PORT=4179+n`, DB `interprep_wt<n>`,
`REDIS_URL=redis://localhost:6379/<n>`, bucket `interprep-wt<n>`, `S3_ENDPOINT=http://localhost:9000`,
`CLIENT_URL=http://localhost:<WEB_PORT>`, `VITE_API_URL=http://localhost:<API_PORT>`, random 48-byte JWT secrets,
`COOKIE_SECURE=false`, translation keys empty.

## Steps
1. `scripts/lib` modules + tests first.
2. Compose file, setup/teardown/dev scripts, root scripts, `.gitignore`.
3. Vite + Playwright ports (defaults unchanged so CI is not affected).
4. Docs and skills.

## Tests to write
| Test file | Cases |
|---|---|
| `scripts/lib/slots.test.mjs` | first free slot; same path → same slot; released slot reused; 16 taken → error; missing file; corrupt file → treated as empty with a warning |
| `scripts/lib/env.test.mjs` | values for slot 0 and 3; refuses to overwrite; overwrites with force; `assertLocal` accepts localhost/127.0.0.1 and rejects remote hosts (Postgres, Redis, S3 URLs) |

## Out of scope
Seed data, CI changes, deploy.

## Verification
```bash
pnpm verify             # includes node --test scripts/lib/
# if Docker is available:
pnpm stack:up && pnpm wt:setup && pnpm dev   # API on 3000+n, web on 5173+n, sign up works, PDF upload lands in the slot bucket
pnpm wt:teardown
```

## Acceptance criteria
- [ ] Two worktrees can run `pnpm dev` and `pnpm verify:e2e` at the same time (plan §9 step 7, run by the orchestrator).
- [ ] No script can write to or create anything on a non-local host; existing `.env` files are never overwritten silently.
- [ ] CI unaffected (defaults unchanged).
- [ ] Docs and skills updated.

## Commit
`Add shared local stack and per-worktree setup for parallel agents [ci-cd-local-env/WP-05]`

## Implementation notes (filled by the orchestrator)
- S3: **SeaweedFS `chrislusf/seaweedfs:4.58`** (D7 fallback): no MinIO image can be pulled any more (Docker Hub
  "repository does not exist", quay.io 401). CORS is global (`-s3.allowedOrigins` = web ports 5173–5188).
  `AWS_REQUEST_CHECKSUM_CALCULATION=WHEN_REQUIRED` in the generated server `.env`: the AWS SDK signs a CRC32 of an
  empty body into presigned PUT URLs, which SeaweedFS rejects (Scaleway doesn't check it).
- Stack ports published on `127.0.0.1` only; `container_name: redis-dev` removed (one-time migration documented).
- Windows lets servers on 127.0.0.1 / [::1] / 0.0.0.0 / [::] share a port silently: `pnpm dev` checks all four;
  the e2e preview binds `127.0.0.1` (`--host`, extra edit in `apps/web/playwright.config.ts`, accepted) and
  `APP_ORIGIN` uses `127.0.0.1`. CI default port unchanged (4179).
- Extra file `scripts/lib/stack.mjs` (psql / S3 / Redis helpers, no unit tests: needs live services). Teardown also
  removes the env files it wrote (marked files only).
- The main checkout is registered as slot 0 (it runs on the default ports / Redis db 0): worktrees never get slot 0,
  so a teardown can't flush the Redis db the main checkout uses.
- Orchestrator mini fix: `presign.service.spec.ts` deleted `S3_ENDPOINT` in `beforeEach` — a generated `.env`
  (loaded by `@prisma/client`) leaked into the test and made `pnpm verify` red in every set-up worktree.
- Live check by the sub-agent: slot 1, `/health` 200 with Postgres + Redis, API-level sign-up + refresh cookie,
  presigned PUT/GET with CORS, teardown + setup idempotent. Browser sign-up and PDF upload not driven (no browser).
- `tooling` (script tests) runs locally only for now: added to CI in WP-03.
