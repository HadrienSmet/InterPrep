---
id: WP-06
plan: ops-automation
title: Run the smoke suite after each staging deploy
depends_on: [WP-04, WP-05]
parallel_group: C
status: done
---

# WP-06 — Run the smoke suite after each staging deploy

## Goal
Call `smoke-staging.yml` from `deploy-server.yml` after a successful staging deploy, and document it. Implements plan
§4.5 "Wiring", decision D11.

## Context for the implementer
- `deploy-server.yml` (after WP-04) has a `deploy` job bound to the `staging` / `production` environments.
- `smoke-staging.yml` (WP-05) accepts `workflow_call` with input `sha` (string) and reads staging environment
  secrets / vars; it needs `secrets: inherit` to get the repository secrets (`ALWAYSDATA_*`).
- `workflow_call` (not `workflow_run`) works from the `staging` branch before the file reaches `main` (D11).

## Files owned
| File | Change |
|---|---|
| `.github/workflows/deploy-server.yml` | modify — new `smoke` job only |
| `docs/deployment.md` | modify — one line in the server "Deployment" section |

## Steps
1. Add at the end of `jobs:`:
   ```yaml
   smoke:
     needs: deploy
     if: github.ref_name == 'staging'
     uses: ./.github/workflows/smoke-staging.yml
     with:
       sha: ${{ github.sha }}
     secrets: inherit
   ```
2. `docs/deployment.md` "Deployment": "On `staging`, a successful deploy triggers the smoke suite
   (`smoke-staging.yml`, see development.md "Staging smoke test"); a red smoke run blocks promotion to `main` by
   convention, it does not roll back."

## Tests to write
| Test file | Cases |
|---|---|
| — | Workflow wiring; verified by the first staging deploy. |

## Out of scope
Anything else in either workflow; the smoke suite itself.

## Verification
```bash
git diff --name-only   # only the 2 owned files
git diff .github/workflows/deploy-server.yml   # only the smoke job added
```
Only verifiable after the owner's one-time steps and a push to `staging`: the run shows `deploy` then `smoke`; a push to
`main` shows `smoke` skipped (plan §9 step 4).

## Acceptance criteria
- [ ] `smoke` job runs only on `staging`, after `deploy`, with `sha` and `secrets: inherit`.
- [ ] Docs updated: `docs/deployment.md`.

## Commit
`Run the staging smoke suite after each staging deploy [ops-automation/WP-06]`

## Implementation notes (filled by the orchestrator)
- Review mini fix: the `concurrency` group moved from the workflow to the `deploy` job, otherwise the lock was held
  during the smoke job (up to ~55 min) and a newer queued staging push would replace an older waiting one.
- Environment secrets reach the called workflow because `smoke-staging.yml` declares `environment: staging` on its job;
  `secrets: inherit` covers the repository secrets. To confirm on the first staging run (deploy then smoke; smoke
  skipped on main).
