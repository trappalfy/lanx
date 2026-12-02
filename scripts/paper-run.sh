#!/usr/bin/env bash
# Paper run: the engine on live prices plus simulated traffic, restarted if either stops.
# Keeps the Mac awake. Logs in .run/. Stop with Ctrl+C.
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$root/.run"
bash "$root/scripts/dev-db.sh" up >/dev/null
export DATABASE_URL="${DATABASE_URL:-postgres://lanx@127.0.0.1:5499/lanx}"
export ENGINE_MODE=paper
unset LEDGER_CONTRACT LEDGER_SIGNER_KEY
cd "$root/apps/engine" || exit 1
tsx="$root/apps/engine/node_modules/.bin/tsx"

keep() {
  local pid=""
  trap '[ -n "$pid" ] && kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; exit 0' TERM INT
  while true; do
    "$tsx" "$1" >>"$root/.run/$2.log" 2>&1 &
    pid=$!
    wait "$pid"
    echo "{\"msg\":\"$2 exited with $?, restarting\"}" >>"$root/.run/$2.log"
    sleep 5
  done
}
keep src/index.ts engine &
a=$!
keep src/paper/seed.ts seed &
b=$!
trap 'kill "$a" "$b" 2>/dev/null; wait "$a" "$b"; exit 0' TERM INT
caffeinate -i -w $$ &
wait "$a" "$b"
