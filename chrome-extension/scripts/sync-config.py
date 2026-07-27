#!/usr/bin/env python3
"""Print Cursor SDK settings for the Chrome extension."""
from __future__ import annotations

import os
import sys


def main() -> None:
    api_key = os.environ.get("CURSOR_API_KEY", "").strip()
    bridge_url = os.environ.get("HRC_BRIDGE_URL", "http://127.0.0.1:3847").strip()

    print("Paste these into the extension settings (⚙):\n")
    print(f"Cursor API key:\n{api_key or '(set CURSOR_API_KEY in your shell)'}\n")
    print(f"SDK bridge URL:\n{bridge_url}\n")
    print("Get an API key: https://cursor.com/dashboard/api")
    print("Start the bridge: cd hackerrank-copilot-extension/server && npm install && npm start")

    if not api_key:
        sys.exit(1)


if __name__ == "__main__":
    main()
