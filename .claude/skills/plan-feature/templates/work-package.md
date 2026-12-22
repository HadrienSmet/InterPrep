---
id: WP-NN
plan: <slug>
title: <short imperative title>
depends_on: []          # e.g. [WP-01]
parallel_group: A       # packages of the same group can run at the same time
status: todo            # todo | in-progress | done | dropped
---

# WP-NN — <title>

## Goal
One or two sentences: the logical change this package delivers. Link the plan sections it implements
(e.g. plan §4 "API", decisions D2, D3).

## Context for the implementer
What a fresh agent must know that is not obvious from `AGENTS.md` and the plan: relevant existing code
(paths + symbols), patterns to copy, pitfalls (encryption, chunking, locale routes, provider order…).

## Files owned
Only these files may be created or modified. Anything else needed → stop and report.
| File | Change |
|---|---|
| `apps/...` | create / modify — what |

## Steps
1. …
2. …

## Tests to write
| Test file | Cases |
|---|---|
| | |

## Out of scope
What not to touch in this package (handled by another package, or a non-goal).

## Verification
```bash
# exact commands; all must pass
```
Manual check, if any: …

## Acceptance criteria
- [ ] …
- [ ] New UI strings in both `en.ts` and `fr.ts` (if any).
- [ ] Docs updated: … (if any).

## Commit
`<Imperative summary> [<slug>/WP-NN]`

## Implementation notes (filled by the orchestrator)
Deviations from the plan, review findings, anything a future reader should know.
