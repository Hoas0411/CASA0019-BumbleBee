#!/usr/bin/env bash
# Installs the BumbleBee scoring service on a Raspberry Pi and keeps it running.
#
# Run on the Pi:
#   bash <(curl -fsSL https://raw.githubusercontent.com/Hoas0411/CASA0019-BumbleBee/main/deploy/pi-setup.sh)
#
# What it does
#   1. installs git, Node.js and npm if they are missing
#   2. downloads (or updates) this repository into ~/CASA0019-BumbleBee
#   3. installs the packages the scoring service needs
#   4. asks once for the MQTT password and stores it in /etc/bumblebee-scoring.env (root only)
#   5. creates a systemd service that starts at boot, restarts after a crash,
#      and switches to live Queen Elizabeth Olympic Park weather
#
# Run it again at any time to update the code. Add --reset-password to enter the password again.
set -euo pipefail

REPO_URL="https://github.com/Hoas0411/CASA0019-BumbleBee.git"
APP_DIR="$HOME/CASA0019-BumbleBee"
ENV_FILE="/etc/bumblebee-scoring.env"
SERVICE="bumblebee-scoring"
MQTT_USER="${MQTT_USER:-student}"
MQTT_HOST="${MQTT_HOST:-mqtt.cetools.org}"
MQTT_PORT="${MQTT_PORT:-1884}"
API_PORT="${API_PORT:-3055}"          # not 3000: Grafana often uses it on the lab Pis

echo "== 1/5  tools"
need=()
command -v git  >/dev/null || need+=(git)
command -v curl >/dev/null || need+=(curl)
command -v node >/dev/null || need+=(nodejs)
command -v npm  >/dev/null || need+=(npm)
if ((${#need[@]})); then
  sudo apt-get update
  sudo apt-get install -y "${need[@]}"
fi
major="$(node -p 'process.versions.node.split(".")[0]')"
if ((major < 18)); then
  echo "Node.js $(node -v) is too old: version 18 or newer is needed. Nothing was changed."
  exit 1
fi
echo "node $(node -v), npm $(npm -v)"

echo "== 2/5  code"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$APP_DIR"
fi

echo "== 3/5  packages"
(cd "$APP_DIR/ingestion" && npm install --omit=dev --no-audit --no-fund)

echo "== 4/5  MQTT password"
if sudo test -f "$ENV_FILE" && [ "${1:-}" != "--reset-password" ]; then
  echo "already stored in $ENV_FILE (run again with --reset-password to change it)"
else
  read -r -s -p "MQTT password for user '$MQTT_USER' on $MQTT_HOST (nothing is shown while you type): " pw
  echo
  if [ -z "$pw" ]; then echo "No password entered. Stopping."; exit 1; fi
  enc="$(PW="$pw" node -p 'encodeURIComponent(process.env.PW)')"
  unset pw
  printf 'MQTT_URL=mqtt://%s:%s@%s:%s\nPORT=%s\n' "$MQTT_USER" "$enc" "$MQTT_HOST" "$MQTT_PORT" "$API_PORT" \
    | sudo tee "$ENV_FILE" >/dev/null
  unset enc
  sudo chown root:root "$ENV_FILE"
  sudo chmod 600 "$ENV_FILE"
  echo "stored in $ENV_FILE (readable by root only)"
fi

echo "== 5/5  service"
sudo tee "/etc/systemd/system/$SERVICE.service" >/dev/null <<UNIT
[Unit]
Description=BumbleBee scoring service (weather -> foraging score -> MQTT)
After=network-online.target
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$APP_DIR/ingestion
EnvironmentFile=$ENV_FILE
ExecStart=$(command -v node) server.js
ExecStartPost=/bin/bash $APP_DIR/deploy/switch-to-live.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable "$SERVICE" >/dev/null 2>&1
sudo systemctl restart "$SERVICE"

sleep 4
echo
if systemctl is-active --quiet "$SERVICE"; then
  echo "The scoring service is running."
  curl -fsS -m 10 "http://127.0.0.1:$API_PORT/api/latest" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const p=JSON.parse(s);console.log("score now:",p.foraging.score,"| mode:",p.provenance.mode)}catch(e){console.log("(could not read the current score yet)")}})' \
    || echo "(could not read the current score yet)"
else
  echo "The service did not start. Last lines of its log:"
  sudo journalctl -u "$SERVICE" -n 30 --no-pager
  exit 1
fi
cat <<INFO

Useful commands
  sudo systemctl status $SERVICE        is it running?
  sudo journalctl -u $SERVICE -f        live log (Ctrl+C to leave)
  sudo systemctl restart $SERVICE       restart
  sudo systemctl stop $SERVICE          stop until the next boot
  sudo systemctl disable --now $SERVICE stop and do not start at boot
INFO
