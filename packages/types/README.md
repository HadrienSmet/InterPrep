# @repo/types

TypeScript types and enums shared by `apps/server` and `apps/web` (files & annotation actions, colors, notes,
vocabulary, folders, serializable DOM shapes).

Consumers import the **built** output (`dist/`), so rebuild after every change:

from root
```
pnpm --filter @repo/types build
```
ou
from project
```
pnpm run build
```

Conventions
- One folder per domain: `src/<domain>/main.ts` (+ sub-folders) re-exported by `src/<domain>/index.ts` and `src/index.ts`.
- `type` aliases with `readonly` fields; enums for discriminants (`DRAWING_TYPES`, `REFERENCE_TYPES`, `GENERATED_RESOURCES`, `ColorKind`).
- The package has no DOM lib: fields typed `File` carry `// @ts-expect-error` on purpose — keep them.
- Changing a type used in persisted data (e.g. `FileAction`, `ActionColor`, `VocabularyTerm`) affects data already stored
  (encrypted actions blobs, JSON columns): keep changes backward compatible or plan a migration with the owner.
