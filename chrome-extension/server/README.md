# Cursor SDK bridge

Local Node server that runs [`@cursor/sdk`](https://cursor.com/docs/sdk/typescript) for the Chrome extension.

## Requirements

- Node.js **22.13+**
- A Cursor API key from [dashboard → API Keys](https://cursor.com/dashboard/api)

## Start

```bash
cd hackerrank-copilot-extension/server
npm install
export CURSOR_API_KEY="your-key"   # optional; extension can pass key per request
npm start
```

Listens on `http://127.0.0.1:3847` by default.

## Endpoints

| Method | Path | Body | Purpose |
|--------|------|------|---------|
| `GET` | `/health` | — | Bridge status |
| `POST` | `/v1/validate` | `{ "apiKey": "..." }` | `Cursor.me()` auth check |
| `POST` | `/v1/chat` | `{ "apiKey", "prompt", "model?" }` | One-shot `Agent.prompt()` |

The extension stores your API key and calls these endpoints from its service worker.
