# Architecture

## 1. System overview

```mermaid
flowchart LR
    subgraph Browser["Browser — apps/web (React SPA, Netlify)"]
        UI[Views & modules]
        KEY[(data key<br/>in memory only)]
        LS[(localStorage<br/>user id, salts, KDF params, prefs)]
        AT[(access token<br/>in memory only)]
    end
    subgraph API["apps/server (NestJS, alwaysdata)"]
        CTRL[Controllers + JwtAuthGuard]
        SVC[Services]
    end
    PG[(PostgreSQL<br/>Prisma)]
    RD[(Redis<br/>chunk reassembly)]
    S3[(Scaleway S3<br/>encrypted PDFs)]
    DL[DeepL API]

    UI -- "REST JSON + Bearer access JWT<br/>(credentials: include; httpOnly refresh cookie on /auth/*)" --> CTRL
    CTRL --> SVC
    SVC --> PG
    SVC --> RD
    SVC -- "presign PUT/GET" --> S3
    SVC --> DL
    UI -- "PUT/GET via presigned URL<br/>(encrypted bytes)" --> S3
```

- The browser encrypts/decrypts everything sensitive; the API stores opaque blobs (see [security-and-encryption.md](security-and-encryption.md)).
  Since A11 this includes workspace names, preparation titles, file names / paths and vocabulary translations
  (string envelopes `enc:v1:…`); legacy plaintext values are migrated in the background after unlock (section 8).
- PDF bytes never transit through the API: the client gets a presigned URL and talks to S3 directly.
- Shared TypeScript types live in `packages/types` (`@repo/types`), built to `dist/` and consumed by both apps.

## 2. Domain model

```
User ─┬─ Workspace (name, languages[], nativeLanguage, colorPanel?)
      │     ├─ Preparation (title)
      │     │     ├─ PdfFile (name, filePath, language, s3Key, actions = encrypted+gzipped annotations)
      │     │     └─ PreparationVocabularyTerm ─┐
      │     └─ WorkspaceVocabularyTerm ─────────┼─ VocabularyTerm (translations, colorJson)
      │                                         │     └─ VocabularyOccurrence (pdfFile, pageIndex, text (encrypted), language, filePath)
      └─ ColorPanel (name (encrypted)) ── ColorSwatch (name (encrypted), value)
```

- **Folders are not stored as entities.** A preparation's folder tree is rebuilt on the client from each
  `PdfFile.filePath` (e.g. `/Root/Sub`). See `apps/web/src/modules/folders/utils/build.ts`.
- **Annotations ("actions")** of a file are a `Record<pageIndex, FileAction>` (types in `packages/types/src/files/actions`):
  `elements` (drawings: path / rect / text), `references` (text spans linked to notes or vocabulary),
  `generatedResources` (notes). Stored as one encrypted blob per file in `PdfFile.actions`.
- **Colors** used by actions are either inline RGB or a reference to a color of the workspace's color panel
  (`ActionColor` = `INLINE | PANEL`).
- **Vocabulary terms** are attached both to a preparation and to the workspace (the workspace list feeds the Dictionary view).

Detailed schema: [database.architecture.md](database.architecture.md).

## 3. Authentication & session

See also the flowchart [onboarding.process.md](onboarding.process.md).

Web routes: the unauthenticated page is `/:locale/auth?mode=signin|signup|recover` (`views/auth/Auth.tsx`: a modal that
cannot be closed, on an empty page; missing or unknown `mode` → `signin`). The old `/:locale/signin|signup|recover` and
`/signin`, `/signup` redirect to it (`AuthRedirect` in `Router.tsx`), keeping the `from` state set by `ProtectedRoute`,
so signing in returns to the requested page. Key derivations and what the server learns:
[security-and-encryption.md](security-and-encryption.md#1-key-hierarchy). Orchestration: `AuthProvider`, key material:
`modules/auth/utils/accountKeys.ts`.

1. **Sign up** (always a v2 account): the browser checks the password policy (`checkPasswordPolicy`: 12–128
   characters, not the email), generates a random data key, a `kdfSalt` and a recovery key, derives and wraps
   (Argon2id + HKDF), then `POST /auth/signup {email, authKey, kdfSalt, kdfParams, wrappedDek, recoveryAuth,
   wrappedDekRecovery}` → `{ access_token (15 min), user }` + `Set-Cookie: refresh_token=… (7 d); HttpOnly; Secure;
   SameSite=Lax; Path=/auth`. The access token stays in memory (`setAccessToken`); `userId`, `cryptoSalt` and the
   non-secret `kdfInfo` go to `localStorage` (`storeSessionUser`). `RecoveryKeyModal` then shows the recovery key once.
2. **Sign in**:
   ```mermaid
   sequenceDiagram
       participant W as Web
       participant A as API
       W->>A: POST /auth/prelogin {email}
       A-->>W: {kdfVersion: 2, kdfSalt, kdfParams} (also, faked, for an unknown email) or {kdfVersion: 1}
       alt v2
           W->>W: Argon2id + HKDF → authKey, KEK
           W->>A: POST /auth/signin {email, authKey}
           A-->>W: session, user.wrappedDek
           W->>W: unwrap DEK with the KEK → userKey
       else v1 (legacy)
           W->>A: POST /auth/signin {email, password}
           A-->>W: session
           W->>W: PBKDF2 → legacy key; new kdfSalt + recovery key, wrap it
           W->>A: POST /auth/upgrade {password, authKey, kdfSalt, kdfParams, wrappedDek, recoveryAuth, wrappedDekRecovery}
           A-->>W: {kdfVersion: 2}
           Note over W: RecoveryKeyModal; a failed upgrade keeps the legacy key and is retried next time
       end
   ```
   Every failure is 403 `wrong_credentials` after 2 s.
3. **App start**: `AuthProvider` deletes legacy `localStorage` tokens, then calls `POST /auth/refresh` (the browser sends the
   cookie): success → new access token in memory, rotated cookie, `kdfInfo` refreshed, authenticated (locked); failure →
   signed out locally (no server call, so a refresh lost to another tab's rotation never revokes that tab's session).
   Refresh never returns `wrappedDek`.
4. **Locked session**: after a reload the user is authenticated but the key is gone → `isLocked = true` and
   `UnlockLayout` (persistent modal) asks for the password. v2: `authKey` and KEK are derived with the cached `kdfInfo`,
   `POST /auth/unlock {authKey}` → `{wrappedDek}` → unwrapped. v1: `POST /auth/unlock {password}`, then the legacy key is
   derived and the upgrade of step 2 is tried. A wrong password (400 `wrong_credentials`) or a missing `kdfInfo` signs
   the user out.
5. **Settings** (`views/settings`, v2 only, a legacy account gets `account_not_upgraded`): change password
   (`ChangePasswordForm`) and generate a new recovery key (`RecoveryKeySection`, which shows its creation date). Both
   first open the data key with the current password through `POST /auth/unlock`, then send `POST /auth/password` /
   `PUT /auth/recovery-key`. A wrong current password shows an error and keeps the session.
6. **Forgotten password** (`?mode=recover`, `views/recovery/Recovery.tsx`): email + recovery key + new password →
   `POST /auth/recovery/start` → `wrappedDekRecovery` → `POST /auth/recovery/complete` with the new password's keys and a
   new recovery key → signed in and unlocked, `RecoveryKeyModal` shows the new key. A malformed key is refused before
   any request; every server failure is 403 `recovery_failed`.
7. **Every API call** goes through `call()` (`apps/web/src/utils/services/call.ts`): adds the in-memory bearer token,
   the CSRF header `X-Requested-With: leonor`, `credentials: "include"`, a 120 s timeout, and on 401/403 refreshes the
   token once and retries (not for the unauthenticated auth calls: prelogin, signin, signup, refresh, logout,
   recovery). `refreshAccessToken` shares one in-flight refresh per tab and serialises tabs with `navigator.locks` (the server rotates the refresh token).
8. **Sign out**: local state cleared, then `POST /auth/logout` revokes the stored refresh hash and expires the cookie.
9. **Workspace gate**: `WorkspaceWrapper` redirects to `/:locale/workspace` (creator) while the user has no workspace.
   `WorkspacesProvider` derives readiness (`isReady` = workspaces fetched) and the current workspace (remembered id if it
   still exists, else the first workspace) in the same render, so the gate never sees "ready" without the default
   workspace (B24).

## 4. Saving a preparation

Entry point: `PreparationProvider` (`apps/web/src/modules/preparations/contexts/preparation/PreparationProvider.tsx`).

### 4.1 New preparation (`createPreparation`)
```mermaid
sequenceDiagram
    participant W as Web
    participant A as API
    participant S as S3
    participant R as Redis
    W->>A: POST /workspaces/:wid/preparations {title}
    A-->>W: {id}
    loop each PDF (pool of 5, S3 pool of 3)
        W->>W: encrypt PDF (AES-GCM) + encrypt actions JSON + encrypt vocab occurrence texts, translations, paths
        W->>A: POST /uploads/presign-put-pdf {fileName: "document.pdf", contentType}
        A-->>W: {url, key}
        W->>S: PUT url (encrypted bytes)
        W->>A: POST /preparations/:pid/files {name (encrypted), filePath (encrypted), language, s3Key}
        A-->>W: {id: fileId}
        W->>W: gzip(encrypted actions) → split into chunks ≤ 95 kB (base64 JSON)
        loop each chunk
            W->>A: POST /preparations/:pid/files/:fid/actions/chunk
            A->>R: store chunk, count
            A-->>W: {received,total} … last one: {completed:true}
        end
        Note over A,R: when all chunks are in: concat, verify sha256 checksum,<br/>store base64(gzip bytes) in PdfFile.actions, clear Redis keys
        W->>A: POST /workspaces/:wid/preparations/:pid/vocabulary/bulk (terms of this file)
    end
```
Code: `preparations/utils/upload.ts` → `prepareJobs.ts` → `pdf/utils/upload.ts` → `utils/services/prepareCompressedChunks.ts`;
server side `FilesService.receiveChunk`.

Every file is attempted even if another fails; an actions upload is retried once with a fresh `uploadId`.
On success the snapshot stored in `PreparationsProvider` uses the server file ids (`applyUploadedFileIds`) and the
vocabulary re-fetched from the server (real term ids), so later patches address the right rows.

New files get a random temporary id (`crypto.randomUUID()`, B19) until the server assigns theirs, so two files with the
same name are never confused. Each new term carries a random `clientId` sent with `vocabulary/bulk` (B22): a retried
bulk updates the term created by a previous attempt instead of creating a duplicate.

### 4.2 Existing preparation (`patchPreparation`)
`diffPreparations` compares the saved snapshot with the current state; `persistPreparationPatch`
(`preparations/utils/savePreparation.ts`) sends it in this order, without stopping at the first failure:
1. `title` → `PATCH /workspaces/:wid/preparations/:pid`
2. `files.newFiles` → same flow as a new file (S3 + create + chunks); their server ids are recorded
3. `files.filesToPatch` → the **whole** actions of each changed file re-uploaded in encrypted chunks (the server replaces
   them, so removals are persisted too) + `PATCH /preparations/:pid/files` for name/path/language only — actions are
   never sent to `PATCH /files` (it would store them in clear)
4. `files.removedFileIds` (saved files absent from the current tree, B18) → `DELETE /workspaces/:wid/preparations/:pid/files/:fileId`
   (404 = already deleted). The server deletes the row (occurrences cascade), detaches the terms that no longer have an
   occurrence in the preparation, then deletes the S3 object best effort. Terms of removed files are dropped from the
   vocabulary diff.
5. `vocToRemove` → `DELETE .../vocabulary/:termId` for each removed term (404 = already detached, treated as done)
6. `voc` (added/changed terms, occurrences pointing to the new files' server ids) → `POST .../vocabulary/bulk` — only if
   every previous step succeeded; creating a term is made idempotent by its `clientId` (B22)

**Edits during a save (B20)**: the snapshot written on success is built from what was **sent**, not from the live
state. The live state is then rebased (`remapFolderIds`, `remapActionIds`, `createLiveTermRebaser` in
`savePreparation.ts`): temporary file ids become server ids, a term unchanged since it was sent is replaced by the saved
term (real id), a term edited meanwhile keeps the edit with the server id. Changes made during the save therefore remain
"unsaved" and are sent by the next save. Limitation: the first save of a **new** preparation navigates to the created
preparation and reloads it, so edits made during that first save are not rebased.

Any change in a file's actions (added, removed or edited element / note / page) marks the file as changed:
`haveFileActionsChanged` in `apps/web/src/modules/folders/utils/diffFolders.ts`.

### 4.3 Failures (not atomic)
There is no transaction across S3 and API calls, so a save can stop half-way. The client keeps things consistent and
resumable:
- the saved snapshot is only replaced when **everything** succeeded; otherwise `saveError` is set (message under the
  editor tools) and the local changes are kept, so saving again resends the same changes;
- the preparation created by a failed `createPreparation`, and every PdfFile row created by a failed attempt, are kept
  in memory (`PreparationProvider` refs) and reused on retry — no duplicate preparation / file / terms;
- a PdfFile whose actions never arrived has empty actions: loading treats it as a file without annotations.
- a retried `vocabulary/bulk` whose previous response was lost does not duplicate terms (`clientId`, B22);
- **abandoned saves (B22)**: while a save runs, `PreparationProvider` records it in `localStorage`
  (`LOCAL_STORAGE.pendingSaves`, `preparations/utils/pendingSaves.ts`: preparation id, whether it was created by this save,
  ids of the files created, `updatedAt` refreshed periodically). The record is cleared on success. If the user gives
  up (closes the editor / opens another preparation), the partial preparation (`DELETE /workspaces/:wid/preparations/:pid`)
  or the files created by the failed patch (`DELETE .../files/:fileId`) are deleted, together with their S3 objects.
  Records left behind (tab closed, crash) are cleaned up on the next load of the preparations list once older than
  10 minutes (`cleanupAbandonedSaves`).
- **files created by a patch (B25)** are recorded as soon as the server returns their id (`onFileCreated` of
  `persistPreparationPatch`, before their actions upload), not only after a failure: closing the tab mid-save still
  leaves a record to clean up;
- **orphan S3 object (B25)**: when the PdfFile row cannot be created after the PDF was uploaded, `uploadFile` deletes the
  object (`DELETE /uploads/object?key=`, own prefix only, refused with 409 if a row points to it after all, e.g. a lost
  response); best effort, a failure is only logged;
- **edits made during the first save of a new preparation (B25)**: the navigation that opens the saved preparation
  remounts the editor. The live state at the end of the save (folders, actions, vocabulary, title) is rebased like
  after a patch (`rebaseNewPreparationLiveState`: server file ids, saved terms) and handed to `addPreparation`; the
  editor starts from it instead of the snapshot (`selectedPreparationLiveState`), so the next save sends those edits.
  It is dropped as soon as another preparation (or none) is selected, or the snapshot is replaced by a patch.

What remains, accepted and not a bug:
- abandoned-save cleanup is **per browser** (the record lives in `localStorage`: another device does not know about
  it) and best effort (a failed deletion is retried at the next load);
- a crash or a closed tab **between** the S3 upload and the creation of the PdfFile row (or while the creation
  request is in flight) leaves an orphan S3 object: nothing client-side knows its key anymore; same for the very short
  window between a file row being created server-side and its id reaching the client;
- edits made during the first save are carried over in memory only: closing the tab before saving again loses them
  (like any unsaved edit).

## 5. Loading a preparation

`PreparationsProvider` lists overviews (`GET /workspaces/:wid/preparations`). When a preparation is opened:
1. `GET /preparations/:pid/files` → file metadata; name and path decrypted (legacy plaintext accepted) and files
   re-sorted by path (`decryptFilesMetadata`).
2. For each file (pool of 4): `GET /preparations/:pid/files/:fid/actions` → base64 → gunzip → `decryptActions`.
3. Rebuild the folder tree from `filePath` (`buildFoldersStructure`). Each file keeps its `s3Key` but **no content**:
   PDFs are not downloaded here (A15).
4. A PDF is downloaded only when it is needed (opened, exported, or saved again): `loadFileContent` from
   `useFoldersManager` → presigned GET → encrypted bytes from S3 → `decryptPdfFile` (`folders/utils/fileContent.ts`).
   The 3 most recently opened contents stay in memory (`createFileContentCache`); a file added in this session keeps
   its content in `PdfMetadata.file` and is never downloaded. A file that can't be downloaded or decrypted shows
   `files.editor.errors.display` without blocking the rest of the preparation.
5. `GET .../vocabulary` → `decryptVocabularyTermsFromApi` (decrypts `occurrence.text`, translations and occurrence
   paths) → grouped by color.

The Dictionary view uses `GET /workspaces/:wid/vocabulary` (`DictionaryProvider`).

**Tolerant decryption (A11)**: one unreadable value (corrupted envelope, encrypted with another key) no longer breaks
the whole list. Titles, file names / paths and vocabulary fields are decrypted item by item
(`decryptFieldOrPlaceholder`, `decryptVocabularyTermsFromApiSafely`, `decryptFilesMetadata` with a placeholder); a
failing value is replaced by the translated placeholder `commons.unreadableItem` ("Unreadable item") and the error is
logged in the console. Do not edit and save an item showing the placeholder: the placeholder would be encrypted in its place.

## 6. PDF editing

- Rendering: `react-pdf` 11 with `suspense={false}` (pdf.js 6). `pdfjs-dist` is pinned to the exact version react-pdf
  uses: the worker is bundled from it (`src/workers/pdfConfig.ts`), and its assets are copied in `public/` (`cmaps/`,
  `standard_fonts/`, `wasm/` for JPEG 2000 / JBIG2 images, `iccs/`). `src/workers/pdfConfig.test.ts` fails when they
  drift: after upgrading react-pdf, pin `pdfjs-dist` to its new version and copy those folders again.
- Page size (B30): annotations are stored in screen pixels, so a page must always be rendered at the same width. Pages
  up to `MAX_UNSCALED_PAGE_WIDTH` (650 pt: A4, US Letter, Legal) keep their own size; wider pages are scaled to
  `PDF_PAGE_WIDTH` (`getPageRenderWidth`, also used by the export to convert pixels back to pdf points). The page size
  is read from pdf.js before the page is rendered. A load or render error shows `files.editor.errors.display` instead
  of the loader.
- Export with annotations: `pdf-lib` (`pdf/utils/download.ts`). pdf-lib parses the whole file on the main thread, so it
  only runs on export (never when a file is displayed), once per export: converters receive the page size instead of
  loading the file again. Downloading the open file exports a copy: the file kept by the app is never replaced, so
  annotations are only printed in the downloaded PDF.
- Tools (`TOOLS_ON_SELECTION`: highlight, underline, note, vocabulary; `OTHER_TOOLS`: brush) are handled by `PdfToolsProvider`;
  its DOM-bound parts are hooks in `pdf/hooks` (A6): `useTextSelection` (`selectionchange` → range inside the page),
  `useCustomCursor` (cursor following the mouse while a tool is active) and `useVocabularyLanguageConfirmation`
  (file language modal / language confirmation before a term is created).
- Drawing pipeline (see [pdfDraw.process.md](pdfDraw.process.md)): the user draws on a temporary canvas → on release the
  action is pushed to `PdfHistoryProvider` (undo/redo stack with `historyIndex`) → history + saved actions are converted
  into canvas elements and drawn on the final canvas (`PdfCanvasProvider`). Converters live in
  `pdf/utils/elements/{canvasElements,pdfElements,interractiveReferences}`.
- Creating a vocabulary term from a selection opens a language confirmation; `VocabularyProvider.handleTranslations`
  then calls `POST /translate` (DeepL) to pre-fill translations into the other workspace languages.
- Exports: a folder → ZIP of annotated PDFs (`folders/utils/download`, jszip + file-saver + pdf-lib);
  vocabulary → Excel (`vocabulary/utils/download.ts`, exceljs).

## 7. Internationalisation

- UI languages: `en`, `fr` (`apps/web/src/i18n`). The URL locale drives the i18n language.
- Workspace "languages" (the languages the interpreter works with) are independent from the UI language;
  helpers in `apps/web/src/utils/languages`.

## 8. Encrypting legacy plaintext fields (A11 migration)

`EncryptionMigrationIndicator` (mounted in `ProtectedRoute`) runs `useEncryptedFieldsMigration`: 3 s after the key
becomes available it lists the user's data through the existing GET routes, checks the key against already
encrypted values, encrypts every plaintext name / title / path / translation (verified by decrypting it back) and
sends them in batches to `POST /encryption-migration/batch`, which writes each value with a compare-and-swap on the
plaintext that was read. Idempotent and resumable (nothing is stored client-side), safe with several tabs or devices.
Details and failure modes: [security-and-encryption.md](security-and-encryption.md#63-migration-of-existing-data).
