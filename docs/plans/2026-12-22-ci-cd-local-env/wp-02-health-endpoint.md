---
id: WP-02
plan: ci-cd-local-env
title: Add GET /health with version
depends_on: []
parallel_group: A
status: done
---

# WP-02 — Add `GET /health` with version

## Goal
A public, cheap endpoint that tells whether the API can reach its database and Redis, and which version runs.
Used by the CI smoke test (WP-03) and after each deploy (WP-04). Plan §4.3; decision D6.

## Context for the implementer
- Server conventions: [apps/server/AGENTS.md](../../../apps/server/AGENTS.md) and
  `apps/server/.kilocode/rules/architecture.md`. Look at an existing small module for structure (module/controller/
  service files, naming, how `PrismaService` is injected, how the Redis client is provided in
  `apps/server/src/modules/files/redis.provider.ts` — reuse its provider/token, do not open a second connection type).
- Guards are per controller (no global guard): the new controller must not use the JWT guard nor the CSRF guard.
- Unit test conventions and helpers: `docs/development.md#server-unit-tests`, `apps/server/src/test-utils`.
- Security: the response must never contain error messages, hostnames, stack traces or connection strings.

## Files owned
| File | Change |
|---|---|
| `apps/server/src/modules/health/health.module.ts` | create |
| `apps/server/src/modules/health/health.controller.ts` | create — `GET /health` |
| `apps/server/src/modules/health/health.service.ts` | create — checks + version |
| `apps/server/src/modules/health/health.controller.spec.ts` (and/or `health.service.spec.ts`) | create |
| `apps/server/src/app.module.ts` | import `HealthModule` |
| `docs/api.md` | document the endpoint |

## Steps
1. Service:
   - `check()`: run `prisma.$queryRaw\`SELECT 1\`` and Redis `ping()` in parallel, each raced against a 2 s timeout.
     Return `{ ok: boolean }` only.
   - `version`: resolved once at construction: `process.env.APP_VERSION` (trimmed) if set; else the trimmed content of
     `version.txt` in `process.cwd()` if the file exists; else `"dev"`. Never throw.
2. Controller `GET /health`:
   - ok → `200 { status: "ok", version }`; not ok → `503 { status: "error", version }`.
   - Header `Cache-Control: no-store`.
3. Register the module; document in `docs/api.md` (route, auth: none, responses, purpose).

## Tests to write
| Test file | Cases |
|---|---|
| `health.*.spec.ts` | 200 + version when both checks pass; 503 when Prisma rejects; 503 when Redis rejects; 503 when a check exceeds the timeout (fake timers); body never contains the error message; version from `APP_VERSION`; from `version.txt` (mock `fs`); `"dev"` fallback |

## Out of scope
Rate limiting, metrics, readiness vs liveness split, any other module.

## Verification
```bash
pnpm verify:server      # after WP-01; before it: the server commands of AGENTS.md §3
```

## Acceptance criteria
- [ ] `GET /health` reachable without auth or CSRF header; 200/503 bodies exactly as specified.
- [ ] No connection detail can leak in the body.
- [ ] Tests cover every case above; `docs/api.md` updated.

## Commit
`Add GET /health endpoint reporting status and version [ci-cd-local-env/WP-02]`

## Implementation notes (filled by the orchestrator)
- The 503 body also carries `version` (plan §4.3 aligned).
- `HealthModule` reuses `RedisProvider` from `files/`, which opens a second ioredis connection (FilesModule doesn't
  export it). Acceptable for one cheap check; sharing one client would need a shared Redis module (not worth it now).
- Orchestrator mini fix: `health/index.ts` barrel + export from `modules/index.ts` (server convention).
- `APP_VERSION` (optional env var) gets documented in `.env.example` / `development.md` in WP-03, with `version.txt`.
