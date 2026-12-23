---
id: WP-13
plan: ciphertext-binding
title: Docs — security model, architecture, API, database, development, known issues, agent guides, backlog items 4–5
depends_on: [WP-10, WP-11, WP-12]
parallel_group: E
status: done
---

# WP-13 — Docs

## Goal
Make the documentation describe the shipped state (plan §4.9): v2-only encryption with row-level AAD, client-generated
ids, legacy auth removed, three `User` columns dropped, migration machinery gone, one-off wipe script. Docs only.

## Context for the implementer
- Read `AGENTS.md` (rule 10), the whole plan (§4 is the source of truth; the implementation notes of WP-01…WP-12 record
  deviations — read them in the WP files and `git log --grep "ciphertext-binding/WP-"`).
- The ops-automation plan edits some of the same files (`apps/server/AGENTS.md`, `docs/development.md`,
  `docs/database.architecture.md`, `docs/deployment.md`). Edit only the sections about encryption, ids, auth, the
  migration module and the wipe script; **do not touch `docs/deployment.md`** (ops-automation owns it) and keep the
  baseline's migration wording as it is.
- Style: English, concise, Mermaid diagrams kept valid; no new doc files.

## Files owned
| File | Change |
|---|---|
| `docs/security-and-encryption.md` | §1 (legacy v1 rows / §1.2 / §1.5 rewritten: v2 only, everyone re-registered after the wipe), §2 formats (`enc:v2:`, AAD table of plan §4.2, PDF / actions AAD), §3 invariants (AAD format, v2 only, no v1 reading, no legacy derivation, server shape check), §6.1–6.3 (migration section removed), §7 residual risks (binding done; freshness / structure remain; legacy path gone) |
| `docs/api.md` | create routes with required `id` (and colours), `clientId` = term id, errors `id_conflict` (409) / `invalid_actions` (400) / 400 on non-v2 encrypted values, auth routes v2 only, `/auth/upgrade` and `/encryption-migration/batch` removed, session payload without `cryptoSalt`, `PATCH …/vocabulary/translations` v2 only |
| `docs/database.architecture.md` | dropped columns, envelopes v2, client ids (`@default` unused by the API), `VocabularyTerm.clientId = id`, `kdfVersion` always 2 |
| `docs/architecture.md` | §2 envelopes, §3 auth flows without v1, §4 save flow with client ids (identity remap), §8 (A11 migration) removed |
| `docs/development.md` | e2e fixtures (no `seedLegacyAccount`, v2 seeds), manual checklist without the upgrade, one line on the one-off wipe script (usage, dry run, never run by agents) |
| `docs/known-issues.md` | legacy auth item removed; tech debt: unused `@default(uuid())` / `@default(cuid())`, `VocabularyTerm.clientId` duplicates `id`, `kdfVersion @default(1)` |
| `apps/web/AGENTS.md` | crypto section (cipher contexts, v2 only), provider tree without the migration indicator, crypto policy |
| `apps/server/AGENTS.md` | modules list (no `encryption-migration`), client ids line, envelope validation helpers in `src/common` |
| `docs/plans/backlog.md` | items 4 and 5 replaced by a link to this plan (edit only those two sections) |

## Steps
1. Security doc first (contract), then API, database, architecture, development, known issues, agent guides, backlog.
2. `git grep -n "enc:v1\|upgrade\|cryptoSalt\|encryption-migration\|passwordHash\|PBKDF2\|A11" docs apps/*/AGENTS.md`
   → every remaining hit is historical (plans / archives) or explicitly describes the removal.

## Tests to write
None (docs only).

## Out of scope
Code; `docs/deployment.md`; archived plans; other backlog items.

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run tsc:e2e
pnpm --filter web run test:e2e
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
```
(Final full check of the branch; nothing above should change with docs-only edits.)
Manual check: Mermaid blocks render (GitHub preview or the VS Code Mermaid preview).

## Acceptance criteria
- [ ] Every item of plan §4.9 done; no doc still describes v1 reading, the upgrade, the migration job or `cryptoSalt`.
- [ ] `docs/deployment.md` untouched.
- [ ] Full check passes.

## Commit
`Document v2-only ciphertext binding and the legacy auth removal [ciphertext-binding/WP-13]`

## Implementation notes (filled by the orchestrator)
- Docs follow the code where it differs from the plan (languages sync decrypts the source translation, §4.7).
- Review mini fixes: root `AGENTS.md` (unlock without the legacy clause, known-gap example = unchecked `s3Key`, rule 6
  names the AAD format). All relative links and anchors checked by script.
- Left as is: backlog items 1 and 9 still mention legacy accounts (outside this package); the two-release column drop
  rule of `apps/server/AGENTS.md` stays (this plan's single-release drop is recorded in the database doc).
