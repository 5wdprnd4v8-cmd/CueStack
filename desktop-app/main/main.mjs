import { app, BrowserWindow, globalShortcut, ipcMain, screen, systemPreferences } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import {
  handleRuntimeMessage,
  handleCaptureChange,
  setBroadcast,
  setCaptureProvider,
  getCursorSettings,
  clampDebounceMs,
  clampPollIntervalMs,
} from "./backend.mjs";
import { getState } from "./storage.mjs";
import { captureDisplay, hashScreenshot, listDisplays } from "./capture.mjs";
import { registerElectronHotkeys } from "./hotkeys.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const HRC_CONFIG = require(path.join(__dirname, "..", "config.js"));

let mainWindow = null;
let popoutWindow = null;
let bridgeServer = null;
let passThrough = false;
let overlayVisible = true;
let pollTimer = null;
let debounceTimer = null;
let debounceCountdownTimer = null;
let lastObservedHash = "";
let lastCaptureErrorAt = 0;
let captureFailureNotified = false;
let captureInProgress = false;
let consecutiveCaptureFailures = 0;
let rendererReady = false;

const DEFAULT_BOUNDS = { width: 420, height: 820 };
const MIN_CAPTURE_GAP_MS = 5000;
const OVERLAY_MIN_WIDTH = 320;
const OVERLAY_MIN_HEIGHT = 400;
const OVERLAY_NUDGE_STEP = 100;

let lastCaptureAt = 0;

function getRendererPath(file) {
  return path.join(__dirname, "..", "renderer", file);
}

async function startBridge() {
  if (bridgeServer) return;

  const { default: http } = await import("node:http");
  const { route, PORT, HOST } = await import("./bridge.mjs");

  bridgeServer = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      const payload = JSON.stringify({ ok: false, error: err?.message || String(err) });
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(payload);
    });
  });

  try {
    await new Promise((resolve, reject) => {
      bridgeServer.once("error", reject);
      bridgeServer.listen(PORT, HOST, resolve);
    });
    console.log(`Cursor SDK bridge listening on http://${HOST}:${PORT}`);
  } catch (err) {
    if (err?.code === "EADDRINUSE") {
      console.log(`Cursor SDK bridge already running at http://${HOST}:${PORT}`);
      bridgeServer = null;
      return;
    }
    throw err;
  }
}

function broadcastToRenderer(message) {
  if (!rendererReady) return;
  for (const win of [mainWindow, popoutWindow]) {
    if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
      win.webContents.send("runtime-broadcast", message);
    }
  }
}

async function buildCapturePayload({ forAnalysis = false } = {}) {
  const settings = await getCursorSettings();
  const screenshot = await captureDisplay(settings.displayId, {
    hideWindow: forAnalysis ? mainWindow : null,
  });
  return {
    captureMode: "screenshot",
    screenshot,
    contentHash: hashScreenshot(screenshot),
  };
}

function applyFullscreenOverlayBehavior(win) {
  if (!win || win.isDestroyed() || process.platform !== "darwin") return;
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setAlwaysOnTop(true, "screen-saver");
  win.setFullScreenable(false);
}

function applyWindowOpacity(opacity) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const clamped = Math.max(5, Math.min(100, Number(opacity) || HRC_CONFIG.BACKGROUND_OPACITY));
  mainWindow.webContents.send("set-opacity", clamped);
}

function applyPassThrough(enabled) {
  passThrough = Boolean(enabled);
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (passThrough) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
  broadcastToRenderer({ type: "PASS_THROUGH_CHANGED", passThrough });
}

function applyContentProtection(enabled) {
  const protect = Boolean(enabled);
  for (const win of [mainWindow, popoutWindow]) {
    if (win && !win.isDestroyed()) {
      win.setContentProtection(protect);
    }
  }
}

async function applyContentProtectionFromSettings() {
  const settings = await getCursorSettings();
  const enabled =
    settings.hideFromScreenShare !== undefined
      ? Boolean(settings.hideFromScreenShare)
      : HRC_CONFIG.HIDE_FROM_SCREEN_SHARE;
  applyContentProtection(enabled);
}

function registerGlobalHotkeys(hotkeys) {
  globalShortcut.unregisterAll();
  registerElectronHotkeys(globalShortcut, hotkeys, (action) => {
    void handleGlobalHotkey(action);
  });
}

function showOverlay() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  applyFullscreenOverlayBehavior(mainWindow);
  void applyContentProtectionFromSettings();
  mainWindow.setIgnoreMouseEvents(false);
  if (passThrough) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  }
  mainWindow.show();
  mainWindow.focus();
  overlayVisible = true;
  broadcastToRenderer({ type: "OVERLAY_VISIBILITY_CHANGED", visible: true });
}

function hideOverlay() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
  overlayVisible = false;
  broadcastToRenderer({ type: "OVERLAY_VISIBILITY_CHANGED", visible: false });
}

function constrainOverlayBounds(bounds) {
  const display = screen.getDisplayMatching(bounds);
  const area = display.workArea;
  const width = Math.max(OVERLAY_MIN_WIDTH, Math.min(bounds.width, area.width));
  const height = Math.max(OVERLAY_MIN_HEIGHT, Math.min(bounds.height, area.height));
  const x = Math.max(area.x, Math.min(bounds.x, area.x + area.width - width));
  const y = Math.max(area.y, Math.min(bounds.y, area.y + area.height - height));
  return { x, y, width, height };
}

function nudgeOverlayWindow(dx, dy) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const next = constrainOverlayBounds({
    ...mainWindow.getBounds(),
    x: mainWindow.getBounds().x + dx,
    y: mainWindow.getBounds().y + dy,
  });
  mainWindow.setBounds(next);
}

function adjustOverlayWidth(delta) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const current = mainWindow.getBounds();
  mainWindow.setBounds(
    constrainOverlayBounds({
      ...current,
      width: current.width + delta,
    })
  );
}

function adjustOverlayHeight(delta) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const current = mainWindow.getBounds();
  const bottom = current.y + current.height;
  const height = current.height + delta;
  mainWindow.setBounds(
    constrainOverlayBounds({
      ...current,
      y: bottom - height,
      height,
    })
  );
}

let snapHorizontal = "none";
let snapVertical = "none";
let lastSnapAxis = "none";

// Window-manager style snapping. A single direction fills that edge spanning the
// full perpendicular side (left → left band full height, up → top band full
// width). Alternating axes combines into a corner (left then up → top-left).
// Pressing the same axis again (up then down) starts a fresh single-edge snap.
function snapOverlayWindow(direction) {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const isHorizontal = direction === "left" || direction === "right";
  const currentAxis = isHorizontal ? "horizontal" : "vertical";
  const combine = lastSnapAxis !== "none" && lastSnapAxis !== currentAxis;

  if (isHorizontal) {
    snapHorizontal = direction === "left" ? "left" : "right";
    if (!combine) snapVertical = "none";
  } else {
    snapVertical = direction === "up" ? "top" : "bottom";
    if (!combine) snapHorizontal = "none";
  }
  lastSnapAxis = currentAxis;

  const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
  const hasHorizontal = snapHorizontal !== "none";
  const hasVertical = snapVertical !== "none";

  let width;
  let height;
  if (hasHorizontal && hasVertical) {
    width = area.width / 2;
    height = area.height / 2;
  } else if (hasHorizontal) {
    width = area.width / 4;
    height = area.height;
  } else {
    width = area.width;
    height = area.height / 4;
  }

  let x = area.x;
  if (snapHorizontal === "right") x = area.x + area.width - width;

  let y = area.y;
  if (snapVertical === "bottom") y = area.y + area.height - height;

  mainWindow.setBounds(
    constrainOverlayBounds({
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    })
  );
}

async function handleGlobalHotkey(action) {
  switch (action) {
    case "toggle":
      toggleOverlay();
      break;
    case "pause": {
      const state = getState();
      const paused = !state.paused;
      await handleRuntimeMessage({ type: "SET_PAUSED", paused });
      if (paused) stopWatcher();
      else await startWatcher();
      break;
    }
    case "refresh":
      await handleRuntimeMessage({ type: "MANUAL_REFRESH" });
      break;
    case "passthrough":
      applyPassThrough(!passThrough);
      break;
    case "moveLeft":
      nudgeOverlayWindow(-OVERLAY_NUDGE_STEP, 0);
      break;
    case "moveRight":
      nudgeOverlayWindow(OVERLAY_NUDGE_STEP, 0);
      break;
    case "moveUp":
      nudgeOverlayWindow(0, -OVERLAY_NUDGE_STEP);
      break;
    case "moveDown":
      nudgeOverlayWindow(0, OVERLAY_NUDGE_STEP);
      break;
    case "shrinkWidth":
      adjustOverlayWidth(-OVERLAY_NUDGE_STEP);
      break;
    case "growWidth":
      adjustOverlayWidth(OVERLAY_NUDGE_STEP);
      break;
    case "shrinkHeight":
      adjustOverlayHeight(-OVERLAY_NUDGE_STEP);
      break;
    case "growHeight":
      adjustOverlayHeight(OVERLAY_NUDGE_STEP);
      break;
    case "snapLeft":
      snapOverlayWindow("left");
      break;
    case "snapRight":
      snapOverlayWindow("right");
      break;
    case "snapUp":
      snapOverlayWindow("up");
      break;
    case "snapDown":
      snapOverlayWindow("down");
      break;
    case "tabPrev":
      broadcastToRenderer({ type: "HOTKEY_ACTION", action: "tabPrev" });
      break;
    case "tabNext":
      broadcastToRenderer({ type: "HOTKEY_ACTION", action: "tabNext" });
      break;
  }
}

function toggleOverlay() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    hideOverlay();
  } else {
    showOverlay();
  }
}

function createMainWindow() {
  const primary = screen.getPrimaryDisplay();
  const { width, height } = primary.workAreaSize;
  const bounds = {
    x: primary.workArea.x + width - DEFAULT_BOUNDS.width - 24,
    y: primary.workArea.y + 24,
    width: DEFAULT_BOUNDS.width,
    height: Math.min(DEFAULT_BOUNDS.height, height - 48),
  };

  const windowOptions = {
    ...bounds,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    focusable: true,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  };

  if (process.platform === "darwin") {
    windowOptions.type = "panel";
  }

  mainWindow = new BrowserWindow(windowOptions);
  applyFullscreenOverlayBehavior(mainWindow);
  mainWindow.setIgnoreMouseEvents(false);

  rendererReady = false;
  mainWindow.webContents.once("did-finish-load", () => {
    rendererReady = true;
    applyWindowOpacity(HRC_CONFIG.BACKGROUND_OPACITY);
    void applyContentProtectionFromSettings();
    void sendInitialState();
  });

  mainWindow.loadFile(getRendererPath("index.html"), {
    query: { embedded: "1", opacity: String(HRC_CONFIG.BACKGROUND_OPACITY) },
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
    rendererReady = false;
  });

  mainWindow.on("hide", () => {
    overlayVisible = false;
  });

  mainWindow.on("show", () => {
    overlayVisible = true;
  });
}

async function sendInitialState() {
  const state = getState();
  if (!state.paused && !(await canStartWatcher())) {
    broadcastToRenderer({ type: "PAUSED_CHANGED", paused: true });
  } else if (state.paused) {
    broadcastToRenderer({ type: "PAUSED_CHANGED", paused: true });
  }
}

function createPopoutWindow() {
  if (popoutWindow && !popoutWindow.isDestroyed()) {
    popoutWindow.focus();
    return;
  }

  const anchor = mainWindow?.getBounds() || { x: 100, y: 100, width: 420, height: 820 };
  popoutWindow = new BrowserWindow({
    x: anchor.x + 24,
    y: anchor.y + 24,
    width: anchor.width,
    height: anchor.height,
    frame: true,
    transparent: false,
    alwaysOnTop: true,
    resizable: true,
    backgroundColor: "#12121f",
    webPreferences: {
      preload: path.join(__dirname, "..", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  applyFullscreenOverlayBehavior(popoutWindow);

  popoutWindow.loadFile(getRendererPath("index.html"), {
    query: { mode: "popup" },
  });

  void applyContentProtectionFromSettings();

  popoutWindow.on("closed", () => {
    popoutWindow = null;
    broadcastToRenderer({ type: "POPOUT_MODE", active: false });
  });

  broadcastToRenderer({ type: "POPOUT_MODE", active: true });
}

function stopWatcher() {
  if (pollTimer) clearInterval(pollTimer);
  if (debounceTimer) clearTimeout(debounceTimer);
  if (debounceCountdownTimer) clearInterval(debounceCountdownTimer);
  pollTimer = null;
  debounceTimer = null;
  debounceCountdownTimer = null;
}

function clearDebounceCountdown() {
  if (debounceCountdownTimer) clearInterval(debounceCountdownTimer);
  debounceCountdownTimer = null;
}

function startDebounceCountdown(totalSeconds) {
  clearDebounceCountdown();
  let secondsLeft = totalSeconds;
  const tick = () => {
    void handleRuntimeMessage({
      type: "DEBOUNCE_TICK",
      active: true,
      secondsLeft,
      total: totalSeconds,
    });
    secondsLeft -= 1;
    if (secondsLeft < 0) {
      clearDebounceCountdown();
      void handleRuntimeMessage({
        type: "DEBOUNCE_TICK",
        active: false,
        secondsLeft: 0,
        total: totalSeconds,
      });
    }
  };
  tick();
  debounceCountdownTimer = setInterval(tick, 1000);
}

async function scheduleSync() {
  const settings = await getCursorSettings();
  const debounceMs = clampDebounceMs(settings.debounceMs);
  const totalSeconds = Math.round(debounceMs / 1000);

  if (debounceTimer) clearTimeout(debounceTimer);
  startDebounceCountdown(totalSeconds);

  debounceTimer = setTimeout(async () => {
    debounceTimer = null;
    clearDebounceCountdown();
    try {
      const capture = await buildCapturePayload({ forAnalysis: true });
      if (!capture?.contentHash) return;
      await handleCaptureChange({
        capture,
        triggeredBy: "auto",
        isDelta: false,
        contentHash: capture.contentHash,
      });
    } catch (err) {
      console.error("Sync capture failed:", err.message || err);
      broadcastToRenderer({ type: "ERROR", message: err.message || String(err) });
    }
  }, debounceMs);
}

async function pollCapture() {
  if (captureInProgress) return;

  const now = Date.now();
  if (now - lastCaptureAt < MIN_CAPTURE_GAP_MS) return;

  captureInProgress = true;
  lastCaptureAt = now;

  try {
    const capture = await buildCapturePayload({ forAnalysis: false });
    if (!capture?.contentHash) return;

    captureFailureNotified = false;
    consecutiveCaptureFailures = 0;

    if (capture.contentHash === lastObservedHash) return;

    lastObservedHash = capture.contentHash;
    await scheduleSync();
  } catch (err) {
    consecutiveCaptureFailures++;
    const backoffMs = Math.min(60000, 15000 * consecutiveCaptureFailures);
    lastCaptureAt = Date.now() + backoffMs - MIN_CAPTURE_GAP_MS;

    const ts = Date.now();
    if (ts - lastCaptureErrorAt > 15000) {
      console.error("Capture poll failed:", err.message || err);
      lastCaptureErrorAt = ts;
    }
    if (!captureFailureNotified) {
      captureFailureNotified = true;
      broadcastToRenderer({
        type: "ERROR",
        message: err.message || String(err),
      });
    }
  } finally {
    captureInProgress = false;
  }
}

async function canStartWatcher() {
  const settings = await getCursorSettings();
  const state = getState();
  if (!(settings.apiKey || "").trim()) return false;
  if (state.paused) return false;
  return true;
}

async function startWatcher() {
  stopWatcher();
  if (!(await canStartWatcher())) return;

  const settings = await getCursorSettings();
  const pollMs = clampPollIntervalMs(settings.pollIntervalMs);
  pollTimer = setInterval(() => {
    void pollCapture();
  }, pollMs);
}

setBroadcast(broadcastToRenderer);
setCaptureProvider(() => buildCapturePayload({ forAnalysis: true }));

ipcMain.handle("runtime-message", async (_event, message) => {
  const result = await handleRuntimeMessage(message);

  if (message.type === "SET_API_KEY" && result?.ok) {
    const settings = await getCursorSettings();
    registerGlobalHotkeys(settings.hotkeys || HRC_CONFIG.HOTKEYS);
    await applyContentProtectionFromSettings();
    if (await canStartWatcher()) await startWatcher();
  }

  if (message.type === "SET_PAUSED" && result?.ok) {
    if (message.paused) stopWatcher();
    else await startWatcher();
  }

  if (message.type === "SET_CAPTURE_MODE" && result?.ok) {
    lastObservedHash = "";
    if (await canStartWatcher()) await startWatcher();
  }

  if (message.type === "SET_HIDE_FROM_SCREEN_SHARE" && result?.ok) {
    applyContentProtection(result.hideFromScreenShare);
  }

  if (
    (message.type === "SET_HOTKEYS" || message.type === "SET_POLL_INTERVAL_MS") &&
    result?.ok
  ) {
    if (message.type === "SET_HOTKEYS") {
      registerGlobalHotkeys(result.hotkeys || HRC_CONFIG.HOTKEYS);
    }
    if (message.type === "SET_POLL_INTERVAL_MS" && (await canStartWatcher())) {
      await startWatcher();
    }
  }

  return result;
});

ipcMain.handle("panel-action", async (_event, action) => {
  switch (action.type) {
    case "TOGGLE_OVERLAY":
      toggleOverlay();
      return { ok: true };
    case "TOGGLE_PASS_THROUGH":
      applyPassThrough(!passThrough);
      return { ok: true };
    case "POP_OUT":
      createPopoutWindow();
      return { ok: true };
    case "DOCK_PANEL":
      if (popoutWindow && !popoutWindow.isDestroyed()) {
        popoutWindow.close();
      }
      return { ok: true };
    case "MANUAL_REFRESH":
      return handleRuntimeMessage({ type: "MANUAL_REFRESH" });
    case "FOLLOW_UP":
      return handleRuntimeMessage({ type: "FOLLOW_UP", payload: { prompt: action.prompt } });
    case "SET_BACKGROUND_OPACITY":
      applyWindowOpacity(action.opacity);
      return handleRuntimeMessage({ type: "SET_BACKGROUND_OPACITY", opacity: action.opacity });
    default:
      return { ok: false, error: `Unknown panel action: ${action.type}` };
  }
});

ipcMain.handle("list-displays", () => ({
  ok: true,
  displays: listDisplays(),
}));

app.whenReady().then(async () => {
  if (process.platform === "darwin") {
    app.dock?.show();
    app.setAccessibilitySupportEnabled(true);
  }

  await startBridge();
  createMainWindow();
  await applyContentProtectionFromSettings();

  const settings = await getCursorSettings();
  registerGlobalHotkeys(settings.hotkeys || HRC_CONFIG.HOTKEYS);

  if (await canStartWatcher()) {
    await startWatcher();
  }

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
      return;
    }
    const settings = await getCursorSettings();
    registerGlobalHotkeys(settings.hotkeys || HRC_CONFIG.HOTKEYS);
  });
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  stopWatcher();
  if (bridgeServer) {
    bridgeServer.close();
    bridgeServer = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

export { registerGlobalHotkeys, startWatcher, applyWindowOpacity };
