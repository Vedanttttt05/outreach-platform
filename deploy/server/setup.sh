#!/usr/bin/env bash
# Sets up (or updates) the app on a Linux box or WSL as a systemd service that starts on boot and restarts
# if it crashes. Run it from anywhere inside the unpacked app; deploy/to-server.ps1 on the laptop does that.
# Which autopilot tasks this box runs comes from AUTOPILOT_TASKS in its .env (send,inbox for the sender).
set -euo pipefail

cd "$(dirname "$0")/../.."
APP_DIR=$(pwd)
SERVICE=cold-email

[ -f .env ] || { echo "No .env in $APP_DIR: copy the laptop's .env here first (deploy/to-server.ps1 does)." >&2; exit 1; }

if [ "$(ps -p 1 -o comm= | tr -d ' ')" != "systemd" ]; then
  cat >&2 <<'EOF'
systemd isn't running, so nothing can start the app on boot. On WSL, add this to /etc/wsl.conf:

  [boot]
  systemd=true

then run `wsl --shutdown` in Windows, open WSL again and run this script again.
EOF
  exit 1
fi

# The system's Node.js when it's recent enough, else an official build in ~/.local (nothing system-wide changes).
NODE_MAJOR=24
NODE_DIR="$HOME/.local/node-v$NODE_MAJOR"
if [ -x "$NODE_DIR/bin/node" ]; then
  export PATH="$NODE_DIR/bin:$PATH"
elif ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; then
  case "$(uname -m)" in
    x86_64) ARCH=x64 ;;
    aarch64) ARCH=arm64 ;;
    *) echo "No Node.js 22+ here, and no build for $(uname -m): install it, then run this again." >&2; exit 1 ;;
  esac
  DIST="https://nodejs.org/dist/latest-v$NODE_MAJOR.x"
  SUMS=$(curl -fsSL "$DIST/SHASUMS256.txt")
  LINE=$(grep -E "  node-v[0-9.]+-linux-$ARCH\.tar\.gz$" <<<"$SUMS")
  FILE=${LINE##* }
  echo "Installing ${FILE%.tar.gz} in $NODE_DIR..."
  TMP=$(mktemp -d)
  curl -fsSL "$DIST/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && sha256sum --check --quiet <<<"$LINE")
  mkdir -p "$NODE_DIR"
  tar -xzf "$TMP/$FILE" -C "$NODE_DIR" --strip-components=1
  rm -rf "$TMP"
  export PATH="$NODE_DIR/bin:$PATH"
fi
NODE=$(command -v node)
npm ci --no-audit --no-fund

mkdir -p data logs
chmod 600 .env
npx prisma migrate deploy

echo "Installing the $SERVICE service (needs sudo)..."
sudo tee /etc/systemd/system/$SERVICE.service >/dev/null <<EOF
[Unit]
Description=Cold email app and autopilot (tasks: AUTOPILOT_TASKS in $APP_DIR/.env)
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$APP_DIR
ExecStart=$NODE --import tsx src/server/index.ts
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --quiet $SERVICE
sudo systemctl restart $SERVICE

PORT=$(grep -E '^\s*UI_PORT\s*=' .env | tail -1 | cut -d= -f2 | tr -d ' \r' || true)
PORT=${PORT:-3000}
for _ in $(seq 1 30); do
  if STATUS=$(curl -sf "http://127.0.0.1:$PORT/api/autopilot"); then
    echo "Running. Autopilot status:"
    echo "$STATUS" | "$NODE" -e '
      const { tasks, send } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
      console.log(`  tasks: ${tasks.join(", ")}\n  next emails: ${send.problem ?? send.nextLabel}\n  sent today: ${send.sentToday} / ${send.dailyLimit} first emails, ${send.followupsSentToday} / ${send.followupsDailyLimit} follow-ups`);'
    if grep -qi microsoft /proc/version; then
      echo
      echo "WSL: the Windows PC must stay on and awake, and WSL must keep running with no terminal open."
      echo "See deploy/README.md (\"Keep WSL running\") if you haven't set that up yet."
    fi
    exit 0
  fi
  sleep 2
done
echo "The service didn't answer on port $PORT. Its log: journalctl -u $SERVICE -n 50" >&2
exit 1
