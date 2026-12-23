---
id: WP-01
plan: ci-cd-local-env
title: Align on Node 22 and add pnpm verify, called by CI
depends_on: []
parallel_group: A
status: done
---

# WP-01 — Align on Node 22 and add `pnpm verify`, called by CI

## Goal
One Node version (22) declared in the repo, and one command that runs locally exactly what CI runs; CI jobs call it.
Implements plan §4.1, §4.2 and part of §4.5 "hygiene" for `ci.yml`; decisions D2, D9, D10.

## Context for the implementer
- Current CI: [.github/workflows/ci.yml](../../../.github/workflows/ci.yml) (jobs `server` on Node 20, `web` and `web-e2e`
  on Node 22). Keep the job ids `server`, `web`, `web-e2e` (they become required checks later).
- `apps/server` has `test:e2e` (`jest --config ./test/jest-e2e.json`, Prisma mocked, no DB needed) which CI does **not**
  run today. Include it in `verify:server` (and so in CI). If it fails on the untouched code, do not fix the app:
  leave it out, and report the failure.
- Do **not** touch `.github/workflows/deploy-server.yml` (replaced in WP-04; alwaysdata still runs Node 20 until the
  owner switches it).
- Windows + Git Bash/PowerShell locally, Ubuntu in CI: the script must work on both (spawn with `shell: true`,
  no bash-only syntax, `pnpm` resolved from PATH).
- No new dependency. Node 22 built-ins only (`node:child_process`, `node:fs`, `process.loadEnvFile`).

## Files owned
| File | Change |
|---|---|
| `.nvmrc` | create: `22` |
| `package.json` (root) | add `"engines": { "node": ">=22.13" }`; scripts `verify`, `verify:server`, `verify:web`, `verify:e2e`, `verify:all` → `node scripts/verify.mjs [--server|--web|--e2e|--all]` |
| `scripts/verify.mjs` | create |
| `apps/server/package.json` | add `"typecheck": "tsc --noEmit -p tsconfig.json"`; fix `"start:prod": "node dist/src/main.js"` |
| `.github/workflows/ci.yml` | `node-version-file: .nvmrc` everywhere; jobs call `pnpm verify:server` / `verify:web` / `verify:e2e`; top-level `permissions: contents: read`; `pnpm/action-setup` pinned to a full commit SHA (comment with the tag) |
| `docs/development.md` | Node 22 prerequisite (replace the Node 20 line), `pnpm verify` usage |
| `AGENTS.md` | §3 "Essential commands": add the `pnpm verify*` commands; Node version mention |

## Steps
1. `scripts/verify.mjs`:
   - Flags: `--server`, `--web`, `--e2e`, `--all` (server + web + e2e). No flag = server + web.
   - If `.worktree.env` exists at the repo root, load it with `process.loadEnvFile` (used from WP-05 on).
   - Step lists (each step = label + command run from the repo root, stdio inherited):
     - shared: `pnpm --filter @repo/types build` (once, whatever the flags)
     - server: `pnpm --filter app-server exec prisma generate`, `pnpm --filter app-server run typecheck`,
       `pnpm --filter app-server run lint`, `pnpm --filter app-server run test:cov`,
       `pnpm --filter app-server run test:e2e`, `pnpm --filter app-server run build`
     - web: `pnpm --filter web run tsc`, `pnpm --filter web run lint`, `pnpm --filter web run test:cov`,
       `pnpm --filter web run build`
     - e2e: `pnpm --filter web run tsc:e2e`, `pnpm --filter web run test:e2e`
   - Stop at the first failure; print a summary (step, ok/failed, duration) and exit with the failing code.
   - Keep the step lists as plain exported-shape constants at the top of the file so WP-03/WP-05 can add groups.
2. Root `package.json`: engines + scripts.
3. `apps/server/package.json`: `typecheck`, `start:prod`.
4. `ci.yml`: replace the per-step commands by the verify scripts (keep checkout, pnpm setup, setup-node with
   `cache: pnpm`, `pnpm install --frozen-lockfile`, Playwright `install --with-deps chromium` before `verify:e2e`,
   the Playwright report upload on failure, `concurrency`). Find the SHA of the `pnpm/action-setup` tag currently used
   (`v4`) with `git ls-remote https://github.com/pnpm/action-setup refs/tags/v4*` and pin it.
5. Docs.

## Tests to write
No unit test (thin process runner). The verification below is the test: the script must pass on the clean tree and
must fail (non-zero exit, summary shows the failing step) when a step fails — check it once by running
`node scripts/verify.mjs --server` with a temporary type error, then revert it.

## Out of scope
Deploy workflow, bundle, health endpoint, docker-compose, `.worktree.env` creation (WP-05), `deploy-server.yml`.

## Verification
```bash
node --version            # must be >= 22.13
pnpm verify:all           # all green (needs Playwright Chromium installed locally)
```

## Acceptance criteria
- [ ] `pnpm verify`, `verify:server`, `verify:web`, `verify:e2e`, `verify:all` work from the repo root on Windows.
- [ ] CI jobs call them; job ids unchanged; Node from `.nvmrc`; read-only token; pinned third-party action.
- [ ] `start:prod` points at `dist/src/main.js` and works after `pnpm --filter app-server run build` (start it once
      locally with a valid `.env` if available, otherwise check the file exists — do not read `.env`).
- [ ] Docs updated.

## Commit
`Align on Node 22 and add pnpm verify used by CI [ci-cd-local-env/WP-01]`

## Implementation notes (filled by the orchestrator)
- `pnpm/action-setup` pinned to `b906aff` (= tag `v4` = `v4.3.0`); first-party `actions/*` left on major tags.
- Server `test:e2e` (Prisma mocked) now runs in CI through `verify:server`; it was green.
- The first `verify:all` run had 23 Playwright failures: another checkout served its own e2e build on the fixed port
  4179 (on Windows one server can bind 127.0.0.1 and another [::1], so `--strictPort` doesn't catch it). Rerun alone:
  28/28. Concrete evidence for WP-05's per-worktree `E2E_PORT`.
- GitHub required checks match the job **names** (`Server (type-check, lint, tests, build)`…), not the ids: WP-06.
