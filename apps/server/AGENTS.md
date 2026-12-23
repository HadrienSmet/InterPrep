# apps/server — Agent guide

NestJS 11 REST API. Package name: `app-server`. Read the root [AGENTS.md](../../AGENTS.md) first.
Architecture rules written by the owner: [.kilocode/rules/architecture.md](.kilocode/rules/architecture.md).

## Layout

```
prisma/schema.prisma        # PostgreSQL schema; prisma/migrations/ = versioned migrations, applied by the deploy workflow
src/main.ts                 # bootstrap: CORS (common/utils/cors.ts: single origin = CLIENT_URL, credentials), global TimeoutInterceptor (2 min), PORT/HOST
src/app.module.ts           # registers every feature module + ConfigModule.forRoot() (loads .env)
src/common/                 # cross-module infrastructure only
  decorators/               #   @UserId() → req.user.sub
  guards/                   #   JwtAuthGuard ("jwt"), RefreshTokenGuard ("jwt-refresh", refresh token from the httpOnly cookie), CsrfGuard
  interceptors/             #   TimeoutInterceptor
  utils/                    #   sleep, gzip helpers (gunzipBufferCapped), retryAsync / retryOnP1017 (Prisma transient errors), readCookie, createCorsOptions,
                            #   client ids (client-id.ts: @IsClientId, isUniqueViolation, ID_CONFLICT_ERROR), v2 envelope shape checks (envelope.ts: @IsEncryptedValue, @IsEncryptedValuesRecord, isEncryptedEnvelope)
src/modules/<feature>/      # one folder per feature
  <feature>.module.ts / .controller.ts / .service.ts
  dto/*.dto.ts              # class-validator DTOs, one per file, re-exported by dto/index.ts
  index.ts                  # exports the module only
test/                       # e2e (jest-e2e.json): real auth + workspace modules, Prisma mocked
```

Feature modules: `auth` (v2 only: `authKey`, wrapped keys, recovery), `color-panel`, `files` (PDF metadata + chunked actions upload, uses Redis),
`health` (public `GET /health`: status + deployed build SHA), `preparations`, `storage` (S3 presigned URLs, class `PresignModule`), `translate` (DeepL), `vocabulary`,
`workspace`, `prisma` (`PrismaService`).
Endpoint reference: [docs/api.md](../../docs/api.md).

## Conventions (observed in the code — follow them)

- Module folder names are kebab-case (`color-panel`), files `<name>.<kind>.ts`, DTO files `<entity>-<action>.dto.ts`,
  DTO classes `CreateXDto` / `UpdateXDto` / `PatchXDto`.
- Imports: `src/common` (absolute, via `baseUrl`) for common infra; relative paths (`../prisma`) between modules.
  Import order: framework/third-party → `@repo/types` → `src/common` → sibling modules → local files, separated by blank lines.
- Controllers stay thin and delegate to services. Services hold business logic and Prisma access.
- Protected routes use `@UseGuards(JwtAuthGuard)` at controller level. Get the user id with `@UserId()`.
- Throw Nest HTTP exceptions (`NotFoundException`, `BadRequestException`, `ForbiddenException`…), never a bare `Error`
  (a bare `Error` becomes a 500). Auth errors use snake_case codes as message (`wrong_credentials`, `already_exists`…)
  that the web app maps to i18n keys (`auth.errors.*`).
- Validation: a **global `ValidationPipe`** (`src/common/pipes/validation.ts`, `whitelist` + `forbidNonWhitelisted` +
  `transform`) is applied in `main.ts`: every `@Body()` must be a DTO class whose fields all carry class-validator
  decorators (nested objects: `@ValidateNested()` + `@Type(() => X)`), otherwise legitimate requests get a 400.
  Before tightening a DTO, check the exact payload the web client sends (`apps/web/src/modules/*/services`).
  Never pass a DTO straight to Prisma `data`: pick the writable fields explicitly.
- Ownership: new endpoints must check that the resource belongs to the authenticated user
  (see `ColorPanelService.getOwnedPanelOrThrow` for the reference pattern).
- Multi-step writes go in `this.prisma.$transaction(...)`. Wrap DB calls that may hit transient connection errors with
  `retryAsync` / `retryOnP1017` from `src/common`.
- Import `PrismaModule` in feature modules; never re-declare `PrismaService` in `providers` (it creates extra Prisma clients).
- Environment variables are read through `process.env.X` directly (ConfigModule only loads `.env`). Any new variable must be
  added to [.env.example](.env.example), [docs/development.md](../../docs/development.md) and the hosting config.

## Database (Prisma)

- Edit `prisma/schema.prisma` **only** when the task explicitly requires a schema change.
- After editing: `pnpm run db:migrate --name <change>` (from `apps/server`, against your **local** database) creates
  `prisma/migrations/<YYYYMMDDHHMMSS>_<change>/migration.sql`, applies it and regenerates the client
  (`--create-only` to review the SQL before applying). Commit the migration with the schema change; `pnpm run db:check
  "<shadow db url>"` (also run in CI) must exit 0. Document the change in
  [docs/database.architecture.md](../../docs/database.architecture.md).
- Migrations are applied to staging/production by the deploy workflow (`scripts/db-migrate.sh`), **before** the new
  code starts while the old code still serves. Never run `db push`, `migrate deploy`, `migrate resolve` or
  `migrate reset` against a remote database; `db push` is for local experiments only, never a substitute for a migration.
- Every migration must work with the previous release (expand / contract: add nullable or defaulted columns, backfill,
  tighten in a later release; never rename / drop in the same release as the code change). Destructive SQL (DROP,
  type change, NOT NULL on an existing column) needs the owner's explicit approval in the plan. Never edit a migration
  once merged to `staging`.
- **Dropping a column takes two releases**: the old Prisma client still selects every scalar field of its schema, so
  it breaks between `migrate deploy` and the restart if the column is gone. Release N marks the field `@ignore` (no
  SQL; the column must be nullable or defaulted), release N+1 removes the field and ships the `DROP` migration.
- Script conventions: `scripts/` holds shell scripts run by workflows (not compiled, not shipped in `dist/`); one-off
  TypeScript data scripts stay under `src/scripts/`, are run by the owner only and are never a substitute for a
  migration. Data deletion inside a migration only as part of an approved destructive migration. Migration folders:
  `0_init` (baseline of the schema deployed before Prisma Migrate, never edited), then
  `<YYYYMMDDHHMMSS>_<snake_name>` created by `prisma migrate dev [--create-only]`.
- Ids: the browser generates the id (lowercase UUID v4) of every new `Workspace`, `Preparation`, `PdfFile`,
  `VocabularyTerm` (`id = clientId`), `ColorPanel` and `ColorSwatch`, because each encrypted value is bound to its row
  id (AAD). Create DTOs require it (`@IsClientId()`); creates are plain inserts, and a unique violation
  (`isUniqueViolation`) returns the caller's own row of the same parent unchanged, else 409 `ID_CONFLICT_ERROR`. The
  schema's `uuid()` / `cuid()` defaults of these models are unused; `User` (`uuid()`) and `VocabularyOccurrence`
  (`cuid()`) ids stay server-generated.
- Encrypted columns: every DTO field holding a value the browser encrypts takes `@IsEncryptedValue()` (`""` or a v2
  envelope; maps: `@IsEncryptedValuesRecord()`). The server only checks the shape and never echoes the value in a
  message. See [docs/api.md](../../docs/api.md#client-generated-ids-and-encrypted-values).

## Commands (from `apps/server`)

```bash
pnpm run start:dev           # watch mode (alias: pnpm run sd)
pnpm run build               # nest build → dist/
pnpm run test                # jest unit tests (*.spec.ts under src/) — conventions & helpers: docs/development.md#server-unit-tests
pnpm run test:cov            # coverage (v8)
pnpm run test:e2e            # e2e suite (test/, Prisma mocked)
npx tsc --noEmit -p tsconfig.json   # type-check
pnpm exec prisma studio      # browse local DB
```
`pnpm run lint` / `pnpm run format` only check. `lint:fix` and `format:write` rewrite files: don't run them on the whole project.
Lint must report zero errors (CI gate). Type-aware rules (`no-unsafe-*`) are on for production code: type requests,
errors (`unknown`) and JSON instead of disabling them; only specs / test doubles relax a few rules (see `eslint.config.mjs`).

## Gotchas

- `@repo/types` is consumed from its built `dist/`: rebuild it after changing shared types.
- Request body limit is Nest/Express default (**100 kB**). The web client chunks file actions to ≤ 95 kB for this reason;
  changing the limit or the chunk endpoint must be done on both sides.
- Chunk reassembly state lives in Redis (`upload:<uploadId>` hash + `upload:<uploadId>:chunks` hash, 15 min TTL on both,
  refreshed on every new chunk).
- S3 endpoint defaults to Scaleway (`https://s3.${S3_REGION}.scw.cloud`); `S3_ENDPOINT` overrides it.
- Translation (`translate/deepL`) maps app locales to DeepL codes in `deepL/utils/converters.ts`; unsupported languages
  return 400 (TODO in code: fall back to Google Translate).
  Target codes differ from source codes: `en` → `EN-GB`, `pt` → `PT-PT` as targets (`toDeepTargetLanguage`), bare
  `EN` / `PT` as sources (`toDeepLanguage`).
- S3 objects are deleted through `PresignService.deleteObjects(keys, userId)` (only keys under the user's prefix, best
  effort: failures are logged and returned, never thrown) — call it **after** the DB delete has committed.
