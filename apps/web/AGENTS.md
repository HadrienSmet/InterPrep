# apps/web — Agent guide

React 19 + Vite 6 SPA. Package name: `web`. Read the root [AGENTS.md](../../AGENTS.md) first.
Architecture rules written by the owner: [.kilocode/rules/architecture.md](.kilocode/rules/architecture.md).

## Layout

```
index.html                 # #root (app) and #portals (modals / context menus)
public/cmaps/, standard_fonts/, wasm/, iccs/  # pdf.js assets copied from pdfjs-dist (checked by src/workers/pdfConfig.test.ts)
public/_redirects          # Netlify SPA fallback
src/main.tsx               # createRoot (React.StrictMode) + i18n init
src/app/                   # App.tsx (global providers) + global SCSS (root variables, tags, utility classes)
src/components/            # global reusable UI (ui/: Button, Input, Modal, Select, Tabs, Toggler, Loader, ContextMenu…)
src/contexts/              # global contexts (theme, contextMenu) + utils/getContextError
src/hooks/                 # global hooks (useWindowSize, useLocale, useCssVariable)
src/i18n/                  # i18next setup, SUPPORTED_LOCALES (en, fr), translations/en.ts + fr.ts
src/layout/                # page chrome (Layout with AppHeader/navigation); pages put their own header content (tabs, title) through useAppHeader().setViewNode
src/utils/                 # generic helpers: services/call (HTTP client), crypto/, compression/, languages/, colors…
src/views/                 # one folder per page/route (Home = workspaces + colour panels tabs, Preparations, Dictionary, Settings, WorkSpaceCreator, Auth = the unauthenticated modal with the UnAuth / Recovery forms, NotFound)
src/modules/<feature>/     # feature modules (see below)
src/workers/pdfConfig.ts   # pdf.js worker, bundled from pdfjs-dist (pinned to react-pdf's exact version)
```

Feature modules: `auth`, `colorPanel`, `files`, `folders`, `pdf`, `preparations`, `resizableLayout`, `router`,
`translate`, `vocabulary`, `workspace`. A module mirrors `src/`: `components/`, `contexts/` (or `context/`),
`hooks/`, `services/` (or `service/`), `utils/`, `types.ts`, `wrapper(s)/`, and an `index.ts` barrel.

## Provider tree (order matters — a hook used outside its provider throws `getContextError`)

```
App: ThemeProvider > ToastProvider > AuthProvider > ResizableLayoutProvider > ContextMenuProvider > ColorPanelWrapper > Router
ProtectedRoute: AppHeaderProvider > ColorPanelsProvider > WorkspacesProvider > WorkspaceWrapper > PreparationsProvider > DictionaryProvider > (UnlockLayout + RecoveryKeyModal + page)
PreparationWrapper: FoldersManagerProvider > FoldersActionsProvider > VocabularyWrapper > PreparationProvider > PdfWrapper
PdfWrapper: PdfFileProvider > PdfHistoryProvider > PdfToolsProvider > PdfCanvasProvider > PdfNotesProvider
```
Error feedback: `useToast().showToast({ message: t("...") })` shows a floating alert top right (`components/ui/toast`,
auto-dismissed after 6 s); an async action must always stop its loader (`try / finally`) and tell the user when it fails.

Data flows (load/save, encryption, PDF drawing): [docs/architecture.md](../../docs/architecture.md).

## Routing

- Every route is prefixed by a locale: `/:locale/...` (`LocaleLayout` validates it against `SUPPORTED_LOCALES` and sets i18n language).
- Protected routes are wrapped in `ProtectedRoute`; pages with the main chrome are children of `<Layout />`.
- Navigate with `useLocaleNavigate()` and build links with `useLocalePath()` — never hard-code `/en/...`.
- Secondary state lives in short query params defined in `src/utils/url.ts` (`fp` file path, `pi` page index,
  `pid` preparation id, `t` term, `v` view).
- Routes are declared in `src/modules/router/components/Router.tsx`.

## Conventions (observed in the code — follow them)

- **Components**: arrow functions, **named exports** (no default export), one component per folder:
  `componentName/ComponentName.tsx` + `componentName.scss` + `index.ts` (`export * from "./ComponentName";`).
  Props type named `XProps`, fields `readonly`. Return values wrapped in parentheses: `return (<div />);`.
- **Contexts**: `XContext.tsx` (type + `createContext<T | null>(null)` + `useX()` hook that throws
  `getContextError("useX", "XProvider")`) and `XProvider.tsx` (state + `value` object). Re-exported through `index.ts`.
- **Services** (API calls): one function per file in `services/`, built on `call<T>()` from `@/utils`, which returns
  `CallOutput<T>` = `{ success: true, data } | { success: false, message }`. Route builders in `services/const.ts`.
  Some modules export services as a namespace: `export * as FILES from "./services"`, `export * as VOCABULARY …`
  → use `FILES.getActions(...)`.
- **Imports**: alias `@/` = `src/`. Order: react → third-party → `@repo/types` → `@/` globals → `@/modules/...` →
  parent-relative → local → `.scss` last, groups separated by blank lines.
- **Styling**: plain SCSS imported by the component, BEM-like class names (`unlock-layout__header`), design tokens as CSS
  variables in `src/app/global.root.scss` (`--clr-*`, `--space-*`, `--radius-*`, `--size-*`…). Dark theme overrides live
  under `[data-theme="dark"]` in the same file. Use variables, not raw colours/sizes.
- **Form controls (design system)**: never render a raw `<button>`, `<input>` or `<select>` in a feature; use
  `src/components/ui`: `Button` (`variant` primary = outlined / filled / secondary / ghost, `size` s | m, `isSelected` for toggles;
  always sized to its content, never stretched or centred: put a form's buttons last in a `FormActions`, which aligns
  them at its bottom right, secondary action first),
  `IconButton` (icon only, `title` required = accessible name shown in a custom `Tooltip`, never a native
  `title` attribute; `variant` ghost | floating), `Tooltip` + `useTooltip` (for other icon-only triggers), `Input`, `InputStyleLess`
  (inline editing), `SecureInput`, `SearchInput`, `Checkbox`, `Select` / `LanguageSelect` / `LocaleSelect` (custom
  listbox in `#portals`, `onChange(value)`, search field above 10 options; e2e: `pickOption` in `e2e/support/select.ts`).
  Shared sizes and colours are the `--control-*` tokens. Exceptions: clickable surfaces with their own look (PDF text
  overlays, notes, table cells/headers, colour swatches, side navigation, tabs).
- **i18n**: `const { t } = useTranslation();` and add keys to **both** `src/i18n/translations/en.ts` and `fr.ts`
  (same structure). Server error codes are mapped under `auth.errors.*`.
- **Icons**: `react-icons` (e.g. `react-icons/md`).
- **Local storage keys** are centralised in `src/utils/localStorage.ts` (`LOCAL_STORAGE`). Don't introduce raw keys.
- **Crypto**: `userKey` (`useAuth()`) is the account's data key (DEK), non-extractable, in memory only; never send it,
  a password, a recovery key or decrypted content to the server (only `authKey` / `recoveryAuth` are sent; only v2
  accounts exist). Key hierarchy helpers: `src/utils/crypto/keys.ts` (Argon2id, HKDF, `dek:v1:` wrapping) and
  `recoveryKey.ts`; their orchestration: `src/modules/auth/utils/accountKeys.ts` and `AuthProvider`; password policy:
  `src/utils/password.ts`.
  **Every encrypted value is bound to its location** (AAD): every helper takes a `CipherContext` built with
  `CIPHER_CONTEXTS.*` (`src/utils/crypto/cipherContext.ts`: `workspaceName(id)`, `preparationTitle`, `fileName`,
  `filePath`, `fileContent`, `fileActions`, `translation(termId, locale)`, `occurrenceText` / `occurrenceFilePath(termId,
  pdfFileId, pageIndex)`, `colorPanelName`, `colorSwatchName`), so a new row needs its id **before** encryption:
  generate it with `crypto.randomUUID()` and send it in the create request (files get theirs at drop, a new term is
  bound to its `clientId`, which becomes its id). Builders throw on a non-UUID-v4 id. Encrypt with helpers from `@/utils`
  (`encryptField(key, value, context)` for names / titles / paths, `encryptActions(key, actions, fileId)`,
  `encryptPdfFile(file, key, fileId)`, `encryptVocabularyTermsForApi`) and decrypt with `decryptField` /
  `decryptActions` / `decryptPdfFile` / `decryptVocabularyTermsFromApi`: only `enc:v2:` envelopes (and PDFs) of that
  exact location are readable; any other non-empty value (v1 envelope, `{iv, payload}` JSON, plaintext) throws
  `UnreadableCipherError`. Never add a v1 or plaintext reading path back. While locked, `getLockedFieldValue` shows `""`.
  To show a list, prefer the tolerant variants (`decryptFieldOrPlaceholder(key, value, placeholder, fieldKey, context)`,
  `decryptVocabularyTermsFromApiSafely`) with `t("commons.unreadableItem")` so one unreadable value doesn't break the
  whole list; pass the field key (`UNREADABLE_FIELD_KEYS.*`, the AAD string of the location) and the context lazily
  (`() => …`) so an invalid id gives the placeholder instead of throwing. In any new save path call
  `restoreUnreadableField` and send an unreadable raw value **unchanged** (never through `encryptField`, which would
  launder an injected value into a genuine envelope), so the placeholder is never saved over the real value (S8).
  Read [docs/security-and-encryption.md](../../docs/security-and-encryption.md).

## Commands (from `apps/web`)

```bash
pnpm run dev       # vite dev server (needs VITE_API_URL, see .env.example)
pnpm run tsc       # type-check (tsc -b --noEmit)
pnpm run build     # tsc -b && vite build → dist/
pnpm run preview   # serve the build
pnpm run test      # unit tests (vitest run)
pnpm run test:watch
pnpm run test:cov  # coverage report → coverage/ (git-ignored)
pnpm run test:e2e  # Playwright e2e (builds the app, mocked API); first time: pnpm exec playwright install chromium
pnpm run tsc:e2e   # type-check e2e/ (own tsconfig)
pnpm run lint      # ESLint (check only), must report zero errors: it gates CI (covers src/, tests and e2e/)
```

## Testing

Vitest + Testing Library, configured in the `test` block of `vite.config.ts` (jsdom by default, `@/` alias shared with the app).

- **Location & naming**: co-locate `x.test.ts(x)` next to the file under test. Shared helpers live in `src/test/`
  (excluded from coverage, never imported by app code, not part of the bundle).
- **Setup** (`src/test/setup.ts`): registers jest-dom matchers, then after each test unmounts React trees and clears
  `localStorage` / `document.body`. Mocks, stubbed globals and env vars are restored automatically
  (`restoreMocks`, `unstubGlobals`, `unstubEnvs`), so stub per test (`vi.stubGlobal("fetch", ...)`, `vi.stubEnv("VITE_API_URL", ...)`).
- **Environment**: pure logic that needs Node's web APIs (`Blob.stream`, `CompressionStream`, `File`) starts with
  `// @vitest-environment node` — jsdom's `Blob` has no `stream()`, so gzip helpers fail under jsdom.
- **Components** (`src/test/render.tsx`): `renderWithProviders(ui, { route: "/fr/auth?mode=signup", auth })` wraps the UI in
  `ThemeProvider`, `ToastProvider`, an `AuthContext` value (`makeAuthValue({ ... })` with `vi.fn()` actions), `I18nextProvider` and a
  `MemoryRouter` with the app's `/:locale/*` route; it switches i18n to the route locale and creates the `#portals` node used by `Modal`.
  `LocationDisplay` (`data-testid="location"`) exposes the current pathname for navigation assertions;
  `createRouterWrapper(path)` is the router-only wrapper for `renderHook`. Query by role / label / visible text, interact with `userEvent`.
- **Network**: never real calls. Stub `fetch` (or `vi.mock` the module's `services`) and return `new Response(...)`.
- **Domain fixtures** (`src/test/fixtures.ts`): `makeVocabularyTerm`, `makeNote`, `makePdfMetadata`, `makeFileAction` — override only what the test is about.
- **Crypto policy**: tests in `src/utils/crypto` pin the encryption contract (AES-GCM 256, 12-byte IV, AAD
  `leonor/enc/v2:<Table>:<rowKey…>:<column>[:<locale>]` of `cipherContext.ts`, `enc:v2:` envelopes for strings,
  occurrence texts and annotations, `iv ‖ ciphertext ‖ tag` for PDFs; key hierarchy: Argon2id via `hash-wasm`, HKDF
  `info` strings, `dek:v1:` wrapping, recovery key encoding) with vectors computed independently (Node's crypto with
  `setAAD`, the server's native `argon2`) in `src/test/crypto.ts` (`TEST_ROW_ID`, `*_V2` vectors). Passwords are
  NFC-normalised before Argon2id. If one of them fails, the change breaks existing user data:
  **fix the code, never the vector**.
  Use `importTestKey()` (raw import, fast) unless the derivation itself is under test, and `useFixedIv()` for deterministic ciphertexts.
- **Known bugs** found by tests are documented with `it.todo` / `it.skip` and a comment pointing to [docs/known-issues.md](../../docs/known-issues.md) — don't delete them, enable them when fixing the bug.

### End-to-end (Playwright, `e2e/`)

Full description: [docs/development.md](../../docs/development.md#web-e2e-tests).
- Specs in `e2e/specs/*.spec.ts` (vitest only picks `src/**/*.test.ts(x)`), page objects in `e2e/pages/`, fixtures in
  `e2e/fixtures/` (`test` from `fixtures/test.ts`: `backend`, `user`, `signIn()`, page objects).
- The API and S3 are an in-memory fake (`fixtures/fakeBackend.ts`) routed in the browser: when you change an endpoint
  or its payload, update the fake in the same change. Every other non-local request fails the test.
- Seed state with `backend.seedAccount` / `seedPreparation` (`fixtures/seeds.ts`), already encrypted with the user's key;
  assert what the server received with `fixtures/crypto.ts` (decrypt) and `expectNothingInClear`.
- Query by role / label / text with labels from `support/i18n.ts` (the app's `en.ts` / `fr.ts`); a `data-testid` only
  if nothing accessible exists. Prefer adding an accessible name (`title` / `aria-label`) to icon buttons.
- Known bugs: `test.fixme` (timing-dependent) or `test.fail` (deterministic) + the known-issue id.

## Gotchas

- `tsconfig.app.json` has `noUnusedLocals` / `noUnusedParameters`: prefix intentionally unused vars with `_`.
- `react-hooks/exhaustive-deps` is disabled: many effects intentionally have partial deps; don't "fix" them blindly.
- `PdfToolsProvider` keeps the tool actions; its DOM-bound logic lives in `pdf/hooks` (`useTextSelection`,
  `useCustomCursor`, `useVocabularyLanguageConfirmation`, unit-tested with jsdom): put new DOM listeners there.
- `@repo/types` declares `File` with `// @ts-expect-error` because the package has no DOM lib — keep those comments.
- `PdfHistoryProvider` and `FoldersManagerProvider` are stateful and fragile (undo/redo history, folder diffing).
  Their pure logic lives in tested modules (`pdf/contexts/history/historyState.ts`, `folders/contexts/manager/foldersTree.ts`,
  `pdf/contexts/tools/utils/actionBuilders.ts`): put new logic there, keep the providers as wiring. Still test manually in
  the browser (load a preparation, annotate, undo/redo, save, reload, unlock).
- StrictMode is on: in development effects run twice on mount and state updaters are called twice. Updaters must be pure
  (never mutate the previous state or a closure variable), "fetch once" effects need a ref guard (see `AuthProvider`,
  `WorkspacesProvider`), async effects that set state need a cancel flag (see `PdfFileProvider`).
- Saving a preparation is not atomic: see [docs/architecture.md](../../docs/architecture.md#43-failures-not-atomic).
