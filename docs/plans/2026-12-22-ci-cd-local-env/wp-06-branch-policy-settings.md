---
id: WP-06
plan: ci-cd-local-env
title: Branch policy docs, backlog, and hosting / GitHub settings
depends_on: [WP-04]
parallel_group: D
status: done
---

# WP-06 — Branch policy, backlog, settings

## Goal
Document the branch and PR policy, record the deferred items in the backlog, then apply the GitHub / alwaysdata /
Netlify settings so the pipeline can run. Plan §4.6, §10; decisions D11, D12.

Two parts: **A** (docs, sub-agent) and **B** (settings, orchestrator in the owner's browser, each change confirmed by
the owner at that moment; secret values entered by the owner only).

## Context for the implementer (part A)
- Current branch docs: `docs/contributing.md` "Branches" / "Rules for agents" / "Pull requests".
- Backlog format: `docs/plans/backlog.md` (numbered items, "What / Why / Sketch").

## Files owned (part A)
| File | Change |
|---|---|
| `docs/contributing.md` | branches table (`develop` removed), flow `feat|fix|docs/*` → PR → `staging` → PR `staging` → `main`, merge commits only, required checks, protection and owner bypass, production approval |
| `docs/known-issues.md` | new entry: web unit tests `UnAuth.test.tsx` / `compression.test.ts` time out (vitest 5 s) in the full suite when parallel agents load the machine; pass alone and in CI; possible fixes (per-test timeout on key-derivation tests, fewer vitest threads when `WT_SLOT` is set) |
| `docs/plans/backlog.md` | item 10: link this plan for protected branches / locked CI secrets / pinned actions; new items: Node 24 (before Node 22 EOL, April 2027), atomic releases on alwaysdata (D12), Docker image validation in CI, seed data for local accounts, browser-level check of the local stack (sign-up + PDF upload in a browser, not yet driven) |

## Part B — settings checklist (orchestrator + owner)
**On hold (owner, 2026-12-22): nothing that touches `staging` / `main` (merges, deploys, rulesets) until the owner says so.**
Steps that don't affect them (reading values, environments, variables, secrets) can be prepared earlier with the owner.
Order matters; staging before production.
1. alwaysdata (read): site ids for staging and production, command (`dist/src/main.js`, A1), PostgreSQL version (A5,
   align `postgres:17` in CI/compose if different — a follow-up fix commit).
2. GitHub → Settings → General: allow merge commits only. Settings → Rules: ruleset for `main` and `staging`
   (PR required, 0 approvals, required checks = the job **names** shown by GitHub: `Server (type-check, lint, tests, build)`,
   `Server bundle (build, smoke test)`, `Web (type-check, lint, tests, build)`, `Web e2e (Playwright)`; block force push and
   deletion, bypass: repository admin).
3. GitHub → Environments: `staging` (deployment branch `staging`), `production` (branch `main`, required reviewer:
   owner). Variables per environment (`ALWAYSDATA_SITE_ID`, `NETLIFY_SITE_ID`, `API_URL`, `VITE_API_URL`, `VITE_S3_URL`
   — values read from alwaysdata / Netlify). `ALWAYSDATA_KNOWN_HOSTS` (public host key, verified against the
   fingerprint alwaysdata shows).
4. **Owner**: create the alwaysdata API token and the Netlify personal access token; set secrets
   `ALWAYSDATA_API_TOKEN`, `NETLIFY_AUTH_TOKEN` (repository) and `ALWAYSDATA_PATH` (per environment: the current
   `ALWAYSDATA_PATH_DEV` / `_PRD` values).
5. alwaysdata staging site → Node.js 22.
6. Merge the PR into `staging` → plan §9 steps 3–5 → Netlify `stg-interpreter-app`: stop Git builds.
7. PR `staging` → `main` → alwaysdata production site → Node.js 22 → approve the deploy → §9 step 6 → Netlify
   `interpretor-app`: stop Git builds; `leonor-app` per the owner's answer to Q4.
8. Delete stale branches (after re-checking they are merged): `develop`, `feat/security-encryption-tests`,
   `feat/reintegrate-develop` (+ its worktree), `worktree-agent-af48989fd2622af6b`; remove the old
   `ALWAYSDATA_PATH_PRD` / `_PATH_DEV` repository secrets once both environments deploy.

## Verification
Part A: links resolve, no other file touched. Part B: plan §9.

## Acceptance criteria
- [ ] Docs and backlog updated (part A, committed).
- [ ] Every setting of part B applied and recorded with its date in the plan's decision log.

## Commit
Part A: `Document branch policy and record deferred CI items [ci-cd-local-env/WP-06]`

## Implementation notes (filled by the orchestrator)
- Part A done 2026-12-22: `contributing.md` (branches, flow, merge commits, required checks, protection "planned,
  not enabled yet"), `known-issues.md` T13 (flaky web unit tests under load), `backlog.md` item 10 + items 13–17.
  Orchestrator mini fixes: exact check names in `contributing.md`, `AGENTS.md` golden rule 4 (web deployed too,
  CI-gated, production approval), backlog title broadened to tooling.
- Part B on hold (owner) until 2026-12-23, then applied step by step (plan decision log 2026-12-24); finished
  2026-12-28 by the agent at the owner's request: merge commits only, ruleset "Protect main and staging" (id 30678936),
  stale branches and the `agent-af48989fd2622af6b` worktree deleted, Netlify Git builds checked stopped on both projects.
