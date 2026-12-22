#!/usr/bin/env bash
# Builds the deployable API bundle in .deploy_bundle/server (same script in CI and locally, Git Bash on Windows).
# Expects `pnpm install` to have run. Entry point: `node dist/src/main.js`, started from the bundle folder.
# Usage: bash scripts/build-server-bundle.sh
set -euo pipefail

cd "$(dirname "$0")/.."

BUNDLE=.deploy_bundle/server

echo ">>> types: build"
pnpm --filter @repo/types build

echo ">>> server: prisma generate"
pnpm --filter app-server exec prisma generate

echo ">>> server: build"
pnpm --filter app-server run build

echo ">>> bundle: pnpm deploy into $BUNDLE"
rm -rf .deploy_bundle
mkdir -p .deploy_bundle
pnpm --filter app-server deploy "$BUNDLE" --prod --legacy

mkdir -p "$BUNDLE/dist" "$BUNDLE/prisma" "$BUNDLE/node_modules/.prisma"
cp -r apps/server/dist/* "$BUNDLE/dist/"
cp -r apps/server/prisma/* "$BUNDLE/prisma/"

# pnpm deploy installs @prisma/client without the client generated above: copy it where @prisma/client resolves it
PRISMA_CLIENT_DIR=$(find node_modules -path "*/node_modules/.prisma/client" -type d -print -quit)
if [ -z "$PRISMA_CLIENT_DIR" ]; then
	echo "Generated Prisma client (node_modules/**/.prisma/client) not found" >&2
	exit 1
fi
cp -r "$PRISMA_CLIENT_DIR" "$BUNDLE/node_modules/.prisma/"

# Read by GET /health (unless APP_VERSION is set on the host)
echo "${GITHUB_SHA:-$(git rev-parse HEAD)}" > "$BUNDLE/version.txt"

for required in dist/src/main.js node_modules/.prisma/client version.txt; do
	if [ ! -e "$BUNDLE/$required" ]; then
		echo "Bundle incomplete: $BUNDLE/$required is missing" >&2
		exit 1
	fi
done

echo "Bundle ready in $BUNDLE (version $(cat "$BUNDLE/version.txt"))"
