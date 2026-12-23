---
id: WP-03
plan: ops-automation
title: Netlify config as code + leonor-build meta
depends_on: []
parallel_group: A
status: done
---

# WP-03 — Netlify config as code + `leonor-build` meta

## Goal
Move the public build variables `VITE_API_URL` / `VITE_S3_URL` of both Netlify projects into `netlify.toml` branch
contexts, and inject `<meta name="leonor-build" content="<commit sha>">` into the built `index.html` so a script can
tell which commit is live without a Netlify token. Implements plan §4.4, decisions D7, D8, answer Q4.

## Context for the implementer
- Two Netlify projects build the same repo: `stg-interpreter-app` (branch `staging` → `stg.interpreter-app.eu`) and
  `interpretor-app` (branch `main` → `interpreter-app.eu`). A `[context.<branch>]` block is the most specific context,
  also for the production branch of a project.
- Confirmed values (Q4, 2026-12-23):
  ```toml
  [context.main.environment]
    VITE_API_URL = "https://api.interpreter-app.eu"
    VITE_S3_URL = "https://s3.nl-ams.scw.cloud/files-bucket/"

  [context.staging.environment]
    VITE_API_URL = "https://dev.interpreter-app.eu"
    VITE_S3_URL = "https://s3.nl-ams.scw.cloud/dev-files-bucket/"
  ```
  Bucket names come from the docs; the staging PDF upload of the smoke suite (WP-05) verifies the staging one. A wrong
  `VITE_S3_URL` breaks uploads through the CSP `connect-src` — keep the trailing slash exactly as above.
- `apps/web/vite.config.ts` already has a build-only plugin `contentSecurityPolicy(env)` using `transformIndexHtml`
  and `loadEnv`. Add a second small plugin the same way (`apply: "build"`), content
  `process.env.COMMIT_REF ?? "local"` (Netlify sets `COMMIT_REF` during builds). Public info, same as `/health`.
- The e2e suite (`apps/web/e2e/specs`, `vite preview` of a build) must stay green: the meta tag must not break the CSP
  meta or anything else in `<head>`.
- `docs/deployment.md`: this package edits the **"# Web" section only** (WP-04 edits the server sections later; no
  overlap within group A).

## Files owned
| File | Change |
|---|---|
| `netlify.toml` | modify — the two `[context.*.environment]` blocks + one comment line (values public, file wins over UI) |
| `apps/web/vite.config.ts` | modify — `buildMarker` plugin injecting `leonor-build` meta |
| `apps/web/.env.example` | modify — comment: deployed values live in `netlify.toml` |
| `docs/deployment.md` | modify — "# Web" section only |

## Steps
1. `netlify.toml`: append the two context blocks after `[build.environment]` with a one-line comment ("public values
   baked into the bundle; this file overrides the Netlify UI; one context per branch / project").
2. `vite.config.ts`: plugin `buildMarker` (`name: "build-marker"`, `apply: "build"`, `transformIndexHtml` returning
   `[{ tag: "meta", attrs: { name: "leonor-build", content: process.env.COMMIT_REF ?? "local" }, injectTo: "head" }]`),
   added to `plugins`. One short doc comment (what reads it: the smoke workflow).
3. `.env.example`: a comment above `VITE_API_URL` / `VITE_S3_URL`: "local only; staging / production values are in
   netlify.toml".
4. `docs/deployment.md` "# Web": replace "`VITE_API_URL` must be set in the Netlify site environment" with: values in
   `netlify.toml` per branch context (table of both projects), the UI variables are to be deleted by the owner after the
   first verified deploy (plan §10 step 6), `leonor-build` meta = deployed commit (`curl -s https://stg.interpreter-app.eu | grep leonor-build`).
   What stays manual: Git ↔ project / branch mapping, custom domains + certificates.

## Tests to write
| Test file | Cases |
|---|---|
| — | No unit test (config). Verified by the build output and the e2e suite below. |

## Out of scope
- Server sections of `docs/deployment.md` (WP-04), deploy previews, Netlify API token, any app code.

## Verification
```bash
pnpm --filter @repo/types build
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run build
grep -o '<meta name="leonor-build" content="local"' apps/web/dist/index.html
COMMIT_REF=abc1234 pnpm --filter web run build && grep -o 'content="abc1234"' apps/web/dist/index.html
pnpm --filter web run test
pnpm --filter web run test:e2e
```
(PowerShell: `$env:COMMIT_REF='abc1234'; pnpm --filter web run build; Remove-Item Env:COMMIT_REF`.)
After merge to `staging` / `main` (owner): `curl -s https://stg.interpreter-app.eu | grep leonor-build` shows the
commit, and the app still reaches the API and S3 (upload a PDF) before the UI variables are deleted.

## Acceptance criteria
- [ ] `netlify.toml` has exactly the confirmed values for `main` and `staging`.
- [ ] Built `index.html` contains `leonor-build` with `COMMIT_REF` or `local`; CSP meta unchanged.
- [ ] Web tsc, lint, unit tests, build and e2e pass.
- [ ] Docs updated: `docs/deployment.md` Web section, `apps/web/.env.example`.

## Commit
`Move Netlify build variables to netlify.toml and add a leonor-build meta tag [ops-automation/WP-03]`

## Implementation notes (filled by the orchestrator)
- Verified: web tsc, lint, build (meta `content="local"`, and `COMMIT_REF=abc1234` gives `content="abc1234"`, CSP meta
  still first in `<head>`), e2e 46/46. Unit tests: 4 failures in `src/workers/pdfConfig.test.ts`, caused by
  `core.autocrlf` rewriting the pdf.js LICENSE files of the worktree checkout to CRLF (not by this package; LF in the
  main checkout).
- Left for WP-04 (owner of those sections): "Owner TODO" step 4 and the checklist line of `docs/deployment.md` still
  say the web variables are set in the Netlify UI; point them at `netlify.toml`.
