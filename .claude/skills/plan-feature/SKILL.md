---
name: plan-feature
description: Investigate the codebase and write an implementation plan (docs/plans/) before any new feature or significant change to existing code, present it to the owner for approval, then split the approved plan into work packages and commit them. Use whenever the owner asks for a new feature, a large change, a refactor touching several modules, or anything that changes the schema, the API contract, auth or the encryption pipeline. Not for small bug fixes or one-file tweaks.
argument-hint: <feature description>
---

# plan-feature — investigate, plan, get approval, split into work packages

Why this process exists: the owner wants a durable record of **why** each change was made (git only shows **what**),
an approval gate before code is written, and small reviewed commits. A plan must let someone (human or agent)
come back months later and understand the feature, its decisions and every change it brought.

Conventions for plan folders, statuses and archiving: [docs/plans/README.md](../../../docs/plans/README.md). Read it first.

## When to use it

Use it for: a new feature; a change spanning several modules or both apps; any change to the Prisma schema,
`@repo/types`, an endpoint contract, auth, the encryption pipeline, CI/hosting; a refactor the owner asked for.
Skip it for: a bug fix with an obvious, local root cause; a copy/i18n/style tweak; a one-file change.
If unsure, ask the owner in one sentence ("Plan or direct fix?").

## Phase 1 — Investigate (no code changes)

1. Read `AGENTS.md`, the relevant app `AGENTS.md`, `.kilocode/rules/*`, and the `docs/` pages of the area
   (architecture, api, database, security-and-encryption, known-issues).
2. Search `docs/plans/` and `docs/plans/archives/` for earlier plans on the same area: reuse their decisions,
   don't contradict them silently.
3. Trace the data flow end to end in the actual code (UI → context/provider → service → endpoint → service →
   Prisma/S3/Redis, and back). Note real file paths and symbols; never invent files, APIs or env vars.
4. Identify what the change touches among the sensitive areas: schema, shared types, encryption contract,
   auth/cookies/CORS, body-size limits, dependencies, CI/hosting, i18n, docs. Each of these requires an explicit
   line in the plan, and the first six require the owner's approval (see `docs/contributing.md`).
5. For a broad investigation, delegate read-only searches to `Explore` agents and keep only the conclusions.
6. Collect the open questions. Ask the owner only those whose answer changes the design; for the rest,
   choose a sensible default and write it down as an assumption.

## Phase 2 — Write the plan

Create `docs/plans/<YYYY-MM-DD>-<slug>/plan.md` from [templates/plan.md](templates/plan.md) with `status: draft`.
`<slug>` is short kebab-case (`vocabulary-tags`), the date is today.

Rules for the content:
- Written in English (repo docs language). Be concrete: file paths, function names, endpoint routes, type names.
- Prefer the simplest design that fits the existing architecture; list rejected alternatives with the reason.
  These "decisions" are the most valuable part of the plan for the future — never skip them.
- Every section of the template is filled. If a section does not apply, write `N/A — <why>` instead of deleting it.
- Tests are planned, not improvised: name the test files to add or extend and the cases they cover
  (server: jest `*.spec.ts`; web: vitest `*.test.ts(x)`; e2e: Playwright `apps/web/e2e/specs/`).
- Real-conditions tests: a concrete step-by-step checklist for the staging environment (account, data, browser,
  expected result), including the regression checks from `docs/development.md` → "Manual test checklist" that the
  change can break.
- Follow-up: what to watch in the days after deployment, how (logs on alwaysdata, browser console, a DB query,
  owner feedback), when (D+1, D+7…) and the success criteria that allow archiving the plan.
- Rollback: how to revert safely (code revert is enough? schema or data to restore? encrypted data written in a
  new format that old code cannot read?).

## Phase 3 — Present and wait for approval

Explain the plan to the owner **in French**, in a few short paragraphs: the goal, the chosen approach and why,
the main decisions and rejected alternatives, what needs their approval (schema, deps, encryption…), the risks,
the test strategy, and the open questions. Give the path of `plan.md` for the details.

**Stop there.** Do not split, commit or implement before the owner explicitly approves. Apply their feedback to
the plan (and record each change of direction in the plan's "Decision log"), then present again if the change is
significant.

## Phase 4 — Split into work packages (after approval)

1. Set `status: approved` and fill `approved: <YYYY-MM-DD>` in the plan front matter.
2. Small plan (≈ one commit, a handful of files): keep a single work package `WP-01` described inline in the
   plan's "Work packages" section — no separate file.
3. Otherwise create one file per package, `wp-NN-<slug>.md`, from [templates/work-package.md](templates/work-package.md).
   A good work package:
   - delivers one logical, reviewable change that leaves the repo green (type-check, lint, tests pass);
   - is sized for one commit and one sub-agent session (typically ≤ ~10 files);
   - lists the files it owns (creates/modifies) — two packages that may run in parallel must not share a file;
   - carries its own tests (code and its tests in the same package, never "tests later");
   - states its dependencies (`depends_on`) and gives the exact verification commands and acceptance criteria;
   - contains everything a fresh sub-agent needs: it will only read `AGENTS.md`, the plan and its package.
4. Typical order: shared types (`packages/types`) → server (schema handled by the owner, then service/controller +
   tests) → web services/contexts → UI + i18n → e2e → docs. Docs updates go in the package that changes the
   behaviour they describe.
5. Fill the plan's "Work packages" table (id, title, depends on, parallel group, status `todo`).
   Packages in the same parallel group have no dependency on each other and disjoint file sets.

## Phase 5 — Commit the plan

1. Make sure you are on a dedicated branch (`feat/<slug>` from the branch the owner indicates, default `staging`).
   Never commit on `main` or `staging` directly, and never push without the owner's approval.
2. Commit only the plan folder: `git add docs/plans/<folder>` then
   `git commit -m "Add implementation plan for <feature> [<slug>]"`.
3. Tell the owner the plan is committed and that implementation follows the `implement-plan` skill
   (`/implement-plan docs/plans/<folder>`), then start it if the owner asked you to go on.
