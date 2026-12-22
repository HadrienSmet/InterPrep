---
id: WP-06
plan: key-management
title: Document the v2 key model
depends_on: [WP-08]
parallel_group: E
status: done
---

# WP-06 — Document the v2 key model

## Goal
Make `docs/` describe how the app works **now** (plan §4.8): key hierarchy, flows, invariants, residual risks.

## Context for the implementer
Read the diffs of WP-01 … WP-05 and WP-08 (`git log --grep "key-management/WP-"`), plan §4 and §5. `docs/api.md` and
`docs/database.architecture.md` were already updated by WP-02 / WP-03: check them, don't rewrite them.

## Files owned
| File | Change |
|---|---|
| `docs/security-and-encryption.md` | §1 key derivation → key hierarchy (v1 legacy + v2, diagram, HKDF infos, `dek:v1:`, recovery key, `kdfParams`); §3 invariants (new ones, legacy derivation kept); §4 what the server receives (never the password for v2); new section on password change / recovery; residual risks (XSS reads the DEK in memory, upgraded accounts' DEK = legacy key, no AAD yet → next plan, prelogin / signup enumeration) |
| `docs/architecture.md` | sign up / sign in / unlock / upgrade / recovery flows (Mermaid sequence if useful) |
| `docs/development.md` | manual checklist: recovery key modal, password change, recovery; e2e seeds v2 / legacy |
| `docs/known-issues.md` | legacy v1 auth path still active until every account is upgraded (link the backlog item) |
| `apps/web/AGENTS.md` | crypto section: `userKey` is the DEK, where the key helpers live, never send the password |
| `AGENTS.md` | §6 "Session lock" bullet if its wording became wrong |

## Steps
Update each file; keep the existing structure and tone; no content duplicated between files (link instead).

## Tests to write
N/A — documentation only.

## Out of scope
Code.

## Verification
```bash
pnpm --filter web run lint
```
Manual: every link resolves; every path and symbol named exists (`git grep`).

## Acceptance criteria
- [ ] A reader of `security-and-encryption.md` alone understands what the server can and cannot learn.
- [ ] No statement contradicts the code.

## Commit
`Document the v2 key model [key-management/WP-06]`

## Implementation notes (filled by the orchestrator)
- `security-and-encryption.md` keeps its section numbers (§1 rewritten as "Key hierarchy" 1.1–1.5 including what the
  server receives and can learn, §7 now "Residual risks and known gaps" linking the backlog), so existing anchors resolve.
- Plan vs code, docs follow the code: the upgrade does not test-decrypt existing data (plan §6), it round-trips the new
  wraps against a probe; legacy accounts also upgrade at unlock; `parseRecoveryKey` accepts Crockford aliases
  (I/L → 1, O → 0); key replacement and password change first call `/auth/unlock {authKey}`.
- Extra fixes: `AGENTS.md` §6 claimed "no global `ValidationPipe`" (false: `main.ts` applies one); `call()` no-retry
  list in `architecture.md`; CSRF route list; crypto barrel comment; broken checklist anchor in `contributing.md`.
- Left alone: `docs/onboarding.process.md` flowchart still says "UnAuth" (sign in / sign up), `packages/common` link.
