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

None currently.

## Architecture / tech debt

None currently.

## Ideas noted by the owner
- "will have to look together.ai" (from the former `apps/server/README.md`).
