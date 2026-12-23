#!/usr/bin/env bash
# Start the chat server only if nothing answers on the port (cron @reboot + every minute).
set -uo pipefail
cd "$(dirname "$0")"
mkdir -p data
exec 9>data/ensure.lock
flock -n 9 || exit 0

port="${USAGI_CHAT_PORT:-8787}"
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "http://127.0.0.1:${port}/" 2>/dev/null || true)
if [[ -n "${code}" && "${code}" != "000" ]]; then
  exit 0
fi

echo "[$(date '+%F %T')] chat server down (code=${code:-none}), starting" >>data/watchdog.log
bash ./start-ybkim.sh >>data/watchdog.log 2>&1
