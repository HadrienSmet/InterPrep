---
id: WP-08
plan: key-management
title: Replace the sign in, sign up and recovery pages with one auth page in a modal
depends_on: [WP-05]
parallel_group: D
status: done
---

# WP-08 — Replace the sign in, sign up and recovery pages with one auth page in a modal

## Goal
Owner request (2026-12-22): the three unauthenticated pages (`/:locale/signin`, `/:locale/signup`, `/:locale/recover`)
become **one** page, `/:locale/auth?mode=signin|signup|recover`, whose whole content is a modal on a blurred veil,
with **nothing behind it** (no header, no logo bar, no footer). Switching between sign in, sign up and recovery happens
inside the modal, without leaving the page. Behaviour of the forms (validation, auth flows, redirects) is unchanged.

## Context for the implementer
- Current views: `apps/web/src/views/unauth/UnAuth.tsx` (`Signin`, `Signup`, shared `UnAuthForm`, `getRedirectPath`)
  and `apps/web/src/views/recovery/Recovery.tsx` (WP-05). Both wrap their content in `UnAuthLayout`
  (`apps/web/src/layout/UnAuthLayout.tsx`: `UnauthHeader` + content + `Footer`). These three layout pieces are used
  nowhere else.
- Routing: `apps/web/src/modules/router/components/Router.tsx` (`UNPROTECTED_ROUTES` + root redirects `/signin`,
  `/signup`). `ProtectedRoute.tsx` redirects an anonymous user to `localePath("signin")` with `state: { from: location }`;
  `Signin` reads `location.state.from` to come back after signing in. **This return path must keep working.**
- Modal: `apps/web/src/components/ui/modals/Modal.tsx` (portal into `#portals`, overlay `.modal-overlay` with
  `backdrop-filter: blur`, `persistant` disables overlay click, Escape calls `onClose`). `UnlockLayout` is an example of
  a modal that cannot be closed (`persistant`, `onClose={() => null}`). Because the modal is in a portal, the veil
  colour belongs to the page element under it (or to a modifier of the overlay): prefer styling the page over changing
  the `Modal` API; if a prop is really needed, add an optional one without changing existing behaviour.
- Owner decisions: one route with `?mode=` (default `signin`, unknown value → `signin`); the old paths still work as
  redirects; "nothing in the background" = blurred / darkened veil like the other modals, logo shown in the modal header.
- UI rules: `apps/web/AGENTS.md`. Locale-aware navigation: `useLocalePath` / `useLocaleNavigate`.

## Files owned
| File | Change |
|---|---|
| `apps/web/src/views/auth/` (new: `Auth.tsx`, `auth.scss`, `index.ts`, `Auth.test.tsx`) | the page: reads `mode` from the query, renders the always-open modal (logo + form of the mode) |
| `apps/web/src/views/unauth/*` | `Signin` / `Signup` become forms without `UnAuthLayout` used by `Auth`; mode links switch `?mode=` instead of linking to other routes; tests moved / adapted |
| `apps/web/src/views/recovery/*` | same for the recovery form ("Back to sign in" switches the mode) |
| `apps/web/src/views/index.ts` | exports |
| `apps/web/src/modules/router/components/Router.tsx` | single `auth` route; `:locale/signin|signup|recover` and root `/signin`, `/signup` redirect to `auth?mode=…`, **keeping `location.state`** |
| `apps/web/src/modules/router/components/ProtectedRoute.tsx` (+ test) | redirect to `auth` (mode signin) with `state.from` |
| `apps/web/src/layout/UnAuthLayout.tsx`, `layout/header/UnAuthHeader.tsx`, `layout/footer/*`, `layout/index.ts`, `layout/header/index.ts`, `layout/header/header.scss` (`.unauth-header` rules only) | delete the dead pieces |
| `apps/web/src/i18n/translations/{en,fr}.ts` | only if a new string is needed (e.g. an accessible name for the dialog) |
| `apps/web/e2e/pages/AuthPage.ts`, `e2e/pages/RecoveryPage.ts` | `goto…` use `/auth?mode=…` |
| `apps/web/e2e/specs/{auth,i18n,recovery}.spec.ts` | URL assertions (`/\/en\/auth(\?mode=signin)?$/` style); add the cases below |
| `apps/web/AGENTS.md` | the `renderWithProviders` example route (`/fr/signin`) |

## Steps
1. Extract the forms out of `UnAuthLayout` (keep component names and behaviour; adjust spacing so they fit a modal:
   the forms are laid out today with `width: 50%` and large paddings for a full page).
2. Create `views/auth/Auth.tsx`: `useSearchParams` → mode; renders a full-viewport page (veil) + `Modal isOpen persistant
   onClose={noop}` containing the `Logo` and the form of the mode. Mode links call `setSearchParams({ mode })`
   (history push, so the back button returns to the previous mode) and **preserve `location.state`** (the `from` of
   `ProtectedRoute`), e.g. `navigate({ search }, { state: location.state })`.
3. Router: replace the three routes with `auth`; add redirect routes for the old paths (`<Navigate to="../auth?mode=…"
   state={location.state} replace />` through a tiny component, or equivalent); root `/signin`, `/signup` →
   `/${DEFAULT_LOCALE}/auth?mode=…`.
4. `ProtectedRoute`: `localePath("auth")` (no mode needed: default is signin).
5. Delete `UnAuthLayout`, `UnauthHeader`, `Footer` and their styles/exports once nothing imports them (`git grep`).
6. Update unit tests and e2e page objects / specs; update the `apps/web/AGENTS.md` example.

## Tests to write
- `Auth.test.tsx`: no `mode` → sign in form; `mode=signup` → sign up form; `mode=recover` → recovery form; unknown mode →
  sign in; each switch link changes the form and the URL query; no header / footer / app navigation rendered; Escape does
  not close the modal.
- `ProtectedRoute.test.tsx`: anonymous → `/fr/auth`, `state.from` kept.
- Router redirects (unit or e2e): `/en/signin` → `/en/auth?mode=signin`, `/en/signup` → `…?mode=signup`, `/en/recover`
  → `…?mode=recover`, `/signin` → `/en/auth?mode=signin`.
- e2e: deep link to a protected page → auth modal → switch to sign up and back → sign in → lands on the deep link
  (the `from` state survives a mode switch). Existing auth / recovery / i18n specs green.

## Out of scope
- `UnlockLayout` (already a modal over the app) and `RecoveryKeyModal`: unchanged.
- Form logic, auth flows, wording (except a possible dialog name), mobile layout of `Modal` (`min-width: 670px`).
- `docs/` (WP-06 describes the final state, including the `/auth` route).

## Verification
```bash
pnpm --filter web run tsc
pnpm --filter web run lint
pnpm --filter web run test
pnpm --filter web run build
pnpm --filter web run test:e2e
```
Manual (`pnpm --filter web run dev`): `/en/auth`, the three modes, light and dark theme, FR / EN, a deep link while
signed out, sign out from the app.

## Acceptance criteria
- [ ] One unauthenticated page; its only visible content is the modal on a blurred veil (no header, logo bar or footer behind it).
- [ ] Sign in, sign up and recovery are reachable from each other inside the modal; the URL reflects the mode.
- [ ] Old URLs (`/:locale/signin|signup|recover`, `/signin`, `/signup`) still land on the right mode.
- [ ] After a redirect from a protected page, signing in (even after switching modes) returns to that page.
- [ ] `UnAuthLayout`, `UnauthHeader` and `Footer` are gone; nothing else changed in the authenticated layout.

## Commit
`Replace the unauthenticated pages with one auth modal [key-management/WP-08]`

## Implementation notes (filled by the orchestrator)
- `views/auth/Auth.tsx` reads `?mode=` (missing or unknown → `signin`) and renders an always-open `persistant` `Modal`
  (logo + the form of the mode). The veil is the page itself (`.auth-page`, `--clr-bg-dark`) under the overlay's blur;
  the `Modal` API is unchanged.
- Mode links are `AuthModeLink` (`views/unauth/AuthModeLink.tsx`, also exports `AUTH_MODES` / `AuthMode`): a `Link` to
  `{ search: "?mode=…" }` with `state={location.state}`, so ProtectedRoute's `from` survives every switch and each switch
  is a history entry.
- Old URLs (`/:locale/signin|signup|recover`, `/signin`, `/signup`) go through `AuthRedirect` in `Router.tsx`, which
  forwards `location.state` with `replace`. `ProtectedRoute` redirects to `localePath("auth")`.
- `UnAuthLayout`, `UnauthHeader`, `Footer` and `.unauth-header` deleted; the forms lost their full-page width and
  paddings. `.app-brand` in `header.scss` is now unused (left in place, owner's rule).
- e2e race found in review: react-router changes the URL before the new mode renders, so a spec that fills a form right
  after a URL assertion can type into the previous form. Specs wait for the mode's heading before filling.
- Tests: `Auth.test.tsx` (9 cases), e2e for the six old-URL redirects, Back between modes and `from` surviving a mode
  switch. Web: 627 unit tests, 46/46 e2e (twice).
