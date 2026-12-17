# Coding standards

The authoritative rules are the owner's rule files — read them, they apply to every agent:
- [.kilocode/rules/editing_scope.md](../.kilocode/rules/editing_scope.md) — minimal, scoped changes; ask when unsure
- [.kilocode/rules/formatting.md](../.kilocode/rules/formatting.md) — quotes, arrow functions, semicolons, comments
- [.kilocode/rules/naming_conventions.md](../.kilocode/rules/naming_conventions.md) — explicit names, boolean prefixes
- [.kilocode/rules/typing.md](../.kilocode/rules/typing.md) — `type` over `interface`, `readonly`, `Array<T>`, `Record<K,V>`
- [apps/server/.kilocode/rules/architecture.md](../apps/server/.kilocode/rules/architecture.md) — NestJS module layout
- [apps/web/.kilocode/rules/architecture.md](../apps/web/.kilocode/rules/architecture.md) — frontend folders & modules

This page summarises them and adds conventions observed in the code.

## 1. Scope of changes
- Change only what the task requires. No drive-by refactors, renames, moves, reformatting or dependency updates.
- If other files should change too, say so and ask before editing them.
- Don't invent files, APIs, env vars or tables: use what exists or ask.
- Formatting/typing rules apply to **new or modified lines only**; never reformat untouched code.

## 2. Formatting
- Double quotes `"`; semicolons on statements; braces on control-flow blocks; trailing newline at end of file; LF line endings.
- Arrow functions everywhere possible (components, helpers, callbacks); parentheses around parameters.
- Returned expressions are frequently wrapped in parentheses: `return (value);` — keep that style in files that use it.
- Trailing commas in multi-line objects, arrays and parameter lists.
- **Indentation: tabs (width 4)**, decided by the owner and aligned across `.kilocode/rules/formatting.md`,
  `.editorconfig` and `apps/server/.prettierrc`. Older files still use 4 spaces: when editing them, keep the file's
  indentation for the lines you touch (no formatting-only rewrites). New files use tabs.
- Don't run Prettier or `eslint --fix` on whole files/projects.

## 3. Naming
- Descriptive, unabbreviated names (`user`, not `usr`; `response`, not `res` in new code). No single-letter names except trivial loop counters / math.
- Booleans start with `is`, `has`, `did`, `can`, `should`, `will`.
- Functions are verbs: `getUserProfile`, `buildFoldersStructure`.
- Constants: `UPPER_SNAKE_CASE` (`DEFAULT_LOCALE`, `PDF_TYPE`), often declared with `as const`.
- Enum-like objects: `UPPER_SNAKE_CASE` keys (`HTTP_METHODS.GET`, `LOCAL_STORAGE.token` is the exception).
- Files:
  - web components `PascalCase.tsx` in a `camelCase/` folder, styles `camelCase.scss`, hooks `useX.tsx`, utils/services `camelCase.ts`;
  - server `kebab-case.<kind>.ts` (`color-panel.service.ts`, `upload-chunk.dto.ts`);
  - shared types `packages/types/src/<domain>/main.ts` + `index.ts`.
- Unused variables/params are prefixed with `_` (lint and `noUnused*` rules ignore them).

## 4. TypeScript
- `type` aliases, not `interface` (unless declaration merging is required).
- `readonly` on properties by default.
- `Array<T>`, not `T[]` (new code; older code has both). `Record<K, V>`, not index signatures.
- Explicit types on exported functions, shared shapes and parameters; rely on inference for obvious locals.
- Avoid `any` (allowed by lint config, but prefer specific types or `Record<string, unknown>`).
- Nullable values are explicit: `User | null`.
- Intersection style used across the codebase:
  ```ts
  type Props =
      & { readonly isNew: boolean; }
      & PropsWithChildren;
  ```
- Discriminated unions use `TypedElement<T, E>` = `{ type, element }` (see `packages/types/src/common/dev`).
- Server DTOs are classes (required by class-validator) using `!` for required fields.

## 5. Imports & module boundaries
- Every folder exposes an `index.ts` barrel (`export * from "./X";`). Import from the folder, not deep files,
  when crossing a module boundary (`@/modules/auth`, not `@/modules/auth/context/AuthProvider`).
- Web alias `@/` = `apps/web/src`. Server absolute `src/...` for `common`, relative paths between modules.
- Import groups separated by a blank line, in this order: react/framework → third-party → `@repo/types` →
  app globals → feature modules → parent-relative → local → styles.
- Shared server ⇄ web types belong in `packages/types` (then rebuild it). App-only types stay in the app/module (`types.ts`).

## 6. Comments & docs
- Comment the *why*, not the *what*. Prefer a better name over a comment.
- JSDoc (`/** … */`) on exported types/functions whose purpose isn't obvious (several shared types already do this).
- Keep existing comments unless they become wrong. New comments in English.
- Use `// TODO:` for known follow-ups (existing TODOs mark real gaps — don't remove them without fixing).

## 7. Error handling
- Web services return `CallOutput<T>`; callers check `response.success` and either throw or show a message.
- Server: throw Nest HTTP exceptions with meaningful messages; auth uses snake_case codes mapped by the client to i18n.
- Don't swallow errors silently.

## 8. Styling (web)
- One SCSS file per component, imported in the component file.
- BEM-like class names: `block`, `block__element`, `block--modifier`.
- Use design tokens from `src/app/global.root.scss` (colors `--clr-*`, spacing `--space-*`, radius, sizes, transitions).
  Dark theme values go in the `[data-theme="dark"]` block.
- Global utility classes are in `src/app/global.classes.scss`.
