# Interpretor's App — Documentation

## Goal
### Help interpretors to prepare their meetings
- Extract key ideas
- Retrieve relevant sources
- Create a library of words related to the subject

### Enable interpetors to study vocabulary from specific lexical field in predefined languages
### Help interpetors to share their work

---

## Index

Start with the agent guide at the repo root: [../AGENTS.md](../AGENTS.md).

| Document | Content |
|---|---|
| [architecture.md](architecture.md) | System overview, domain model, main data flows (auth, load/save a preparation, PDF drawing) |
| [security-and-encryption.md](security-and-encryption.md) | Key hierarchy (password, data key, recovery key), what the server can learn, what is / isn't encrypted, auth tokens, invariants, residual risks |
| [api.md](api.md) | REST endpoints of `apps/server` |
| [database.architecture.md](database.architecture.md) | Prisma schema as an ER diagram + notes |
| [development.md](development.md) | Local setup, environment variables, everyday commands |
| [coding-standards.md](coding-standards.md) | Formatting, naming, typing, file organisation |
| [contributing.md](contributing.md) | Git branches, commits, workflow for humans and agents |
| [deployment.md](deployment.md) | CI/CD, hosting (alwaysdata, Netlify, Scaleway S3), database schema updates |
| [known-issues.md](known-issues.md) | Known bugs, security gaps, tech debt |

### Process notes and diagrams
| Document | Content |
|---|---|
| [onboarding.process.md](onboarding.process.md) | Auth / workspace onboarding flowchart |
| [pdfDraw.process.md](pdfDraw.process.md) | How a drawing on a PDF becomes a history action |
| [bucket.notes.md](bucket.notes.md) | S3 bucket CORS configuration |
| [prisma.notes.md](prisma.notes.md) | Prisma CLI cheatsheet |
| [types.notes.md](types.notes.md) | Shared types package |
| [plans/](plans/README.md) | Implementation plans: active ones, and finished ones in `plans/archives/` |
| [prompts/](prompts) | Prompt templates (debug, new feature, refactor) for chat assistants |

## Maintaining these docs
- Docs are written in English, in Markdown; diagrams use Mermaid.
- Update the relevant doc in the same change as the code (new endpoint → `api.md`, new env var → `development.md`
  + `.env.example`, schema change → `database.architecture.md`, new known bug → `known-issues.md`).
- Remove an entry from `known-issues.md` when it is fixed.
