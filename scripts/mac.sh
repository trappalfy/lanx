#!/usr/bin/env bash
# Runs Lanx on this Mac until it is turned off, and then leaves the Mac as it was.
#
#   bash scripts/mac.sh on      start, or update the running copy to the last commit
#   bash scripts/mac.sh off     stop, save the data into .data/mac, remove everything else
#   bash scripts/mac.sh live 0xWALLET   real money for this one wallet, in a database of its own; asks first
#   bash scripts/mac.sh paper           back to paper; refuses while real positions are open
#   bash scripts/mac.sh status
#
# No system setting is changed. The running copy sits in ~/.lanx, because launchd may not read the
# Desktop, and the jobs are named fun.lanx.* in ~/Library/LaunchAgents.
set -euo pipefail
export LC_ALL=C
root="$(cd "$(dirname "$0")/.." && pwd)"
home="$HOME/.lanx"
agents="$HOME/Library/LaunchAgents"
saved="$root/.data/mac"
before="$root/.run/mac-before"
pg="${LANX_PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
domain="gui/$(id -u)"
jobs="db engine-a engine-b web awake watch backup"
port=5498

log() { echo "[$(date +%H:%M:%S)] $*"; }
loaded() { launchctl print "$domain/fun.lanx.$1" >/dev/null 2>&1; }

sql_in() { (set -a && . "$home/env" && "$pg/psql" "${DATABASE_URL%/*}/$1" -Atqc "$2"); }
has_db() { [ "$(sql_in postgres "select count(*) from pg_database where datname='$1'")" = 1 ]; }
open_real() { # fails, and never says 0, when the database cannot be asked
  local n
  n="$(sql_in postgres "select count(*) from pg_database where datname='lanx_live'")" || return 1
  if [ "$n" = 1 ]; then n="$(sql_in lanx_live "select to_regclass('positions') is not null")" || return 1; fi
  if [ "$n" = t ]; then sql_in lanx_live "select count(*) from positions where not paper and status <> 'closed'"; else echo 0; fi
}

put() { # KEY=value lines into the settings; a bare KEY takes the line out
  local l
  (
    umask 077
    cp "$home/env" "$home/env.new"
    for l in "$@"; do
      grep -v "^${l%%=*}=" "$home/env.new" >"$home/env.tmp" || true
      case "$l" in *=*) echo "$l" >>"$home/env.tmp" ;; esac
      mv "$home/env.tmp" "$home/env.new"
    done
    mv "$home/env.new" "$home/env"
  )
}
paper_env() {
  put "DATABASE_URL=$(. "$home/env" && echo "${DATABASE_URL%/*}/lanx")" ENGINE_MODE=paper ALLOWED_ADDRESSES MIN_BUDGET_USD MAX_BUDGET_USD MAX_TOTAL_OPEN_BUDGET_USD LANX_BUILDER_FEE_F
}

make_db() { # an empty one is filled from the copy saved by the last off
  has_db "$1" && return 0
  sql_in postgres "create database $1"
  if [ -f "$saved/$1.dump" ]; then (set -a && . "$home/env" && DATABASE_URL="${DATABASE_URL%/*}/$1" PATH="$pg:$PATH" bash "$home/app/deploy/restore.sh" "$saved/$1.dump"); fi
}

snapshot() {
  [ -f "$before/taken" ] && return 0
  mkdir -p "$before"
  pmset -g custom >"$before/pmset.txt"
  ls -la "$agents" >"$before/launchagents.txt" 2>&1 || true
  crontab -l >"$before/crontab.txt" 2>&1 || true
  date >"$before/taken"
}

plist() { # name, then launchd keys
  local name="$1" part="${1%-[ab]}"
  cat >"$agents/fun.lanx.$name.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>fun.lanx.$name</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$home/run.sh</string><string>$part</string></array>
<key>StandardOutPath</key><string>$home/logs/$name.log</string>
<key>StandardErrorPath</key><string>$home/logs/$name.log</string>
<key>ExitTimeOut</key><integer>60</integer>
$2
</dict></plist>
P
}

start() { # bootout is not instant, so a fresh bootstrap may need a second try
  for _ in 1 2 3 4 5; do
    launchctl bootstrap "$domain" "$agents/fun.lanx.$1.plist" 2>/dev/null && return 0
    sleep 2
  done
  echo "could not start fun.lanx.$1"
  return 1
}

stop() {
  loaded "$1" || return 0
  launchctl bootout "$domain/fun.lanx.$1" 2>/dev/null || true
  for _ in $(seq 1 70); do loaded "$1" || return 0; sleep 1; done
  echo "fun.lanx.$1 does not stop"
  return 1
}

wait_db() {
  for _ in $(seq 1 60); do "$pg/pg_isready" -q -h 127.0.0.1 -p $port && return 0; sleep 1; done
  echo "the database does not answer"
  return 1
}

on() {
  snapshot
  # Refuse to run beside something else on the same ports.
  if ! loaded web && lsof -nP -iTCP:3100 -sTCP:LISTEN >/dev/null 2>&1; then echo "port 3100 is taken"; exit 1; fi
  if ! loaded db && lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is taken"; exit 1; fi
  (umask 077 && mkdir -p "$home/logs" "$home/backups" "$saved")
  chmod 700 "$home"
  touch "$home/.made-by-lanx"

  if [ ! -f "$home/env" ]; then
    if [ -f "$root/.env.mac" ]; then
      install -m 600 "$root/.env.mac" "$home/env"
      # Real money is switched on by hand every time.
      paper_env
    else
      local pass
      pass="$(openssl rand -hex 24)"
      (
        umask 077
        cat >"$home/env" <<V
LANX_NODE_BIN=$(dirname "$(command -v node)")
LANX_PG_BIN=$pg
DATABASE_URL=postgres://lanx:$pass@127.0.0.1:$port/lanx
ENGINE_MODE=paper
SESSION_SECRET=$(openssl rand -hex 32)
NEXT_PUBLIC_APP_LIVE=true
NEXT_PUBLIC_PRIVY_APP_ID=$(sed -n 's/^NEXT_PUBLIC_PRIVY_APP_ID=//p' "$root/apps/web/.env.local" 2>/dev/null)
LANX_BUILDER_ADDRESS=$(sed -n 's/^ADDRESS=//p;s/^BUILDER_ADDRESS=//p;s/^LANX_BUILDER_ADDRESS=//p' "$root/.env.builder" 2>/dev/null | head -1)
V
      )
    fi
  fi
  set -a
  . "$home/env"
  set +a

  log "code"
  if [ -d "$home/app/.git" ]; then git -C "$home/app" pull -q --ff-only; else git clone -q "$root" "$home/app"; fi
  install -m 700 "$home/app/scripts/mac-run.sh" "$home/run.sh"
  (cd "$home/app" && pnpm install --frozen-lockfile --silent)
  log "site"
  (cd "$home/app/apps/web" && pnpm -s build >"$home/logs/build.log" 2>&1) || { tail -20 "$home/logs/build.log"; exit 1; }

  if [ ! -d "$home/pg" ]; then
    log "database"
    local pw="${DATABASE_URL#*://lanx:}"
    (umask 077 && printf '%s' "${pw%%@*}" >"$home/.pw")
    "$pg/initdb" -D "$home/pg" -U lanx --auth=scram-sha-256 --pwfile="$home/.pw" --encoding=UTF8 --locale=C >/dev/null
    rm -f "$home/.pw"
  fi
  local keep='<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>'
  for j in db engine-a engine-b web awake; do plist $j "$keep"; done
  plist watch '<key>StartInterval</key><integer>60</integer>'
  plist backup '<key>StartCalendarInterval</key><dict><key>Hour</key><integer>4</integer><key>Minute</key><integer>20</integer></dict>'

  loaded db || start db
  wait_db
  make_db lanx
  if [ -f "$saved/lanx_live.dump" ]; then make_db lanx_live; fi
  # One engine at a time, so one of the two always leads.
  for j in engine-b engine-a web awake watch backup; do
    stop $j
    start $j
    [ $j = engine-b ] && sleep 15
  done
  if [ "$ENGINE_MODE" = paper ] && [ "$(open_real)" != 0 ]; then echo "WARNING: $(open_real) real positions are open and nobody looks after them. Run mac.sh live with your wallet."; fi
  status
}

restart_with() { # the two engines and the site, so that none of them keeps the old settings
  for j in watch engine-a engine-b web; do stop $j; done
  "$@"
  # The second engine waits: two of them would make the tables of a new database at once.
  for j in engine-a web; do start $j; done
  for _ in $(seq 1 60); do curl -fsS -m 5 http://127.0.0.1:3100/api/status 2>/dev/null | grep -q "\"mode\":\"$mode\"" && break; sleep 2; done
  for j in engine-b watch; do start $j; done
  status
}

live() {
  local wallet="${1:-}"
  echo "$wallet" | grep -Eqi '^0x[0-9a-f]{40}$' || { echo "which wallet? mac.sh live 0x..."; exit 1; }
  loaded db && [ -f "$home/env" ] || { echo "Lanx is off. First: mac.sh on"; exit 1; }
  echo "Real money. Lanx will trade on $(. "$home/env" && echo "${HL_API_URL:-https://api.hyperliquid.xyz}") for $wallet only,"
  echo "from \$5 to \$50 per position, without the Lanx fee. Nothing is traded until that wallet opens a position."
  read -r -p "Type live to continue: " said
  [ "$said" = live ] || { echo "nothing changed"; exit 1; }
  make_db lanx_live
  mode=live
  restart_with put "DATABASE_URL=$(. "$home/env" && echo "${DATABASE_URL%/*}/lanx_live")" ENGINE_MODE=live "ALLOWED_ADDRESSES=$wallet" MIN_BUDGET_USD=5 MAX_BUDGET_USD=50 \
    MAX_TOTAL_OPEN_BUDGET_USD=100 LANX_BUILDER_FEE_F=0 "AGENT_KEY_ENC_KEY=$(k="$(sed -n 's/^AGENT_KEY_ENC_KEY=//p' "$home/env")" && echo "${k:-$(openssl rand -base64 32)}")"
}

paper() {
  loaded db && [ -f "$home/env" ] || { echo "Lanx is off. First: mac.sh on"; exit 1; }
  [ "$(open_real)" = 0 ] || { echo "$(open_real) real positions are open. Close them first."; exit 1; }
  mode=paper
  restart_with paper_env
}

status() {
  for j in $jobs; do printf '%-9s %s\n' "$j" "$(loaded $j && { launchctl print "$domain/fun.lanx.$j" | awk '/^\tstate =/{print ($3 == "not" ? "waiting for its time" : $3); exit}'; } || echo off)"; done
  curl -fsS -m 10 http://127.0.0.1:3100/api/status 2>/dev/null && echo || echo "the site does not answer"
}

off() {
  if [ -d "$home/pg" ]; then
    loaded db || { start db; }
    wait_db
    local open
    open="$(open_real)"
    if [ "$open" != 0 ] && [ "${1:-}" != --force ]; then
      echo "$open real positions are open. Close them first: without the engine only their stop orders stay."
      exit 1
    fi
  fi
  for j in watch backup awake web engine-a engine-b; do stop $j; done
  if [ -d "$home/pg" ]; then
    # Nothing is removed until the copy is on the disk and can be read.
    (umask 077 && mkdir -p "$saved")
    local out d dbs
    dbs="$(sql_in postgres "select datname from pg_database where datname in ('lanx', 'lanx_live') order by 1")"
    [ -n "$dbs" ] || { echo "no databases found, nothing is removed"; exit 1; }
    for d in $dbs; do
      out="$(set -a && . "$home/env" && DATABASE_URL="${DATABASE_URL%/*}/$d" PATH="$pg:$PATH" BACKUP_DIR="$saved/$d" bash "$home/app/deploy/backup.sh")"
      ln -f "$out" "$saved/$d.dump"
      log "data saved: $out"
    done
    # Not next to the copy: one day it holds the key that opens the trading keys in it.
    install -m 600 "$home/env" "$root/.env.mac"
    stop db
  fi
  for j in $jobs; do rm -f "$agents/fun.lanx.$j.plist"; done
  if [ -f "$home/.made-by-lanx" ]; then rm -rf "$home"; fi
  bash "$root/scripts/dev-db.sh" down >/dev/null 2>&1 || true
  check
}

check() { # the Mac against the snapshot
  local bad=0
  say() { echo "  differs: $1"; bad=1; }
  if launchctl list | grep -q 'fun\.lanx'; then say "launchd jobs"; fi
  if ls "$agents" | grep -q '^fun\.lanx'; then say "files in LaunchAgents"; fi
  if [ -e "$home" ]; then say "$home is still there"; fi
  for p in 3100 $port 5499; do if lsof -nP -iTCP:$p -sTCP:LISTEN >/dev/null 2>&1; then say "port $p is open"; fi; done
  if pgrep -f 'caffeinate -s' >/dev/null; then say "caffeinate runs"; fi
  if [ -f "$before/taken" ]; then
    # The power source decides nothing here; only the stored settings are compared.
    diff -q <(pmset -g custom) "$before/pmset.txt" >/dev/null || say "sleep settings (pmset)"
    diff -q <(crontab -l 2>&1) "$before/crontab.txt" >/dev/null || say "crontab"
    diff -q <(ls "$agents") <(awk 'NR>3{print $NF}' "$before/launchagents.txt") >/dev/null || say "list of LaunchAgents"
  fi
  if [ $bad = 0 ]; then echo "off. The Mac is as it was before ($(cat "$before/taken" 2>/dev/null))."; else echo "off, but see above."; return 1; fi
}

case "${1:-}" in
  on) on ;;
  off) off "${2:-}" ;;
  live) live "${2:-}" ;;
  paper) paper ;;
  status) status ;;
  check) check ;;
  *) echo "usage: mac.sh on | off [--force] | live 0xWALLET | paper | status"; exit 1 ;;
esac
