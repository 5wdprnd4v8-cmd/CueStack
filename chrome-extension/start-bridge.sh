#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/server"
echo "Installing @cursor/sdk bridge dependencies…"
npm install
echo ""
echo "Starting bridge on http://127.0.0.1:3847 (Ctrl+C to stop)"
echo "If you see model.trim errors, stop any old bridge process first."
npm start
