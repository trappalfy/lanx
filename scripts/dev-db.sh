#!/usr/bin/env bash
# Local Postgres for development, isolated in .pgdata on port 5499.
# Does not touch any other Postgres on this machine.
set -euo pipefail
export LC_ALL=C

root="$(cd "$(dirname "$0")/.." && pwd)"
bin="${LANX_PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
data="$root/.pgdata"
port=5499

case "${1:-}" in
  up)
    if [ ! -d "$data" ]; then
      "$bin/initdb" -D "$data" -U lanx --auth=trust --encoding=UTF8 --locale=C >/dev/null
    fi
    if ! "$bin/pg_ctl" -D "$data" status >/dev/null 2>&1; then
      "$bin/pg_ctl" -D "$data" -l "$data/server.log" -o "-p $port -c listen_addresses=127.0.0.1 -c unix_socket_directories=" -w start
    fi
    "$bin/createdb" -h 127.0.0.1 -p $port -U lanx lanx 2>/dev/null || true
    echo "DATABASE_URL=postgres://lanx@127.0.0.1:$port/lanx"
    ;;
  down)
    "$bin/pg_ctl" -D "$data" -m fast stop
    ;;
  *)
    echo "usage: dev-db.sh up|down"
    exit 1
    ;;
esac
