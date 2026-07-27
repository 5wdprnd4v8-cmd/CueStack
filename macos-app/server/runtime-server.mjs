/**
 * HTTP runtime for the native macOS shell.
 * Swift captures screenshots/AX trees and POSTs them here; the panel UI talks over HTTP + SSE.
 */
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  handleCaptureChange,
  handleFollowUp,
  handleRuntimeMessage,
  hashContent,
  ingestBrowserContent,
  isBrowserScanRequested,
  setBroadcast,
  setCaptureProvider,
  clampDebounceMs,
  clampPollIntervalMs,
  getCursorSettings,
} from "./lib/backend.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_PORT = Number(process.env.HRC_RUNTIME_PORT || 3848);
const RUNTIME_HOST = process.env.HRC_RUNTIME_HOST || "127.0.0.1";

let latestCapture = null;
let sseClients = new Set();
let bridgeProcess = null;

setCaptureProvider(async () => latestCapture);

setBroadcast((message) => {
  const payload = `data: ${JSON.stringify(message)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
});

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

async function startBridge() {
  const bridgePort = Number(process.env.HRC_BRIDGE_PORT || 3847);
  const bridgeHost = process.env.HRC_BRIDGE_HOST || "127.0.0.1";
  const bridgeUrl = `http://${bridgeHost}:${bridgePort}`;

  async function bridgeSupportsModelList() {
    try {
      const res = await fetch(`${bridgeUrl}/health`);
      if (!res.ok) return false;
      const data = await res.json();
      return Boolean(data.supportsModelList);
    } catch {
      return false;
    }
  }

  async function killBridgeOnPort(port) {
    try {
      const { execSync } = await import("node:child_process");
      execSync(`lsof -ti:${port} | xargs kill -9 2>/dev/null || true`, {
        stdio: "ignore",
        shell: true,
      });
    } catch {
      /* ignore */
    }
  }

  if (bridgeProcess) return;

  if (!(await bridgeSupportsModelList())) {
    await killBridgeOnPort(bridgePort);
    await new Promise((resolve) => setTimeout(resolve, 300));
  } else {
    try {
      const res = await fetch(`${bridgeUrl}/health`);
      if (res.ok) return;
    } catch {
      /* spawn below */
    }
  }

  const bridgePath = path.join(__dirname, "bridge.mjs");
  const { spawn } = await import("node:child_process");
  bridgeProcess = spawn(process.execPath, [bridgePath], {
    cwd: __dirname,
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env },
  });
  bridgeProcess.stdout?.on("data", (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.log(`[bridge] ${text}`);
  });
  bridgeProcess.stderr?.on("data", (chunk) => {
    const text = chunk.toString().trim();
    if (text) console.error(`[bridge] ${text}`);
  });
  bridgeProcess.on("exit", (code) => {
    console.log(`[bridge] exited with code ${code ?? "?"}`);
    bridgeProcess = null;
  });
}

async function route(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${req.headers.host || RUNTIME_HOST}`);

  if (req.method === "GET" && url.pathname === "/health") {
    const settings = await getCursorSettings();
    const hotkeys = settings.hotkeys || {};
    sendJson(res, 200, {
      ok: true,
      service: "page-notes-native-runtime",
      buildId: process.env.HRC_RUNTIME_BUILD_ID || null,
      scanRequested: isBrowserScanRequested(),
      captureMode: settings.captureMode || "screenshot",
      sendPageHotkey: hotkeys.run || hotkeys.sendPage || "Meta+Shift+O",
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/browser-content") {
    const body = await readJson(req);
    const text = String(body.content || body.text || "").trim();
    if (!text) {
      sendJson(res, 400, { ok: false, error: "Missing page content" });
      return;
    }

    const settings = await getCursorSettings();
    if (settings.captureMode !== "browser") {
      sendJson(res, 200, { ok: true, ignored: true, reason: "screenshot mode" });
      return;
    }

    const contentHash = body.contentHash || hashContent(text);
    const capture = {
      captureMode: "browser",
      browser: {
        text,
        title: body.title || "",
        url: body.url || "",
        charCount: text.length,
      },
      screenshot: null,
      contentHash,
    };

    latestCapture = capture;
    try {
      console.log(
        "[browser-content] title=%s chars=%d hash=%s",
        capture.browser.title || "(untitled)",
        text.length,
        contentHash
      );
      const result = await ingestBrowserContent(capture, {
        triggerAnalysis: Boolean(body.triggerAnalysis),
      });
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || String(err) });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write(": connected\n\n");
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (req.method === "POST" && url.pathname === "/capture") {
    const body = await readJson(req);
    const settings = await getCursorSettings();
    if (settings.captureMode === "browser") {
      sendJson(res, 200, { ok: true, ignored: true, reason: "browser mode" });
      return;
    }
    latestCapture = body.capture ?? body;
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && url.pathname === "/capture-change") {
    const body = await readJson(req);
    const settings = await getCursorSettings();
    if (settings.captureMode === "browser") {
      sendJson(res, 200, { ok: true, ignored: true, reason: "browser mode" });
      return;
    }
    latestCapture = body.capture ?? latestCapture;
    try {
      await handleCaptureChange({
        capture: latestCapture,
        triggeredBy: body.triggeredBy || "auto",
        isDelta: Boolean(body.isDelta),
        contentHash: body.contentHash || latestCapture?.contentHash || "",
      });
      sendJson(res, 200, { ok: true });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || String(err) });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/runtime-message") {
    const body = await readJson(req);
    try {
      const result = await handleRuntimeMessage(body);
      if (body.type === "SET_CAPTURE_MODE" && result?.ok) {
        latestCapture = null;
      }
      sendJson(res, 200, result);
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err.message || String(err) });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/displays") {
    sendJson(res, 200, {
      ok: true,
      displays: [],
      note: "Display list is served by the native shell",
    });
    return;
  }

  sendJson(res, 404, { ok: false, error: "Not found" });
}

await startBridge();

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  });
});

server.listen(RUNTIME_PORT, RUNTIME_HOST, () => {
  console.log(`Native runtime listening on http://${RUNTIME_HOST}:${RUNTIME_PORT}`);
});

process.on("SIGTERM", () => {
  bridgeProcess?.kill();
  server.close();
  process.exit(0);
});

export { RUNTIME_PORT, RUNTIME_HOST, clampDebounceMs, clampPollIntervalMs, getCursorSettings };
