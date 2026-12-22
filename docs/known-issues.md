# Known issues & tech debt

Snapshot from a full codebase review (2026-12). Each item: what, where, impact. Fixing any of these is a separate task:
don't fix them opportunistically inside unrelated changes. Remove items once fixed.

## Security

None currently.

## Bugs / correctness

None currently.

## Tooling / CI

| # | Issue | Impact |
|---|---|---|
| T13 | Web unit tests with heavy key derivation (`apps/web/src/views/unauth/UnAuth.test.tsx`, `apps/web/src/utils/compression/compression.test.ts`) can hit vitest's 5 s default timeout in the full suite when several parallel agents load the machine (vitest `threads` pool). They pass alone and in CI. Possible fixes: a per-test timeout on the key-derivation tests, or fewer vitest threads when `WT_SLOT` is set (agent worktrees) | Flaky local `pnpm verify` under load; does not fail CI |

## Architecture / tech debt

None currently.

## Ideas noted by the owner
- "will have to look together.ai" (from the former `apps/server/README.md`).
