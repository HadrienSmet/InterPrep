---
id: WP-02
plan: ciphertext-binding
title: Web crypto v2 — cipher contexts, AAD, v2 formats (transitional optional context), v2 vectors
depends_on: []
parallel_group: A
status: done
---

# WP-02 — Web crypto v2: cipher contexts, AAD, v2 formats, v2 vectors

## Goal
Give every web encryption helper a v2 mode: AES-GCM with **AAD = the value's location** (plan §4.2) and the `enc:v2:`
formats of §4.5, selected by an **optional trailing context argument** (transition D15). Without the argument the
helpers behave exactly as today (v1), so no caller changes and the repo stays green. Callers are migrated by
WP-08 / WP-09; WP-10 makes the context required and deletes v1. Decisions D1, D3, D4, D5, D9, D15.

## Context for the implementer
- Read `AGENTS.md`, `apps/web/AGENTS.md`, `docs/security-and-encryption.md` (§2, §3), plan §3.1, §4.2, §4.5, §4.7.
  **This is the encryption contract**: follow the AAD format byte for byte and pin it with vectors.
- Helpers live in `apps/web/src/utils/crypto/` (barrel `index.ts`, re-exported by `@/utils`). Current shapes:
  `field.ts` (`enc:v1:` envelopes, `encryptField`, `decryptField`, `decryptFieldOrPlaceholder`, `getLockedFieldValue`,
  `encryptFieldsRecord`, `decryptFieldsRecord`), `pdf.ts`, `actions.ts` (`{iv, payload}` JSON via `core/json.ts`),
  `vocabularyTerms.ts` (occurrence text as `{iv, payload}` via `core/string.ts`), `vocabularyFields.ts`
  (`encryptVocabularyTermsForApi`, `decryptVocabularyTermsFromApi(Safely)`, S8 restore), `unreadableFields.ts`,
  `core/binary.ts` (`encryptBinary` / `decryptBinary`, no AAD).
- AAD = UTF-8 of `leonor/enc/v2:<Table>:<rowKey…>:<column>[:<locale>]` (table of plan §4.2). Builder rules: ids must
  match the lowercase UUID v4 regex (`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`),
  `pageIndex` a non-negative safe integer (rendered without leading zeros), locale `^[A-Za-z0-9_-]{1,35}$`; otherwise
  the builder **throws** (never encrypt under an ambiguous AAD).
- Vectors (`apps/web/src/test/crypto.ts`) must be computed **independently** with Node (`crypto.createCipheriv("aes-256-gcm",
  key, TEST_IV)` + `setAAD(Buffer.from(aad, "utf8"))`) using the existing `TEST_RAW_KEY_HEX` and `TEST_IV`. Write the
  throwaway script in your scratchpad, never in the repo; describe it in the comment above the new vectors like the
  existing comments do. Existing vectors (v1 and key-management) stay untouched in this package.
- Transitional code is marked `/** @deprecated transitional (ciphertext-binding), removed by WP-10 */` on each v1 branch
  or optional parameter so WP-10 can find it with `git grep "transitional (ciphertext-binding)"`.
- Unit tests run in vitest + jsdom with WebCrypto; see existing `*.test.ts` next to each helper.

## Files owned
| File | Change |
|---|---|
| `apps/web/src/utils/crypto/cipherContext.ts` | create — `CipherContext` type (`{ table, rowKey: readonly string[], column, locale? }` or equivalent), `CIPHER_CONTEXTS` builders `workspaceName(id)`, `preparationTitle(id)`, `fileName(id)`, `filePath(id)`, `fileContent(id)` (column `pdf`), `fileActions(id)` (column `actions`), `translation(termId, locale)`, `occurrenceText(termId, pdfFileId, pageIndex)`, `occurrenceFilePath(…)`, `colorPanelName(id)`, `colorSwatchName(id)`; `getCipherContextKey(context): string` (the AAD string); `buildAad(context): Uint8Array<ArrayBuffer>` |
| `apps/web/src/utils/crypto/cipherContext.test.ts` | create |
| `apps/web/src/utils/crypto/core/binary.ts` (+ `binary.test.ts`) | optional trailing `additionalData?: Uint8Array` on `encryptBinary` / `decryptBinary` (passed to WebCrypto only when given) |
| `apps/web/src/utils/crypto/field.ts` (+ `field.test.ts`) | `ENCRYPTED_FIELD_PREFIX_V2 = "enc:v2:"` (keep the v1 constant for now), `isEncryptedFieldV2`, `UnreadableCipherError` (exported class), optional trailing `context` on `encryptField`, `decryptField`, `decryptFieldOrPlaceholder`; `encryptFieldsRecord` / `decryptFieldsRecord` get an optional `contextForKey: (key: string) => CipherContext` |
| `apps/web/src/utils/crypto/pdf.ts` (+ `pdf.test.ts`) | optional trailing `fileId` on `encryptPdfFile` / `decryptPdfFile` (AAD `…:PdfFile:<id>:pdf`, layout `iv ‖ ct ‖ tag` unchanged) |
| `apps/web/src/utils/crypto/actions.ts` (+ `actions.test.ts`) | optional trailing `fileId`: with it, `encryptActions` returns an `enc:v2:` envelope of `JSON.stringify(actions)` (column `actions`), `decryptActions` accepts only that |
| `apps/web/src/utils/crypto/vocabularyTerms.ts` (+ test), `vocabularyFields.ts` (+ test) | optional trailing `options?: { readonly bound: true }`: with it, translations use `translation(termId, locale)`, occurrence `text` becomes an `enc:v2:` envelope (`occurrenceText`), occurrence `filePath` uses `occurrenceFilePath`; `termId` = `id ?? clientId` of the term (an unsaved term's id is its `clientId`) |
| `apps/web/src/utils/crypto/index.ts` | export `cipherContext` |
| `apps/web/src/test/crypto.ts` | **add** `TEST_ROW_ID`, `TEST_OTHER_ROW_ID` (fixed lowercase UUID v4), `LEONOR_FIELD_ENVELOPE_V2` (AAD `leonor/enc/v2:Preparation:<TEST_ROW_ID>:title`, plaintext "Leonor", IV `TEST_IV`), `PATH_FIELD_ENVELOPE_V2` (`PdfFile:<id>:filePath`, `PATH_FIELD_PLAINTEXT`), `TRANSLATION_FR_ENVELOPE_V2` (`VocabularyTerm:<id>:translations:fr`), `LEONOR_PDF_V2_HEX` (`PdfFile:<id>:pdf`), `EMPTY_ACTIONS_ENVELOPE_V2` (`PdfFile:<id>:actions`, `JSON.stringify({ 0: { elements: [] } })`) |

## Steps
1. `cipherContext.ts` + tests (exact AAD strings pinned for every builder).
2. `core/binary.ts`: pass `additionalData` in the `AES-GCM` params only when defined.
3. `field.ts`: with a context → encrypt as `enc:v2:` + base64url(iv ‖ ct ‖ tag) with the AAD; decrypt only a
   well-formed v2 envelope with the AAD, any other non-empty value → throw `UnreadableCipherError`. `""` is never
   encrypted; a v2 envelope passed to `encryptField` is returned unchanged (S8). Without a context → today's code path.
   `decryptFieldOrPlaceholder` with a context treats a builder error or a GCM failure as unreadable (placeholder).
4. `pdf.ts`, `actions.ts`, `vocabularyTerms.ts`, `vocabularyFields.ts` as in the table; the tolerant readers
   (`decryptVocabularyTermsFromApiSafely`) keep returning placeholders for unreadable values in bound mode.
5. Add the v2 vectors (Node script, see context) and the tests.
6. Do **not** change `UNREADABLE_FIELD_KEYS` here (callers still pass non-UUID ids in tests; WP-10 rebuilds it on
   `getCipherContextKey`).

## Tests to write
| Test file | Cases |
|---|---|
| `cipherContext.test.ts` | exact AAD string per builder; throws on uppercase / non-v4 / cuid id, `:` in any component, negative / non-integer / unsafe page index, invalid locale |
| `field.test.ts` | encrypt with fixed IV (mock `crypto.getRandomValues` like the existing tests) = `LEONOR_FIELD_ENVELOPE_V2`; decrypts the vector; decryption under another row id / column fails; `PATH_FIELD_ENVELOPE_V2` round trip; with context: v1 envelope / `{iv,payload}` / plaintext → `UnreadableCipherError`, `decryptFieldOrPlaceholder` → placeholder; `""` passes; v2 envelope not re-encrypted; records: per-locale context, `fr` envelope fails as `de` |
| `pdf.test.ts`, `actions.test.ts` | vectors; file A's bytes / actions fail with file B's id |
| `vocabularyTerms.test.ts`, `vocabularyFields.test.ts` | bound mode: translation and occurrence text / path bound to term / file / page; swapping two occurrences' texts → placeholder; unsaved term uses `clientId`; S8 restore keeps the raw v2 value; unbound mode unchanged |
| `core/binary.test.ts` | with AAD: round trip, wrong AAD fails; without: unchanged |

## Out of scope
Any caller outside `utils/crypto/` (WP-08, WP-09); removing v1 (WP-10); `keys.ts`, `userKey.ts` and their tests (WP-04).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run tsc:e2e      # must still pass: no caller changed
```
`pnpm --filter web run test:e2e` should still pass (no behaviour change); run it if Playwright browsers are installed.

## Acceptance criteria
- [ ] AAD strings exactly as plan §4.2; builders throw on invalid components.
- [ ] Every v2 vector computed with Node and pinned; v1 and key-management vectors untouched.
- [ ] Without the new argument every helper behaves byte-for-byte as before (existing tests unchanged and green).
- [ ] Every transitional branch carries the `transitional (ciphertext-binding)` marker.

## Commit
`Add AAD-bound v2 encryption to the web crypto helpers [ciphertext-binding/WP-02]`

## Implementation notes (filled by the orchestrator)
- v2 vectors computed by an independent Node script (`aes-256-gcm` + `setAAD`); the same script reproduces the existing
  v1 vector without AAD. No existing vector changed. 13 `@deprecated transitional` markers for WP-10.
- Deviations accepted: lazy context in `decryptFieldOrPlaceholder`; `getLockedFieldValue` hides v2 envelopes and
  `isLegacyPlaintextField` no longer treats them as plaintext (only v2-shaped inputs change). An AES-GCM authentication
  failure in a bound read still throws the native error (only a non-v2 value throws `UnreadableCipherError`).
- Review finding recorded in the plan's decision log: save paths send unreadable raw values back unchanged (no
  laundering through `encryptField`), to apply in WP-08 / WP-09.
- Verified: web tsc, lint, crypto tests (169), e2e 46/46. 4 failures in `src/workers/pdfConfig.test.ts` come from the
  worktree checkout of the pdf.js public assets (same failure on an untouched worktree), not from this package.
