# Security & end-to-end encryption

> ⚠️ Changing anything in the "Invariants" section makes every existing user's data unreadable.
> Don't do it without an explicit request and a migration plan approved by the owner.

## 1. Key derivation

- At sign-up the server generates a random 16-byte `cryptoSalt` (base64, not secret) stored in `User.cryptoSalt`
  and returned on signup / signin / refresh.
- In the browser: `deriveKey(password, salt)` (`apps/web/src/utils/crypto/userKey.ts`)
  = **PBKDF2-SHA-256, 250 000 iterations → AES-GCM 256-bit key**, non-extractable.
- The key (`userKey`, a `CryptoKey`) only lives in React state (`AuthProvider`). It is never persisted nor sent.
  After a page reload the session is "locked" until the user re-enters their password.
- The password is sent to the server only for authentication (argon2id hash in `User.passwordHash`).
  **Consequence: there is no password reset possible without losing all encrypted data** (no key escrow).

## 2. What is encrypted

| Data | Where stored | Encrypted? | Format |
|---|---|---|---|
| PDF file bytes | S3 (`pdf/<date>/<userId>/<uuid>.pdf`) | ✅ | `iv (12 bytes) ‖ AES-GCM ciphertext` (`utils/crypto/pdf.ts`) |
| File annotations (actions) | `PdfFile.actions` | ✅ | `JSON.stringify({iv:number[], payload:number[]})` → gzip → base64 (`utils/crypto/actions.ts`) |
| Vocabulary occurrence text (the selected source text) | `VocabularyOccurrence.text` | ✅ | `JSON.stringify({iv, payload})` (`utils/crypto/vocabularyTerms.ts`) |
| Vocabulary translations (each value) | `VocabularyTerm.translations` | ✅ (A11) | `{ locale: envelope }`, locale keys in clear, `""` kept empty |
| Vocabulary occurrence file path | `VocabularyOccurrence.filePath` | ✅ (A11) | field envelope |
| File names, folder paths | `PdfFile.name / filePath` | ✅ (A11) | field envelope (`""` for a file at the root stays empty) |
| Preparation titles | `Preparation.title` | ✅ (A11) | field envelope |
| Workspace names | `Workspace.name` | ✅ (A11) | field envelope |
| Term colours | `VocabularyTerm.colorJson` | ❌ clear | JSON (`ActionColor`) |
| File language, occurrence language, workspace languages / native language | `PdfFile.language`, `VocabularyOccurrence.language`, `Workspace.languages / nativeLanguage` | ❌ clear | locale codes |
| Color panel and swatch names | `ColorPanel.name`, `ColorSwatch.name` | ✅ (S7) | field envelope |
| Swatch colour values | `ColorSwatch.value` | ❌ clear | text (`rgb(...)`) |
| Ids, page indexes, S3 keys, timestamps, counts, actions size | DB / S3 | ❌ clear | — |
| Text sent for automatic translation | transits through API to DeepL | ❌ clear (by necessity) | — |

"Field envelope" = the versioned string format of [section 6](#6-encrypted-string-fields-a11). Values written before
A11 may still be in clear until the migration has run for their owner; every reader accepts both.

Each encryption uses a fresh random 12-byte IV (`crypto.getRandomValues`).

**Why colour values stay in clear** (`ColorSwatch.value`, `VocabularyTerm.colorJson`): a colour is a generic
`rgb(...)` value or a reference to a swatch id; it carries no user content (the meaning a user gives to a colour is in
the swatch **name**, which is encrypted). Keeping them clear lets the server validate and store them as structured
data (`colorJson` is jsonb used in term dedup / grouping) and lets the client render panels before the session is
unlocked. Encrypting them would cost a schema-wide format change for very little confidentiality.

## 3. Invariants (do not change silently)

- PBKDF2 parameters (hash, iterations, salt source) and AES-GCM 256 key type.
- Binary layout of encrypted PDFs (12-byte IV prefix) and the `{iv, payload}` JSON layout of `EncryptedResource`.
- The actions transport pipeline: encrypt → JSON string → gzip → chunk → server stores base64 of the gzipped bytes →
  client: base64 → gunzip → decrypt.
- The string field envelope `enc:v1:` + base64url(iv ‖ ciphertext ‖ tag) (section 6). A new layout needs a new prefix
  (`enc:v2:`), readers must keep accepting `v1` and legacy plaintext.
- Never send `userKey`, the password (except to `/auth/*`) or decrypted content to the API or any third party.
- New sensitive fields should be encrypted client-side with the helpers in `apps/web/src/utils/crypto`.

## 4. Authentication tokens

- Access token: JWT signed with `JWT_SECRET`, 15 min. Refresh token: JWT signed with `JWT_REFRESH_SECRET`, 7 days;
  its argon2id hash is stored in `User.hashedRefreshToken` and rotated on each refresh (one session per user: a new
  signin replaces the stored hash, so the previous refresh token stops working).
- **Access token**: returned in the JSON body of signup / signin / refresh and kept **in memory only** by the web app
  (`apps/web/src/utils/services/accessToken.ts`), sent as `Authorization: Bearer`. Never in `localStorage`.
- **Refresh token**: never in a response body nor readable by JavaScript. The API sets it in a cookie
  `refresh_token` with `HttpOnly; Secure; SameSite=Lax; Path=/auth; Max-Age=604800` (7 days), host-only by default
  (`COOKIE_DOMAIN` adds a `Domain`, `COOKIE_SECURE=false` drops `Secure` for local http). Helpers:
  `apps/server/src/modules/auth/refresh-token.cookie.ts`. `RefreshTokenGuard` reads it from the cookie only.
- **Why a subdomain**: the web app calls the API with `credentials: "include"`. `SameSite=Lax` cookies are only sent
  on same-site requests, so the API must be served from the same registrable domain as the web app
  (e.g. `app.example.com` / `example.com` → `api.example.com`). A `*.netlify.app` ↔ `*.alwaysdata.net` pair is
  cross-site and refresh would fail (third-party cookies are blocked by most browsers anyway).
- **CSRF**: the cookie-authenticated or cookie-setting routes (`/auth/signup`, `/auth/signin`, `/auth/refresh`, `/auth/logout`)
  require the header `X-Requested-With: leonor` (`CsrfGuard`, 403 `csrf_header_missing`). An HTML form cannot add a
  custom header and a cross-origin `fetch` adding one needs a CORS preflight that only `CLIENT_URL` passes. This also
  covers same-site-but-cross-origin attackers (a sibling subdomain), which `SameSite` alone does not.
  Every other route is authenticated by the bearer access token, which browsers never attach automatically.
- **Logout**: `POST /auth/logout` clears the stored hash (only if the presented cookie is the current token) and expires the cookie.
- **After a reload** the web app calls `POST /auth/refresh` to get a new access token; the AES key is still lost, so the
  session is "locked" until the password is typed again (§1).
- Refreshes are deduplicated within a tab and serialised across tabs with the Web Locks API (`navigator.locks`), because
  rotation makes a second refresh with the same cookie fail.
- Migration: tokens left in `localStorage` by older versions (`authToken`, `authRefresh`) are deleted at start-up and
  never used; users signed in before the change sign in once.
- XSS is still critical: a script running on the page can call the API while the page is open (it can read the
  in-memory access token and trigger refreshes), but it can no longer exfiltrate a 7-day refresh token.
  Don't use `dangerouslySetInnerHTML`, don't inject untrusted HTML.
- Failed password checks wait 2 s before answering (naive brute-force slowdown, `AuthService`).

## 5. Transport & storage

- CORS on the API allows exactly one origin: `CLIENT_URL` (trailing slash ignored), **with credentials**
  (`Access-Control-Allow-Credentials: true`, never `*`), plus requests without `Origin`. Other origins get no CORS headers
  (`src/common/utils/cors.ts`).
- **Content Security Policy** (web, production builds): a `<meta>` tag injected by `apps/web/vite.config.ts`:
  `script-src 'self' 'wasm-unsafe-eval'` (pdf.js decoders), `connect-src 'self' blob: <VITE_API_URL> <VITE_S3_URL>`,
  `img-src 'self' data: blob:`, `object-src 'none'`, `base-uri` / `form-action 'self'`, `style-src 'unsafe-inline'`
  (React style attributes). `netlify.toml` adds `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`. Its purpose: an injected
  script cannot load foreign code nor send the decrypted data or the key's output anywhere but the API and the bucket.
  pdf.js runs with `isEvalSupported: false`. The e2e suite fails on any CSP violation. Never add `'unsafe-inline'` /
  `'unsafe-eval'` to `script-src` nor a wildcard to `connect-src`.
- S3 objects are private; access only via presigned URLs valid 120 s. Bucket CORS: [bucket.notes.md](bucket.notes.md).
- Presigned PUT keys are namespaced by user id, and `GET /uploads/presign-get?key=` only signs keys under the caller's own `<userId>` segment.

## 6. Encrypted string fields (A11)

### 6.1 Envelope format (`apps/web/src/utils/crypto/field.ts`)

```
enc:v1:<base64url without padding of: iv (12 bytes) ‖ AES-GCM ciphertext ‖ 16-byte tag>
```
- Same key and primitive as the rest (`encryptBinary`, fresh random 12-byte IV, AES-GCM 256).
- base64url (`-` `_`, no `=`) so an envelope never contains `/`: file paths are split on `/` by the folder tree code.
- A value is an envelope iff it matches `^enc:v1:[A-Za-z0-9_-]+$`, its body is ≥ 38 chars (IV + tag) and its length
  is valid base64 (`length % 4 ≠ 1`). Anything else is a **legacy plaintext** value and is read as-is
  (`decryptField`). A legacy value that happens to have this exact shape would be treated as an envelope and fail to
  decrypt — practically impossible for a name / title / translation, accepted.
- `""` is never encrypted (AES-GCM preserves lengths, so its ciphertext would reveal the same thing; an empty
  translation or an empty root path keep their meaning). An envelope is never encrypted twice.
- Pinned by independent vectors (Node `aes-256-gcm`) in `src/test/crypto.ts`: `LEONOR_FIELD_ENVELOPE`, `PATH_FIELD_ENVELOPE`.
- Helpers: `encryptField` / `decryptField`, `encryptFieldsRecord` / `decryptFieldsRecord` (translations: values only),
  `encryptVocabularyTermsForApi` / `decryptVocabularyTermsFromApi` (occurrence text in the historical `{iv, payload}`
  format + translations + occurrence file path). The older `encryptVocabularyTerms` / `decryptVocabularyTerms` are
  unchanged (occurrence text only) and used underneath.

### 6.2 Read and write paths

- **Write: always encrypted.** Workspace create/update (`WorkspacesProvider`, refuses to write while locked),
  preparation create (`PreparationProvider`) and title patch (`persistPreparationPatch`), file create (`uploadFile`,
  needs `userKey`) and metadata patch, vocabulary bulk upsert (`prepareJobs`, `persistPreparationPatch`), colour panel
  create / update (`ColorPanelProvider`, panel and swatch names, refuses to write while locked), translations of
  languages added to a workspace (`fillTranslationsForAddedLanguages`: the browser decrypts each term's source text,
  sends it to `POST /translate` like for a new term, encrypts the results; the API only accepts envelopes and never
  overwrites a filled translation).
- **Read: envelope → decrypt, anything else → as-is.** Preparations list (`PreparationsProvider`), files
  (`buildFoldersStructure` → `decryptFilesMetadata`, which also re-sorts files by path since the server can't),
  vocabulary (`decryptVocabularyTermsFromApi` in `PreparationsProvider`, `DictionaryProvider`, `fetchSavedVocabulary`),
  workspaces (`WorkspacesProvider` keeps the server values and exposes decrypted names; while the session is locked,
  encrypted names are shown empty and legacy ones as-is), colour panels (`ColorPanelProvider` and the
  list of `ColorPanelsProvider` → `decryptColorPanelNames`, re-sorted by name client-side; same locked behaviour).
- **Tolerant reads (A11 follow-up)**: lists are decrypted item by item (`decryptFieldOrPlaceholder`,
  `decryptVocabularyTermsFromApiSafely`, `decryptFilesMetadata` / `decryptColorPanelNames` with a placeholder). A value
  that fails to decrypt is shown as the translated placeholder "Unreadable item" and logged, instead of failing the whole
  list. The encryption format and the strict helpers (`decryptField`, `decryptVocabularyTermsFromApi`) are unchanged.
- **Unreadable values are never overwritten (S8)**: `decryptFieldOrPlaceholder` returns `{ value, unreadable, raw }`
  and, given a field key (`UNREADABLE_FIELD_KEYS`: workspace name, preparation title, file name / path, term
  translation, occurrence file path / text, colour panel / swatch name), remembers the original ciphertext of an
  unreadable field (`utils/crypto/unreadableFields.ts`, in memory, ciphertexts only). Every save path
  (`WorkspacesProvider.updateWorkspace`, `persistPreparationPatch` title / files metadata,
  `encryptVocabularyTermsForApi`, `encryptColorPanelNames`) calls `restoreUnreadableField` first: while the field
  still shows the placeholder, the original ciphertext is sent back unchanged (`encryptField` never re-encrypts an
  envelope); a value typed by the user replaces it normally. The encryption migration only rewrites legacy plaintext
  values, so it never touches an undecryptable envelope either.
- **Swatch name uniqueness**: the `@@unique([panelId, name])` constraint was dropped (a random-IV ciphertext is never
  equal to another), so `ColorPanelForm` refuses a duplicate name on decrypted values (`isColorNameTaken`).
- Server-side nothing depended on these plaintexts: vocabulary upsert matches terms **by id** (no lookup by text), the
  payload dedup signature still dedups exact duplicates (new terms are already unique per text and colour in the
  client), no route searches or sorts by title / name (files are still `ORDER BY filePath`, harmless, re-sorted
  client-side), DTOs only check `@IsString` / `@IsObject` (no length or regex), S3 keys contain no user content
  (`pdf/<date>/<userId>/<uuid>.pdf`) and the client now sends a constant `fileName` (`document.pdf`) to
  `presign-put-pdf` (ignored by the server). No blind index was needed.
- **Still in clear in transit**: the text sent to `POST /translate` (DeepL / Google need it; not stored). The Excel
  export is generated in the browser from decrypted terms.

### 6.3 Migration of existing data

Code: `apps/web/src/modules/encryption` (job: `utils/migration.ts`, trigger: `useEncryptedFieldsMigration`, discreet
indicator `EncryptionMigrationIndicator` mounted in `ProtectedRoute`); server: `POST /encryption-migration/batch`
(`apps/server/src/modules/encryption-migration`).

1. 3 s after the key becomes available (sign-in or unlock), once per key, in the background. A Web Lock
   (`leonor-encrypted-fields-migration`, `ifAvailable`) keeps several tabs of a browser from running it together.
2. **Collect**: lists the user's data through the existing GET routes (workspaces → preparations → files; workspace
   vocabulary with all occurrences; colour panels with their swatches) and keeps every non-empty value that is not an envelope.
3. **Key check**: tries to decrypt up to 3 already-encrypted values (envelopes or occurrence texts); if one fails
   (wrong key), it aborts **before writing anything**.
4. **Encrypt and verify**: each value is encrypted, decrypted back and compared before being sent.
5. **Write**: batches ≤ 60 kB and ≤ 200 entries per list. The server validates the whole batch first (`from` must be
   legacy plaintext, `to` an envelope; translations: same locale keys, each value unchanged or plaintext → envelope),
   then performs one **compare-and-swap** per column: `updateMany where { id, <column> = from, ownership }`
   (translations: jsonb equality of the whole map). It answers `{ updated, skipped }`.
6. A failed batch is counted and the next ones are still sent; failures are logged, never shown as errors.

Properties: stateless and idempotent (what is still in clear is found again next time, so it resumes after any
failure, reload or crash); a value modified meanwhile (user edit, other tab, other device, a second concurrent run)
is never overwritten (`skipped`); a value is never lost (a write is either the encryption of the exact plaintext read,
verified client-side, or nothing); ownership is checked in the `WHERE` of every write.

### 6.4 Residual metadata in clear

Ids and relations (which workspace / preparation / file / term belong together), counts, timestamps, locale codes,
term colours, swatch colour values, the number of panels / swatches, page indexes, S3 object sizes, the length of every encrypted value (AES-GCM preserves
lengths, so envelope length ≈ 1.33 × (plaintext bytes + 28)), and which translations are empty.

## 7. Known gaps

The missing global validation pipe and the remaining security gaps are listed in
[known-issues.md](known-issues.md#security). Don't replicate those patterns in new code.
