---
id: WP-04
plan: ci-cd-local-env
title: Gated deploy pipeline for API and web with GitHub environments
depends_on: [WP-03]
parallel_group: C
status: done
---

# WP-04 — Gated deploy pipeline (API + web)

## Goal
Deploys only run after every check passed, API first then web, through GitHub Environments (production needs the
owner's approval), with restart + version check for the API and Netlify CLI deploy for the web.
Plan §4.5; decisions D1, D3, D4, D6, D10, D12.

## Context for the implementer
- Read plan §4.5 fully: names of environments, secrets and variables are fixed there — use them exactly.
  Environment-level: secret `ALWAYSDATA_PATH`; variables `ALWAYSDATA_SITE_ID`, `NETLIFY_SITE_ID`, `API_URL`,
  `VITE_API_URL`, `VITE_S3_URL`. Repository secrets: `ALWAYSDATA_HOST`, `ALWAYSDATA_USER`, `ALWAYSDATA_SSH_KEY`,
  `ALWAYSDATA_KNOWN_HOSTS`, `ALWAYSDATA_API_TOKEN`, `NETLIFY_AUTH_TOKEN`.
  (Site ids are not secret: they are variables.)
- Netlify sites: `stg-interpreter-app` → environment `staging`, `interpretor-app` → `production` (plan A3).
- alwaysdata REST API: check the authentication format and the site restart endpoint in the official docs
  (https://help.alwaysdata.com/en/api/) before writing the call; expected `POST https://api.alwaysdata.com/v1/site/<id>/restart/`
  with HTTP basic auth based on the API token. Cite the doc page in a comment.
- Netlify CLI: pin an exact version (find the latest with `npm view netlify-cli version`); run with
  `npx --yes netlify-cli@<version> deploy --prod --dir apps/web/dist --site "$NETLIFY_SITE_ID"` and
  `NETLIFY_AUTH_TOKEN` in env. It is fetched in CI only: do not add it to any `package.json`.
- Secrets must never be echoed; no `set -x` in steps that use them.
- You cannot run the workflows locally: be rigorous; the real test happens on staging (plan §9).

## Files owned
| File | Change |
|---|---|
| `.github/workflows/deploy.yml` | create — reusable (`on: workflow_call` with input `environment`; plus `workflow_dispatch` with a choice input `staging`/`production`) |
| `.github/workflows/deploy-server.yml` | delete |
| `.github/workflows/ci.yml` | add a `deploy` job: `if: github.event_name == 'push' && (github.ref_name == 'staging' \|\| github.ref_name == 'main')`, `needs: [server, server-bundle, web, web-e2e]`, `uses: ./.github/workflows/deploy.yml`, environment from the branch (`main` → `production`), `secrets: inherit` |
| `netlify.toml` | comment at the top: builds run in GitHub Actions (`deploy.yml`), Git builds are stopped in Netlify; keep headers and build block |
| `docs/deployment.md` | rewrite the pipeline / secrets / restart sections: environments, secrets & variables table, manual re-deploy (rollback), required owner settings |

## Steps
1. `deploy.yml`, top-level `permissions: contents: read`, `concurrency: deploy-${{ inputs.environment }}` with
   `cancel-in-progress: false`.
2. Job `deploy-api` (`environment: ${{ inputs.environment }}`):
   - On `workflow_call`: download artifact `server-bundle` from the calling run. On `workflow_dispatch`: no artifact
     exists → check out the ref, install, run `scripts/build-server-bundle.sh` (same result).
   - Write the SSH key and `ALWAYSDATA_KNOWN_HOSTS` to `~/.ssh` (600), `StrictHostKeyChecking=yes`.
   - `ssh … mkdir -p "$ALWAYSDATA_PATH/server"`, then `rsync -az --delete -e "ssh -i … -o StrictHostKeyChecking=yes"`
     bundle → `$ALWAYSDATA_PATH/server/` (runner's rsync; no third-party action).
   - Restart through the alwaysdata API (fail on non-2xx).
   - Poll `${API_URL}/health` every 5 s for ≤ 2 min until HTTP 200 and `version` == the deployed SHA; fail otherwise.
3. Job `deploy-web` (`needs: deploy-api`, same environment): checkout, pnpm/Node from `.nvmrc`, install,
   `pnpm --filter web... run build` with `VITE_API_URL` / `VITE_S3_URL` from the environment variables, Netlify CLI deploy.
4. `ci.yml` deploy job; delete `deploy-server.yml`; `netlify.toml` comment; docs.
5. Validate YAML syntax and expressions carefully (indentation, `needs`, `if`, `inputs`, `vars.` vs `secrets.`).

## Tests to write
None automated (workflows). Self-review checklist in your report: every secret/variable name matches plan §4.5;
no secret printed; artifact name matches WP-03; the deploy job cannot run on `pull_request`.

## Out of scope
Creating the environments, secrets, ruleset or Netlify settings (done in the browser by the orchestrator/owner).

## Verification
```bash
pnpm verify          # unchanged app code must stay green
git diff --stat      # only the owned files
```

## Acceptance criteria
- [ ] No deploy without green `server`, `server-bundle`, `web`, `web-e2e`.
- [ ] API deployed before web; production waits for the environment approval (configured later).
- [ ] Restart + version check implemented; manual re-deploy possible for an earlier ref.
- [ ] `deploy-server.yml` removed; docs rewritten.

## Commit
`Deploy API and web from one gated pipeline with environments [ci-cd-local-env/WP-04]`

## Implementation notes (filled by the orchestrator)
- `deploy-web` has **no `environment:`**: GitHub asks for an approval per job on a protected environment, so the web
  would wait for a second click after the API is live. `deploy-api` (approved, branch-checked) checks and hands over
  `NETLIFY_SITE_ID` / `VITE_*` as one base64 JSON output (GitHub drops job outputs that contain a secret value).
- `ci.yml` concurrency: `cancel-in-progress` only for non-push events, so a newer push never cuts a running deploy.
- `workflow_dispatch` takes an optional `commit` (must be on the branch) for rollbacks; possible only to commits that
  already contain `build-server-bundle.sh` and `/health`.
- alwaysdata restart: `POST https://api.alwaysdata.com/v1/site/<id>/restart/`, basic auth `"<token> account=<account>:"`
  (docs cited in the YAML), credentials passed to curl on stdin. `ALWAYSDATA_USER` is used as the account name.
- Netlify CLI `27.33.0` with `--no-build` (deploy builds by default).
- Validation without actionlint: YAML parsed with the `js-yaml` already in the pnpm store, `needs` / outputs
  cross-checked, every `run:` script passed `bash -n`. First real run: staging (plan §9).
- The sub-agent saw an alwaysdata security notice (2026-12-18) about API tokens renewed on 2026-12-17 (not verified):
  the owner creates the API token fresh when setting the secret.
- Orchestrator mini fix: `AGENTS.md` repository map pointed to the deleted `deploy-server.yml`.
