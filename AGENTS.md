# AGENTS.md — Guide for AI agents (and humans)

This is the entry point for any agent working on this repository. Read it fully before changing code.
App-specific guides live in [apps/server/AGENTS.md](apps/server/AGENTS.md) and [apps/web/AGENTS.md](apps/web/AGENTS.md).
Deeper documentation lives in [docs/](docs/README.md).

---

## 1. What this project is

**InterPrep** (internal codename "Leonor", still used in technical identifiers): a web app that helps conference interpreters prepare their assignments.
A user creates **workspaces** (a set of working languages + a native language), and inside a workspace creates
**preparations**: a set of PDF documents (organised in folders) that the user annotates (highlight, underline,
brush, notes) and from which they extract **vocabulary terms** (with automatic translation via DeepL).
All vocabulary of a workspace is browsable in a **dictionary** and exportable (Excel).

**User data is end-to-end encrypted in the browser** (PDFs, annotations, vocabulary occurrences).
The server never sees the encryption key. See [docs/security-and-encryption.md](docs/security-and-encryption.md).

## 2. Repository map

pnpm monorepo (`pnpm-workspace.yaml`: `apps/*`, `packages/*`).

| Path | What | Stack |
|---|---|---|
| [apps/server](apps/server) | REST API (`app-server`) | NestJS 11, Prisma 6 (PostgreSQL), Redis (ioredis), S3 (Scaleway), Passport JWT, argon2 |
| [apps/web](apps/web) | SPA (`web`) | React 19, Vite 6, react-router 7, i18next, react-pdf / pdfjs / pdf-lib, SCSS |
| [packages/types](packages/types) | `@repo/types` — types shared by server and web | TypeScript only, **must be built** (`dist/`) |
| [packages/common](packages/common) | Placeholder (empty, README only) | — |
| [docs](docs) | Project documentation | Markdown + Mermaid |
| [.kilocode/rules](.kilocode/rules) | Coding rules written by the owner (also apply to every agent) | — |
| [.github/workflows/ci.yml](.github/workflows/ci.yml), [deploy.yml](.github/workflows/deploy.yml) | Checks on every PR; after they pass on `staging` / `main`, deploy of the API (alwaysdata) then the web (Netlify) | GitHub Actions |
| [netlify.toml](netlify.toml) | Web deployment (Netlify) | — |
| [docker-compose.yml](docker-compose.yml) | Local stack shared by all checkouts: Postgres, Redis, S3 (SeaweedFS) | — |

## 3. Essential commands (run from repo root unless stated)

```bash
pnpm install                              # install everything (pnpm 10, Node 22: .nvmrc, used by CI too)
pnpm --filter @repo/types build           # REQUIRED after any change in packages/types

# Local stack + per-worktree environment (several agents can run the app and e2e at the same time)
pnpm stack:up                             # once per machine: local Postgres, Redis, S3 (docker compose)
pnpm wt:setup                             # in each checkout / worktree: slot, ports, database, bucket, env files
pnpm dev                                  # API (3000+n) + web (5173+n) on this checkout's ports, Ctrl+C stops both
pnpm wt:teardown                          # before removing a worktree: drops its database, bucket, Redis db, slot

# Verification: exactly what CI runs (stops at the first failure, prints a summary)
pnpm verify                               # tooling (script tests) + server + web
pnpm verify:server                        # types, prisma generate, typecheck, lint, test:cov, test:e2e, build
pnpm verify:web                           # types, tsc, lint, test:cov, build
pnpm verify:e2e                           # types, tsc:e2e, Playwright e2e (needs Chromium installed)
pnpm verify:all                           # everything

# Individual checks
pnpm --filter web run tsc                 # type-check web
pnpm --filter app-server run typecheck    # type-check server
pnpm --filter app-server run test         # server unit tests (jest)
pnpm --filter web run build               # full web build (tsc -b && vite build)
pnpm --filter app-server run build        # full server build (nest build)

# Database schema (from apps/server, local DB only)
pnpm run db:migrate --name <change>       # create + apply a migration after editing prisma/schema.prisma
pnpm run db:check "<shadow db url>"       # exit 2 if schema.prisma and prisma/migrations differ (also run in CI)
```

`pnpm --filter <app> run lint` checks only and must report **zero errors** (it gates CI);
`lint:fix` / `format:write` (server) rewrite files: never run them on the whole project.
CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs the migrations check, `pnpm verify:server`, `verify:bundle`,
`verify:web` and `verify:e2e` on every PR: run the same command locally to reproduce a failure.

Full setup (env vars, database, S3): [docs/development.md](docs/development.md).

## 4. Golden rules for agents

1. **Respect the owner's rules** in [.kilocode/rules](.kilocode/rules) (editing scope, formatting, naming, typing)
   and the app architecture rules in `apps/*/.kilocode/rules/architecture.md`. Summary in [docs/coding-standards.md](docs/coding-standards.md).
2. **Minimal, scoped diffs.** Do not refactor, rename, move, reformat or "clean up" code outside the request.
   Mention extra changes you think are needed instead of making them.
3. **No new dependency** without explicit approval.
4. **Pushing is deploying.** Once CI is green, a push to `main` applies the database migrations and deploys the API
   and the web app to **production** (after the owner's approval), a push to `staging` does the same on staging
   (see [docs/deployment.md](docs/deployment.md)). Never push, merge or force-push to these branches without explicit approval.
5. **Never touch production data.** Never run `prisma db push`, `migrate deploy`, `migrate resolve` or `migrate reset`
   against a remote database. Schema changes are Prisma migrations (`pnpm --filter app-server run db:migrate --name <change>`
   on your local DB), applied to staging/production by the deploy workflow. Migrations must be backward compatible with
   the previous release (expand/contract; dropping a column takes two releases); destructive SQL needs the owner's
   explicit approval in the plan; never edit a migration merged to `staging`.
6. **Never break the encryption contract** (key derivation parameters, AES-GCM layout, AAD format, which fields are encrypted).
   Any change makes all existing user data unreadable. See [docs/security-and-encryption.md](docs/security-and-encryption.md).
7. **Never read, print or commit secrets** (`apps/server/.env`, keys, tokens). Use `.env.example` files for documentation.
8. **Shared types**: change them in `packages/types`, then rebuild (`pnpm --filter @repo/types build`) before type-checking apps.
9. **i18n**: every user-facing string goes through `t(...)` and must be added to **both** `en.ts` and `fr.ts`.
10. **Keep docs in sync**: if you change an endpoint, an env var, the schema, a flow or a process, update the matching
    file in `docs/` in the same change.

### Working style (from the owner)

- Product: a focused tool for professional interpreters (European / international organisations). UX must stay fast,
  cognitively light and reliable: interpreter workflow efficiency over feature quantity.
- For feature work: understand the data flow, list the impacted files, propose the simplest plan and wait for
  validation when the architecture changes significantly. For debugging: find the root cause, propose the smallest safe fix.
  For refactoring (only when asked): preserve behaviour and public APIs.
- **New features and significant changes go through an implementation plan** in [docs/plans/](docs/plans/README.md):
  investigate, write the plan, explain it to the owner and wait for approval, split it into work packages, commit it,
  then implement package by package through sub-agents (the orchestrating agent delegates, reviews, makes only
  mini fixes itself, and commits). Follow [.claude/skills/plan-feature](.claude/skills/plan-feature/SKILL.md) then
  [.claude/skills/implement-plan](.claude/skills/implement-plan/SKILL.md) — other tools read these files as plain instructions.
- State assumptions and risks explicitly; ask focused questions only when necessary.
- Comments only for non-obvious business rules, technical constraints, surprising behaviour, workarounds and
  security / privacy implications — no comment bloat.
- Privacy: documents may be sensitive. Never log document content, verify ownership of every resource, keep workspaces isolated.
- Prompt templates the owner uses with chat assistants (French): [docs/prompts](docs/prompts).

## 5. Definition of done

- [ ] Change is limited to what was requested.
- [ ] `@repo/types` rebuilt if touched; web `tsc` and server `tsc --noEmit` pass.
- [ ] Server tests pass (`pnpm --filter app-server run test`) if server code changed.
- [ ] Migration committed (and `db:check` clean) if `schema.prisma` changed.
- [ ] New UI strings exist in `en.ts` and `fr.ts`.
- [ ] Docs updated (API, env vars, schema, flows, known issues) when relevant.
- [ ] Nothing pushed to `main` / `staging` without the owner's approval.

## 6. Key cross-cutting facts (read before touching these areas)

- **Auth**: access JWT (15 min, returned in the body, kept **in memory only** on the client) + refresh JWT (7 days, hashed
  with argon2 in DB, rotated) in an **httpOnly `SameSite=Lax` cookie** (`Path=/auth`) — never in `localStorage` or a body.
  The API must be on a subdomain of the web app's site (same-site). `call()` in `apps/web/src/utils/services/call.ts`
  sends `credentials: "include"` + the CSRF header `X-Requested-With: leonor` and retries once after refreshing on 401/403.
  On reload, `AuthProvider` calls `POST /auth/refresh` to get a new access token. Sign out calls `POST /auth/logout`.
- **Session lock**: the data key is only in memory. After a reload the user is authenticated but "locked" and must
  re-enter their password (`UnlockLayout`) so the key can be opened again (derive `authKey` + KEK, unwrap the
  `wrappedDek` returned by `/auth/unlock`). The password is never sent to the server.
  Key hierarchy: [docs/security-and-encryption.md](docs/security-and-encryption.md#1-key-hierarchy).
- **File annotations ("actions")** are encrypted, gzipped and uploaded in chunks of ≤ 95 kB because Nest's default JSON
  body limit is 100 kB. Chunks are reassembled in Redis. See [docs/architecture.md](docs/architecture.md#4-saving-a-preparation).
- **Locale-prefixed routes**: every web route is `/:locale/...` (`en` | `fr`). Use `useLocaleNavigate` / `useLocalePath`.
- **Known security gaps** exist (e.g. the `s3Key` of a new file is sent by the client and not checked against the user's prefix).
  Don't copy those patterns into new code. List: [docs/known-issues.md](docs/known-issues.md).

## 7. Documentation index

| Topic | File |
|---|---|
| Docs index | [docs/README.md](docs/README.md) |
| Architecture & data flows | [docs/architecture.md](docs/architecture.md) |
| Encryption & security model | [docs/security-and-encryption.md](docs/security-and-encryption.md) |
| REST API reference | [docs/api.md](docs/api.md) |
| Database schema | [docs/database.architecture.md](docs/database.architecture.md) |
| Local development & env vars | [docs/development.md](docs/development.md) |
| Coding standards | [docs/coding-standards.md](docs/coding-standards.md) |
| Git workflow & contribution process | [docs/contributing.md](docs/contributing.md) |
| CI/CD & hosting | [docs/deployment.md](docs/deployment.md) |
| Known issues & tech debt | [docs/known-issues.md](docs/known-issues.md) |
| Implementation plans (active + archives) | [docs/plans/README.md](docs/plans/README.md) |
