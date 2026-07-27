# Page Notes (Desktop)

A transparent, always-on-top Electron overlay that watches a chosen monitor, captures screenshots when the screen changes, and sends them to Cursor via the [Cursor SDK](https://cursor.com/docs/sdk/typescript).

This is the screenshot-only counterpart to the [Chrome extension](../chrome-extension/): no DOM scraping, no browser tab — just full-display captures.

## Requirements

- **Cursor subscription** with API access
- **Cursor API key** from [dashboard → API Keys](https://cursor.com/dashboard/api)
- **Node.js 22.13+**
- **Screen Recording** permission (macOS will prompt on first capture)

## Install & run

```bash
cd desktop-app
npm install
npm start
```

The app starts the local SDK bridge automatically at `http://127.0.0.1:3847`.

## Capture sources

Two tabs below the header let you switch input mode:

- **📷 Screenshot** — captures the chosen monitor (requires Screen Recording permission)

The overlay uses a macOS **panel** window so it can float above fullscreen apps.

### Hide from screen sharing

Enable **Hide from screen sharing** in ⚙ settings (on by default). This uses macOS content protection (`setContentProtection`) so the overlay may be invisible to viewers in Google Meet (browser), Teams, and some Zoom configurations.

**Limitations:** Zoom desktop full-screen share and macOS 15+ compositor capture may still show the overlay. Use ⌘\\ to hide it completely when needed.

## Usage

1. Open **⚙ settings**, paste your Cursor API key, pick the monitor to capture, and click **Save settings**.
2. Click **Resume** (the app starts paused to avoid capturing before you're ready).
3. The overlay stays on top with a see-through background — adjust **Overlay opacity** to let the desktop bleed through.
3. When the screen changes, the app waits for the **Auto-sync delay**, then sends a screenshot to Cursor.
4. Press **↻** for an immediate refresh, or **Pause** to stop auto-sync.
5. Use **⌘⇧J** (click-through) to interact with apps underneath while keeping the panel visible.

### Interview modes

- **Coding** — creates an analysis tab from the screenshot.
- **System design** — creates Requirements, Core Entities, Estimations, APIs, Architecture, Modeling, Deep Dive, and If More Time tabs.

### Hotkeys (default)

| Action | Shortcut |
|--------|----------|
| Toggle overlay | ⌘\\ |
| Click-through | ⌘⇧\\ |
| Move overlay | ⌘← / ⌘→ / ⌘↑ / ⌘↓ (100px) |
| Resize overlay | ⌘⇧← shrink width · ⌘⇧→ grow width · ⌘⇧↑ shorter · ⌘⇧↓ taller |
| Pause / resume | ⌘⇧P |
| Manual refresh | ⌘⇧O |
| Previous / next code block | ⌘⌥← / ⌘⌥→ |

All hotkeys are configurable in settings.

## How capture works

The overlay hides briefly only when sending a screenshot to Cursor (not during background change detection). Screenshots are compared on a 10-second polling interval; when a change is detected, the debounce timer starts before syncing.

> **Stability note:** Avoid running other screen-recording tools simultaneously. If macOS WindowServer becomes sluggish, quit the app with ⌘Q and use **Pause** when you don't need live sync.

## Pop-out window

Click **⧉** to open a solid, non-transparent panel in a separate window (useful when you don't want transparency).
