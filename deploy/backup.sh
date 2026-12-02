#!/usr/bin/env bash
# Nightly copy of the database, kept for 14 days. Trading keys in it stay sealed with AGENT_KEY_ENC_KEY,
# which must never be stored next to the copies.
#
#   DATABASE_URL=... [BACKUP_DIR=/var/backups/lanx] backup.sh
set -euo pipefail
: "${DATABASE_URL:?}"
dir="${BACKUP_DIR:-/var/backups/lanx}"
umask 077
mkdir -p "$dir"
out="$dir/lanx-$(date -u +%Y%m%d-%H%M%S).dump"
trap 'rm -f "$out.part"' EXIT
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$out.part"
# A dump that cannot be listed cannot be restored.
pg_restore --list "$out.part" | grep -q 'TABLE DATA public positions' || { echo "the copy has no positions table"; exit 1; }
mv "$out.part" "$out"
find "$dir" -name 'lanx-*.dump' -mtime +14 -delete
echo "$out"
