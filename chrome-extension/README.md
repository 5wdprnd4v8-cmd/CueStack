# Coding Interview Copilot (Chrome Extension)

A Chrome extension that monitors **any coding interview page** — LeetCode, HackerRank, CoderPad, CodeSignal, Karat, Replit, shared Google Docs, and more. It scrapes the full page (visible text, HTML, and embedded editor source code), sends it to the **Grok API** whenever content changes (10 second debounce), and shows guidance in a **full-height panel on the right**.

Uses the same Grok API key as `ai_interview_copilot.py`.

---

## Features

| Feature | Description |
|---------|-------------|
| **Universal** | Works on any website — not tied to one platform |
| **Full page scrape** | Visible text + cleaned HTML + Monaco/CodeMirror/ACE editor code |
| **10s debounce** | Waits 10 seconds after the last change before calling Grok |
| **Per-tab activation** | Click the extension icon to activate on the current tab only |
| **Right-side panel** | Fixed 420px panel; page content shifts left automatically |
| **Iteration tabs** | Each API response is a numbered tab — click to review history |
| **Pause / Resume** | Stop auto-fetching during breaks |
| **Manual refresh** | ↻ button bypasses debounce and fetches immediately |
| **Pretty formatting** | Markdown rendering with syntax-highlighted code blocks |

### Keyboard shortcuts (when panel is focused)

- **⌘/Ctrl + P** — Toggle pause
- **⌘/Ctrl + Shift + R** — Force refresh now

---

## Installation

### 1. Sync the API key

```bash
cd hackerrank-copilot-extension
python3 scripts/sync-config.py
```

### 2. Load the extension in Chrome

1. Open **`chrome://extensions`**
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the `hackerrank-copilot-extension` folder

> If you already had the extension loaded, click the **reload** button on its card after updating.

### 3. Use during an interview

1. Open your interview platform in a tab (e.g. LeetCode, HackerRank, CoderPad)
2. Click the **extension icon** in the toolbar — badge shows **ON**
3. The copilot panel appears on the **right side**
4. Edit code or scroll the problem — Grok analyzes after **10 seconds** of no changes
5. Click iteration tabs to review past responses
6. Click **⏸ Pause** to stop API calls; **◀** to hide the panel

---

## What gets scraped

For each page change, the extension captures:

1. **Page title and URL**
2. **Visible text** — all readable text on the page (excluding the copilot panel)
3. **Editor source code** — pulled from Monaco, CodeMirror, ACE, textareas, and contenteditable areas
4. **Page HTML** — cleaned HTML (scripts/styles/images stripped), truncated to fit the API limit

Content is capped at ~12,000 characters before sending to Grok.

---

## Supported platforms (examples)

Works on any site. Commonly used with:

- LeetCode (`leetcode.com`)
- HackerRank (`hackerrank.com`)
- CoderPad (`coderpad.io`)
- CodeSignal / Codility
- Replit, JSFiddle, CodePen
- Google Docs / Notion shared interview docs
- Custom company interview portals

---

## How it works

```
Any interview tab
    │
    ▼  (click extension icon to activate)
content-script.js  ── scrapes text + HTML + editor code
    │                  MutationObserver + 3s poll
    │                  10s debounce on change
    ▼
service-worker.js  ── Grok API (grok-4.20)
    │                  stores iterations locally
    ▼
panel (iframe)     ── markdown + code highlighting
```

---

## Configuration

Edit `config.js` (or re-run `scripts/sync-config.py`):

| Setting | Default | Description |
|---------|---------|-------------|
| `DEBOUNCE_MS` | `10000` | Wait after last change before API call |
| `MAX_CONTENT_CHARS` | `12000` | Max scraped content sent to Grok |
| `GROK_MODEL` | `grok-4.20` | xAI model |

---

## Troubleshooting

**Panel doesn't appear**
- Click the extension icon on the interview tab first
- Refresh the tab after installing/updating the extension
- Won't work on `chrome://` pages or the Chrome Web Store

**"Missing Grok API key"**
- Run `python3 scripts/sync-config.py`

**Editor code not captured**
- The script polls every 3s and reads Monaco/CodeMirror/ACE APIs
- Type in the editor; changes trigger the debounce timer

**Too many API calls**
- Use **Pause** when not actively interviewing
- The extension only runs on tabs where you clicked the icon

---

## Privacy note

Page content is sent to the **xAI Grok API** for analysis. Iterations are stored locally in `chrome.storage.local`. The extension does not run until you activate it on a specific tab.
