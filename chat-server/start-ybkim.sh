#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="${HOME}/.local/node/bin:${PATH}"
export USAGI_CHAT_HOST=0.0.0.0
export USAGI_CHAT_PORT=8787
export USAGI_CHAT_PUBLIC_BASE=https://ybkim.anymate.co.kr/usagi-chat
mkdir -p data

stop_old() {
  if [[ -f data/server.pid ]]; then
    old=$(cat data/server.pid 2>/dev/null || true)
    if [[ -n "${old}" ]] && kill -0 "$old" 2>/dev/null; then
      kill "$old" 2>/dev/null || true
      for _ in 1 2 3 4 5 6 7 8 9 10; do
        kill -0 "$old" 2>/dev/null || break
        sleep 0.3
      done
      if kill -0 "$old" 2>/dev/null; then
        kill -9 "$old" 2>/dev/null || true
        sleep 0.5
      fi
    fi
    rm -f data/server.pid
  fi
  # Free the port even if pid file was stale/wrong.
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${USAGI_CHAT_PORT}/tcp" 2>/dev/null || true
    sleep 0.5
  fi
  pkill -f '/home/anymate/usagi-todo/chat-server/server.js' 2>/dev/null || true
  sleep 0.3
}

stop_old

nohup node server.js >>data/server.log 2>&1 &
echo $! >data/server.pid
pid=$(cat data/server.pid)

ok=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "start failed: process ${pid} exited" >&2
    tail -30 data/server.log >&2 || true
    exit 1
  fi
  # Any HTTP response means the process accepted the port (even 401/404).
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:${USAGI_CHAT_PORT}/" 2>/dev/null || true)
  if [[ -n "${code}" && "${code}" != "000" ]]; then
    ok=1
    break
  fi
  sleep 0.4
done

if [[ "$ok" -ne 1 ]]; then
  echo "start failed: port ${USAGI_CHAT_PORT} not ready (pid=${pid})" >&2
  tail -40 data/server.log >&2 || true
  exit 1
fi

echo "started pid=${pid}"
