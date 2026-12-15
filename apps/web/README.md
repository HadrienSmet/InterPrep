# web

React 19 + Vite SPA of the Interpreter's App: workspaces, preparations (PDF annotation with client-side encryption),
vocabulary extraction & translation, dictionary.

```bash
cp .env.example .env          # VITE_API_URL=http://localhost:3000
pnpm run dev                  # http://localhost:5173
pnpm run tsc                  # type-check
pnpm run build                # dist/
```

- Agent / contributor guide: [AGENTS.md](AGENTS.md)
- Architecture & data flows: [docs/architecture.md](../../docs/architecture.md)
- Encryption model: [docs/security-and-encryption.md](../../docs/security-and-encryption.md)
- Deployment (Netlify): [docs/deployment.md](../../docs/deployment.md)
