#!/usr/bin/env bash
# Runs src/scripts/wipe-database.ts against a deployed environment (docs/development.md "One-off wipe script"):
# dry run first, then the wipe only if the owner types the database name.
# The database and S3 credentials are read from the alwaysdata site environment through the API token and handed to
# the wipe process as environment variables: never printed, passed as arguments or written to disk.
# Run by the owner only, from the repo root, with gh logged in on the repository:
#
#   bash apps/server/scripts/wipe-environment.sh staging|production
set -euo pipefail

REPO="${REPO:-HadrienSmet/InterPrep}"
ACCOUNT="leonor-app-api"
env_name="${1:-}"
[[ "$env_name" == "staging" || "$env_name" == "production" ]] || { echo "usage: $0 staging|production" >&2; exit 1; }
[ -t 0 ] || { echo "error: run this script in an interactive shell" >&2; exit 1; }

site_id="$(gh variable get ALWAYSDATA_SITE_ID --env "$env_name" -R "$REPO")"
read -rsp "alwaysdata API token (hidden): " token; echo
[ -n "$token" ] || { echo "error: empty token" >&2; exit 1; }

# KEY=VALUE pairs separated by NUL, only the variables the wipe needs
pairs="$(mktemp)"
trap 'rm -f "$pairs"' EXIT
printf 'user = "%s account=%s:"\n' "$token" "$ACCOUNT" \
  | curl -fsS -K - "https://api.alwaysdata.com/v1/site/$site_id/" \
  | node -e '
    const keep = ["DATABASE_URL", "S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_ENDPOINT"];
    let raw = "";
    process.stdin.on("data", (c) => (raw += c)).on("end", () => {
      try {
        const env = JSON.parse(raw).environment;
        const vars = {};
        if (typeof env === "string") {
          for (const line of env.split(/\r?\n/)) {
            const i = line.indexOf("=");
            if (i > 0) vars[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"(.*)"$/, "$1");
          }
        } else if (env && typeof env === "object") Object.assign(vars, env);
        for (const key of keep) if (vars[key]) process.stdout.write(`${key}=${vars[key]}\0`);
      } catch { console.error("unexpected alwaysdata answer"); process.exit(1); }
    });
  ' > "$pairs"
token=""
# @prisma/client loads apps/server/.env without overriding variables that are already set: define every one (empty
# when the site has none) so the local S3_ENDPOINT cannot point the wipe at the local stack.
for key in DATABASE_URL S3_BUCKET S3_REGION S3_ACCESS_KEY S3_SECRET_KEY S3_ENDPOINT; do export "$key="; done
while IFS= read -r -d '' pair; do export "${pair?}"; done < "$pairs"
rm -f "$pairs"
[ -n "${DATABASE_URL:-}" ] || { echo "error: no DATABASE_URL in the $env_name site environment" >&2; exit 1; }

wipe() { pnpm --filter app-server exec ts-node --transpile-only src/scripts/wipe-database.ts "$@"; }

echo "== Dry run ($env_name)"
wipe
echo
read -rp "Type the database name shown above to wipe it (anything else aborts): " confirm
[ -n "$confirm" ] || { echo "aborted, nothing was written"; exit 0; }
wipe --execute --confirm "$confirm"
