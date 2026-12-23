# Known issues & tech debt

Snapshot from a full codebase review (2026-12). Each item: what, where, impact. Fixing any of these is a separate task:
don't fix them opportunistically inside unrelated changes. Remove items once fixed.

## Security

- **Legacy (v1) auth path still active.** Accounts created before the key-management plan keep sending their password
  (`POST /auth/signin`, `/auth/unlock`, `/auth/upgrade`) until they are upgraded, which happens at their next sign in
  or unlock; the server can compute their data key meanwhile. Code: `AuthService.signin` / `unlock` / `upgrade`
  (`apps/server/src/modules/auth/auth.service.ts`), `signinLegacy` / `unlockLegacy` in
  `apps/web/src/modules/auth/context/AuthProvider.tsx`. To remove once no active v1 account is left
  (`SELECT "kdfVersion", count(*) FROM "User" GROUP BY 1`): [backlog item 4](plans/backlog.md#4-removal-of-the-legacy-v1-auth-path).
  Model and other residual risks: [security-and-encryption.md](security-and-encryption.md#7-residual-risks-and-known-gaps).

## Bugs / correctness

None currently.

## Tooling / CI

- **No automatic rollback of a server deploy.** If the health check or the app fails after a deploy, the previous code
  is not restored: revert the commit and push (≈ 3 min). Migrations have no down step either: fix forward with a new
  migration ([deployment.md](deployment.md#database-schema)). Workflow: `.github/workflows/deploy-server.yml`.
- **Migrations run while the old code still serves.** `db-migrate.sh` runs before rsync / restart, so a migration that
  is not backward compatible (rename, drop, new required column without default) breaks the running API until the
  restart. Expand / contract and the two-release drop rule are mandatory ([deployment.md](deployment.md#database-schema)).
- **Health-check false negative.** The deploy job fails if `GET /health` does not return the new SHA within 180 s
  (e.g. slow boot) even though the new code may be live a moment later: check `<API_URL>/health` or re-run the job
  before redeploying.

## Architecture / tech debt

None currently.

## Ideas noted by the owner
- "will have to look together.ai" (from the former `apps/server/README.md`).
