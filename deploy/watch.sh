#!/usr/bin/env bash
# Tells the operator when the engine or the site is down. The engine cannot report its own death,
# so this runs apart from it: every minute on the server, every few minutes from GitHub.
#
#   STATUS_URL=https://lanx.fun/api/status ALERT_WEBHOOK_URL=... [STATE_FILE=/var/lib/lanx/watch] watch.sh
#
# With STATE_FILE: one message when it breaks, a reminder every 30 minutes, one when it is back.
set -uo pipefail
: "${STATUS_URL:?}"
hook="${ALERT_WEBHOOK_URL:-}"
now="$(date +%s)"

if body="$(curl -fsS -m 10 "$STATUS_URL" 2>/dev/null)"; then
  state="$(grep -oE '"state":"[a-z]+"' <<<"$body" | head -1 | cut -d'"' -f4)"
else
  state=unreachable
fi
case "${state:-}" in
  live | paper | paused) bad="" ;;
  offline) bad="the engine is offline" ;;
  unreachable) bad="the status page does not answer" ;;
  *) bad="the status page answered something unexpected" ;;
esac

say() {
  echo "$1"
  [ -n "$hook" ] || return 0
  curl -fsS -m 10 -o /dev/null -H 'content-type: application/json' -d "{\"content\":\"Lanx watch: $1\",\"text\":\"Lanx watch: $1\"}" "$hook" 2>/dev/null || echo "alert not delivered"
}

if [ -z "${STATE_FILE:-}" ]; then
  [ -z "$bad" ] && { echo "ok: $state"; exit 0; }
  say "$bad"
  exit 1
fi

# The file holds when it broke and when it was last reported; no file means all is well.
since="" told=""
[ -f "$STATE_FILE" ] && read -r since told <"$STATE_FILE"
if [ -z "$bad" ]; then
  [ -n "$since" ] && { say "back to normal after $(((now - since) / 60)) min"; rm -f "$STATE_FILE"; }
  exit 0
fi
if [ -z "$since" ] || [ $((now - ${told:-0})) -ge 1800 ]; then
  say "$bad$([ -n "$since" ] && echo ", for $(((now - since) / 60)) min")"
  told="$now"
fi
echo "${since:-$now} $told" >"$STATE_FILE"
