# Known issues & tech debt

Snapshot from a full codebase review (2026-12). Each item: what, where, impact. Fixing any of these is a separate task:
don't fix them opportunistically inside unrelated changes. Remove items once fixed.

## Security

- **`PdfFile.s3Key` is client-sent and not checked at file creation.** `POST /preparations/:pid/files` stores any
  `s3Key` string (`FilesService.create`, `apps/server/src/modules/files/files.service.ts`); it is not checked against
  the caller's `pdf/<date>/<userId>/` prefix. Reads and deletions stay safe (`presign-get` and `PresignService.deleteObjects`
  only accept the caller's own prefix, the wipe script filters keys too), but a user can make a row point to another
  user's key, which keeps that object from being deleted: the owner's orphan cleanup (`DELETE /uploads/object`) gets
  409 `still_referenced` and file / preparation deletions skip objects another row still references.
- **Plaintext file names in browser error messages.** `uploadFile` (`apps/web/src/modules/pdf/utils/upload.ts`) and
  `uploadPreparation` (`apps/web/src/modules/preparations/utils/upload.ts`) build their error messages with the
  decrypted file name; they end up in the console (`console.error`) and in `saveError`. Nothing is sent to the server,
  but document names should not be logged.
- Model and other residual risks: [security-and-encryption.md](security-and-encryption.md#7-residual-risks-and-known-gaps).

- **alwaysdata intrusion of 2026-12-15/16** ([bulletin](https://help.alwaysdata.com/en/blog/2026-12-18-security-bulletin-december-15-intrusion/)):
  the attacker extracted plain-text secrets from customer files and site environments. User content stays protected by
  the end-to-end encryption (the server never holds the keys), but every server secret (database and Redis passwords,
  JWT secrets, S3 and DeepL keys) must be treated as compromised: rotate them with `rotate-secrets.sh` and the manual
  steps of [deployment.md "Rotating secrets"](deployment.md#rotating-secrets).

## Bugs / correctness

- **Automatic translation fails on staging (DeepL 403 "This account is not allowed to access the API")**, found
  2026-12-23: the configured DeepL account is a DeepL Pro *translator* subscription, which has no API access; production
  probably uses the same key. The owner chose not to pay for an API plan yet (options: free "Developer" plan, or
  "Growth" for the no-training guarantee). Until then the staging smoke test skips the translation check
  (`SMOKE_SKIP_TRANSLATION`, [development.md](development.md#staging-smoke-test)).

## Tooling / CI

- **No automatic rollback of a deploy.** If the health check or the app fails after a deploy, the previous code is not
  restored: re-deploy the last good commit (manual run of `.github/workflows/deploy.yml`,
  [deployment.md](deployment.md#manual-re-deploy-rollback-and-reconcile)) or revert and push. Migrations have no down step either: fix forward with a
  new migration ([deployment.md](deployment.md#database-schema)).
- **Migrations run while the old code still serves.** `db-migrate.sh` runs before rsync / restart, so a migration that
  is not backward compatible (rename, drop, new required column without default) breaks the running API until the
  restart. Expand / contract and the two-release drop rule are mandatory ([deployment.md](deployment.md#database-schema)).
- **Health-check false negative.** The deploy job fails if `GET /health` does not return the new SHA within 180 s
  (e.g. slow boot) even though the new code may be live a moment later: check `<API_URL>/health` or re-run the job
  before redeploying.
- **Flaky web unit tests under load (T13).** Web unit tests with heavy key derivation
  (`apps/web/src/views/unauth/UnAuth.test.tsx`, `apps/web/src/utils/compression/compression.test.ts`) can hit vitest's
  5 s default timeout in the full suite when several parallel agents load the machine (vitest `threads` pool): flaky
  local `pnpm verify`, does not fail CI. They pass alone and in CI. Possible fixes: a per-test timeout on the
  key-derivation tests, or fewer vitest threads when `WT_SLOT` is set (agent worktrees).

## Architecture / tech debt

- **Unused id defaults.** Every create route takes a client id since the ciphertext-binding plan, but
  `apps/server/prisma/schema.prisma` keeps `@default(uuid())` (`Workspace`, `ColorPanel`, `ColorSwatch`) and
  `@default(cuid())` (`Preparation`, `PdfFile`, `VocabularyTerm`); they would only apply to a row created without an id
  (whose values could not be bound). Left to avoid a schema change. (`User` and `VocabularyOccurrence` still use theirs.)
- **`VocabularyTerm.clientId` duplicates `id`.** New terms are created with `id = clientId`; the column (and its
  index) is kept for the B22 lookup of retried bulks, which could use `id` instead.
- **`User.kdfVersion @default(1)`.** Every account is created by the v2 signup (`kdfVersion = 2`); the default 1 names
  the removed legacy scheme and is a leftover kept to avoid a migration step.

## Ideas noted by the owner
- "will have to look together.ai" (from the former `apps/server/README.md`).
