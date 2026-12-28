# Contributing — workflow for humans and AI agents

## Branches
| Branch | Role | On push |
|---|---|---|
| `main` | Production | CI, then **migrates the database and deploys API and web to production** once the owner approves the `production` environment |
| `staging` | Staging / pre-production | CI, then **migrates the database and deploys API and web to staging**, then the staging smoke test |
| `feat/*`, `fix/*`, `docs/*` | Short-lived work branches, deleted once merged | nothing (CI runs on their PRs) |

`develop` was deleted on 2026-12-28 (obsolete, not used by CI). Deploy details: [deployment.md](deployment.md#deploy-pipeline).

### Flow
1. Work branch → PR into `staging` → merge → staging deploy → check on the staging environment.
2. PR `staging` → `main` → merge → production deploy after the owner's approval.

- **Merge commits only** (no squash, no rebase): keeps one commit per work package and keeps `staging` and `main`
  from diverging after a promotion.
- Required checks (jobs of [ci.yml](../.github/workflows/ci.yml), as GitHub names them): `Server (type-check, lint, tests, build)`,
  `Server bundle (build, smoke test)`, `Web (type-check, lint, tests, build)`, `Web e2e (Playwright)`.
  A deploy only runs when all four passed on that commit.

### Branch protection
Repository ruleset "Protect main and staging", enabled on 2026-12-28:
- changes only through pull requests, 0 approvals required (the owner works alone);
- the four required checks above must pass (branch up to date not required);
- no force push, no deletion;
- pull requests merge with a merge commit only (squash and rebase are also disabled in the repository settings);
- bypass: repository admins (the owner) for emergencies, **never used by agents** (agents push through the owner's
  `gh` login, so GitHub cannot stop them: this rule is theirs to keep).

### Rules for agents
- Work on a dedicated branch (e.g. `feat/<topic>`, `fix/<topic>`, `docs/<topic>`) created from the branch the owner indicates
  (default: `staging`).
- **Never push, merge, rebase or force-push `main` or `staging` without explicit approval**: it triggers a deployment.
- Don't commit unless asked. Never commit `.env` files, keys or generated folders (`dist/`, `node_modules/`, `generated/prisma`).
- Never rewrite published history.

## Commits
- Short, imperative, English summary describing the change (`Add language to PdfFile`, `Fix refresh token rotation`).
  No enforced convention (no Conventional Commits, no hooks).
- One logical change per commit when possible; keep documentation updates in the same commit as the code they describe.

## Pull requests
GitHub repository with `origin`. No PR template. CI ([ci.yml](../.github/workflows/ci.yml)) runs type-check, lint, tests and builds on every PR (see [deployment.md](deployment.md)).
Plan-driven work (plan branch `feat/<slug>`, one commit per work package) follows [plans/README.md](plans/README.md).
A PR description should state: what changed, why, how it was verified (commands run + manual checks), and any
follow-up (new migration to review, new env var to configure on alwaysdata/Netlify, etc.).

## Working process for an agent task
New features and significant changes first go through an implementation plan (investigation, owner approval,
work packages, one reviewed commit per package): see [plans/README.md](plans/README.md). The steps below apply to
each work package and to small changes that need no plan.

1. Read `AGENTS.md` (root + app), the relevant `docs/` pages and the code you will touch.
2. Restate the scope; ask if the request is ambiguous or requires touching unexpected files, schema, dependencies or infra.
3. Make the smallest change that satisfies the request, following [coding-standards.md](coding-standards.md).
4. Verify: rebuild `@repo/types` if touched, type-check affected apps, run server tests, do the relevant manual checks
   ([development.md](development.md#manual-test-checklist-pdf-editor-and-flows-not-covered-by-unit-tests)).
5. Update docs (`api.md`, `database.architecture.md`, `development.md`, `known-issues.md`, …) when behaviour changes.
6. Report: what changed, what was verified (and what could not be), and any action the owner must take
   (migration to approve, env vars, deploy).

## Changes that always require the owner's approval
- Prisma schema changes (shipped as migrations applied by the deploy workflow; destructive migrations need explicit approval in the plan).
- Anything in the encryption pipeline ([security-and-encryption.md](security-and-encryption.md)).
- New / upgraded / removed dependencies, `pnpm.overrides`, lockfile-wide updates.
- CI/CD workflow, `netlify.toml`, hosting configuration.
- Auth behaviour, CORS, body size limits, global pipes/interceptors.
- Large refactors, file moves/renames, new top-level folders.
