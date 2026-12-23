# Database architecture

Source of truth: [apps/server/prisma/schema.prisma](../apps/server/prisma/schema.prisma) (PostgreSQL, Prisma 6).
Schema changes are versioned in `apps/server/prisma/migrations/` (`0_init` = baseline of the schema deployed before
Prisma Migrate) and applied by the deploy workflow (see [deployment.md](deployment.md#database-schema)).
Update this file whenever the schema changes.

## Current schema

```mermaid
erDiagram
    direction TB

    User {
        uuid id PK
        string email UK
        string role
        int kdfVersion "always 2 (set by signup), default 1 unused"
        string authKeyHash "nullable, v2: argon2id(authKey)"
        string kdfSalt "nullable, v2: base64 16 bytes"
        json kdfParams "nullable, v2: algo, memoryKiB, iterations, parallelism"
        string wrappedDek "nullable, v2: dek:v1 envelope"
        string recoveryAuthHash "nullable, v2: argon2id(recoveryAuth)"
        string wrappedDekRecovery "nullable, v2: dek:v1 envelope"
        datetime recoveryKeyCreatedAt "nullable, v2"
        string hashedRefreshToken "nullable"
        string refreshTokenAlgo
        datetime createdAt
        datetime updatedAt
    }

    Workspace {
        uuid id PK "client id"
        string name "enc:v2 envelope"
        json languages "string[] of locales"
        string nativeLanguage
        uuid userId FK
        uuid colorPanelId FK "nullable"
    }

    ColorPanel {
        uuid id PK "client id"
        string name "enc:v2 envelope"
        uuid userId FK
    }

    ColorSwatch {
        uuid id PK "client id"
        string name "enc:v2 envelope, unique per panel checked client-side"
        string value "e.g. rgb(230,0,0)"
        uuid panelId FK
    }

    Preparation {
        uuid id PK "client id (cuid default unused)"
        string title "enc:v2 envelope or empty"
        uuid workspaceId FK
        datetime createdAt
        datetime updatedAt
    }

    PdfFile {
        uuid id PK "client id (cuid default unused)"
        string name "enc:v2 envelope"
        string filePath "enc:v2 envelope of the folder path (/Root/Sub) or empty"
        string language "nullable"
        string s3Key "client-sent"
        string actions "base64(gzip(enc:v2 envelope)) or empty"
        uuid preparationId FK
        datetime createdAt
        datetime updatedAt
    }

    VocabularyTerm {
        uuid id PK "= clientId (cuid default unused)"
        string clientId "nullable, client id, equal to id (B22 retries)"
        json colorJson "ActionColor"
        json translations "Record<locale, enc:v2 envelope or empty>"
        datetime createdAt
        datetime updatedAt
    }

    PreparationVocabularyTerm {
        uuid preparationId PK,FK
        uuid termId PK,FK
    }

    WorkspaceVocabularyTerm {
        uuid workspaceId PK,FK
        uuid termId PK,FK
    }

    VocabularyOccurrence {
        cuid id PK "server-generated, never exposed"
        uuid termId FK
        uuid pdfFileId FK
        int pageIndex
        string text "enc:v2 envelope"
        string language
        string filePath "enc:v2 envelope or empty"
        datetime createdAt
        datetime updatedAt
    }

    User ||--o{ Workspace : owns
    User ||--o{ ColorPanel : owns
    ColorPanel ||--o{ ColorSwatch : contains
    ColorPanel |o--o{ Workspace : "used by"
    Workspace ||--o{ Preparation : has
    Preparation ||--o{ PdfFile : "PreparationFiles"
    Preparation ||--o{ PreparationVocabularyTerm : ""
    VocabularyTerm ||--o{ PreparationVocabularyTerm : ""
    Workspace ||--o{ WorkspaceVocabularyTerm : ""
    VocabularyTerm ||--o{ WorkspaceVocabularyTerm : ""
    VocabularyTerm ||--o{ VocabularyOccurrence : ""
    PdfFile ||--o{ VocabularyOccurrence : ""
```

## Notes

- Constraints / indexes: `User.email` unique;
  `VocabularyOccurrence @@unique([pdfFileId, pageIndex, termId])` (used as upsert key);
  indexes on `PdfFile.preparationId`, `ColorSwatch.panelId`, `VocabularyTerm.clientId`, join tables `termId` / `workspaceId`.
- **Schema changes of 2026-12 (B22, S7, A14)** — applied by hand before Prisma Migrate, now part of the `0_init` baseline:
  1. `VocabularyTerm.clientId String?` + `@@index([clientId])` (nullable, no backfill): the client sends a stable
     `clientId` with each new term so that a retried `POST /preparations/:id/vocabulary/bulk` updates the term created
     by the failed attempt instead of creating a duplicate. The server only reuses a term whose `clientId` matches
     **and** which is linked to the same workspace.
  2. `ColorSwatch @@unique([panelId, name])` dropped, replaced by `@@index([panelId])`: names are now encrypted with a
     random IV, so a unique constraint on the ciphertext no longer guarantees anything. Uniqueness inside a panel is
     checked client-side, on decrypted names.
  3. `PdfFile @@index([name])` dropped: `name` is encrypted, the index was useless.
- **Key management v2 (plan `key-management`, WP-02)** — applied by hand before Prisma Migrate, now part of the
  `0_init` baseline (all new columns nullable or defaulted, so the old code keeps working):
  `User.kdfVersion Int @default(1)`; `User.passwordHash` becomes nullable; new nullable columns `authKeyHash`,
  `kdfSalt`, `kdfParams Json`, `wrappedDek`, `recoveryAuthHash`, `wrappedDekRecovery`, `recoveryKeyCreatedAt DateTime`.
  `kdfVersion = 2`: the server only stores `argon2id(authKey)` / `argon2id(recoveryAuth)` and the data key wrapped by
  the password-derived and recovery-derived keys; it never sees the password. **Invariant: `kdfVersion = 2` ⇒
  `authKeyHash`, `kdfSalt`, `kdfParams`, `wrappedDek`, `recoveryAuthHash`, `wrappedDekRecovery`,
  `recoveryKeyCreatedAt` are all non-null.**
- **Legacy auth columns dropped (plan `ciphertext-binding`, WP-11)** — migration
  `20261223071403_drop_legacy_auth_columns`: `User.passwordHash`, `User.passwordAlgo` and `User.cryptoSalt` (the
  argon2 hash of the legacy password and the salt of the removed PBKDF2 derivation; no code read them any more).
  Destructive, approved by the owner and shipped in a single release (not the two-release `@ignore` → `DROP` rule),
  because the environment is wiped right after the deploy (one-off script `apps/server/src/scripts/wipe-database.ts`,
  [development.md](development.md#one-off-wipe-script)). Every account is then created by the v2 signup, so
  `kdfVersion` is always 2; its `@default(1)` is a leftover kept to avoid a migration step
  ([known-issues.md](known-issues.md#architecture--tech-debt)).
- **Client-generated ids (plan `ciphertext-binding`, no schema change)**: the browser generates the id (lowercase UUID
  v4) of every new `Workspace`, `Preparation`, `PdfFile`, `VocabularyTerm` (`id = clientId`), `ColorPanel` and
  `ColorSwatch`, because each encrypted value is bound to its row id (AAD). The API requires it on every create
  ([api.md](api.md#client-generated-ids-and-encrypted-values)); the `@default(uuid())` / `@default(cuid())` of these
  models are no longer used by the API (left to avoid a schema change). `User.id` (server `uuid()`) and
  `VocabularyOccurrence.id` (server `cuid()`, never exposed; occurrences are addressed and bound by
  `(termId, pdfFileId, pageIndex)`) are still generated by the server.
- **Delete rules** (`onDelete`), always from the owning side towards its children — never from a child up to a `User`:

  | Relation (child → parent) | On parent delete |
  |---|---|
  | `Workspace.user`, `ColorPanel.user` | Cascade (deleting a user deletes their workspaces and color panels) |
  | `ColorSwatch.panel` | Cascade |
  | `Workspace.colorPanel` | **SetNull** (deleting a panel keeps the workspaces, `colorPanelId` becomes null) |
  | `Preparation.workspace` | Cascade |
  | `PdfFile.preparation` | Cascade |
  | `PreparationVocabularyTerm.preparation` / `.term` | Cascade (link rows only) |
  | `WorkspaceVocabularyTerm.workspace` / `.term` | Cascade (link rows only) |
  | `VocabularyOccurrence.term` / `.pdfFile` | Cascade |

  So `DELETE /workspaces/:id` removes its preparations, their files, the term links and the occurrences of those files.
  Not covered by the database, handled by the services: `DELETE /workspaces/:id` also deletes the `VocabularyTerm`
  rows left without any workspace link (A12, in the same transaction), and the S3 objects of deleted files are removed
  best effort (B18; a failure is logged, never fails the DB delete). Added 2026-12 (applied by hand before Prisma Migrate, now part of
  the `0_init` baseline); it only changes foreign-key constraints, no data migration.
- **Folders are not a table**: the tree is derived from `PdfFile.filePath` on the client.
- Notes (PDF annotations of type note) are not a table either: they live inside the encrypted `PdfFile.actions` blob.
- `generator client` has `binaryTargets = ["native", "debian-openssl-1.0.x"]` — the second target is required by the
  alwaysdata host. Keep it.
- Encrypted / clear fields: see [security-and-encryption.md](security-and-encryption.md#2-what-is-encrypted).
- **Encrypted string columns (no schema change)**: `Workspace.name`, `Preparation.title`, `PdfFile.name`,
  `PdfFile.filePath`, `VocabularyOccurrence.text`, `VocabularyOccurrence.filePath`, each value of
  `VocabularyTerm.translations` and `ColorPanel.name` / `ColorSwatch.name` hold `""` or an `enc:v2:` envelope bound to
  its row and column (see [security-and-encryption.md](security-and-encryption.md#6-encrypted-string-fields)); the API
  refuses any other value. `PdfFile.actions` holds base64(gzip(`enc:v2:` envelope)) or `""`. Types are unchanged
  (`text` / `jsonb` have no length limit). Consequences: ordering or filtering on these columns is meaningless
  (`GET /preparations/:id/files` still orders by `filePath`, the client re-sorts after decryption) and the
  `PdfFile.name` index has been dropped (A14). Same for `ColorPanel.name` / `ColorSwatch.name` (S7): the server
  orders panels and swatches by `id` (B28), the client re-sorts after decryption.

## Initial design draft (not implemented)

Kept for reference — this was the original target model. It includes `Folder`, `PdfNote`, `PdfElement`, `Reference`
and `Notes` tables that do **not** exist in the current schema.

```mermaid
erDiagram
    direction TB
    USER { string id string email string password string role }
    WORKSPACE { string id string name json languages string nativeLanguage }
    COLOR_PANEL { string id string name json colors }
    PREPARATION { string id string title string workspace_id }
    FOLDER { string id string name string preparation_id string parent_folder_id }
    FILE { string id string name string folder_id string path }
    PDF_NOTE { string id string file_id string color string note int y json occurrence }
    PDF_VOCABULARY { string id string file_id string color json translations json occurrence }
    PDF_ELEMENT { string id string file_id enum type json data int pageIndex }
    REFERENCE { string id string file_id enum type string reference_id enum reference_type }
    VOCABULARY { string id string user_id string workspace_id string preparation_id string source_file_id json translations }
    NOTES { string id string file_id string content int pageIndex int x int y }

    USER ||--o{ WORKSPACE : "owns"
    USER ||--o{ COLOR_PANEL : "custom panels"
    WORKSPACE ||--o{ PREPARATION : "has"
    WORKSPACE ||--o{ VOCABULARY : "aggregates"
    WORKSPACE |o--o| COLOR_PANEL : "uses"
    PREPARATION ||--o{ FOLDER : "includes"
    FOLDER ||--o{ FILE : "contains"
    FILE ||--o{ PDF_NOTE : "has"
    FILE ||--o{ PDF_VOCABULARY : "has"
    FILE ||--o{ PDF_ELEMENT : "has"
    FILE ||--o{ REFERENCE : "has"
    FILE ||--o{ NOTES : "has"
    PDF_VOCABULARY ||--|| VOCABULARY : "extends"
    REFERENCE ||--|| NOTES : "targets note"
    REFERENCE ||--|| VOCABULARY : "targets vocab"
```
