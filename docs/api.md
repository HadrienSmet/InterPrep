# REST API reference (`apps/server`)

Base URL: `VITE_API_URL` on the client (local: `http://localhost:3000`; production: the API subdomain of the web app,
e.g. `https://api.example.com`). No global prefix, no versioning.
All bodies are JSON (max **100 kB**, Express default). Auth = `Authorization: Bearer <access_token>`.
CORS: only `CLIENT_URL`, with credentials. The web client sends every request with `credentials: "include"` and
`X-Requested-With: leonor`.

**Refresh token cookie**: signup / signin / refresh / password / recovery/complete answer with
`Set-Cookie: refresh_token=<jwt>; Max-Age=604800; Path=/auth; HttpOnly; Secure; SameSite=Lax` (`Secure` dropped when
`COOKIE_SECURE=false`, `Domain` added when `COOKIE_DOMAIN` is set). The refresh token is **never** in a response body.

Legend — **Guard**: 🔒 `JwtAuthGuard` (access token), 🔄 `RefreshTokenGuard` (refresh token from the `refresh_token`
cookie only; the `Authorization` header is ignored), 🛡️ `CsrfGuard` (header `X-Requested-With: leonor` required, else
403 `csrf_header_missing`), ⚠️ none. **Validated**: ✅ the body is a DTO checked by the global `ValidationPipe`; — no body.

**Validation** (global, `src/common/pipes/validation.ts`, applied in `main.ts`): `whitelist` + `forbidNonWhitelisted` +
`transform`. A body with an unknown field, a missing required field or a wrong type answers **400**
`{statusCode:400, message:[…class-validator messages], error:"Bad Request"}` (note: `message` is an array here).
Fields marked "accepted, ignored" below exist only because the web client echoes them back.

## Auth — `auth.controller.ts`

| Method | Path | Guard | Validated | Body → Response |
|---|---|---|---|---|
| POST | `/auth/prelogin` | 🛡️ | ✅ | `{email}` (non-empty string) → account `{kdfVersion:2, kdfSalt, kdfParams}`; **unknown email** (or a row with `kdfVersion ≠ 2`, which cannot exist since the legacy scheme was removed) → a fake v2 answer (default `kdfParams`, `kdfSalt` = first 16 bytes of `HMAC-SHA256(HMAC-SHA256(JWT_SECRET, "leonor/prelogin"), email)`, stable per email) so that prelogin is not an enumeration oracle. 201, no cookie |
| POST | `/auth/signup` | 🛡️ | ✅ | `{email, authKey, kdfSalt, kdfParams, wrappedDek, recoveryAuth, wrappedDekRecovery}` (formats below; no password: new accounts are always v2, the password policy is enforced by the web client) → `{access_token, user}` (session `user` below, with `wrappedDek`) + refresh cookie; 403 `already_exists`; 400 if the email is invalid or a field does not match its format. Stores `argon2id(authKey)`, `argon2id(recoveryAuth)`, the wrapped keys, `kdfVersion = 2` |
| POST | `/auth/signin` | 🛡️ | ✅ | `{email, authKey}` (`email`: non-empty string, format not checked here; `authKey`: format below; a `password` field is an unknown field → 400) → same as signup (`wrappedDek` included). **403 `wrong_credentials` after a 2 s delay** for every failure: unknown email, wrong `authKey`, a row with `kdfVersion ≠ 2` |
| POST | `/auth/refresh` | 🛡️ 🔄 | — | (refresh token = cookie; body ignored) → same as signup but **never with `wrappedDek`**, cookie rotated; 401 if the cookie is missing, expired or badly signed; 403 `access_denied` (no stored hash: signed out) / `invalid_token` (stale token: already rotated or replaced by a newer signin). A failed refresh does not clear the cookie |
| POST | `/auth/logout` | 🛡️ | — | (cookie optional; body ignored) → **204**, cookie expired. Clears `User.hashedRefreshToken` only when the cookie is the current refresh token (a stale cookie can't end a newer session). Idempotent |
| POST | `/auth/unlock` | 🔒 | ✅ | `{authKey, userId?}` → `{wrappedDek}` (user id taken from the JWT; `userId` accepted, ignored; a `password` field → 400). Wrong `authKey` (or a row with `kdfVersion ≠ 2`) → **400** `wrong_credentials` after 2 s (not 401/403, so `call()` doesn't refresh-and-retry) |
| GET | `/auth/verify` | 🔒 | — | → `{userId, email}`; 403 `user_not_found` |
| POST | `/auth/password` | 🔒 | ✅ | `{currentAuthKey, authKey, kdfSalt, kdfParams, wrappedDek}` (v2 password change: same data key re-wrapped by the new password's KEK) → 201 `{access_token, user}` (session `user`, without `wrappedDek`) + **refresh cookie rotated** (the previous refresh token stops working; access tokens already issued stay valid until they expire, 15 min). Writes `authKeyHash`, `kdfSalt`, `kdfParams`, `wrappedDek`; recovery columns unchanged. Wrong `currentAuthKey` (or a row with `kdfVersion ≠ 2`) → **400** `wrong_credentials` after 2 s; 403 `user_not_found` |
| PUT | `/auth/recovery-key` | 🔒 | ✅ | `{authKey, recoveryAuth, wrappedDekRecovery}` → 200 `{recoveryKeyCreatedAt}` (ISO date). Replaces the recovery key (`recoveryAuthHash`, `wrappedDekRecovery`, `recoveryKeyCreatedAt = now`); the previous one stops working. No cookie. Wrong `authKey` (or a row with `kdfVersion ≠ 2`) → **400** `wrong_credentials` after 2 s; 403 `user_not_found` |
| POST | `/auth/recovery/start` | 🛡️ | ✅ | `{email, recoveryAuth}` (`email`: non-empty string, format not checked) → 201 `{wrappedDekRecovery}`, no cookie. **403 `recovery_failed` after a 2 s delay** for every failure: unknown email, a row with `kdfVersion ≠ 2`, wrong `recoveryAuth` |
| POST | `/auth/recovery/complete` | 🛡️ | ✅ | `{email, recoveryAuth, authKey, kdfSalt, kdfParams, wrappedDek, newRecoveryAuth, newWrappedDekRecovery}` → 201 `{access_token, user}` (session `user` with the new `wrappedDek`) + **refresh cookie rotated** (previous refresh token revoked). Re-checks `recoveryAuth`, then compare-and-swap `where {id, kdfVersion:2, recoveryAuthHash: <hash verified>}` writing the new password material and the new recovery key (`recoveryKeyCreatedAt = now`). **403 `recovery_failed` after 2 s** for every failure, the same as recovery/start (including a concurrent recovery or recovery key replacement that won the compare-and-swap, and a `newRecoveryAuth` equal to `recoveryAuth`: the used recovery key must be replaced, not re-registered). Every failure of signin, recovery/start and recovery/complete runs one argon2 verification (against a dummy hash when the account is unknown or has no matching hash), so timing does not reveal whether an account exists |

**Session `user`** (signup, signin, refresh, password, recovery/complete): `{id, email, kdfVersion, kdfSalt, kdfParams,
recoveryKeyCreatedAt}` (ISO date; only `{id, email, kdfVersion}` for a row with `kdfVersion ≠ 2`) and `wrappedDek` (signup / signin / recovery/complete only, never on
refresh nor password: the wrapped key is only given to whoever proves the `authKey` or the recovery key, and the
password change client already holds it).

**v2 wire formats** (plan `key-management` §4.7, checked by regex / bounds in `auth/dto/key-formats.ts`):

| Field | Format |
|---|---|
| `authKey`, `recoveryAuth`, `currentAuthKey`, `newRecoveryAuth` | standard base64 of 32 bytes (44 chars) `^[A-Za-z0-9+/]{43}=$` |
| `kdfSalt` | standard base64 of 16 bytes (24 chars) `^[A-Za-z0-9+/]{22}==$` |
| `kdfParams` | `{algo:"argon2id", memoryKiB ∈ [19456, 1048576], iterations ∈ [2, 10], parallelism ∈ [1, 4]}` (integers, no other field) |
| `wrappedDek`, `wrappedDekRecovery`, `newWrappedDekRecovery` | `dek:v1:` + 80 base64url chars without padding `^dek:v1:[A-Za-z0-9_-]{80}$` |

## Workspaces — `workspace.controller.ts`

| Method | Path | Guard | Validated | Notes |
|---|---|---|---|---|
| POST | `/workspaces` | 🔒 | ✅ | `{id, name, languages: string[], nativeLanguage, colorPanelId?}` (`id`: client id, `name`: encrypted value, see [below](#client-generated-ids-and-encrypted-values)) → Workspace created with this id; the caller's own workspace with this id → returned unchanged (retry), anyone else's → **409** `id_conflict`; `colorPanelId` must be one of the user's panels (404 otherwise) |
| GET | `/workspaces` | 🔒 | — | workspaces of the user, each with `_count: {preparations, vocabularyTerms}` |
| GET | `/workspaces/:id` | 🔒 | — | 404 if not owned |
| PATCH | `/workspaces/:id` | 🔒 | ✅ | `{name?, languages?, nativeLanguage?, colorPanelId?}` (`name`: encrypted value) + `id?`, `userId?` (accepted, ignored: neither the id nor the owner can be changed); `colorPanelId` must be one of the user's panels (404 otherwise), `null` unsets it; 404 if not owned. In the same transaction, the translations of the languages (working + native) the workspace no longer has are removed from its terms (terms also linked to another workspace are left untouched). Translations into added languages are filled by the web app (`PATCH …/vocabulary/translations`) |
| DELETE | `/workspaces/:id` | 🔒 | — | 404 if not owned; cascades to preparations, files, links and occurrences (see [database.architecture.md](database.architecture.md#notes)); in the same transaction, deletes the vocabulary terms left without any workspace link (A12); then deletes, best effort, the S3 objects of its files (a failure is logged, never returned) |

## Preparations — `preparations.controller.ts`

| Method | Path | Guard | Validated | Notes |
|---|---|---|---|---|
| POST | `/workspaces/:workspaceId/preparations` | 🔒 | ✅ | `{id, title}` (`id`: client id; `title`: encrypted value, `""` accepted) → `{id,title,workspaceId,createdAt,updatedAt}`, created with this id; a preparation with this id in the same (owned) workspace → returned unchanged (retry), anywhere else (the caller's other workspaces included) → **409** `id_conflict` |
| GET | `/workspaces/:workspaceId/preparations` | 🔒 | — | → `[{id,title,createdAt,updatedAt,_count:{pdfFiles,vocabularyTerms}}]` (newest first) |
| PATCH | `/workspaces/:workspaceId/preparations/:preparationId` | 🔒 | ✅ | `{title}` only (`PatchPreparationDto`; encrypted value, `""` accepted; any other field → 400); `workspaceId` must be a UUID |
| DELETE | `/workspaces/:workspaceId/preparations/:preparationId` | 🔒 | — | → `{id}`. Deletes the preparation; files, occurrences and vocabulary links cascade (terms stay in the workspace dictionary); then, best effort, the S3 objects of its files that no other row references (a failure is logged, never returned). 404 if not owned / already deleted |

Preparation, file and vocabulary routes return 404 when the workspace / preparation is not owned by the user,
or when a file / term id does not belong to it.

## Files (PDF metadata & annotations) — `files.controller.ts`

| Method | Path | Guard | Validated | Notes |
|---|---|---|---|---|
| POST | `/preparations/:preparationId/files` | 🔒 | ✅ | `{id, name, filePath, s3Key, language?}` (`id`: client id, the one the PDF bytes and names are bound to; `name` (non-empty) / `filePath`: encrypted values; fields picked explicitly, never spread into Prisma) → PdfFile created with this id (actions = ""); a file with this id in the same preparation → returned unchanged (retry), anywhere else → **409** `id_conflict`; 400 `Missing required fields` if `name` or `s3Key` is empty. `s3Key` is not checked against the caller's prefix ([known-issues.md](known-issues.md#security)) |
| GET | `/preparations/:preparationId/files` | 🔒 | — | → `[{id,name,filePath,language,s3Key,preparationId,createdAt,updatedAt}]` ordered by filePath |
| PATCH | `/preparations/:preparationId/files` | 🔒 | ✅ | `{files:[{id, name?, filePath?, language?}]}` (encrypted values) → updated files (annotations only go through the chunk upload) |
| PATCH | `/preparations/:preparationId/files/:fileId` | 🔒 | ✅ | `{name?, filePath?, language?}` (encrypted values) |
| POST | `/preparations/:preparationId/files/:fileId/actions/chunk` | 🔒 | ✅ | `{uploadId, index (integer, 0 ≤ index < total), total (integer ≥ 1), chunkB64, checksum (sha256 b64 of full gz bytes), encoding:"gzip"}` → `{received,total}` or `{completed:true}`; 400 `Checksum mismatch`, `Chunk index out of range`, `Chunk total does not match the upload`; **400 `invalid_actions`** when the reassembled bytes do not gunzip (output capped at 50 MiB) to one non-empty `enc:v2:` envelope (nothing stored, Redis keys deleted, nothing logged); **409** `Upload mismatch` when the `uploadId` was started for another file/preparation |
| GET | `/preparations/:preparationId/files/:fileId/actions` | 🔒 | — | → `{fileId, actions}` (base64 of the gzipped `enc:v2:` envelope; `""` for a file whose actions never arrived) |
| DELETE | `/preparations/:preparationId/files/:fileId` | 🔒 | — | → `{id}`. Deletes the file row (its occurrences cascade); in the same transaction, terms that had occurrences in this file and have none left in the preparation are detached from it (kept in the workspace dictionary); then, best effort, its S3 object if no other row references it (only keys under the user's own `pdf/<date>/<userId>/` prefix are ever deleted; a failure is logged, never returned). 404 if the file is not in this (owned) preparation or already deleted |

## Storage (S3 presigned URLs) — `storage/presign.controller.ts`

| Method | Path | Guard | Notes |
|---|---|---|---|
| POST | `/uploads/presign-put-pdf` | 🔒 | `{fileName, contentType:"application/pdf"}` (validated) → `{url, key, headers, s3Uri}` (URL valid 120 s; key `pdf/<YYYY-MM-DD>/<userId>/<uuid>.pdf`, extension always `.pdf`); 400 for any other content type |
| GET | `/uploads/presign-get?key=<s3Key>` | 🔒 | → `{url}` (120 s); 403 unless `key` is `pdf/<date>/<own userId>/<file>` |
| DELETE | `/uploads/object?key=<s3Key>` | 🔒 | Deletes an uploaded PDF whose file row could not be created (B25) → `{deleted}` (`false` if S3 failed, logged); 400 without `key`, 403 unless `key` is under the user's own prefix, 409 `still_referenced` if a PdfFile row points to it |

## Vocabulary — `vocabulary/*.controller.ts`

| Method | Path | Guard | Validated | Notes |
|---|---|---|---|---|
| GET | `/workspaces/:wid/preparations/:pid/vocabulary` | 🔒 | — | → `[{id, clientId, color, translations, occurrence, occurrences}]` (`clientId` equals `id` for every term; `occurrence` undefined for a term whose files were all deleted) |
| POST | `/workspaces/:wid/preparations/:pid/vocabulary` | 🔒 | ✅ | one term `{id?, clientId?, colorJson, translations, occurrence?}` (same term rules as the bulk route; `translations` must not be empty) → slim term (the occurrence is not stored by this route) |
| POST | `/workspaces/:wid/preparations/:pid/vocabulary/bulk` | 🔒 | ✅ | `{terms:[{id?, clientId?, colorJson, translations, occurrence?}]}` (non-empty) atomic upsert (transaction, 120 s timeout); dedupes payload. An existing term is addressed by `id` (UUID v4, must be linked to the workspace, 404 otherwise). A **new** term (no `id`) requires `clientId` (client id, 400 otherwise) and is created with **`id = clientId`**, so the browser can bind its values before the row exists; if a term with this `clientId` is already linked to the workspace it is updated instead (retry of a bulk whose response was lost, B22); a `clientId` already used as id by a term of another workspace → **409** `id_conflict` (nothing written). `translations` values, occurrence `text` and `filePath`: encrypted values; occurrence `pdfFileId`: UUID v4. Links term to preparation + workspace; upserts occurrence on `(pdfFileId, pageIndex, termId)` (updates `text`, `filePath`, `language`); 404 `PdfFile not found` if an occurrence's `pdfFileId` is not a file of this preparation |
| DELETE | `/workspaces/:wid/preparations/:pid/vocabulary/:termId` | 🔒 | — | detaches the term from the preparation (term kept); 404 if the term is not linked to it |
| GET | `/workspaces/:wid/vocabulary` | 🔒 | — | all terms of the workspace (newest first), same shape as above |
| PATCH | `/workspaces/:wid/vocabulary/translations` | 🔒 | ✅ | `{terms:[{id, translations:{locale: envelope}}]}` (1–200 terms) — fills translations of languages added to the workspace (the client decrypts, translates and encrypts them). 400 for the whole request if a locale is not a language of the workspace or a value is not an `enc:v2:` envelope (`""` refused here); a term not linked to the workspace, a locale that already has a value, or a map changed since read (compare-and-swap) is `skipped`. → **200** `{updated, skipped}` |

Occurrence shape: `{pdfFileId, pageIndex (integer ≥ 0), text (encrypted), language, filePath}`. In responses,
`occurrences` lists every occurrence of the term (oldest first) and `occurrence` is the first one (kept for backward
compatibility; each `occurrences[].text` is encrypted like `occurrence.text`). The misspelled key `occurence` is rejected (400).

## Color panels — `color-panel.controller.ts`

| Method | Path | Guard | Validated | Notes |
|---|---|---|---|---|
| POST | `/color-panels` | 🔒 | ✅ | `{id, name, colors:[{id, name, value:"rgb(…)"}], workspaceId?}` — `id` on the panel **and** on each colour (client ids, rows created with them, atomically); names are encrypted values (S7), unique within a panel (checked by the client only); with `workspaceId` (must be owned, 404 otherwise) the new panel becomes the panel of that workspace, in the same transaction. The caller's own panel with this id → returned unchanged (retry); a panel id of another user or a colour id already taken → **409** `id_conflict` |
| GET | `/color-panels` | 🔒 | — | user's panels with colors, in a stable id order (B28: names are ciphertexts, the client sorts by decrypted name) |
| GET | `/color-panels/:id` | 🔒 | — | 404 if not owned |
| PATCH | `/color-panels/:id` | 🔒 | ✅ | `{name?, colors:[{id, name, value, panelId?}], id?, userId?}` — every colour carries its `id` (UUID v4): an id of this panel → updated, an id that exists nowhere → created with it, an id of another panel → **400** (the message lists the refused ids); the same id twice in one request → **400** `duplicate_color_id` before any write; a new id taken meanwhile → **409** `id_conflict`. Names are encrypted values. `id`, `userId`, `panelId` accepted, ignored |
| DELETE | `/color-panels/:id` | 🔒 | — | deletes swatches then panel |

## Translate — `translate.controller.ts`

| Method | Path | Guard | Notes |
|---|---|---|---|
| POST | `/translate` | 🔒 | `{text, origin, targets: string[]}` (validated) → `{ [locale]: translatedText }` via DeepL (target codes: `en` → `EN-GB`, `pt` → `PT-PT`, `en-us` / `pt-br` keep their variant; source codes stay `EN` / `PT`, A13), falling back to Google Translate for pairs DeepL does not support (see `deepL/utils/converters.ts`) when `GOOGLE_TRANSLATE_API_KEY` is set; otherwise 400 for those languages |

## Health — `health.controller.ts`

| Method | Path | Guard | Validated | Notes |
|---|---|---|---|---|
| GET | `/health` | ⚠️ | — | No auth, no CSRF header → **200** `{status:"ok", version}`. `version` = the deployed commit SHA, read once at startup from `build-info.json` (`{sha, builtAt}`, written by `scripts/build-server-bundle.sh` at the bundle root) in the process working directory; `"unknown"` when the file is missing, unreadable or `sha` is not a git SHA (`^[0-9a-f]{7,40}$`), e.g. in local development. Nothing else is returned (no `builtAt`, env vars or hostname). Used by the CI bundle smoke test (`scripts/smoke-server-bundle.mjs`) and the deploy and smoke workflows to check which commit is served. No DB / Redis / S3 access by design (an unauthenticated route must not be an amplification target) |

## Client-generated ids and encrypted values

**Client ids** (`src/common/utils/client-id.ts`): every create route requires the id of the new row(s), generated by the
browser with `crypto.randomUUID()`, because the ciphertexts are bound to the row id before the row exists
([security-and-encryption.md](security-and-encryption.md#21-binding-to-the-location-aad)). Format: lowercase UUID v4
`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$` (`@IsClientId()`); a missing or malformed
id → 400. Routes: `POST /workspaces` (`id`), `POST …/preparations` (`id`), `POST …/files` (`id`), the vocabulary
routes (`clientId` of a new term, which becomes its `id`), `POST /color-panels` (`id` of the panel and of each colour)
and `PATCH /color-panels/:id` (`id` of each colour). Creates are plain inserts, never upserts across owners: on a
unique violation the existing row is returned unchanged only when it belongs to the caller **and** to the same
parent (retry of a create whose response was lost); otherwise **409 `id_conflict`**, nothing written, the same answer
whoever holds the id.

**Encrypted values** (`src/common/utils/envelope.ts`): `Workspace.name`, `Preparation.title`, `PdfFile.name` /
`filePath`, every value of `translations`, occurrence `text` / `filePath` and colour panel / swatch names must be
`""` or a well-formed `enc:v2:` envelope (`^enc:v2:[A-Za-z0-9_-]+$`, body ≥ 38 chars, body length % 4 ≠ 1) on every
write (`@IsEncryptedValue()`, `@IsEncryptedValuesRecord()` for maps); anything else — plaintext, an `enc:v1:`
envelope, an `{iv, payload}` JSON — is a 400 from the `ValidationPipe` (the message never echoes the value).
Annotations are checked at the end of the chunk upload (`invalid_actions`). The server checks the shape only: it
cannot decrypt nor check that an envelope belongs to its row. Format and binding:
[security-and-encryption.md](security-and-encryption.md#6-encrypted-string-fields).
`GET /preparations/:id/files` still orders by `filePath`, which is meaningless on ciphertexts: the client re-sorts.
`fileName` sent to `presign-put-pdf` is a constant (`document.pdf`), the server ignores it.

**Removed routes** (ciphertext-binding plan; 404 now): `POST /auth/upgrade` (legacy account upgrade) and
`POST /encryption-migration/batch` (A11 migration of plaintext fields).

## Cross-cutting behaviour
- Every request times out after 120 s (`TimeoutInterceptor` → 408).
- Errors use Nest's default format `{statusCode, message, error}`; the web helper `handleError` extracts `message`
  (a string, except for validation errors where it is an array of messages).
