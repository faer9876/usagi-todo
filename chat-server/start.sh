#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p data
if [[ -z "${USAGI_CHAT_SEED_PASSWORD:-}" ]]; then
  echo "Set USAGI_CHAT_SEED_PASSWORD to seed or refresh ybkim/yelin passwords." >&2
fi
exec node server.js
