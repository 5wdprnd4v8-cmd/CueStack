# Page Notes (Native macOS)

Native Swift/AppKit version of Page Notes — same capture modes, panel UI, and Cursor bridge as the Electron app, but built for **Cluely-style screen-share invisibility**.

## Why native?

Electron wraps Chromium. A pure AppKit shell talks directly to the macOS WindowServer and applies capture exclusion at the window level:

```swift
window.sharingType = .none
CGSSetWindowSharingState(...)  // re-applied after every window operation
```

This is the same mechanism Cluely documents: the overlay renders on your physical display but is excluded from capture pipelines that respect macOS window privacy (Google Meet in Chrome, Teams, OBS with window capture, Cmd+Shift+3/5, legacy APIs).

**Limitations (same as Cluely/Electron):** Zoom desktop on macOS 15+ may use display-buffer capture that ignores `sharingType`. Enable Zoom → Settings → Screen Capture → **Advanced capture with window filtering**, or hide the overlay with ⌘\\ during share.

## Features

| Feature | Implementation |
|---------|----------------|
| Screen-share invisibility | `NSWindow.sharingType = .none` + `CGSSetWindowSharingState` |
| No Dock icon | Menu bar only (`LSUIElement`) |
| Transparent overlay | Borderless `NSPanel`, always on top |
| Screenshot capture | CoreGraphics / ScreenCaptureKit |
| Browser capture | Chrome companion extension → runtime `/browser-content` |
| Panel UI | Same HTML/CSS/JS as desktop app (`WKWebView`) |
| Cursor analysis | Node sidecar (`server/runtime-server.mjs`) + local bridge |
| Hotkeys | ⌘\\ toggle, ⌘⇧O run analysis, ⌘⇧\\ click-through, ⌘←/→/↑/↓ move, ⌘⇧←/→/↑/↓ resize |

## Requirements

- macOS 13+
- Xcode 15+
- Node.js 22.13+
- Cursor API key ([dashboard → API Keys](https://cursor.com/dashboard))

### Permissions

1. **Screen Recording** — required for screenshot mode only

## Setup

```bash
cd macos-app
chmod +x scripts/setup.sh
./scripts/setup.sh
open ScreenCopilot.xcodeproj
```

In Xcode: select the **ScreenCopilot** scheme → **Run** (⌘R).

**Important:** After pulling changes, do a clean rebuild (⇧⌘K then ⌘B). The build copies `Resources/WebUI/` into the app bundle — without this the overlay is invisible (transparent empty window).

On first launch look for the **⬡** icon in the **menu bar** (no Dock icon). The overlay appears in the top-right of your screen.

## Usage

1. Click the **⬡** menu bar icon (no Dock icon).
2. Open **⚙ Settings** in the overlay → paste your Cursor API key → Save.
3. Choose **📷 Screenshot** or **🌐 Browser** at the top of the panel, then click **▶ Run** to capture and analyze.

## Architecture

```
┌─────────────────────────────────────────────┐
│  Swift AppKit shell                         │
│  • CaptureProtectedPanel (sharingType=none) │
│  • Screenshot capture                       │
│  • WKWebView panel UI                       │
│  • Watcher / hotkeys                        │
└──────────────┬──────────────────────────────┘
               │ HTTP :3848 + SSE
┌──────────────▼──────────────────────────────┐
│  Node runtime-server.mjs                    │
│  • backend logic (iterations, prompts)      │
│  • bridge.mjs → @cursor/sdk (:3847)         │
└─────────────────────────────────────────────┘
```

## Development

Sync panel UI after desktop-app renderer changes:

```bash
cp -R ../desktop-app/renderer/* Resources/WebUI/
```

## Chrome companion extension

A lightweight extension in [`chrome-extension/`](chrome-extension/) sends page HTML, visible text, and editor source from Chrome to the running macOS app.

1. Load unpacked in Chrome: `chrome://extensions` → **Load unpacked** → select `macos-app/chrome-extension`
2. Start Page Notes on your Mac and save your Cursor API key in settings
3. Browse a coding interview page — when the badge shows **ON**, press your **Run analysis** hotkey (default ⌘⇧O) on the page tab to send HTML and start analysis. Configure the hotkey in Page Notes settings or the extension options page.

See [chrome-extension/README.md](chrome-extension/README.md) for details.

## Troubleshooting

**“Could not connect to the server”** — the Node runtime failed to start. Common causes:

1. **Node.js not installed** — `brew install node` (needs 22.13+), then quit and reopen the app.
2. **Stale app bundle** — clean rebuild in Xcode (⇧⌘K, then ⌘B) so `server/` and `WebUI/` are copied into the app.
3. **Port in use** — another Page Notes instance or dev server may be holding port 3848. Quit other instances or run `lsof -i :3848`.

**Blank screenshots** — grant **Screen Recording** for Page Notes in System Settings → Privacy & Security. On macOS 15+, the app uses ScreenCaptureKit (the old `CGDisplayCreateImage` API no longer works).

If startup still fails, open **Console.app**, filter for `Runtime server`, and check the logged Node error.

## Comparison

| | Electron (`desktop-app/`) | Native (`macos-app/`) |
|--|---------------------------|------------------------|
| Screen-share hiding | `setContentProtection` (Chromium wrapper) | Direct `sharingType = .none` |
| Dock presence | Visible | Menu bar only |
| Runtime | Embedded Chromium | Native AppKit + WKWebView |
| Capture exclusion reliability | Good | Better (no Chromium layer) |
