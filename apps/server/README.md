# app-server

NestJS REST API of the Interpreter's App (auth, workspaces, preparations, PDF metadata & encrypted annotations,
vocabulary, color panels, S3 presigned URLs, DeepL translation).

```bash
cp .env.example .env          # fill it in (see docs/development.md)
pnpm exec prisma generate
pnpm run start:dev            # http://localhost:3000
pnpm run test                 # unit tests
pnpm run build                # dist/
```

- Agent / contributor guide: [AGENTS.md](AGENTS.md)
- API reference: [docs/api.md](../../docs/api.md)
- Database: [docs/database.architecture.md](../../docs/database.architecture.md)
- Deployment (alwaysdata): [docs/deployment.md](../../docs/deployment.md)
