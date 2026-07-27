#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v xcodegen >/dev/null 2>&1; then
  echo "Installing xcodegen via Homebrew..."
  brew install xcodegen
fi

xcodegen generate

echo "Installing Node runtime dependencies..."
(cd server && npm install)

echo "Done. Open ScreenCopilot.xcodeproj in Xcode and build (⌘B). The app will appear as Page Notes."
