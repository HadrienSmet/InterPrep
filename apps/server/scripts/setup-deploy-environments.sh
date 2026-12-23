#!/usr/bin/env bash
# One-time, idempotent setup of the GitHub environments used by deploy.yml and smoke-staging.yml
# (docs/deployment.md "One-time setup"). Run from the repo root with gh logged in as a repository admin:
#
#   bash apps/server/scripts/setup-deploy-environments.sh               # everything (asks for the missing secrets)
#   bash apps/server/scripts/setup-deploy-environments.sh --no-secrets  # environments + variables only
#
# Secret values are read from the terminal without echo and piped to gh / curl on stdin: they are never printed,
# passed as command-line arguments or written to disk. Existing secrets are kept (gh cannot read them back).
set -euo pipefail

REPO="${REPO:-HadrienSmet/InterPrep}"
REVIEWER="${REVIEWER:-HadrienSmet}"
ACCOUNT="leonor-app-api"
DB_HOST="postgresql-leonor-app-api.alwaysdata.net"
TUNNEL_PORT=15432
WEB_URL_STAGING="https://stg.interpreter-app.eu"
ENVIRONMENTS=(staging production)
declare -A BRANCH=([staging]=staging [production]=main)
declare -A API_URL=([staging]=https://dev.interpreter-app.eu [production]=https://api.interpreter-app.eu)
declare -A DB_NAME=([staging]=leonor-app-api_dev [production]=leonor-app-api_prd)
# Public values baked into the web build (formerly the netlify.toml branch contexts)
declare -A VITE_API_URL=([staging]=https://dev.interpreter-app.eu [production]=https://api.interpreter-app.eu)
declare -A VITE_S3_URL=([staging]=https://s3.nl-ams.scw.cloud/dev-files-bucket/ [production]=https://s3.nl-ams.scw.cloud/files-bucket/)
declare -A NETLIFY_SITE=([staging]=stg-interpreter-app [production]=interpretor-app)

WITH_SECRETS=1
[ "${1:-}" = "--no-secrets" ] && WITH_SECRETS=0

die() { echo "error: $*" >&2; exit 1; }
step() { echo; echo "== $*"; }

command -v gh > /dev/null || die "gh (GitHub CLI) is required"
command -v node > /dev/null || die "node is required (JSON parsing)"
[ "$(gh api "repos/$REPO" -q .permissions.admin)" = "true" ] \
  || die "the active gh account is not an admin of $REPO (gh auth switch -u <owner>)"

step "Environments"
reviewer_id="$(gh api "users/$REVIEWER" -q .id)"
for env in "${ENVIRONMENTS[@]}"; do
  if [ "$env" = "production" ]; then
    # The owner pushes and approves: self-review must stay allowed
    body="{\"wait_timer\":0,\"prevent_self_review\":false,\"reviewers\":[{\"type\":\"User\",\"id\":$reviewer_id}],"
  else
    body="{"
  fi
  body+="\"deployment_branch_policy\":{\"protected_branches\":false,\"custom_branch_policies\":true}}"
  gh api -X PUT "repos/$REPO/environments/$env" --input - <<< "$body" > /dev/null
  branch="${BRANCH[$env]}"
  if ! gh api "repos/$REPO/environments/$env/deployment-branch-policies" -q '.branch_policies[].name' \
    | grep -qx "$branch"; then
    gh api -X POST "repos/$REPO/environments/$env/deployment-branch-policies" -f name="$branch" -f type=branch > /dev/null
  fi
  echo "$env: branch $branch only$([ "$env" = production ] && echo ", required reviewer $REVIEWER")"
done

step "Variables"
for env in "${ENVIRONMENTS[@]}"; do
  gh variable set API_URL --env "$env" -R "$REPO" --body "${API_URL[$env]}"
  gh variable set DB_HOST --env "$env" -R "$REPO" --body "$DB_HOST"
  gh variable set VITE_API_URL --env "$env" -R "$REPO" --body "${VITE_API_URL[$env]}"
  gh variable set VITE_S3_URL --env "$env" -R "$REPO" --body "${VITE_S3_URL[$env]}"
done
gh variable set WEB_URL --env staging -R "$REPO" --body "$WEB_URL_STAGING"

has_secret() { # <name> [env]
  if [ -n "${2:-}" ]; then
    gh secret list -R "$REPO" --env "$2" --json name -q '.[].name' | grep -qx "$1"
  else
    gh secret list -R "$REPO" --json name -q '.[].name' | grep -qx "$1"
  fi
}
has_variable() { # <name> <env>
  gh variable list -R "$REPO" --env "$2" --json name -q '.[].name' | grep -qx "$1"
}

if [ "$WITH_SECRETS" = 0 ]; then
  step "Skipped (--no-secrets)"
  has_secret ALWAYSDATA_API_TOKEN || echo "missing repository secret ALWAYSDATA_API_TOKEN"
  has_secret NETLIFY_AUTH_TOKEN || echo "missing repository secret NETLIFY_AUTH_TOKEN"
  for env in "${ENVIRONMENTS[@]}"; do
    has_secret MIGRATE_DATABASE_URL "$env" || echo "missing $env secret MIGRATE_DATABASE_URL"
    has_variable ALWAYSDATA_SITE_ID "$env" || echo "missing $env variable ALWAYSDATA_SITE_ID"
    has_variable NETLIFY_SITE_ID "$env" || echo "missing $env variable NETLIFY_SITE_ID (Netlify site ${NETLIFY_SITE[$env]})"
  done
  exit 0
fi
[ -t 0 ] || die "secrets are read from the terminal: run this script in an interactive shell (or use --no-secrets)"

# curl reads the credentials from its config on stdin, so the token never appears in the process list
alwaysdata_get() { # <path>
  printf 'user = "%s account=%s:"\n' "$token" "$ACCOUNT" | curl -fsS -K - "https://api.alwaysdata.com/v1/$1"
}

token=""
need_token=0
has_secret ALWAYSDATA_API_TOKEN || need_token=1
for env in "${ENVIRONMENTS[@]}"; do
  has_variable ALWAYSDATA_SITE_ID "$env" || need_token=1
  has_secret MIGRATE_DATABASE_URL "$env" || need_token=1
done
declare -A SITE_ID=()
if [ "$need_token" = 1 ]; then
  step "alwaysdata API token"
  echo "alwaysdata → Profile → Tokens: token 'github-deploy', restricted to account $ACCOUNT."
  read -rsp "Paste the token (hidden): " token; echo
  [ -n "$token" ] || die "empty token"
  sites="$(alwaysdata_get site/)" || die "the alwaysdata API refused the token"
  if ! has_secret ALWAYSDATA_API_TOKEN; then
    printf '%s' "$token" | gh secret set ALWAYSDATA_API_TOKEN -R "$REPO"
  fi
  # The list may omit the addresses: fetch each site's detail (id, name and addresses only, never its environment)
  site_ids="$(SITES="$sites" node -e '
    for (const s of JSON.parse(process.env.SITES)) console.log(s.id);
  ')"
  summary=""
  for id in $site_ids; do
    summary+="$(alwaysdata_get "site/$id/" | node -e '
      let raw = "";
      process.stdin.on("data", (c) => (raw += c)).on("end", () => {
        try {
          const s = JSON.parse(raw);
          const addresses = (s.addresses || []).map((a) => String(a.address ?? a.name ?? a).toLowerCase());
          console.log([s.id, s.name ?? "", addresses.join(",")].join("\t"));
        } catch { console.log("?\t?\t"); }
      });
    ')"$'\n'
  done
  for env in "${ENVIRONMENTS[@]}"; do
    host="${API_URL[$env]#https://}"
    # An address may carry a path (host/path): compare the host part only
    matches="$(printf '%s' "$summary" | awk -F'\t' -v h="$host" '{
      n = split($3, a, ","); for (i = 1; i <= n; i++) { split(a[i], p, "/"); if (p[1] == h) { print $1; break } } }')"
    if [ "$(printf '%s\n' "$matches" | grep -c .)" != 1 ]; then
      echo "alwaysdata sites (id, name, addresses):"
      printf '%s' "$summary" | sed 's/^/  /'
      die "no single alwaysdata site serves $host: set ALWAYSDATA_SITE_ID of $env by hand"
    fi
    SITE_ID[$env]="$matches"
    if ! has_variable ALWAYSDATA_SITE_ID "$env"; then
      gh variable set ALWAYSDATA_SITE_ID --env "$env" -R "$REPO" --body "${SITE_ID[$env]}"
    fi
    echo "$env: site ${SITE_ID[$env]} ($host)"
  done
fi

for env in "${ENVIRONMENTS[@]}"; do
  has_secret MIGRATE_DATABASE_URL "$env" && continue
  db="${DB_NAME[$env]}"
  step "$env: MIGRATE_DATABASE_URL ($db through the deploy tunnel, localhost:$TUNNEL_PORT)"
  # The site's own DATABASE_URL (alwaysdata site environment), with the host swapped for the tunnel end.
  # Never printed: only "derived" or the reason it could not be
  if url="$(alwaysdata_get "site/${SITE_ID[$env]}/" | DB="$db" PORT="$TUNNEL_PORT" node -e '
    let raw = "";
    // Errors are reduced to a fixed message: JSON / URL errors would echo their input (credentials)
    const fail = (msg) => { console.error(msg); process.exit(1); };
    process.stdin.on("data", (c) => (raw += c)).on("end", () => { try {
      const site = JSON.parse(raw);
      const env = site.environment;
      const vars = {};
      if (typeof env === "string") {
        for (const line of env.split(/\r?\n/)) {
          const i = line.indexOf("=");
          if (i > 0) vars[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"(.*)"$/, "$1");
        }
      } else if (env && typeof env === "object") Object.assign(vars, env);
      if (!vars.DATABASE_URL) fail("no DATABASE_URL in the site environment");
      const u = new URL(vars.DATABASE_URL);
      if (u.pathname.slice(1) !== process.env.DB) fail("the site DATABASE_URL does not point to " + process.env.DB);
      u.hostname = "localhost";
      u.port = process.env.PORT;
      process.stdout.write(u.toString());
    } catch { fail("unexpected site answer or invalid DATABASE_URL"); } });
  ')"; then
    printf '%s' "$url" | gh secret set MIGRATE_DATABASE_URL --env "$env" -R "$REPO"
    url=""
    echo "derived from the site's DATABASE_URL"
    continue
  fi
  echo "Could not derive it: enter the database user (must own every table of $db; $ACCOUNT does today)."
  read -rp "User [$ACCOUNT]: " db_user
  db_user="${db_user:-$ACCOUNT}"
  read -rsp "Password of $db_user (hidden): " db_password; echo
  [ -n "$db_password" ] || die "empty password"
  DB_USER="$db_user" DB_PASSWORD="$db_password" DB="$db" PORT="$TUNNEL_PORT" node -e '
    const e = encodeURIComponent;
    const { DB_USER, DB_PASSWORD, DB, PORT } = process.env;
    process.stdout.write(`postgresql://${e(DB_USER)}:${e(DB_PASSWORD)}@localhost:${PORT}/${DB}`);
  ' | gh secret set MIGRATE_DATABASE_URL --env "$env" -R "$REPO"
  db_password=""
done
token=""

# Netlify: personal access token (repository secret, used by deploy-web) and the site id of each environment, resolved
# from the site name with that token. The token goes to curl on stdin (config), never on a command line.
netlify_get() { # <path>
  printf 'header = "Authorization: Bearer %s"\n' "$netlify_token" | curl -fsS -K - "https://api.netlify.com/api/v1/$1"
}
netlify_token=""
need_netlify=0
has_secret NETLIFY_AUTH_TOKEN || need_netlify=1
for env in "${ENVIRONMENTS[@]}"; do
  has_variable NETLIFY_SITE_ID "$env" || need_netlify=1
done
if [ "$need_netlify" = 1 ]; then
  step "Netlify personal access token"
  echo "Netlify → User settings → Applications → Personal access tokens: token 'github-deploy'."
  echo "(Already stored as NETLIFY_AUTH_TOKEN? Paste it again or any token of the same Netlify team: it is only used"
  echo " to look up the site ids and is stored only if the secret is missing.)"
  read -rsp "Paste the token (hidden): " netlify_token; echo
  [ -n "$netlify_token" ] || die "empty token"
  netlify_get "user" > /dev/null || die "the Netlify API refused the token"
  if ! has_secret NETLIFY_AUTH_TOKEN; then
    printf '%s' "$netlify_token" | gh secret set NETLIFY_AUTH_TOKEN -R "$REPO"
  fi
  for env in "${ENVIRONMENTS[@]}"; do
    has_variable NETLIFY_SITE_ID "$env" && continue
    name="${NETLIFY_SITE[$env]}"
    # ?name= is a substring filter: keep the exact name only
    site_id="$(netlify_get "sites?filter=all&name=$name" | NAME="$name" node -e '
      let raw = "";
      process.stdin.on("data", (c) => (raw += c)).on("end", () => {
        try {
          const ids = JSON.parse(raw).filter((s) => s.name === process.env.NAME).map((s) => s.site_id ?? s.id);
          if (ids.length === 1) console.log(ids[0]);
        } catch {}
      });
    ')" || true
    if [ -z "$site_id" ]; then
      echo "Netlify site '$name' not found with this token."
      read -rp "Site id of $name (Netlify → Site configuration → Site details → Site ID): " site_id
      [ -n "$site_id" ] || die "empty site id"
    fi
    gh variable set NETLIFY_SITE_ID --env "$env" -R "$REPO" --body "$site_id"
    echo "$env: Netlify site $name ($site_id)"
  done
fi
netlify_token=""

step "Done"
gh secret list -R "$REPO" --json name -q '.[].name' | sed 's/^/repository secret: /'
for env in "${ENVIRONMENTS[@]}"; do
  gh secret list -R "$REPO" --env "$env" --json name -q '.[].name' | sed "s/^/$env secret: /"
  gh variable list -R "$REPO" --env "$env" --json name,value -q '.[] | "\(.name)=\(.value)"' | sed "s/^/$env variable: /"
done
