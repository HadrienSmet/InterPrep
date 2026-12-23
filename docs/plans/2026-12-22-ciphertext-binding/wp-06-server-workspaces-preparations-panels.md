---
id: WP-06
plan: ciphertext-binding
title: Server — workspaces, preparations, colour panels: required client ids, collisions, v2 validation
depends_on: [WP-01]
parallel_group: B
status: done
---

# WP-06 — Server: workspaces, preparations, colour panels — client ids, collisions, v2 validation

## Goal
`POST /workspaces`, `POST /workspaces/:wid/preparations`, `POST /color-panels` (panel + colours) and
`PATCH /color-panels/:id` (colours) require browser-generated UUID v4 ids and create rows with them; collisions follow
plan §4.3; every encrypted column of these modules accepts only `""` or an `enc:v2:` envelope (plan §4.5, §4.6).
Decisions D2, D8.

## Context for the implementer
- Read `AGENTS.md`, `apps/server/AGENTS.md`, plan §3.3, §3.4, §4.3, §4.6.
- WP-01 added to `src/common` (import from `src/common` or a relative path like the module already does):
  `IsClientId()`, `isClientId`, `IsEncryptedValue()`, `isEncryptedValue`, `isUniqueViolation(error)`,
  `ID_CONFLICT_ERROR` (`"id_conflict"`).
- Services: `WorkspaceService.create` / `update` (`modules/workspace/workspace.service.ts`), `PreparationsService.create`
  / `update` (`modules/preparations/preparations.service.ts`; PATCH currently reuses `CreatePreparationDto`),
  `ColorPanelService.create` / `update` (`modules/color-panel/color-panel.service.ts`: nested `colors.create`, colours
  without `id` created with `createMany`, a colour id of another panel → 400 today). Specs use
  `src/test-utils/prisma.mock.ts` (do not modify it; throw `{ code: "P2002" }` objects from mocks to simulate a
  unique violation).
- Collision rule (plan §4.3): plain `create` with the client id (never an upsert across owners). On P2002: load the row
  by id; if it belongs to the caller **and** to the same parent (workspace → user; preparation → same workspace;
  panel → user; swatch → same panel) return it unchanged (idempotent retry); otherwise `ConflictException("id_conflict")`
  — same answer whether the row belongs to someone else or to another parent. Nothing is written in the conflict case.
- Colour panel PATCH: every colour must carry an `id`: id of this panel → update; id that exists nowhere → create with
  this id; id of another panel (own or not) → 400 as today.
- `apps/server/test/app.e2e-spec.ts` (supertest, Prisma mocked) creates and patches a workspace: send a client id and a
  v2 name there.

## Files owned
| File | Change |
|---|---|
| `apps/server/src/modules/workspace/{workspace.service.ts,workspace.controller.ts,dto/workspace-create.dto.ts,dto/workspace-update.dto.ts}` + specs | `id` (`@IsClientId()`), `name` (`@IsEncryptedValue()`), collisions |
| `apps/server/src/modules/preparations/{preparations.service.ts,preparations.controller.ts,dto/preparation-create.dto.ts,dto/index.ts}` + new `dto/preparation-patch.dto.ts` + specs | `id` on create, `PatchPreparationDto { title }`, `title` validated on both |
| `apps/server/src/modules/color-panel/{color-panel.service.ts,dto/color-panel-create.dto.ts,dto/color-panel-update.dto.ts}` + specs (`color-panel.controller.ts` only if needed) | panel and colour ids, names validated, PATCH colour semantics |
| `apps/server/test/app.e2e-spec.ts` | workspace create / patch bodies |

## Steps
1. DTOs (ids required on create, encrypted names / titles validated on create **and** update).
2. Services: pass the id to `create`; catch P2002 → idempotent return or `id_conflict`; pick fields explicitly (never
   spread a DTO into Prisma `data`).
3. Colour panel PATCH semantics.
4. Specs + `app.e2e-spec.ts`.

## Tests to write
| Test file | Cases |
|---|---|
| `workspace.service.spec.ts` / controller spec | create with id; missing / invalid id → 400 (DTO); P2002 on own row → existing row returned, no second write; P2002 on another user's row → 409 `id_conflict`; plaintext / `enc:v1:` name → 400 on POST and PATCH; `""` accepted |
| `preparations.service.spec.ts` / controller spec | same for preparations; P2002 on own preparation of **another** workspace → 409; `PatchPreparationDto` rejects `id` and unknown fields |
| `color-panel.service.spec.ts` / controller spec | panel + colour ids used; P2002 rules; PATCH: unknown colour id → created with it, colour of another panel → 400, colour without id → 400; non-v2 names → 400 |
| `app.e2e-spec.ts` | workspace scenario with id + v2 name still passes; POST without id → 400 |

## Out of scope
Files, vocabulary, actions, `encryption-migration` (WP-07); web callers (WP-08); schema (`@default(uuid())` stays).

## Verification
```bash
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
pnpm --filter app-server run test:e2e     # Prisma mocked, no DB needed
```
Web e2e: not affected (the fake backend does not enforce ids yet; WP-12).

## Acceptance criteria
- [ ] Create routes of the three modules refuse a missing / non-UUID-v4 id and create rows with the given id.
- [ ] Collisions: idempotent for own row + same parent, 409 `id_conflict` otherwise, nothing overwritten.
- [ ] Every encrypted column of these modules accepts only `""` or `enc:v2:` (POST and PATCH).
- [ ] All four commands pass.

## Commit
`Require client ids and v2 envelopes on workspaces, preparations and colour panels [ciphertext-binding/WP-06]`

## Implementation notes (filled by the orchestrator)
- Server tsc, lint, 681 tests (with WP-07 in progress), 11 e2e, build pass.
- Accepted deviations: an empty preparation title is now accepted (`assertTitle` removed: trimming means nothing on
  ciphertext, and `""` is a valid encrypted value); duplicate colour ids in one request → 400 `duplicate_color_id`
  before any write.
- Consequence for the web (WP-08/09): a raw unreadable value sent back unchanged (anti-laundering rule) that is not a
  v2 envelope makes the save fail with 400 — fail closed, acceptable after the wipe.
- Pre-existing, left as is: the panel PATCH 400 message lists the refused colour ids.
