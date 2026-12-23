---
id: WP-07
plan: ciphertext-binding
title: Server — files (client ids), actions check, vocabulary (id = clientId), v2 validation; delete encryption-migration
depends_on: [WP-01]
parallel_group: B
status: done
---

# WP-07 — Server: files, actions check, vocabulary, v2 validation; delete `encryption-migration`

## Goal
- `POST /preparations/:pid/files` requires a client UUID v4 `id`; collisions as plan §4.3; file fields picked
  explicitly (no DTO spread into Prisma `data`); `name` / `filePath` accept only `""` or `enc:v2:` (POST and PATCH).
- Completed annotations uploads must decompress (size-capped) to a non-empty `enc:v2:` envelope, else 400
  `invalid_actions`, nothing stored, Redis keys cleaned (plan §4.6 "Actions", D8).
- Vocabulary: a new term is created with `id = clientId` (UUID v4, required when no `id`); translations values and
  occurrence `text` / `filePath` accept only `""` or `enc:v2:` on bulk, one and `PATCH …/vocabulary/translations`
  (which now accepts v2 envelopes only).
- The `encryption-migration` module and `POST /encryption-migration/batch` are deleted (G4).

## Context for the implementer
- Read `AGENTS.md`, `apps/server/AGENTS.md`, `docs/architecture.md` §4 (save flow, chunks), plan §3.3–3.7, §4.3, §4.6.
- WP-01 helpers in `src/common`: `IsClientId()`, `isClientId`, `IsEncryptedValue()`, `IsEncryptedValuesRecord()`,
  `isEncryptedValue`, `isEncryptedEnvelope`, `isUniqueViolation`, `ID_CONFLICT_ERROR`. WP-06 implemented the same
  collision rule for workspaces / preparations / panels: copy its shape (P2002 → own row with the same parent → return it
  unchanged; otherwise `ConflictException("id_conflict")`). For a file the parent is the preparation.
- `FilesService` (`modules/files/files.service.ts`): `create` spreads `...dto` into `data` and writes `actions: ""`;
  `receiveChunk` reassembles chunks in Redis (`upload:<uploadId>` + `:chunks`, 15 min TTL), checks the sha256, stores
  base64(gzip) in `PdfFile.actions`. Add the check **after** the checksum and **before** the DB write: gunzip with
  `gunzipSync(buffer, { maxOutputLength: 50 * 1024 * 1024 })` through a new helper in `common/utils/gzip.ts` (e.g.
  `gunzipBufferCapped(buffer, maxBytes): string`, throws on overflow / corrupt data), then `isEncryptedEnvelope(text)`;
  on failure clean the Redis keys exactly as the checksum-failure path does and throw
  `BadRequestException("invalid_actions")`. Never log the content.
- `VocabularyService` (`modules/vocabulary/vocabulary.service.ts`): `upsertTerm` keeps the B22 lookup by `clientId`
  within the workspace; the create branch becomes `create({ data: { id: dto.clientId, clientId: dto.clientId, … } })`;
  P2002 on that create (the `clientId` is the id of a term of another workspace) → 409 `id_conflict`. An `id` that is
  sent must be a UUID v4 (every term id is one after the wipe). Occurrence `pdfFileId` → UUID v4.
  `addWorkspaceTranslations` imports `isEncryptedField` from `../encryption-migration/encrypted-field`: switch to
  `isEncryptedEnvelope` from `src/common` (v2 only; never overwrites a filled translation, as today).
- DTOs: `dto/create-vocabulary-term.dto.ts` (`OccurrenceDto`, `CreateVocabularyTermDto`, `UpsertVocabularyTermDto`),
  `dto/upsert-vocabulary-bulk.dto.ts`, `dto/add-workspace-translations.dto.ts`; files `dto/create-pdf-file.dto.ts`,
  `dto/patch-pdf-file.dto.ts`.
- Module removal: `modules/encryption-migration/` (controller, service, DTO, `encrypted-field.ts`, specs),
  registration in `src/app.module.ts` and export in `src/modules/index.ts`. `git grep encryption-migration -- apps/server/src`
  must be empty afterwards (docs are WP-13).

## Files owned
| File | Change |
|---|---|
| `apps/server/src/modules/files/{files.service.ts,files.controller.ts,dto/create-pdf-file.dto.ts,dto/patch-pdf-file.dto.ts}` + `files.service.spec.ts`, `files.controller.spec.ts` | ids, collisions, explicit fields, v2 validation, actions check |
| `apps/server/src/modules/vocabulary/{vocabulary.service.ts,dto/create-vocabulary-term.dto.ts,dto/upsert-vocabulary-bulk.dto.ts,dto/add-workspace-translations.dto.ts}` + `vocabulary.service.spec.ts`, `vocabulary.controllers.spec.ts` | id = clientId, validation |
| `apps/server/src/common/utils/gzip.ts` (+ `gzip.spec.ts`) | capped gunzip helper |
| `apps/server/src/modules/encryption-migration/**` | delete |
| `apps/server/src/app.module.ts`, `apps/server/src/modules/index.ts` | unregister the module |
| `apps/server/src/test-utils/prisma.mock.ts` | only if a needed method is missing |

## Steps
1. Gzip helper + spec.
2. Files: DTOs, `create` (id, explicit fields, collisions), `update` validation, `receiveChunk` check.
3. Vocabulary: DTOs, `upsertTerm`, `addWorkspaceTranslations`.
4. Delete `encryption-migration` and its registration.
5. Specs.

## Tests to write
| Test file | Cases |
|---|---|
| `gzip.spec.ts` | round trip; output above the cap → throws; corrupt input → throws |
| `files.service.spec.ts` / `files.controller.spec.ts` | create with id, only whitelisted fields written; missing / invalid id → 400; P2002 own same preparation → existing row; other preparation / user → 409; non-v2 `name` / `filePath` → 400 (POST, PATCH); actions completion: v2 envelope stored as base64(gzip); plaintext JSON, `{"iv":…}` JSON, `enc:v1:`, `""` → 400 `invalid_actions`, no DB write, Redis keys deleted; gzip bomb (small input, > cap output) → 400 |
| `vocabulary.service.spec.ts` / `vocabulary.controllers.spec.ts` | new term created with `id = clientId`; retry with same `clientId` in same workspace → same term updated; `clientId` already an id elsewhere (P2002) → 409; new term without `clientId` → 400; non-v2 translation / occurrence `text` / `filePath` → 400; `PATCH …/translations` refuses `enc:v1:` and accepts v2 |

## Out of scope
Workspaces / preparations / panels (WP-06); web (WP-09); docs (WP-13); schema.

## Verification
```bash
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
pnpm --filter app-server run test:e2e     # Prisma mocked, no DB needed
pnpm --filter app-server run build        # module removal must not break the Nest build
```
Web e2e: not affected (fake backend unchanged until WP-12).

## Acceptance criteria
- [ ] File creates require and use the client id; no DTO spread into Prisma data.
- [ ] Annotations uploads that are not a v2 envelope are refused with `invalid_actions`, nothing stored, memory capped.
- [ ] New terms have `id = clientId`; every encrypted vocabulary value is `""` or v2.
- [ ] `encryption-migration` fully removed from server code.
- [ ] All five commands pass.

## Commit
`Require client ids and v2 envelopes on files and vocabulary, drop the migration API [ciphertext-binding/WP-07]`

## Implementation notes (filled by the orchestrator)
- Server tsc, lint, 681 tests, 11 e2e, build pass. `encryption-migration` deleted (API docs: WP-13).
- Actions upload: reassembled bytes must gunzip (50 MiB cap) to one non-empty `enc:v2:` envelope, else 400
  `invalid_actions` and both Redis keys deleted; nothing logged.
- New terms: `id = clientId`; `postBulk.ts` does not send `clientId` yet → WP-09. Left as is: `TermTranslationsDto.id`
  and the bulk PATCH file `id` are `@IsString` (existing rows only). Still open (pre-existing): `s3Key` is client-sent
  and not checked against the user's prefix at file creation.
