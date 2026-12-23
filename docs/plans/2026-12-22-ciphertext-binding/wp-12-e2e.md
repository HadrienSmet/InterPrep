---
id: WP-12
plan: ciphertext-binding
title: e2e — v2 fake backend and fixtures, legacy tests removed, ciphertext-binding spec
depends_on: [WP-04, WP-06, WP-07, WP-10]
parallel_group: D
status: done
---

# WP-12 — e2e: v2 fake backend, legacy tests removed, binding spec

## Goal
Bring the Playwright suite back to green on the v2-only app (plan §8.2): the in-memory fake backend behaves like the
real API after WP-03 / WP-06 / WP-07 (client ids required, v2 envelopes only, no legacy auth, no migration route, no
`cryptoSalt`), seeds are v2 with AAD, legacy tests are removed, and a new `ciphertext-binding.spec.ts` proves that
swapped / injected values are never shown. **Release blocker.** Does not depend on WP-11 (the fake backend drops
`cryptoSalt` on its own).

## Context for the implementer
- Read `AGENTS.md`, `apps/web/AGENTS.md` (e2e section), `docs/development.md` (e2e), plan §4.2–4.6, §8.2.
- `apps/web/e2e/fixtures/fakeBackend.ts` (~1 100 lines): in-memory API + S3 served through Playwright routing, generates
  ids with `uuid()` on every create (workspaces ~l. 825, preparations ~887, S3 keys ~904, files ~946, terms ~1037,
  colour panels ~1100 / ~1117), legacy auth (`seedLegacyAccount`, password checks, `/auth/upgrade`, `upgradedUser`,
  `account_not_upgraded`), session payload with `cryptoSalt`, stub `POST /encryption-migration/batch`.
- `fixtures/crypto.ts`: an **independent** re-implementation of the web crypto (do not import from `src/`):
  `ENCRYPTED_FIELD_PREFIX = "enc:v1:"`, `encryptField` / `decryptField`, `encryptResource` / `decryptResource`
  (`{iv, payload}`), `encryptPdfBytes` / `decryptPdfBytes`, `decodeStoredActions`, PBKDF2 `deriveUserKey` (legacy).
  Re-implement v2 independently: AAD `leonor/enc/v2:<Table>:<rowKey…>:<column>[:<locale>]` (plan §4.2, exact table),
  `enc:v2:` + base64url(iv ‖ ct ‖ tag), occurrence text and actions as `enc:v2:` envelopes, PDF bytes
  `iv ‖ ct ‖ tag` with AAD `…:PdfFile:<id>:pdf`. Delete the v1 / PBKDF2 helpers.
- Fake backend rules to mirror the API: every create (`POST /workspaces`, preparations, files, colour panels and
  colours, new terms via `clientId`) **requires** a lowercase UUID v4 and uses it as the row id (missing / invalid →
  400; collision → existing own row of the same parent returned, otherwise 409 `id_conflict`); every encrypted column
  must be `""` or a well-formed `enc:v2:` (400 otherwise); completed actions uploads must gunzip to an `enc:v2:`
  envelope (400 `invalid_actions`); `signin` / `unlock` accept `authKey` only (a body with `password` → 400);
  `/auth/upgrade` and `/encryption-migration/batch` no longer exist (404); session `user` without `cryptoSalt`; seeds
  (`fixtures/seeds.ts`, seeding helpers) write v2 data bound to the seeded row ids.
- `support/encryption.ts`: `expectNothingInClear` also fails on any `enc:v1:` or `{"iv":` value; `expectNoPasswordSent`
  (`PASSWORD_ROUTES`) applies to **every** route. `pages/AuthPage.ts`, `pages/AppShell.ts`: comments mentioning the
  legacy path. `specs/auth.spec.ts`: delete the two legacy tests (they use `upgradeNotice`). Other specs: adapt only
  what the new fake backend requires.
- New `specs/ciphertext-binding.spec.ts`: with a seeded account, swap in the fake backend the titles of two
  preparations and the `s3Key` of two files → reload → "Unreadable item" placeholder for both titles and the PDF error
  for both files; set a title to a v1 envelope and another to plaintext → placeholder, never the text; save the
  preparation → the swapped / injected raw values are sent back unchanged (S8) or refused with a visible save error,
  and nothing else is overwritten. Use the i18n helpers of `support/i18n.ts` for UI strings.
- Playwright browsers: `pnpm --filter web exec playwright install chromium` if missing (CI uses the config's projects).

## Files owned
| File | Change |
|---|---|
| `apps/web/e2e/fixtures/{fakeBackend.ts,crypto.ts,seeds.ts,test.ts}` | v2 fake backend and fixtures |
| `apps/web/e2e/support/encryption.ts` | stricter checks |
| `apps/web/e2e/pages/{AuthPage.ts,AppShell.ts}` | comments |
| `apps/web/e2e/specs/*.spec.ts` | legacy tests removed, adaptations |
| `apps/web/e2e/specs/ciphertext-binding.spec.ts` | create |

## Steps
1. `fixtures/crypto.ts` v2. 2. Fake backend (auth, ids, validation, seeds, routes removed). 3. Support / pages.
4. Existing specs green. 5. New spec. 6. `git grep -n "enc:v1\|Legacy\|upgrade\|cryptoSalt\|encryption-migration" apps/web/e2e`
→ only the v1 literal injected by the binding spec.

## Tests to write
| Test file | Cases |
|---|---|
| `ciphertext-binding.spec.ts` | swapped titles → placeholders; swapped PDFs → PDF error; v1 / plaintext titles → placeholder; save after tampering → raw values not overwritten |
| Existing specs | all pass with v2 data and client ids |

## Out of scope
App code under `apps/web/src` (report a needed fix instead of making it, unless it is a one-line bug found by the
suite — then describe it in your summary); server; docs (WP-13).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run tsc:e2e
pnpm --filter web run test:e2e
```
All must pass (gate again from this package on).

## Acceptance criteria
- [ ] Fake backend enforces client ids, v2-only values and v2-only auth like the API.
- [ ] Fixtures re-implement v2 + AAD independently of `src/`.
- [ ] Legacy tests removed; `ciphertext-binding.spec.ts` covers plan §8.2.
- [ ] The five commands pass.

## Commit
`Move the e2e suite to v2 bound data and add the ciphertext binding spec [ciphertext-binding/WP-12]`

## Implementation notes (filled by the orchestrator)
- tsc:e2e, lint pass; e2e 50/50 twice (no flake). No app bug found. The fake backend now enforces the server contract
  (client ids, v2-only columns, 409 `id_conflict`, `invalid_actions`, panel PATCH and bulk term rules).
- New `ciphertext-binding.spec.ts` (6 tests: swapped titles, v1 / plaintext titles, swapped `s3Key`, swapped
  translations, save after a swap or an injected plaintext → nothing laundered).
- Not exercised: the "unreadable value sent back → 400 visible error" branch (an unchanged title is not in the save
  patch); covered by unit tests of WP-08 / WP-09.
- For WP-13: `playwright.config.ts` comment "Each test runs PBKDF2", `docs/development.md` mentions `seedLegacyAccount`.
