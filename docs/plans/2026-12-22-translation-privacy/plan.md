---
title: Translation privacy (DeepL Pro, disclosure, per-workspace opt-out)
slug: translation-privacy
status: draft            # draft | approved | in-progress | monitoring | archived | abandoned
created: 2026-12-22
approved:
implemented:
archived:
branch: feat/translation-privacy
owner_approvals_needed: [schema, hosting]
---

# Translation privacy (DeepL Pro, disclosure, per-workspace opt-out)

## 1. Context and problem
Everything a user stores is end-to-end encrypted, except the text sent for automatic translation: when a vocabulary
term is created (`VocabularyProvider.handleTranslations`) or a language is added to a workspace
(`fillTranslationsForAddedLanguages`), the decrypted source text is sent to `POST /translate`, which forwards it to
DeepL (or Google Cloud Translation for languages DeepL lacks). This is the only real path by which document content
leaves the encryption boundary, and:
- the deployed configuration points to the **DeepL API Free** (`DEEPL_BASE_URL=https://api-free.deepl.com` in
  `apps/server/.env.example`). DeepL's terms allow texts sent to the Free API to be kept and used to improve
  its models; the Pro API deletes texts after translation and never uses them for training;
- the user is never told that the text leaves to a third party, and cannot turn it off. Interpreters working on
  confidential meetings (closed sessions, embargoed documents) may not be allowed to send any of it outside.

Raised in the security review of 2026-12-22 (point 4 of the review).

## 2. Goals and non-goals
- Goals:
  - G1: production and staging use the DeepL **Pro** API (owner: subscription + env vars), documented as a requirement.
  - G2: each workspace has an "automatic translation" setting (on by default, so current behaviour is unchanged);
    when off, no text of that workspace is ever sent to `/translate` (neither for new terms nor when languages are added).
  - G3: the server enforces it: `/translate` requires a `workspaceId`, checks ownership and refuses (403) when
    the workspace has automatic translation off.
  - G4: the user is told, where the setting is, that the selected text is sent to DeepL (Google for some languages)
    and not stored by the app.
- Non-goals:
  - Client-side / on-device translation (no comparable quality without a big model download; possible later).
  - Removing the Google fallback (it stays; its Cloud Translation API terms do not use content for training).
    It is mentioned in the disclosure.
  - Per-preparation setting (the workspace is the unit users configure languages on; finer later if asked).

## 3. Current state (investigation)
- Web, new term: `apps/web/src/modules/vocabulary/contexts/voc/VocabularyProvider.tsx` `handleTranslations`
  → `TRANSLATION.translate({origin, targets, text})` (`apps/web/src/modules/translate/services/translate.ts`) →
  `call()` → `POST /translate`.
- Web, languages added: `apps/web/src/modules/workspace/utils/languagesSync.ts` `fillTranslationsForAddedLanguages`
  (called by `WorkspacesProvider.updateWorkspace`) decrypts each term, calls `translate`, encrypts, then
  `PATCH /workspaces/:wid/vocabulary/translations`.
- Server: `apps/server/src/modules/translate/translate.controller.ts` (JWT) → `translate.service.ts` →
  `deepL/services/handleTranslation.ts` (`DEEPL_BASE_URL`, `DEEPL_API_KEY`), Google fallback in
  `google/translateWithGoogle.ts`. DTO `TranslateDto {text, origin, targets}`. Nothing is stored or logged (the
  DeepL error body may end up in a 500 message, it does not contain the text).
- Workspace: Prisma `Workspace` (no settings column), DTOs `workspace-create.dto.ts` / `workspace-update.dto.ts`,
  web type `apps/web/src/modules/workspace/types.ts`, form `components/form/WorkspaceForm.tsx`,
  creator `hooks/useWorkspaceCreator.tsx`.
- e2e fake: `apps/web/e2e/fixtures/fakeBackend.ts` answers `POST /translate`.

## 4. Proposed design
- **Database**: `Workspace.autoTranslate Boolean @default(true)` (applied by hand by the owner; existing rows get
  `true`, i.e. today's behaviour). Not encrypted: the server must read it to enforce G3, and it carries no content.
- **API**:
  - `POST/PATCH /workspaces`: optional `autoTranslate: boolean` (`@IsOptional() @IsBoolean()`); returned with the workspace.
  - `POST /translate`: body gains `workspaceId` (`@IsString() @IsNotEmpty()`). The service loads the workspace
    `where {id, userId}` (404 if not owned), 403 `auto_translate_disabled` if the flag is off. Origin and targets
    stay as sent (no change to the language logic).
- **Web**:
  - `translate()` service takes `workspaceId`; both call sites pass `currentWorkspace.id` / the updated workspace id.
  - `handleTranslations` and `fillTranslationsForAddedLanguages` skip the call entirely when
    `workspace.autoTranslate === false` (terms are created with empty translations, as when DeepL fails today).
    The 403 is a safety net only.
  - `WorkspaceForm` (create and edit): a `Checkbox` "Automatic translation" + a short explanation text
    ("The selected text is sent to DeepL (Google for some languages) to be translated. It is not stored by
    InterPrep and is never used to train models.").
  - Turning the setting on for a workspace that has untranslated terms does **not** translate them retroactively (keeps
    the change small; the user fills them by hand or a later feature does it).
- **i18n**: `workspace.form.autoTranslate`, `workspace.form.autoTranslateHint` (en + fr).
- **Hosting**: owner subscribes to DeepL API Pro, sets `DEEPL_BASE_URL=https://api.deepl.com` and the Pro key on
  alwaysdata (prod + staging). `.env.example` keeps the Free URL for local development, with a comment.
- **Docs**: `api.md` (workspaces, translate), `database.architecture.md`, `security-and-encryption.md` (table "Text
  sent for automatic translation": opt-out + Pro), `development.md` / `deployment.md` (DeepL Pro requirement).

## 5. Decisions and alternatives
| # | Decision | Alternatives considered | Why this one |
|---|---|---|---|
| D1 | Setting per workspace, stored in DB | per user; per device (localStorage); per preparation | Confidentiality depends on the assignment, and a workspace is a set of assignments with the same languages; DB so it follows the user on every device and the server can enforce it |
| D2 | Default `true` | default off | Keeps today's behaviour for every existing workspace; the disclosure makes it an informed choice |
| D3 | Server enforcement with `workspaceId` | client-only gating | Cheap (one indexed lookup) and protects against a forgotten call site in future code |
| D4 | No retroactive translation when re-enabled | translate missing terms automatically | Avoids an unexpected bulk send of text right after the user changes a privacy setting |
| D5 | Keep the Google fallback | drop it | Some working languages are not covered by DeepL; Google Cloud Translation does not train on content |

## 6. Assumptions, risks and open questions
- Assumptions: DeepL Pro cost is acceptable to the owner (pay per character, ~€5/month + usage); the
  `Checkbox` component of `src/components/ui` fits the form.
- Risks: an old web build in an open tab calls `/translate` without `workspaceId` after the server deploys → 400.
  Mitigation: deploy web and server together; the failure is the same as today's DeepL failure (empty translations, no data loss).
- Open questions for the owner:
  - Q1: OK with per-workspace (D1) and default on (D2)?
  - Q2: Will you take the DeepL Pro subscription for prod and staging? (Without it G1 stays open; the rest still ships.)

## 7. Impacted files
| File | Change | Work package |
|---|---|---|
| `apps/server/prisma/schema.prisma` | add `Workspace.autoTranslate` | WP-01 |
| `apps/server/src/modules/workspace/dto/workspace-create.dto.ts` | `autoTranslate?` | WP-01 |
| `apps/server/src/modules/workspace/workspace.service.ts` | persist / return it | WP-01 |
| `apps/server/src/modules/translate/dto/translate.dto.ts` | `workspaceId` | WP-01 |
| `apps/server/src/modules/translate/translate.{controller,service,module}.ts` | user id, ownership + flag check | WP-01 |
| `apps/server/src/modules/translate/*.spec.ts`, `workspace/*.spec.ts` | tests | WP-01 |
| `apps/server/.env.example`, `docs/api.md`, `docs/database.architecture.md`, `docs/deployment.md` | docs | WP-01 |
| `apps/web/src/modules/workspace/types.ts`, `components/form/WorkspaceForm.tsx`, `hooks/useWorkspaceCreator.tsx` | setting + disclosure | WP-02 |
| `apps/web/src/modules/translate/services/translate.ts` | `workspaceId` | WP-02 |
| `apps/web/src/modules/vocabulary/contexts/voc/VocabularyProvider.tsx` | skip when off | WP-02 |
| `apps/web/src/modules/workspace/utils/languagesSync.ts` | skip when off | WP-02 |
| `apps/web/src/i18n/translations/{en,fr}.ts` | 2 keys | WP-02 |
| `apps/web/e2e/fixtures/fakeBackend.ts`, `e2e/specs/workspace.spec.ts` | fake + scenario | WP-02 |
| `docs/security-and-encryption.md` | translation row | WP-02 |

## 8. Test plan
### 8.1 Unit / integration tests
| Test file | Cases | Work package |
|---|---|---|
| `apps/server/src/modules/translate/translate.service.spec.ts` | not owned → 404; flag off → 403, DeepL never called; flag on → unchanged | WP-01 |
| `apps/server/src/modules/translate/translate.controller.spec.ts` | `workspaceId` required (400) | WP-01 |
| `apps/server/src/modules/workspace/workspace.service.spec.ts` | create/update persist `autoTranslate`, default true | WP-01 |
| `apps/web/src/modules/workspace/utils/languagesSync.test.ts` | flag off → `translate` never called | WP-02 |
| `apps/web/src/modules/workspace/components/form/WorkspaceForm.test.tsx` (create if missing) | checkbox and hint rendered, value submitted | WP-02 |

### 8.2 End-to-end tests (Playwright, `apps/web/e2e/specs/`)
`workspace.spec.ts`: a workspace with automatic translation off → creating a term in a preparation sends no
`/translate` request (`backend.requests`), the term has empty translations. Existing scenarios keep passing (default on).

### 8.3 Verification commands
```bash
pnpm --filter web run tsc && pnpm --filter web run lint && pnpm --filter web run test && pnpm --filter web run test:e2e
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../.. && pnpm --filter app-server run lint && pnpm --filter app-server run test
```

## 9. Real-conditions tests (staging)
1. Setup: schema column added on staging, DeepL Pro key configured, an existing account with a workspace.
2. Existing workspace: setting shown as on; creating a term still fills translations (Pro endpoint answers).
3. Turn it off, create a term: no translation, no `/translate` request in the network tab.
4. Add a language to that workspace: no `/translate` request, existing terms keep their translations.
5. Regression: manual checklist item "create vocabulary term" and "add a language to a workspace".

## 10. Deployment and follow-up
- Prerequisites: column applied by the owner on staging then prod **before** the server deploy; DeepL Pro env vars.
- Follow-up:
  | When | What to check | How | Expected |
  |---|---|---|---|
  | D+1 | `/translate` errors | alwaysdata logs | no 400 / 403 spike |
  | D+7 | DeepL Pro usage | DeepL account dashboard | usage on the Pro account, none on Free |
- Archiving criteria: both environments on Pro, no translate errors for a week.

## 11. Rollback
Code revert is enough. The column can stay (ignored by old code). No encrypted data format changes.

## 12. Work packages
| WP | Title | Depends on | Parallel group | Status |
|---|---|---|---|---|
| WP-01 | Server: `autoTranslate` column, enforcement in `/translate`, docs | — (schema applied by owner) | A | todo |
| WP-02 | Web: setting + disclosure, gated call sites, e2e | WP-01 | B | todo |

Implemented **last**, after the key-management plan (owner's request, 2026-12-22).

## 13. Decision log
- 2026-12-22 — draft.
- 2026-12-22 — owner: implement after the key-management plan.

- 2026-12-28 — owner: Q1 approved (per-workspace setting D1, on by default D2). Q2 (DeepL Pro for staging and production) still open; meanwhile `/translate` returns 500 on both environments (the Free key has no API access).

## 14. Outcome (filled when archiving)
