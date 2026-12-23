#!/usr/bin/env bash
# Applies the Prisma migrations of apps/server/prisma/migrations to DATABASE_URL.
# A database created before Prisma Migrate (tables but no _prisma_migrations) is baselined first: 0_init is marked as
# applied only if the database matches it exactly (drift check), otherwise the script aborts without writing anything.
# Inputs (env): DATABASE_URL (target), SHADOW_DATABASE_URL (empty throwaway database, used by the drift check),
# PSQL (optional psql command, default "psql", e.g. "docker exec -i <container> psql" for local dry runs),
# RECONCILE_BASELINE (optional, = the target database name: on drift, apply the non-destructive SQL that turns the
# database into 0_init, then baseline; set only through the manual "reconcile_baseline" input of deploy-server.yml).
# Run by the deploy workflow from the repo root: bash apps/server/scripts/db-migrate.sh
# Agents never run it against a remote database. Never print DATABASE_URL (it contains a password).
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "::error::DATABASE_URL is not set"
  exit 1
fi
if [[ -z "${SHADOW_DATABASE_URL:-}" ]]; then
  echo "::error::SHADOW_DATABASE_URL is not set (empty throwaway database used by the drift check)"
  exit 1
fi

PSQL="${PSQL:-psql}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
SERVER="$ROOT/apps/server"
export PRISMA_HIDE_UPDATE_MESSAGE=1

prisma() {
  pnpm --dir "$SERVER" exec prisma "$@"
}

sql() {
  # Word splitting of $PSQL is intended (it may be a multi-word command).
  # shellcheck disable=SC2086
  $PSQL "$DATABASE_URL" -v ON_ERROR_STOP=1 -tAc "$1" | tr -d '\r'
}

# Step 0 - preflight: only the table owner may ALTER a table, so a user that does not own every table would fail on
# the first real migration.
preflight="$(sql "select current_user || '|' || (select count(*) from pg_tables where schemaname = 'public' and tableowner <> current_user)")"
db_user="${preflight%%|*}"
foreign_tables="${preflight##*|}"
if [[ "$foreign_tables" != "0" ]]; then
  echo "::error::database user '$db_user' does not own $foreign_tables table(s) in schema public. PostgreSQL only lets the table owner run ALTER TABLE, so migrations would fail. Transfer the ownership of every table to '$db_user' or use the owner user in the secret (see docs/deployment.md)."
  exit 1
fi

# Step 1 - baseline a database created before Prisma Migrate.
has_migrations_table="$(sql "select to_regclass('public._prisma_migrations') is not null")"
table_count="$(sql "select count(*) from pg_tables where schemaname = 'public'")"

if [[ "$has_migrations_table" == "t" ]]; then
  echo "_prisma_migrations found: baseline skipped"
elif [[ "$table_count" == "0" ]]; then
  echo "empty database: 0_init will be applied by migrate deploy"
else
  echo "no _prisma_migrations table but $table_count table(s): checking the database against 0_init"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  cp -r "$SERVER/prisma/migrations/0_init" "$TMP/"
  cp "$SERVER/prisma/migrations/migration_lock.toml" "$TMP/"

  set +e
  diff_output="$(prisma migrate diff --from-url "$DATABASE_URL" --to-migrations "$TMP" \
    --shadow-database-url "$SHADOW_DATABASE_URL" --script --exit-code)"
  diff_code=$?
  set -e

  if [[ $diff_code -eq 0 ]]; then
    prisma migrate resolve --applied 0_init
    echo "baselined 0_init"
  elif [[ $diff_code -eq 2 && -n "${RECONCILE_BASELINE:-}" ]]; then
    db_name="$(sql "select current_database()")"
    if [[ "$RECONCILE_BASELINE" != "$db_name" ]]; then
      echo "::error::RECONCILE_BASELINE must equal the target database name ($db_name), nothing was written"
      exit 1
    fi
    # Only statements that keep every row and column: constraints and indexes, nullable columns
    destructive="$(printf '%s\n' "$diff_output" | grep -v '^--' \
      | grep -Ei 'DROP (TABLE|COLUMN|TYPE|SCHEMA|VIEW)|ALTER (COLUMN|TYPE)|RENAME|TRUNCATE|DELETE FROM|UPDATE "|NOT NULL' || true)"
    if [[ -n "$destructive" ]]; then
      echo "::error::the reconciliation SQL is not purely additive, nothing was written. Refused statements:"
      echo "$destructive"
      exit 1
    fi
    echo "reconciling $db_name with 0_init (single transaction):"
    echo "$diff_output"
    # shellcheck disable=SC2086
    printf '%s\n' "$diff_output" | $PSQL "$DATABASE_URL" -v ON_ERROR_STOP=1 --single-transaction -q -f -
    if ! prisma migrate diff --from-url "$DATABASE_URL" --to-migrations "$TMP" \
      --shadow-database-url "$SHADOW_DATABASE_URL" --exit-code > /dev/null; then
      echo "::error::database still differs from 0_init after the reconciliation"
      exit 1
    fi
    prisma migrate resolve --applied 0_init
    echo "reconciled and baselined 0_init"
  elif [[ $diff_code -eq 2 ]]; then
    echo "::error::database differs from 0_init, nothing was written. SQL that would turn the database into 0_init:"
    echo "$diff_output"
    echo "If it only touches constraints, indexes or nullable columns: run the deploy workflow manually with the input reconcile_baseline = <database name> (docs/deployment.md)."
    exit 1
  else
    echo "$diff_output"
    exit "$diff_code"
  fi
fi

# Step 2 - apply pending migrations (Prisma takes an advisory lock).
prisma migrate deploy
