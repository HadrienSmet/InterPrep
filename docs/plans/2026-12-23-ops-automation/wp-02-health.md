---
id: WP-02
plan: ops-automation
title: GET /health with build SHA
depends_on: []
parallel_group: A
status: done
---

# WP-02 — GET /health with build SHA

## Goal
Add an unauthenticated `GET /health` route returning `200 { "status": "ok", "version": "<git sha>" }`, the version
read once from `build-info.json` at the process working directory. It lets the deploy workflow (WP-04) and the smoke
workflow (WP-05) check which commit is served. Implements plan §4.2, decision D6, Q8 (no path assumption).

## Context for the implementer
- Module pattern to copy: `apps/server/src/modules/translate/` (`translate.module.ts`, `index.ts` re-export,
  controller + service + `*.spec.ts`). Modules are exported from `apps/server/src/modules/index.ts` and imported in
  `apps/server/src/app.module.ts` (alphabetical lists; keep the existing indentation of each line).
- No global prefix, no global auth guard; `CsrfGuard` (`common/guards/csrf.guard.ts`) is applied per route — don't
  apply it. A global `ValidationPipe` and timeout interceptor exist in `main.ts`; nothing to change there.
- `build-info.json` (`{ "sha": "<GITHUB_SHA>", "builtAt": "<ISO date>" }`) is written by the deploy workflow (WP-04)
  at the bundle root, which is the site's working directory. Read it from `path.join(process.cwd(), "build-info.json")`
  — **not** `__dirname` (its depth differs between `dist/` and `dist/src/`, Q8).
- Read **once** (constructor or module init), synchronously is fine (`fs.readFileSync` in a try/catch). Missing file,
  invalid JSON, `sha` not a non-empty string → `"unknown"`. Optionally validate `^[0-9a-f]{7,40}$`; never return
  anything else from the file (no `builtAt`, no env vars, no hostname, no user data).
- No DB / Redis / S3 access (plan §4.2: unauthenticated route must not create load).
- Owner's coding rules: `.kilocode/rules/*` and `apps/server/.kilocode/rules/architecture.md` (tabs vs spaces: follow
  the file you edit; new files follow the translate module).

## Files owned
| File | Change |
|---|---|
| `apps/server/src/modules/health/health.module.ts` | create |
| `apps/server/src/modules/health/health.controller.ts` | create — `@Controller("health")`, `@Get()` |
| `apps/server/src/modules/health/health.service.ts` | create — reads `build-info.json` once, `getHealth()` |
| `apps/server/src/modules/health/index.ts` | create — re-export the module |
| `apps/server/src/modules/health/health.service.spec.ts` | create |
| `apps/server/src/modules/health/health.controller.spec.ts` | create (small) |
| `apps/server/src/modules/index.ts` | modify — `export * from "./health";` |
| `apps/server/src/app.module.ts` | modify — import `HealthModule` |
| `docs/api.md` | modify — new "Health" section |

## Steps
1. Service: `HealthService` with a private readonly `version` computed in the constructor from
   `process.cwd()/build-info.json`; `getHealth(): { status: "ok"; version: string }`. Export a small typed response
   interface in the service file (no shared type: `/health` is for scripts, not the web app).
2. Controller: `GET /health` → `this.healthService.getHealth()`. No guard, no DTO.
3. Module + index + registration in `modules/index.ts` and `app.module.ts`.
4. `docs/api.md`: section "Health — `health.controller.ts`": `GET /health`, no auth, no CSRF header, response shape,
   `version` = deployed commit SHA or `"unknown"`, used by the deploy and smoke workflows; no DB access by design.

## Tests to write
| Test file | Cases |
|---|---|
| `health.service.spec.ts` | valid file → its `sha`; missing file → `"unknown"`; malformed JSON → `"unknown"`; `sha` not a string / empty → `"unknown"`; response has exactly the keys `status`, `version`; file read once (two calls, one read) |
| `health.controller.spec.ts` | delegates to the service and returns its object |

Mock `fs` (`jest.spyOn(fs, "readFileSync")`) or point `process.cwd` to a temp dir (`jest.spyOn(process, "cwd")`
with a `fs.mkdtempSync` folder) — instantiate the service after setting up the mock.

## Out of scope
- Writing `build-info.json` (WP-04). Any DB ping, rate limiting, version in env vars.
- `docs/deployment.md` (WP-03 / WP-04).

## Verification
```bash
pnpm --filter @repo/types build
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
pnpm --filter app-server run build
```
Manual check (optional, needs local `.env`, Redis, DB): `pnpm --filter app-server run start:dev`, then
`curl -s http://localhost:3000/health` → `{"status":"ok","version":"unknown"}`; with
`echo '{"sha":"abc1234","builtAt":"x"}' > apps/server/build-info.json` (and restart) → `"version":"abc1234"`; delete
the file afterwards (never commit it). The real deployed value can only be checked after WP-04's first staging deploy.

## Acceptance criteria
- [ ] `GET /health` returns `200 {"status":"ok","version":…}`, no auth, no CSRF header needed.
- [ ] Version read from `process.cwd()`, once; any problem → `"unknown"`; no other data exposed.
- [ ] Unit tests cover the cases above; server tsc, lint, tests, build pass.
- [ ] Docs updated: `docs/api.md`.
- [ ] No `build-info.json` committed.

## Commit
`Add unauthenticated GET /health returning the deployed commit SHA [ops-automation/WP-02]`

## Implementation notes (filled by the orchestrator)
- Review mini fix: `health` added to the feature module list of `apps/server/AGENTS.md`.
- Server tsc, lint, 555 tests and build pass. The optional `^[0-9a-f]{7,40}$` check is in: only a git SHA is ever exposed.
