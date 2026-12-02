#!/usr/bin/env bash
# Everything that must pass before a release.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/lint-copy.mjs
pnpm -s -r typecheck
pnpm -s -r test
(cd contracts && forge test)
pnpm --filter @lanx/web -s build
