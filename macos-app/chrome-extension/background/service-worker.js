/**
 * Page Notes macOS companion — sends page HTML when the app requests a scan or hotkey is pressed.
 */

importScripts("../config.js", "../lib/hotkeys.js");

const RUNTIME_URL = globalThis.HRC_CONFIG?.RUNTIME_URL || "http://127.0.0.1:3848";
const HEALTH_POLL_MS = globalThis.HRC_CONFIG?.HEALTH_POLL_MS || 1000;
const STORAGE_KEY = "hrc_send_page_hotkey";
const SYNCED_KEY = "hrc_synced_send_page_hotkey";

let appRunning = false;
let lastSyncedHotkey = "";

async function broadcastHotkeysUpdated() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.id) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "HOTKEYS_UPDATED" });
    } catch {
      /* content script may not be injected */
    }
  }
}

async function syncHotkeyFromRuntime(sendPageHotkey) {
  const normalized = HRCHotkeys.mergeHotkeys({ sendPage: sendPageHotkey }, globalThis.HRC_CONFIG).sendPage;
  if (!normalized || normalized === lastSyncedHotkey) return;
  lastSyncedHotkey = normalized;
  await chrome.storage.local.set({ [SYNCED_KEY]: normalized });
  await broadcastHotkeysUpdated();
}

async function clearSyncedHotkey() {
  if (!lastSyncedHotkey) return;
  lastSyncedHotkey = "";
  await chrome.storage.local.remove(SYNCED_KEY);
  await broadcastHotkeysUpdated();
}

async function checkRuntimeHealth() {
  try {
    const res = await fetch(`${RUNTIME_URL}/health`, { method: "GET" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    appRunning = Boolean(body?.ok);
    if (appRunning && body?.sendPageHotkey) {
      await syncHotkeyFromRuntime(body.sendPageHotkey);
    } else if (!appRunning) {
      await clearSyncedHotkey();
    }
    if (appRunning && body?.scanRequested) {
      await scanActiveTab({ force: true });
    }
  } catch {
    appRunning = false;
    await clearSyncedHotkey();
  }
  await updateBadge();
}

async function updateBadge() {
  try {
    const stored = await chrome.storage.local.get([STORAGE_KEY, SYNCED_KEY]);
    const hotkeys = HRCHotkeys.mergeHotkeys(
      { sendPage: stored[SYNCED_KEY] || stored[STORAGE_KEY] },
      globalThis.HRC_CONFIG
    );
    const hotkeyLabel = hotkeys.sendPage ? hotkeys.sendPage.replace(/Meta/g, "⌘") : "hotkey";
    await chrome.action.setBadgeBackgroundColor({ color: appRunning ? "#22c55e" : "#64748b" });
    await chrome.action.setBadgeText({ text: appRunning ? "ON" : "" });
    await chrome.action.setTitle({
      title: appRunning
        ? `Page Notes is running — press ${hotkeyLabel} on a page tab to send HTML and analyze`
        : "Page Notes macOS app is not running — start Page Notes on your Mac",
    });
  } catch {
    /* ignore */
  }
}

async function sendToRuntime(payload, { force = false } = {}) {
  if (!appRunning) return { ok: false, skipped: true, reason: "app_not_running" };
  if (!payload?.content?.trim()) return { ok: false, skipped: true, reason: "empty_content" };

  const res = await fetch(`${RUNTIME_URL}/browser-content`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      content: payload.content,
      title: payload.title || "",
      url: payload.url || "",
      contentHash: payload.contentHash,
      triggerAnalysis: Boolean(payload.triggerAnalysis),
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.ok === false) {
    throw new Error(body.error || `Runtime error (${res.status})`);
  }

  console.log("[Page Notes companion] sent", payload.title, payload.charCount || payload.content.length);
  return body;
}

async function scanActiveTab({ force = false } = {}) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || tab.url?.startsWith("chrome://") || tab.url?.startsWith("chrome-extension://")) {
    return;
  }
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "SCAN_NOW", force });
  } catch {
    /* content script may not be injected yet */
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "HOTKEYS_CHANGED") {
    void updateBadge().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type !== "PAGE_CONTENT") return;

  sendToRuntime(message, { force: Boolean(message.force) })
    .then((result) => sendResponse({ ok: true, ...result }))
    .catch((err) => {
      console.warn("[Page Notes companion] send failed:", err.message || err);
      sendResponse({ ok: false, error: err.message || String(err) });
    });

  return true;
});

chrome.action.onClicked.addListener(async () => {
  await checkRuntimeHealth();
  if (appRunning) {
    await scanActiveTab({ force: true });
  } else {
    chrome.runtime.openOptionsPage();
  }
});

checkRuntimeHealth();
setInterval(checkRuntimeHealth, HEALTH_POLL_MS);
