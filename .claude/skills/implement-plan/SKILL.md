---
name: implement-plan
description: Implement an approved plan from docs/plans/ by orchestrating sub-agents, one work package at a time (or in parallel when packages are independent), critically reviewing each result and committing only validated work. Use after the owner approved a plan written with plan-feature, or when asked to resume, close, follow up on or archive a plan.
argument-hint: <path to the plan folder, e.g. docs/plans/2026-12-22-vocabulary-tags>
---

# implement-plan — orchestrate, review, commit

You are the **orchestrator**. You delegate every work package to a sub-agent, review its work critically, and
commit what you validated. This keeps each change small, reviewed by a second pair of eyes, and traceable to the plan.
You may make **mini fixes** yourself during review (a typo, a missing i18n key, an import, a renamed variable, a
few lines in one place) when explaining them would cost more than doing them. Anything larger — logic, a new
function, a test to write, several files — goes back to the sub-agent.
Conventions: [docs/plans/README.md](../../../docs/plans/README.md).

## 0. Preconditions

- The plan's front matter says `status: approved` or `in-progress`. A `draft` plan → stop and use `plan-feature`.
- You are on the plan's branch (`feat/<slug>`), not on `main` or `staging`. Never push without the owner's approval.
- The working tree is clean apart from the plan's own work (`git status`). Unrelated local changes → ask the owner
  before starting; never commit them.
- Every approval listed in `owner_approvals_needed` was given (e.g. the owner applied the schema change). If not, stop.
- Run the verification commands once on the starting point so pre-existing failures are not blamed on a package.
- Set `status: in-progress` in the plan and commit it with the first package.

## 1. Pick the next packages

Read the plan's "Work packages" table. Ready = `todo` with every `depends_on` package `done`.
- One ready package, or packages that share files → run them **sequentially**.
- Several ready packages of the same parallel group with disjoint "Files owned" → you **may** run them in
  parallel, each sub-agent with `isolation: "worktree"`. In a worktree the sub-agent must first run
  `pnpm wt:setup` (own ports, database, Redis db, bucket and env files on the local stack, plus install and types
  build; `pnpm stack:up` must be running, see docs/development.md#local-stack-and-worktrees), then verify with
  `pnpm verify` (and `pnpm verify:e2e` when the web app changed). Merge each validated worktree branch
  into the plan branch one by one, re-running verification after each merge. Before removing a worktree, run
  `pnpm wt:teardown` in it (frees its slot and local resources). Parallelism is only worth it for
  substantial packages; when in doubt, go sequential.

## 2. Delegate a package

Mark it `in-progress`. Spawn a `general-purpose` sub-agent (no model override) with a self-contained brief:

```
You implement work package <WP-NN> of the plan <plan folder>/plan.md in the repo <path>.
Read first: AGENTS.md, the app AGENTS.md of the files you touch, .kilocode/rules/*, the plan, and <wp file>.
Scope: only the files listed in "Files owned". If you need another file, a new dependency, a schema change, or
the plan looks wrong, STOP and report instead of improvising.
Write the tests listed in the package. Run every command of the "Verification" section and fix failures.
Do not commit, push, run lint:fix/format:write on the whole project, or touch .env files.
Report: files changed, what you did per step, verification output (pass/fail per command), deviations from the
package and why, anything you are unsure about.
```

Add the context the package's "Context for the implementer" gives, and the outcome of earlier packages if relevant.

## 3. Review critically — do not trust the report

1. Read the full diff yourself: `git diff` and `git status` (new files included).
2. Scope: only "Files owned" changed; no unrelated reformatting, renames, refactors or stray debug code.
3. Correctness against the plan: each step and acceptance criterion is met; edge cases from the plan's risks handled.
4. Project rules: `.kilocode/rules` (naming, typing, formatting), app conventions (named exports, `readonly`
   props, services built on `call<T>()`, locale-aware navigation), every UI string in **both** `en.ts` and `fr.ts`,
   no new dependency, no secret, no logging of document content, ownership checks on server resources,
   encryption contract untouched unless the plan says otherwise, comments only where non-obvious.
5. Tests: present, meaningful (they would fail without the change), no test skipped or weakened to pass.
6. Re-run the verification commands yourself and read the output.
7. Docs: the package's docs updates are done and accurate.

Findings → mini fixes you apply yourself (then re-run verification); everything else goes back to the **same**
sub-agent (SendMessage), precise and actionable, then review again.
After 3 unsuccessful rounds, or if the problem is in the plan itself, stop and ask the owner.
If the plan has to change: update `plan.md`/the package, add an entry to the plan's "Decision log", and ask the
owner first when the change is significant (design, scope, sensitive area).

## 4. Commit the validated package

1. In the package file: `status: done` and a short "Implementation notes" (deviations, review findings worth keeping).
   In the plan table: status `done`.
2. Stage explicitly the package's files and its plan/package updates (never `git add -A` / `git add .`).
3. Commit: `<Imperative summary> [<slug>/WP-NN]` (+ the attribution trailer required by the session).
4. Give the owner a one-line progress update, then go back to step 1 until every package is `done` or `dropped`.

## 5. Close the implementation

1. Run the full verification once more (both apps: type-check, lint, tests, builds; e2e if the plan has e2e work).
2. Set `status: monitoring` and `implemented: <date>` in the plan; commit.
3. Report to the owner **in French**: what was implemented (commits `git log --grep "<slug>/WP-"`), verification
   results, deviations from the plan, the actions they must take (schema push, env vars, deploy to staging),
   the real-conditions checklist (plan §9) and the follow-up schedule (plan §10).
   Offer to open a PR. Do not push or merge yourself without approval.
4. If the owner wants reminders for the follow-up, offer a scheduled check (`/schedule`) at the plan's dates.

## 6. Follow-up and archiving (later sessions)

When asked to follow up on a plan in `monitoring`:
- Walk through plan §9 and §10, record results with dates in the plan (in §10 or the "Decision log").
- Problems found → a fix (direct, or a new work package/plan if significant), recorded in the plan.
- When the archiving criteria are met and the owner agrees: fill §14 "Outcome", set `status: archived` and
  `archived: <date>`, move the folder with `git mv docs/plans/<folder> docs/plans/archives/<folder>`, add one line
  to `docs/plans/archives/README.md`, add any remaining tech debt to `docs/known-issues.md`, and commit
  `Archive plan <slug> [<slug>]`.
- A plan the owner abandons: `status: abandoned`, reason in the "Decision log", archived the same way.
