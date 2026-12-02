#!/usr/bin/env bash
# Restores a copy made by backup.sh into an empty database. Stop the engine first.
# Neon adds its own column option, pg_attver, to every copy; no other Postgres accepts it, so it is dropped.
#
#   DATABASE_URL=... restore.sh file.dump
set -euo pipefail
: "${DATABASE_URL:?}"
file="${1:?which copy}"
tables="$(psql "$DATABASE_URL" -Atc "select count(*) from pg_tables where schemaname not in ('pg_catalog', 'information_schema')")"
[ "$tables" = 0 ] || { echo "the database is not empty"; exit 1; }
umask 077
sql="$(mktemp)"
trap 'rm -f "$sql"' EXIT
pg_restore --no-owner --no-privileges --file=- "$file" |
  sed -E '/^ALTER TABLE ONLY [^ ]+ ALTER COLUMN [^ ]+ SET \(pg_attver=[0-9]+\);$/d' >"$sql"
psql "$DATABASE_URL" --quiet --single-transaction --set=ON_ERROR_STOP=1 --file="$sql" >/dev/null
echo "restored $(psql "$DATABASE_URL" -Atc 'select count(*) from positions') positions"
