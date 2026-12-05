# Server

Hosted on alwaysdata, account `leonor-app-api` (Small plan).

## Infrastructure (alwaysdata admin)
- **Site**: `leonor-app-api.alwaysdata.net`, type Node.js 20, command `node dist/main.js`, working dir `/home/leonor-app-api/prd/server`.
  Environment variables (incl. secrets) are set in Web → Sites → ⚙ → Environnement.
- **PostgreSQL**: database `leonor-app-api_prd` on `postgresql-leonor-app-api.alwaysdata.net`, user `leonor-app-api`.
- **Redis**: alwaysdata does not provide Redis; it is compiled from source in `/home/leonor-app-api/redis/`
  and run as a service (Avancé → Services) on `services-leonor-app-api.alwaysdata.net:8300`.

## Deployment
Pushing to `main` (production) or `staging` runs `.github/workflows/deploy-server.yml`, which builds the server
and rsyncs it to `$ALWAYSDATA_PATH_PRD/server` (or `$ALWAYSDATA_PATH_DEV/server`) over SSH.
It can also be started manually from the GitHub Actions tab ("Run workflow").

Required GitHub secrets: `ALWAYSDATA_HOST` (`ssh-leonor-app-api.alwaysdata.net`), `ALWAYSDATA_USER` (`leonor-app-api`),
`ALWAYSDATA_SSH_KEY` (private deploy key; its public key is in `~/.ssh/authorized_keys` on the server),
`ALWAYSDATA_PATH_PRD` (`/home/leonor-app-api/prd`), `ALWAYSDATA_PATH_DEV`.

## Database schema
There are no Prisma migrations: apply the schema from `apps/server` with
```
DATABASE_URL="postgresql://leonor-app-api:<password>@postgresql-leonor-app-api.alwaysdata.net:5432/leonor-app-api_prd" pnpm exec prisma db push
```

## Connect to the server
```
ssh leonor-app-api@ssh-leonor-app-api.alwaysdata.net
```
