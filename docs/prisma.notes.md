# Applies the committed migrations to the local db (what the deploy workflow does on staging/prod)
npx prisma migrate deploy

# After a schema.prisma change: creates prisma/migrations/<timestamp>_<change>, applies it, regenerates the client
# (pnpm run db:migrate --name <change>; add --create-only to review the SQL first)
npx prisma migrate dev --name <change>

# Checks that schema.prisma and prisma/migrations agree (exit 2 = they differ; also run in CI)
pnpm run db:check "<empty shadow db url>"

# Marks the 0_init baseline as applied on a local db created with db push (only if it matches the schema)
npx prisma migrate resolve --applied 0_init

# Recreates the local db from the migrations and erases all the data that was there
npx prisma migrate reset

# Local experiments only (never against a remote db, never a substitute for a migration)
npx prisma db push

# Check the update
npx prisma studio

# Creates the PrismaCLI based on schema
npx prisma generate
