#!/usr/bin/env bash
# Kill any stale bridge on port 3847 and start the current bridge.mjs
set -euo pipefail
PORT="${HRC_BRIDGE_PORT:-3847}"
if command -v lsof >/dev/null 2>&1; then
  PIDS=$(lsof -ti ":${PORT}" 2>/dev/null || true)
  if [[ -n "${PIDS}" ]]; then
    echo "Stopping old bridge on port ${PORT}…"
    kill ${PIDS} 2>/dev/null || true
    sleep 0.5
  fi
fi
exec "$(dirname "$0")/start-bridge.sh"
