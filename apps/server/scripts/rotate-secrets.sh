#!/usr/bin/env bash
# Rotates the server secrets of staging and production (JWT secrets, PostgreSQL and Redis passwords) through the
# alwaysdata API, then updates the GitHub MIGRATE_DATABASE_URL secrets. Shows the plan first and applies it only after
# "rotate" is typed. Run by the owner from the repo root, with gh logged in as a repository admin:
#
#   bash apps/server/scripts/rotate-secrets.sh             # plan, then apply on confirmation
#   bash apps/server/scripts/rotate-secrets.sh --dry-run   # plan only
#
# The token is read without echo and handed to node through its environment only (never argv, never printed).
set -euo pipefail
[ -t 0 ] || { echo "error: run this script in an interactive shell" >&2; exit 1; }
read -rsp "alwaysdata API token (hidden): " token; echo
[ -n "$token" ] || { echo "error: empty token" >&2; exit 1; }
ALWAYSDATA_API_TOKEN="$token" exec node "$(dirname "${BASH_SOURCE[0]}")/rotate-secrets.mjs" "$@"
