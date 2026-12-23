---
id: WP-01
plan: ciphertext-binding
title: Server common helpers — client id, v2 envelope checks, decorators, id conflict
depends_on: []
parallel_group: A
status: done
---

# WP-01 — Server common helpers: client id, v2 envelope checks, decorators, id conflict

## Goal
Add the server-side building blocks that WP-06 and WP-07 use to require client-generated ids and to refuse any
encrypted column value that is not `""` or a well-formed `enc:v2:` envelope. Implements plan §4.3 (format, collisions)
and §4.5 "Server shape check"; decisions D2, D8. No route uses them yet.

## Context for the implementer
- Read `AGENTS.md`, `apps/server/AGENTS.md`, the owner's rules in `.kilocode/rules/` and plan §4.3, §4.5, §4.6.
- `apps/server/src/common/utils/` holds small pure helpers re-exported by `utils/index.ts` and `src/common/index.ts`
  (`export *`). Specs sit next to the file (`*.spec.ts`, jest `rootDir` = `src`). Copy the style of `retry.ts` /
  `retry.spec.ts` (`getErrorField` there shows how to read `code` from an unknown thrown value).
- A global `ValidationPipe` is on (`src/common/pipes/validation.ts`, `whitelist` + `forbidNonWhitelisted`): DTO
  fields need class-validator decorators. Build custom decorators with `ValidateBy` from `class-validator`
  (already a dependency) — **no new dependency**.
- v2 envelope = `enc:v2:` + base64url **without padding** of `iv (12 B) ‖ ciphertext ‖ tag (16 B)`. Minimum body for an
  empty plaintext: 28 bytes → 38 base64url chars. A base64url body whose length is ≡ 1 (mod 4) is impossible.
- Prisma unique violation: `PrismaClientKnownRequestError` with `code === "P2002"`. Detect it structurally (read
  `code` from the unknown value, like `getErrorField`) so specs can throw `{ code: "P2002" }` without Prisma internals.
- Error bodies use short snake_case codes in the exception message (`new ConflictException("id_conflict")`).

## Files owned
| File | Change |
|---|---|
| `apps/server/src/common/utils/client-id.ts` | create — `CLIENT_ID_PATTERN` (lowercase UUID v4 regex of plan §4.3), `isClientId(value: unknown): value is string`, `IsClientId(options?)` decorator, `ID_CONFLICT_ERROR = "id_conflict"`, `isUniqueViolation(error: unknown): boolean` (P2002) |
| `apps/server/src/common/utils/client-id.spec.ts` | create |
| `apps/server/src/common/utils/envelope.ts` | create — `ENCRYPTED_VALUE_PREFIX = "enc:v2:"`, `ENCRYPTED_VALUE_PATTERN = /^enc:v2:[A-Za-z0-9_-]+$/`, `isEncryptedEnvelope(value)` (pattern + body ≥ 38 + body length % 4 ≠ 1), `isEncryptedValue(value)` (`""` or envelope), decorators `IsEncryptedValue(options?)` and `IsEncryptedValuesRecord(options?)` (plain object whose every value passes `isEncryptedValue`; keys are not checked here) |
| `apps/server/src/common/utils/envelope.spec.ts` | create |
| `apps/server/src/common/utils/index.ts` | modify — `export * from "./client-id"; export * from "./envelope";` |

## Steps
1. `client-id.ts` with the regex `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`.
2. `envelope.ts` as above. Default decorator messages: `"<property> must be an enc:v2: envelope"` /
   `"<property> must be a UUID v4"` (no value echoed in messages: values may be ciphertext or plaintext a user typed).
3. Export both through `utils/index.ts`.
4. Tests (below).

## Tests to write
| Test file | Cases |
|---|---|
| `client-id.spec.ts` | `crypto.randomUUID()` accepted; uppercase, UUID v1 / v7, wrong variant nibble, cuid, `""`, non-string refused; decorator on a sample class validated with `validate()` from class-validator (valid / invalid / missing); `isUniqueViolation({ code: "P2002" })` true, other code / `null` / string false |
| `envelope.spec.ts` | `""` → `isEncryptedValue` true, `isEncryptedEnvelope` false; a real v2 envelope (build one in the spec: `"enc:v2:" + Buffer.alloc(28 + n).toString("base64url")`) accepted; `enc:v1:` envelope, plaintext, `{"iv":…}` JSON, body of 37 chars, body length % 4 = 1, `/` or `+` or `=` in body, non-string refused; `IsEncryptedValuesRecord`: all values valid → ok, one plaintext value → error, non-object → error, `{}` → ok |

## Out of scope
Using the helpers in DTOs / services (WP-06, WP-07). Deleting `modules/encryption-migration/encrypted-field.ts` (WP-07).

## Verification
```bash
cd apps/server && npx tsc --noEmit -p tsconfig.json && cd ../..
pnpm --filter app-server run lint
pnpm --filter app-server run test
```
Web e2e is unaffected (server only).

## Acceptance criteria
- [ ] Helpers and decorators exported from `src/common`; no new dependency.
- [ ] Validation messages never contain the offending value.
- [ ] All three commands pass.

## Commit
`Add client id and v2 envelope validation helpers [ciphertext-binding/WP-01]`

## Implementation notes (filled by the orchestrator)
- Server tsc, lint and 604 tests pass (60 new). Messages never echo the value; the ValidationError `.value` is not part of the default Nest 400 body (only constraint messages), keep it that way in the global pipe.
- `IsEncryptedValuesRecord` expects a plain object: do not put `@Type` on the translations field (WP-07).
