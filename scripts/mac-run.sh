#!/usr/bin/env bash
# One part of Lanx on a Mac, started by launchd. Installed into ~/.lanx by mac.sh.
set -euo pipefail
home="$HOME/.lanx"
set -a
. "$home/env"
set +a
export PATH="$LANX_NODE_BIN:$LANX_PG_BIN:/usr/bin:/bin:/usr/sbin:/sbin" LC_ALL=C
app="$home/app"

case "${1:-}" in
  db) exec postgres -D "$home/pg" -p 5498 -c listen_addresses=127.0.0.1 -c unix_socket_directories= ;;
  engine) cd "$app/apps/engine" && exec node --import tsx src/index.ts ;;
  web) cd "$app/apps/web" && exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3100 ;;
  # Holds the Mac awake on the charger for as long as this process lives. Changes no setting.
  awake) exec caffeinate -s ;;
  backup) BACKUP_DIR="$home/backups/$ENGINE_MODE" exec bash "$app/deploy/backup.sh" ;;
  watch)
    said="$(STATUS_URL=http://127.0.0.1:3100/api/status STATE_FILE="$home/watch" bash "$app/deploy/watch.sh")"
    [ -z "$said" ] && exit 0
    echo "$(date '+%F %T') $said"
    [ -n "${LANX_NO_ALERT:-}" ] && exit 0
    # The text goes in as an argument, so it is never read as script.
    osascript -e 'on run a' -e 'display alert "Lanx" message (item 1 of a) giving up after 900' -e 'end run' "$said" >/dev/null
    ;;
  *) echo "usage: mac-run.sh db|engine|web|awake|backup|watch"; exit 1 ;;
esac
