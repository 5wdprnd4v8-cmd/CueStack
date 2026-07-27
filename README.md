# CueStack - Interview Copilot

Free Open Source undetectable tools for getting real-time AI guidance during live coding interviews. Works for both System Design and Coding (DSA). Cursor required.

[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-support-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/5wdprnd4v8)

## Which one should I use?

**Use the [macOS app](macos-app/) if you can — it's invisible to screen sharing** (Zoom, Google Meet, Teams, and screen recordings can't see it). It's the safest choice for live interviews, but macOS only.

The **Chrome extension** and **Electron desktop app** work on **Windows, Linux, and macOS**, but they are **not** invisible to screen sharing — anything on your screen will be visible to viewers and recordings. Use these only when you aren't sharing your screen.

## Chrome Extension

The [`chrome-extension/`](chrome-extension/) folder contains a Chrome extension that watches **any coding interview page** — LeetCode, HackerRank, CoderPad, CodeSignal, Replit, shared Google Docs, and similar platforms. When you activate it on a tab, it:

- Scrapes the problem, visible page text, and editor source code (Monaco, CodeMirror, ACE, etc.)
- Sends that context to Cursor after changes settle (10 second debounce)
- Shows spoken-style walkthroughs and follow-up answers in a side panel or pop-out window

## Desktop App (Page Notes)

The [`desktop-app/`](desktop-app/) folder contains a standalone Electron overlay that captures **screenshots from a chosen monitor** and sends them to Cursor — no browser required. It uses the same settings panel, interview modes, and Cursor SDK bridge as the extension.

The [`macos-app/`](macos-app/) folder is a **native Swift/AppKit** build with the same features plus Cluely-style screen-share invisibility (`NSWindow.sharingType = .none`). No Electron, no Dock icon — menu bar only.

> **Try it yourself:** Screen-share the macOS app on Zoom, Google Meet, Microsoft Teams, or any other conferencing tool. The overlay stays completely invisible to viewers and recordings — it's undetectable. Start a call, share your screen, and confirm it doesn't show up before you rely on it.

See [desktop-app/README.md](desktop-app/README.md) or [macos-app/README.md](macos-app/README.md) for install and usage.

### Requirements

**A Cursor subscription is required.** Both tools talk to Cursor through a local bridge server that uses the [Cursor SDK](https://cursor.com/docs/sdk/typescript). You need:

- An active Cursor plan with API access
- A Cursor API key from [dashboard → API Keys](https://cursor.com/dashboard/api)
- Node.js 22.13+ (the extension bridge runs from `chrome-extension/server/`; the desktop app bundles its own bridge)

Page content or monitor screenshots are sent to Cursor for analysis when the tool is active. See [chrome-extension/README.md](chrome-extension/README.md) for extension installation and usage.

## Support

CueStack is free and open source. If it helped you land the offer, consider supporting development:

<a href="https://buymeacoffee.com/5wdprnd4v8"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy Me A Coffee" height="50" width="210"></a>
