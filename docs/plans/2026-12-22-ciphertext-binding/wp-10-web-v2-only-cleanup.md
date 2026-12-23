---
id: WP-10
plan: ciphertext-binding
title: Web — v2-only cleanup (context required, v1 / plaintext branches deleted, migration module removed)
depends_on: [WP-04, WP-08, WP-09]
parallel_group: C
status: done
---

# WP-10 — Web: v2-only cleanup

## Goal
Remove every transitional and v1 path from the web app (plan G3, G4, §4.5 "Web readers", §4.7, D6, D15): the cipher
context becomes **required** in every helper, `enc:v1:` / `{iv, payload}` / plaintext values are unreadable
everywhere (placeholder, never displayed, locked or not), `core/string.ts` and `core/json.ts` go, the A11 migration
module and its indicator go. **Release blocker**: no transitional code may ship.

## Context for the implementer
- Read `AGENTS.md`, `apps/web/AGENTS.md`, plan §3.1, §3.7, §4.5, §4.7, §8.1 (WP-10 rows).
- Find the transitional code: `git grep -n "transitional (ciphertext-binding)" apps/web/src` (WP-02 markers). Every hit
  disappears.
- Helpers (`apps/web/src/utils/crypto/`): `core/binary.ts` (`additionalData` **required**), `field.ts`
  (`ENCRYPTED_FIELD_PREFIX = "enc:v2:"` — merge the WP-02 v2 constant / predicate into the canonical names
  `ENCRYPTED_FIELD_PREFIX` / `isEncryptedField`; delete `isLegacyPlaintextField`; `context` required;
  `getLockedFieldValue` returns `""` for every non-empty value), `pdf.ts` / `actions.ts` (`fileId` required),
  `vocabularyTerms.ts` / `vocabularyFields.ts` (always bound; drop the `{ bound: true }` option and update callers),
  `unreadableFields.ts` (rebuild `UNREADABLE_FIELD_KEYS` on `getCipherContextKey(CIPHER_CONTEXTS.…)` so the S8 key and
  the AAD can never diverge; a builder error in a tolerant reader = unreadable value, never a crash), delete
  `core/string.ts`, `core/json.ts` and their tests, `EncryptedResource` (and `core/types.ts` if it ends up empty; keep
  `core/index.ts` consistent), `index.ts` header comment (no legacy PBKDF2 mention since WP-04).
- Callers in WP-08 / WP-09 files: drop the now-removed option / adapt to required parameters (compile fixes only, no
  behaviour change). `modules/auth/utils/accountKeys.ts` (`assertWrapsOpenToDataKey`) encrypts an in-memory probe with
  `encryptField`: give it a throwaway context on a fresh random row id (e.g.
  `CIPHER_CONTEXTS.preparationTitle(crypto.randomUUID())`); the probe is never stored, so this adds nothing to the
  encryption contract. `AuthProvider.test.tsx` / other tests calling the helpers: pass contexts.
- Test vectors (`apps/web/src/test/crypto.ts`): delete the v1-only vectors `LEONOR_CIPHERTEXT_HEX`,
  `EMPTY_ACTIONS_CIPHERTEXT_HEX`, `LEONOR_FIELD_ENVELOPE`, `PATH_FIELD_ENVELOPE` and their uses; keep `TEST_PASSWORD`,
  `TEST_SALT(_BASE64)`, `TEST_IV`, `TEST_RAW_KEY_HEX`, `PATH_FIELD_PLAINTEXT`, every key-management and v2 vector.
  Keep one v1 envelope literal in `field.test.ts` as **input** to prove it is unreadable.
- A11 migration: delete `apps/web/src/modules/encryption/` entirely; remove `<EncryptionMigrationIndicator />` and its
  import from `modules/router/components/ProtectedRoute.tsx` and the mock from `ProtectedRoute.test.tsx`; remove the
  i18n key `encryption.migration.running` and the then-empty `encryption` block from `en.ts` **and** `fr.ts`. The e2e stub
  of `/encryption-migration/batch` is WP-12's.
- Final grep (must be empty or justified in the implementation notes):
  `git grep -n "enc:v1\|transitional (ciphertext-binding)\|isLegacyPlaintextField\|encryptString\|decryptString\|encryptJson\|decryptJson\|EncryptedResource\|modules/encryption\|EncryptionMigration" apps/web/src`
  (allowed: v1 literals used as unreadable inputs in tests).

## Files owned
| File | Change |
|---|---|
| `apps/web/src/utils/crypto/**` (WP-02 files: `cipherContext.ts`, `core/*`, `field.ts`, `pdf.ts`, `actions.ts`, `vocabularyTerms.ts`, `vocabularyFields.ts`, `unreadableFields.ts`, `index.ts` + tests) | v2 only |
| `apps/web/src/utils/crypto/core/{string.ts,string.test.ts,json.ts,json.test.ts}` (+ `types.ts` if emptied) | delete |
| `apps/web/src/test/crypto.ts` | v1 vectors removed |
| `apps/web/src/modules/encryption/**` | delete |
| `apps/web/src/modules/router/components/{ProtectedRoute.tsx,ProtectedRoute.test.tsx}` | indicator removed |
| `apps/web/src/i18n/translations/{en,fr}.ts` | `encryption` block removed |
| `apps/web/src/modules/auth/utils/accountKeys.ts`, `apps/web/src/modules/auth/context/AuthProvider.test.tsx` | probe context, test compile fixes |
| WP-08 / WP-09 files | compile fixes only |

## Steps
1. Make parameters required in the helpers; let `tsc` list the callers; fix them.
2. Delete v1 branches, `core/string.ts`, `core/json.ts`, v1 vectors; rebuild `UNREADABLE_FIELD_KEYS`.
3. Delete `modules/encryption`, the indicator, the i18n key.
4. Tests, final grep.

## Tests to write
| Test file | Cases |
|---|---|
| `field.test.ts`, `pdf.test.ts`, `actions.test.ts`, `vocabularyTerms.test.ts`, `vocabularyFields.test.ts` | `enc:v1:` envelope, `{iv,payload}` JSON and plaintext → `UnreadableCipherError` / placeholder; `getLockedFieldValue("plain")` → `""`; v2 vectors still pass |
| `unreadableFields.test.ts` | keys equal `getCipherContextKey` of the matching context; invalid id → handled as unreadable |
| `ProtectedRoute.test.tsx` | renders without the indicator mock |

## Out of scope
`apps/web/e2e/**` (WP-12); server; docs (WP-13).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run build
```
`tsc:e2e` / `test:e2e`: still red until WP-12. Not a gate.

## Acceptance criteria
- [ ] Final grep clean (or each hit justified); no transitional marker left.
- [ ] No code path can display a non-v2 value; context / file id required by the types.
- [ ] `modules/encryption` and the indicator gone; i18n key removed from both locales.
- [ ] The four commands pass.

## Commit
`Remove v1 encryption and the field migration from the web app [ciphertext-binding/WP-10]`

## Implementation notes (filled by the orchestrator)
- Web tsc, lint, build, 649 unit tests pass (4 known `pdfConfig.test.ts` worktree failures); e2e red until WP-12
  (v1 e2e fixtures). `src/test/crypto.ts`: only v1 vectors removed, no v2 / key-management vector changed.
- `UNREADABLE_FIELD_KEYS` is built on `getCipherContextKey` (S8 key = AAD string); `decryptFieldOrPlaceholder` also
  takes `fieldKey` lazily so a builder error gives the placeholder. `getLockedFieldValue` returns `""` for every value.
- Outside the list, compile/test fixes only: `accountKeys.test.ts`, `keys.test.ts` (same-key helper now compares
  against `LEONOR_PDF_V2_HEX`), one `panelNames.ts` comment.
- For WP-13: `apps/web/AGENTS.md` (legacy plaintext, `enc:v1:`, PBKDF2, indicator), stale comment in
  `vocabulary/services/patchTranslations.ts`, lazy `fieldKey`.
- Orchestrator note: an earlier WP-11 commit swept 5 of these deletions from the index; it was redone (unpushed) so
  each commit holds only its own package.
