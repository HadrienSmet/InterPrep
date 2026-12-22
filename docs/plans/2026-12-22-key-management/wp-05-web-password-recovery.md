---
id: WP-05
plan: key-management
title: Add password change, recovery key regeneration and the recovery page to the web app
depends_on: [WP-03, WP-04]
parallel_group: C
status: done
---

# WP-05 — Add password change, recovery key regeneration and the recovery page

## Goal
Web side of G3 and G4 (plan §4.4): Settings sections "Change password" and "Recovery key", the unauthenticated page
`/:locale/recover`, with e2e coverage.

## Context for the implementer
- API from WP-03 (`docs/api.md`): `POST /auth/password`, `PUT /auth/recovery-key`, `POST /auth/recovery/start`,
  `POST /auth/recovery/complete`. Flows and helpers from WP-04 (`accountKeys.ts`, `AuthProvider`, `RecoveryKeyModal`,
  KDF info cache in `localStorage`); primitives from WP-01.
- Flows:
  - **Change password** (current, new, confirm): policy → master(current, cached KDF info) → `unlock {authKey}` to get
    the `wrappedDek` → `unwrapDataKey(…, extractable = true)` → new salt / master / secrets → wrap → `POST /auth/password`
    → store the new session and KDF info. `userKey` is unchanged (same DEK).
  - **New recovery key** (asks the current password): same unlock → unwrap extractable → `generateRecoveryKey` → wrap with the
    recovery KEK → `PUT /auth/recovery-key` → `pendingRecoveryKey` (the modal of WP-04 shows it).
  - **Recovery page** (email, recovery key, new password, confirm): `parseRecoveryKey` (invalid → field error) →
    `recovery/start` → unwrap with the recovery KEK (extractable) → new auth material + a **new** recovery key →
    `recovery/complete` → session stored, `userKey` set, `pendingRecoveryKey` = new key → navigate to home.
    `recovery_failed` → one generic error message.
- Settings view: `apps/web/src/views/settings/Settings.tsx` (grid of label / value). Show "Recovery key created on
  <date>" from the session `user.recoveryKeyCreatedAt` (cache it with the KDF info) and the warning text from WP-04.
- Routing: unauthenticated routes in `apps/web/src/modules/router/components/Router.tsx` (look at `signin` / `signup`);
  add the link "Forgot your password?" under the sign in form (`UnAuth.tsx`) with `useLocalePath()`.
- UI rules: `apps/web/AGENTS.md`.

## Files owned
| File | Change |
|---|---|
| `apps/web/src/modules/auth/services/*` | `changePassword.ts`, `replaceRecoveryKey.ts`, `startRecovery.ts`, `completeRecovery.ts`, `index.ts` |
| `apps/web/src/modules/auth/utils/accountKeys.ts` (+ test) | the three flows |
| `apps/web/src/modules/auth/context/AuthProvider.tsx`, `AuthContext.tsx`, `AuthProvider.test.tsx` | `changePassword`, `replaceRecoveryKey`, `recover` |
| `apps/web/src/views/settings/Settings.tsx`, `settings.scss`, `Settings.test.tsx` | two sections (forms may be components under `modules/auth/components/`) |
| `apps/web/src/modules/auth/components/{changePasswordForm,recoveryKeySection}/*` (+ tests) | create if used |
| `apps/web/src/views/recovery/*` (+ test), `apps/web/src/views/index.ts` | create |
| `apps/web/src/modules/router/components/Router.tsx` (+ route constants file if any) | `/:locale/recover` |
| `apps/web/src/views/unauth/UnAuth.tsx` | "Forgot your password?" link |
| `apps/web/src/i18n/translations/en.ts`, `fr.ts` | strings |
| `apps/web/e2e/fixtures/fakeBackend.ts`, `apps/web/e2e/pages/*` | the four routes, page objects |
| `apps/web/e2e/specs/recovery.spec.ts`, `password-change.spec.ts` | create |

## Steps
1. Services. 2. Flows in `accountKeys.ts`. 3. `AuthProvider` methods. 4. Settings sections. 5. Recovery page + route + link.
6. i18n. 7. e2e fake + specs.

## Tests to write
| Test file | Cases |
|---|---|
| `accountKeys.test.ts` | password change: the new wrappedDek opens to the same DEK with the new password only; recovery: same DEK, new recovery key differs from the old |
| `AuthProvider.test.tsx` | `changePassword` with a wrong current password → error, nothing sent to `/auth/password`; `recover` signs in and sets `pendingRecoveryKey` |
| `Settings.test.tsx` | forms, policy and mismatch errors, success message, recovery date shown |
| `views/recovery/*.test.tsx` | invalid recovery key format → field error without request; `recovery_failed` → generic error |
| `e2e/specs/password-change.spec.ts` | change → sign out → old password fails, new works, preparation readable; no body contains either password |
| `e2e/specs/recovery.spec.ts` | forgot password with the key → new password → data readable → new key shown; the old key is refused; a wrong key → error |

## Out of scope
Server code; e-mail based reset (backlog).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run tsc:e2e
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run test:e2e
```

## Acceptance criteria
- [ ] G3 and G4 met end to end, asserted by e2e.
- [ ] Passwords never in any request body.
- [ ] New strings in both `en.ts` and `fr.ts`.

## Commit
`Add password change and account recovery [key-management/WP-05]`

## Implementation notes (filled by the orchestrator)
- `AuthContext` adds `changePassword`, `replaceRecoveryKey`, `recover` (all return `AuthOutcome`, never throw) and
  `recoveryKeyCreatedAt`; `PendingRecoveryKey.reason` gains `replacement` and `recovery` (one notice each in the modal).
- A wrong current password in Settings never signs out (`runAccountUpdate`, unlike the lock screen); after a password
  change the cached KDF info is the new one (a reload unlocks with the new password, unit + e2e).
- `accountKeys.ts`: `createAccountKeysMaterial` split into `createPasswordKeys` / `createRecoveryKeys` (same checks).
- Extra files touched: `refreshToken.ts` (+ test: recovery date cached with the KDF info), `src/test/render.tsx`,
  `e2e/support/encryption.ts` (`expectSentNowhere`: neither password nor recovery key, old or new, in any body).
- Accepted edge case: if the `PUT /auth/recovery-key` answer is lost after the server saved it, the new key is never
  shown and the old one no longer works (the user regenerates one; recovery still possible with the password).
- e2e fake tokens are not JWTs: the "≠ email" part of the policy is only covered by unit tests.
