# Known issues & tech debt

Snapshot from a full codebase review (2026-12). Each item: what, where, impact. Fixing any of these is a separate task:
don't fix them opportunistically inside unrelated changes. Remove items once fixed.

## Security

None currently.

## Bugs / correctness

| # | Issue | Where |
|---|---|---|
| B27 | Reported before: under heavy CPU load, the selected PDF of a seeded preparation occasionally never rendered in e2e (≈2/24 stress runs, text layer never shown). **Not reproduced since** the stale-load cancel flag in `PdfFileProvider` and the B24 fix: 0 failures in ≈300 stressed runs (`--repeat-each 5–40`, up to 20 workers, 10× CPU throttling via CDP, specs opening a saved preparation). No root cause was identified in the code path (react-pdf `Document`/`Page` keyed by page, pdf-lib load guarded, file identity stable across the load-key reset). Failed e2e tests now attach the browser console (`browserLogs` fixture) so a recurrence can be diagnosed. Remove this item if it does not come back | `PdfFileProvider` / react-pdf loading |

## Tooling / CI

| # | Issue | Impact |
|---|---|---|
| T12 | Web lint reports 4 `react-refresh/only-export-components` **warnings** (not errors): `FileIcon`, `FoldersDisplayer`, `FileNode`, `FilesLanguagesNode` export an enum / helpers next to their component. Fixing means moving those exports to separate files | Dev-only (fast refresh reloads the whole module); does not fail CI |

## Architecture / tech debt

None currently.

## Ideas noted by the owner
- "will have to look together.ai" (from the former `apps/server/README.md`).
