---
id: WP-09
plan: ciphertext-binding
title: Web — files, PDFs, annotations, vocabulary save / load with cipher contexts and client file ids
depends_on: [WP-02]
parallel_group: B
status: done
---

# WP-09 — Web: files, PDFs, annotations and vocabulary with cipher contexts and client file ids

## Goal
File names / paths, PDF bytes, annotations and vocabulary values written or read by the preparation save / load paths
use the v2 helpers with their cipher contexts (plan §3.2 rows `PdfFile.name` / `filePath`, PDF bytes, `PdfFile.actions`,
vocabulary writes). New files are created with their browser id (`POST /preparations/:pid/files` body gains `id`, the
API requires it since WP-07), so the server id of a file **is** its client id; new terms are saved with
`id = clientId` (plan §4.3 "Web").

## Context for the implementer
- Read `AGENTS.md`, `apps/web/AGENTS.md`, `docs/architecture.md` §4 (save flow, not atomic, chunks), plan §3.2, §3.3,
  §3.6, §4.3, §4.5, §4.7.
- WP-02 helpers (from `@/utils`): `CIPHER_CONTEXTS.fileName / filePath`, optional trailing `context` on
  `encryptField` / `decryptField(OrPlaceholder)`, optional trailing `fileId` on `encryptPdfFile` / `decryptPdfFile` and
  `encryptActions` / `decryptActions` (v2 actions = an `enc:v2:` envelope string, then gzip → chunks as today),
  optional `{ bound: true }` on `encryptVocabularyTermsForApi` / `decryptVocabularyTermsFromApi(Safely)` (contexts
  derived from `id ?? clientId`, `pdfFileId`, `pageIndex`). **Always pass them** in the files you own.
- Call sites: `modules/pdf/utils/upload.ts` (`uploadFile`: name / path / PDF of a new file — the file already has a
  `crypto.randomUUID()` id from `modules/pdf/utils/getters.ts`; encrypt with it and send it as `id`),
  `modules/files/services/postApi.ts` (body `id`), `modules/preparations/utils/prepareJobs.ts` (new preparation: PDFs,
  actions, vocabulary), `modules/preparations/utils/savePreparation.ts` (`persistPreparationPatch`: files metadata,
  new files, actions, vocabulary; `fetchSavedVocabulary` read; `UploadedFileIds`, `applyUploadedFileIds`,
  `remapFolderIds`, `remapActionIds`), `modules/preparations/utils/upload.ts` (`progress.fileIds`),
  `modules/folders/utils/build.ts` (`decryptFilesMetadata`, `handleFileActions` → `decryptActions`),
  `modules/folders/utils/fileContent.ts` (`fetchFileContent` → `decryptPdfFile`),
  `modules/vocabulary/contexts/voc/VocabularyProvider.tsx` (terms already get `clientId = crypto.randomUUID()`; change
  only if needed).
- Id remapping stays (minimal diff, plan §4.3): with server id = client id it becomes an identity. A retry after a lost
  response reuses the same id; the API returns the existing row (idempotent) — keep `uploadedFileIds` logic intact.
- The S3 object key is unchanged (`pdf/<date>/<userId>/<uuid>.pdf`, presigned by the server); only the bytes are bound
  to the file id (AAD `…:PdfFile:<id>:pdf`). Encrypt the PDF **with the file's id**, never with the S3 key.
- Never log document content, names or decrypted values.

## Files owned
| File | Change |
|---|---|
| `apps/web/src/modules/pdf/utils/{upload.ts,upload.test.ts}` | contexts, `id` sent |
| `apps/web/src/modules/files/services/postApi.ts` | body `id` |
| `apps/web/src/modules/preparations/utils/{prepareJobs.ts,savePreparation.ts,savePreparation.test.ts,upload.ts,upload.test.ts}` | contexts, file ids, bound vocabulary |
| `apps/web/src/modules/folders/utils/{build.ts,build.test.ts,fileContent.ts,fileContent.test.ts}` | contexts on read |
| `apps/web/src/modules/vocabulary/contexts/voc/VocabularyProvider.tsx` | only if needed |
| `apps/web/src/modules/vocabulary/services/postBulk.ts` | send `clientId` for new terms (added 2026-12-23, see plan decision log) |

## Steps
1. New file upload (`upload.ts`, `postApi.ts`) and reads (`build.ts`, `fileContent.ts`).
2. Save paths (`prepareJobs.ts`, `savePreparation.ts`, `preparations/utils/upload.ts`): file metadata, PDFs, actions,
   vocabulary with `{ bound: true }`.
3. `git grep -n "encryptField\|decryptField\|PdfFile(\|Actions(\|VocabularyTerms" apps/web/src/modules/{pdf,files,preparations/utils,folders,vocabulary/contexts/voc}`:
   every call passes its context.
4. Tests.

## Tests to write
| Test file | Cases |
|---|---|
| `pdf/utils/upload.test.ts` | POST body `id` = the drop id; name / path / PDF bytes decrypt only with that id |
| `preparations/utils/upload.test.ts`, `savePreparation.test.ts` | file id = client id end to end (`UploadedFileIds` identity); actions uploaded as a gzipped `enc:v2:` envelope bound to the file; vocabulary sent bound (translation / occurrence contexts, unsaved term via `clientId`) |
| `folders/utils/build.test.ts`, `fileContent.test.ts` | actions or PDF bytes of file A served for file B → unreadable / error; name moved between files → placeholder |

## Out of scope
String fields of workspaces / preparations / panels and the dictionary (WP-08); removing v1 (WP-10); e2e (WP-12).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
```
`tsc:e2e` / `test:e2e`: expected red (the fake backend still generates its own ids and v1 data) until WP-12. Not a gate.

## Acceptance criteria
- [ ] Every encrypt / decrypt call in the owned files passes its context, file id or `{ bound: true }`.
- [ ] New files are created with their client id; PDFs and actions are bound to it.
- [ ] Save retries still reuse the row of a previous attempt.
- [ ] The three commands pass.

## Commit
`Bind files, PDFs, annotations and vocabulary to their rows [ciphertext-binding/WP-09]`

## Implementation notes (filled by the orchestrator)
- Web tsc, lint, 696 unit tests pass (4 known `pdfConfig.test.ts` worktree failures); e2e red as planned until WP-12.
- Added beyond the spec: `uploadFile` rejects a server answer whose id differs from the client file id (the row is
  recorded for cleanup, then it throws): data encrypted for one id is unreadable under any other.
- Consequence of the anti-laundering rule: moving an unreadable file whose raw `filePath` is not v2 fails with 400.
- For WP-13 / known issues: error messages in `uploadFile` / `uploadPreparation` include the file name (pre-existing).
