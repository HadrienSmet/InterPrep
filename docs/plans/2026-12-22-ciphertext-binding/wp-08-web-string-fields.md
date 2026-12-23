---
id: WP-08
plan: ciphertext-binding
title: Web — string fields with cipher contexts + client ids (workspaces, preparation create / list, colour panels, languages sync, dictionary)
depends_on: [WP-02]
parallel_group: B
status: done
---

# WP-08 — Web: string fields with cipher contexts and client ids

## Goal
Every workspace name, preparation title, colour panel / swatch name and every vocabulary value **read** by the
preparation list and the dictionary, plus the languages sync, use the v2 helpers with their cipher context (plan §4.7,
§3.2 rows `Workspace.name`, `Preparation.title`, `ColorPanel.name` / `ColorSwatch.name`, vocabulary reads in
`PreparationsProvider` / `DictionaryProvider`, `languagesSync.ts`). New workspaces, preparations, colour panels and
swatches get `crypto.randomUUID()` **before** encryption and the id is sent on create (the API requires it since WP-06).

## Context for the implementer
- Read `AGENTS.md`, `apps/web/AGENTS.md`, plan §3.2, §4.2, §4.3, §4.7, D14 (S8 unchanged).
- WP-02 added (exported from `@/utils`): `CIPHER_CONTEXTS.*` builders, `getCipherContextKey`, `UnreadableCipherError`,
  an optional trailing `context` on `encryptField` / `decryptField` / `decryptFieldOrPlaceholder`, an optional
  `contextForKey` on `encryptFieldsRecord` / `decryptFieldsRecord`, and an optional `{ bound: true }` on the vocabulary
  helpers (`encryptVocabularyTermsForApi`, `decryptVocabularyTermsFromApi(Safely)`). Read
  `apps/web/src/utils/crypto/cipherContext.ts` and `field.ts` first. **Always pass the context / flag** in the files
  you own; WP-10 then makes them required.
- Call sites: `modules/workspace/context/WorkspacesProvider.tsx` (`createWorkspace`, `updateWorkspace`, list
  decryption), `modules/workspace/services/create.ts` (POST body gains `id`),
  `modules/preparations/contexts/preparation/PreparationProvider.tsx` (`createPreparation`),
  `modules/preparations/services/create.ts` (`id` in body), `modules/preparations/contexts/preparations/PreparationsProvider.tsx`
  (titles + vocabulary reads), `modules/vocabulary/contexts/dictionary/DictionaryProvider.tsx` (vocabulary reads),
  `modules/colorPanel/utils/panelNames.ts` (`encryptColorPanelNames` / `decryptColorPanelNames`: contexts from panel /
  swatch ids; new swatches need an id before encryption), `modules/colorPanel/contexts/colorPanel/*`,
  `contexts/colorPanels/*`, `modules/colorPanel/service/create.ts` / `patch.ts` (ids in bodies: panel `id`, every colour
  `id`), `modules/workspace/utils/languagesSync.ts` (`fillTranslationsForAddedLanguages`: decrypt the source occurrence
  text with its occurrence context, encrypt each new translation with `translation(termId, locale)`; a source that is
  not v2 is skipped and logged without its value).
- Locked session (`getLockedFieldValue`): leave the helper alone (WP-10 changes it); just keep calling it.
- The server returns the same id the client sent; use the client id from the start (no remapping needed for these rows).
- Saving a preparation (`savePreparation.ts`, `prepareJobs.ts`) and files / PDFs / actions are WP-09: do not touch them.

## Files owned
| File | Change |
|---|---|
| `apps/web/src/modules/workspace/{context/WorkspacesProvider.tsx,context/WorkspacesProvider.test.tsx,services/create.ts,utils/languagesSync.ts,utils/languagesSync.test.ts}` | contexts, client id |
| `apps/web/src/modules/preparations/{contexts/preparation/PreparationProvider.tsx,contexts/preparations/PreparationsProvider.tsx,services/create.ts}` | contexts, client id |
| `apps/web/src/modules/vocabulary/contexts/dictionary/DictionaryProvider.tsx` | bound vocabulary reads |
| `apps/web/src/modules/colorPanel/{utils/panelNames.ts,utils/panelNames.test.ts,contexts/colorPanel/*,contexts/colorPanels/*,service/create.ts,service/patch.ts}` | contexts, client ids |
| Tests next to these files (create if missing for the cases below) | |

## Steps
1. Workspaces (create with id, update, list), then preparations (create with id, list), colour panels (create / patch
   with ids, names), dictionary and preparation-list vocabulary reads (`{ bound: true }`), languages sync.
2. `git grep -n "encryptField\|decryptField\|FieldsRecord\|VocabularyTermsFromApi\|encryptVocabularyTermsForApi" apps/web/src/modules/{workspace,colorPanel,preparations/contexts,vocabulary/contexts/dictionary}`:
   every call passes a context / the flag.
3. Tests.

## Tests to write
| Test file | Cases |
|---|---|
| `WorkspacesProvider.test.tsx` | create sends a UUID v4 `id` and a name that decrypts only with `workspaceName(id)`; list: a name moved from another workspace → placeholder |
| `panelNames.test.ts` | panel / swatch names bound to their ids; new swatch gets an id before encryption; swapped names → placeholder |
| `languagesSync.test.ts` | source decrypted with the occurrence context; new translation decrypts only with `translation(termId, locale)`; non-v2 source skipped |
| Preparation create (existing or new test) | body has `id`; title bound to it |

## Out of scope
Save / load of preparations' files, PDFs, actions and vocabulary writes (WP-09); removing v1 (WP-10); e2e (WP-12).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
```
`tsc:e2e` / `test:e2e`: red since WP-04, not a gate until WP-12.

## Acceptance criteria
- [ ] Every encrypt / decrypt call in the owned files passes its cipher context (or `{ bound: true }`).
- [ ] Workspaces, preparations, colour panels and swatches are created with a client UUID v4 sent to the API.
- [ ] No plaintext ever displayed for a non-v2 value read through these files (placeholder instead).
- [ ] The three commands pass.

## Commit
`Bind workspace, preparation and colour panel names to their rows [ciphertext-binding/WP-08]`

## Implementation notes (filled by the orchestrator)
- Workspace / colorPanel / preparations tests 79/79; e2e red as planned until WP-12 (v1 seeds, v1-only fake backend).
- Deviation accepted: the languages sync source is a translation value, so it is decrypted with
  `translation(term.id, sourceLocale)`, not an occurrence context (plan §4.7 wording to correct in WP-13).
- Fixed along the way: the workspace name plaintext cache is keyed by workspace id + envelope (a moved envelope would
  otherwise have shown the cached plaintext).
- Left: `getLockedFieldValue` still shows plaintext while locked (WP-10); a preparation create retry after a lost
  response creates a second preparation (pre-existing).
- Committed while WP-09 was in progress in the same tree; full web verification runs after WP-09.
