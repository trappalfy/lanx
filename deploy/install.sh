#!/usr/bin/env bash
# Installs or updates the engine on Ubuntu 24.04. Run as root. Starts nothing on the first run:
# fill the files in /etc/lanx, then run it again.
#
#   curl -fsSLO https://raw.githubusercontent.com/trappalfy/lanx/main/deploy/install.sh && bash install.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
repo="${LANX_REPO:-https://github.com/trappalfy/lanx.git}"
export DEBIAN_FRONTEND=noninteractive

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  apt-get update -q && apt-get install -yq ca-certificates curl gnupg
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" >/etc/apt/sources.list.d/nodesource.list
  apt-get update -q && apt-get install -yq nodejs
fi
apt-get install -yq git curl postgresql-common >/dev/null
# pg_dump must not be older than the server.
/usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
apt-get install -yq "postgresql-client-${PG_MAJOR:-17}" >/dev/null
id lanx >/dev/null 2>&1 || useradd --system --home-dir /opt/lanx --shell /usr/sbin/nologin lanx

if [ -d /opt/lanx/.git ]; then git -C /opt/lanx pull -q --ff-only; else git clone -q "$repo" /opt/lanx; fi
cd /opt/lanx
pnpm="$(node -p 'require("./package.json").packageManager')"
npm install -g --silent "$pnpm"
pnpm install --frozen-lockfile --prod --filter '@lanx/engine...'
install -d -o lanx -g lanx -m 0700 /var/backups/lanx
install -d -o root -g lanx -m 0750 /etc/lanx

new=0
make() { [ -f "/etc/lanx/$1" ] || { install -o root -g lanx -m 0640 "$2" "/etc/lanx/$1"; new=1; }; }
make engine.env .env.example
make watch.env <(printf 'STATUS_URL=https://lanx.fun/api/status\nALERT_WEBHOOK_URL=\n')
make backup.env <(printf 'DATABASE_URL=\nBACKUP_DIR=/var/backups/lanx\n')

install -m 0644 deploy/*.service deploy/*.timer /etc/systemd/system/
chmod 0755 deploy/*.sh
systemctl daemon-reload
if [ "$new" = 1 ]; then
  echo "Fill /etc/lanx/engine.env, watch.env and backup.env, then run this again."
  exit 0
fi
systemctl enable --now lanx-engine@a lanx-engine@b lanx-watch.timer lanx-backup.timer
# One at a time, so one of the two always leads.
systemctl restart lanx-engine@b && sleep 15 && systemctl restart lanx-engine@a
systemctl --no-pager --lines=0 status 'lanx-engine@*' lanx-watch.timer lanx-backup.timer || true
