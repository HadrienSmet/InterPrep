# Implementation plans

Every new feature or significant change is planned here **before** it is coded. A plan records the investigation,
the design, the decisions (and rejected alternatives), the tests, the real-conditions checks and the follow-up,
so that anyone can later understand why and how the code changed. Docs in `docs/` describe how the app works
**now**; plans describe how and why it **got there**.

Agents follow two skills: [plan-feature](../../.claude/skills/plan-feature/SKILL.md) (investigate, write, get
approval, split into work packages) and [implement-plan](../../.claude/skills/implement-plan/SKILL.md)
(orchestrate sub-agents, review — mini fixes only by the orchestrator —, commit, follow up, archive). Templates live next to `plan-feature`.

Planned-later work that no active plan covers yet: [backlog.md](backlog.md).

## Layout

```
docs/plans/
  README.md                      # this file
  2026-12-22-<slug>/             # one folder per active plan (date = creation)
    plan.md                      # the plan (front matter holds the status)
    wp-01-<slug>.md              # one file per work package (omitted for single-package plans)
    wp-02-<slug>.md
  archives/
    README.md                    # one line per archived plan
    2026-11-03-<slug>/           # finished or abandoned plans, moved here unchanged (git mv)
```

## Lifecycle

| Status | Meaning | Who moves it on |
|---|---|---|
| `draft` | Being written / discussed. Nothing committed yet. | Owner approves |
| `approved` | Approved, split into work packages, committed on `feat/<slug>`. | Agent starts implementing |
| `in-progress` | Work packages being implemented, one commit each. | Agent, when all packages are done |
| `monitoring` | Implemented; real-conditions tests and follow-up running (staging, then production). | Owner + agent, when the archiving criteria are met |
| `archived` | Shipped and stable. Folder moved to `archives/`. | — |
| `abandoned` | Dropped; reason in the decision log. Folder moved to `archives/`. | — |

## Rules

- Plan when: new feature; change across several modules or both apps; schema, shared types, endpoint contract, auth,
  encryption, CI/hosting; a refactor the owner asked for. Not for local bug fixes or small tweaks.
- No implementation before the owner approves the plan.
- One commit per work package, tagged `[<slug>/WP-NN]`; `git log --grep "<slug>/"` lists every commit of a plan.
- A plan is never silently rewritten after approval: changes of direction go in its "Decision log".
- Archived plans are not edited any more (except fixing broken links). A later change to the same feature gets a
  new plan that links to the archived one.
