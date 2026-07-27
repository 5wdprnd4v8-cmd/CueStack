# Page Notes — Chrome companion (macOS)

Lightweight Chrome extension that sends page HTML, visible text, and editor source to the **Page Notes** macOS app.

## Install

1. Build and launch **Page Notes** on your Mac (the native app must be running).
2. Open Chrome → `chrome://extensions`
3. Enable **Developer mode**
4. Click **Load unpacked** and select this folder (`macos-app/chrome-extension`)

The extension badge shows **ON** (green) when the macOS runtime is reachable at `http://127.0.0.1:3848`.

## Send page HTML

While a page tab is focused, press the **send page hotkey** (default **⌘⇧O**) to scrape and POST the tab to the macOS app and start analysis.

You can also:
- Click **▶ Run** in the Page Notes overlay (same result via scan polling)
- Click the extension icon to send the active tab immediately

## Configure the hotkey

**When Page Notes is running:** the **Run analysis** hotkey from Page Notes settings is synced automatically to the companion extension.

**Standalone:** right-click the extension → **Options** (or click the icon when the app is off) to set a local hotkey. Click the field and press your combo; Backspace clears it.

## How it works

1. The content script scrapes each page: title, URL, visible text, Monaco/CodeMirror/ACE editors, and cleaned HTML.
2. On hotkey (or Run in the app), content is POSTed to `http://127.0.0.1:3848/browser-content` with `triggerAnalysis: true`.
3. The native runtime analyzes the page — results appear in the Page Notes overlay panel.

Configure your Cursor API key in the macOS app settings panel first.

## Notes

- Only sends when the macOS app runtime is running (`GET /health` succeeds).
- Duplicate content is skipped via content hashing during analysis.
- Page content is not sent automatically — only on hotkey, Run, or extension icon click.
