---
title: <Feature name>
slug: <slug>
status: draft            # draft | approved | in-progress | monitoring | archived | abandoned
created: <YYYY-MM-DD>
approved:                # <YYYY-MM-DD>, set when the owner approves
implemented:             # <YYYY-MM-DD>, set when every work package is committed
archived:                # <YYYY-MM-DD>
branch: feat/<slug>
owner_approvals_needed: [] # e.g. [schema, dependency, encryption, ci]
---

# <Feature name>

## 1. Context and problem
What the interpreter (or the owner) cannot do today, or what is wrong, and why it matters.
Link the request, issue or known-issue entry if any.

## 2. Goals and non-goals
- Goals: observable outcomes, phrased so they can be checked.
- Non-goals: what is deliberately left out (and possibly for later).

## 3. Current state (investigation)
How the relevant part works today, with real paths and symbols.
- Data flow: UI → context/provider → service → endpoint → server service → storage (and back).
- Files involved: `apps/...` — role in one line.
- Constraints found (encryption, chunked uploads, locale routes, known issues, earlier plans).

## 4. Proposed design
The solution in prose, then the details per layer as needed:
- Shared types (`packages/types`)
- Database / Prisma schema (fields, indexes, migration of existing rows — applied by hand by the owner)
- API (route, method, request/response, auth, ownership checks, validation)
- Server (services, modules, Redis/S3)
- Web (services, contexts, components, routes, query params)
- Encryption (which new fields are encrypted, impact on the contract — must not change existing layouts)
- i18n (keys added to both `en.ts` and `fr.ts`)
- Docs to update (`api.md`, `database.architecture.md`, `architecture.md`, `development.md`, `known-issues.md`…)

A Mermaid diagram if the flow is not obvious.

## 5. Decisions and alternatives
| # | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| D1 | | | |

## 6. Assumptions, risks and open questions
- Assumptions (defaults chosen without asking the owner):
- Risks (data loss, performance, security, UX regressions) and their mitigation:
- Open questions for the owner:

## 7. Impacted files
| File | Change | Work package |
|---|---|---|
| `apps/...` | create / modify / delete — what | WP-01 |

## 8. Test plan
### 8.1 Unit / integration tests
| Test file | Cases | Work package |
|---|---|---|
| `apps/server/src/.../x.service.spec.ts` | | |
| `apps/web/src/.../x.test.ts` | | |

### 8.2 End-to-end tests (Playwright, `apps/web/e2e/specs/`)
Scenarios added or updated, or `N/A — <why>`.

### 8.3 Verification commands
The commands every work package must pass (exactly what CI runs, see docs/development.md#verify-what-ci-runs):
```bash
pnpm verify             # tooling + server + web (types, typecheck, lint, unit tests, builds)
pnpm verify:e2e         # web e2e (Playwright) — when the web app changes
pnpm verify:all         # everything, before merging the plan branch
```

## 9. Real-conditions tests (staging)
Step-by-step checklist run by the owner (or an agent driving the browser) on staging once deployed there.
1. Setup: account, workspace, data needed.
2. Steps and expected result for each goal of section 2.
3. Regression checks from `docs/development.md` → "Manual test checklist" that this change can affect.
4. Browsers / screen sizes to check.

## 10. Deployment and follow-up
- Prerequisites before deploying: schema change applied by the owner, env vars on alwaysdata/Netlify, S3/CORS…
- Follow-up after release:
  | When | What to check | How | Expected |
  |---|---|---|---|
  | D+1 | | alwaysdata logs / browser console / DB query / owner feedback | |
  | D+7 | | | |
- Archiving criteria: what must be true to move this plan to `docs/plans/archives/`.

## 11. Rollback
How to revert: code revert only, or also schema/data? Is any data written in a format older code cannot read?

## 12. Work packages
| WP | Title | Depends on | Parallel group | Status |
|---|---|---|---|---|
| WP-01 | | — | A | todo |

Status: `todo` | `in-progress` | `done` | `dropped`. Commits are tagged `[<slug>/WP-NN]`:
`git log --grep "<slug>/WP-"` lists them.

## 13. Decision log
Changes of direction after the first draft (owner feedback, discoveries during implementation).
- <YYYY-MM-DD> — what changed and why.

## 14. Outcome (filled when archiving)
What shipped, deviations from the plan, follow-up results, remaining tech debt (also added to `docs/known-issues.md`).
