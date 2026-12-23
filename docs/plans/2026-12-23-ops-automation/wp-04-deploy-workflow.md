---
id: WP-04
plan: ops-automation
title: "Deploy workflow: environments, migrations, restart, health check"
depends_on: [WP-baseline, WP-02]
parallel_group: B
status: done
---

# WP-04 — Deploy workflow: environments, migrations, restart, health check

## Goal
Make `deploy-server.yml` apply migrations before the new code is served, restart the alwaysdata site through its REST
API and fail unless `GET <api>/health` returns the deployed SHA within 180 s; bind the job to the `staging` /
`production` GitHub environments. Update the server sections of `docs/deployment.md` (incl. the start-command fix, Q8)
and `docs/known-issues.md`. Implements plan §4.3, decisions D1, D4, D5, D12, answers Q1, Q3, Q7, Q8.

## Context for the implementer
- Current workflow: `.github/workflows/deploy-server.yml` (read it fully). Keep its structure, the "Select deployment
  target" step and the `ALWAYSDATA_PATH_PRD|DEV` secrets (D12). This is a **production** workflow: minimal diff.
- Delivered by earlier packages: `apps/server/scripts/db-migrate.sh` (needs `DATABASE_URL`, `SHADOW_DATABASE_URL`;
  optional `PSQL`), `.github/actions/alwaysdata-db-tunnel/action.yml` (inputs `ssh-key`, `ssh-host`, `ssh-user`,
  `db-host`, `local-port` default 15432), `GET /health` reading `build-info.json` from the bundle root.
- Secrets / vars created by the owner (plan §10): environment secret `MIGRATE_DATABASE_URL`
  (`postgresql://<deploy user>:<pw>@localhost:15432/leonor-app-api_dev|_prd`); environment vars `ALWAYSDATA_SITE_ID`,
  `API_URL`, `DB_HOST`; repository secret `ALWAYSDATA_API_TOKEN`; existing `ALWAYSDATA_HOST`, `ALWAYSDATA_USER`,
  `ALWAYSDATA_SSH_KEY`, `ALWAYSDATA_PATH_PRD`, `ALWAYSDATA_PATH_DEV`.
- alwaysdata API: `POST https://api.alwaysdata.com/v1/site/<id>/restart/`, HTTP Basic user
  `"<TOKEN> account=leonor-app-api:"` (empty password), header `alwaysdata-synchronous: yes`.
- Q1 (SSH forwarding) is **unknown**: the tunnel action fails clearly. If the owner's §10 step 0 test or the first run
  shows forwarding is refused, stop and report: the fallback (direct `postgresql-leonor-app-api.alwaysdata.net:5432`
  with `sslmode=require`, no tunnel step) is an orchestrator/owner decision, not something to improvise.
- Q8: the site runs `dist/src/main.js` (build output). The health check is HTTP only and must not reference any path.
- Never echo secrets; pass them through `env:`; no `set -x`.

## Files owned
| File | Change |
|---|---|
| `.github/workflows/deploy-server.yml` | modify — environment, concurrency, shadow service, build-info, tunnel + migrate, restart, health check |
| `docs/deployment.md` | modify — "# Server" sections (Infrastructure, Deployment, Database schema), new "One-time setup (ops automation)" checklist, "Checklist when a change needs infra work" |
| `docs/known-issues.md` | modify — no automatic rollback; migrations must be backward compatible; health-check false negative |

## Steps
1. Workflow top level / job:
   - `concurrency: { group: deploy-${{ github.ref_name }}, cancel-in-progress: false }`.
   - job `environment: ${{ github.ref_name == 'main' && 'production' || 'staging' }}`.
   - job `services: postgres: image: postgres:17` (user/password/db `shadow`, port `5432:5432`, `pg_isready`
     health options) — shadow DB for the drift check.
2. After "Create deployable server package": "Write build info" →
   `printf '{"sha":"%s","builtAt":"%s"}\n' "$GITHUB_SHA" "$(date -u +%FT%TZ)" > .deploy_bundle/server/build-info.json`.
3. After "Select deployment target" (so other branches still fail there first): tunnel
   (`uses: ./.github/actions/alwaysdata-db-tunnel` with `ssh-key: ${{ secrets.ALWAYSDATA_SSH_KEY }}`,
   `ssh-host: ${{ secrets.ALWAYSDATA_HOST }}`, `ssh-user: ${{ secrets.ALWAYSDATA_USER }}`, `db-host: ${{ vars.DB_HOST }}`),
   then "Apply database migrations" → `bash apps/server/scripts/db-migrate.sh` with
   `env: DATABASE_URL: ${{ secrets.MIGRATE_DATABASE_URL }}`, `SHADOW_DATABASE_URL: postgresql://shadow:shadow@localhost:5432/shadow`.
   Both run **before** rsync (D4).
4. Existing SSH prep + rsync unchanged.
5. "Restart site" → `curl -fsS -X POST --user "${ALWAYSDATA_API_TOKEN} account=leonor-app-api:" -H "alwaysdata-synchronous: yes" "https://api.alwaysdata.com/v1/site/${SITE_ID}/restart/"`
   with `env: ALWAYSDATA_API_TOKEN: ${{ secrets.ALWAYSDATA_API_TOKEN }}`, `SITE_ID: ${{ vars.ALWAYSDATA_SITE_ID }}`;
   fail with `::error::` if `SITE_ID` is empty.
6. "Health check" → loop every 5 s up to 180 s: `curl -fsS --max-time 10 "$API_URL/health"`, `jq -r .version`; success
   when it equals `$GITHUB_SHA`; on timeout print the last body / curl error and `::error::` "new version not served
   after 180 s (the code may be live: re-run the check before redeploying)". `API_URL: ${{ vars.API_URL }}`.
7. `docs/deployment.md` (server sections only; the "# Web" section belongs to WP-03 and is already merged):
   - Infrastructure: command `node dist/src/main.js` (Q8 fix); mention staging site `dev.interpreter-app.eu` and
     production `api.interpreter-app.eu` if not already there.
   - Deployment: new step list (environment, concurrency, build-info, tunnel, `db-migrate.sh`, rsync, restart, health),
     remove "the workflow does not restart the site"; required secrets / vars table per environment.
   - Database schema: replace the `db push` instructions with migrations applied by the workflow (preflight, auto-
     baseline + drift check, expand/contract, two-release drop rule, `prisma migrate resolve --rolled-back <name>`
     recovery by the owner after a failed migration). Agents never run any of it against a remote DB.
   - One-time setup checklist = plan §10 steps 0–6 (incl. DB ownership check of step 5, A7 fallback).
   - Infra checklist: changing a site id / API URL / DB host → update the environment variables.
8. `docs/known-issues.md`: no automatic rollback (revert + push); migrations run while the old code serves.

## Tests to write
| Test file | Cases |
|---|---|
| — | No automated test (workflow). Self-review + real runs below. |

## Out of scope
- The `smoke` job calling `smoke-staging.yml` (WP-06). The Web section of `docs/deployment.md` (WP-03).
- Server code, `db-migrate.sh`, the tunnel action (report bugs in them instead of editing).
- Any run against remote resources by the agent: the first real run is the owner's staging deploy.

## Verification
```bash
# Repo stays green (workflow-only change, but docs links / nothing else touched)
git diff --name-only   # only the 3 owned files
pnpm --filter app-server run build && test -f apps/server/dist/src/main.js
```
- YAML self-review (no actionlint, no new dependency): expressions syntax, `env:` for every secret, step order
  (target → tunnel → migrate → rsync → restart → health), `services` port not clashing with the tunnel port 15432.
- Health loop logic tested locally with a fake endpoint: `npx http-server` is a new dependency → instead run the loop
  body in Git Bash against the local API from WP-02 (`API_URL=http://localhost:3000 GITHUB_SHA=unknown bash -c '<loop>'`
  succeeds; `GITHUB_SHA=deadbeef` times out — shorten the timeout via a variable for the test).
- Only verifiable after the owner's one-time steps (plan §10 steps 0–5): the first staging deploy (plan §9 steps 2–3,
  5): tunnel opens, "baselined 0_init", restart 200, health = SHA; `_prisma_migrations` has one row. Production with
  reviewer approval (plan §9 step 7).

## Acceptance criteria
- [ ] Job bound to `staging` / `production`, `concurrency` set, `postgres:17` shadow service.
- [ ] Migrations run before rsync; restart via the alwaysdata API; health check compares `version` to `GITHUB_SHA` with
      a 180 s budget; failures produce explicit `::error::` lines; no secret echoed.
- [ ] Other branches still fail at "Select deployment target".
- [ ] `docs/deployment.md` server sections describe the new flow, the one-time checklist and `node dist/src/main.js`;
      no remaining `db push` instruction for remote DBs; `docs/known-issues.md` updated.

## Commit
`Run migrations, restart alwaysdata and check /health in the server deploy workflow [ops-automation/WP-04]`

## Implementation notes (filled by the orchestrator)
- YAML parsed with js-yaml (already in node_modules); health loop tested locally against a fake endpoint (match, wrong
  SHA, server down, empty `API_URL`). Nothing ran against alwaysdata: the first staging deploy after the one-time
  setup is the real test (tunnel forwarding, Q1, still unverified).
- Deviations accepted: the restart step also fails clearly on an empty token; `HEALTH_TIMEOUT` is an env value; the
  Overview row and the "workflow only builds" sentence of `deployment.md` corrected too; WP-03 follow-up done (web
  variables point at `netlify.toml`).
