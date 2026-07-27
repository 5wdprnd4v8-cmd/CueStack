/**
 * Page Notes — content script
 * Scrapes page content, debounces DOM changes, injects a transparent overlay.
 */

(function () {
  "use strict";

  const DEFAULT_DEBOUNCE_MS = globalThis.HRC_CONFIG?.DEBOUNCE_MS ?? 10000;
  const DEFAULT_OVERLAY_MARGIN = globalThis.HRC_CONFIG?.OVERLAY_MARGIN ?? 24;
  const OVERLAY_MIN_WIDTH = 280;
  const OVERLAY_MIN_HEIGHT = 200;
  const MIN_CHARS = globalThis.HRC_CONFIG?.MIN_CONTENT_CHARS ?? 40;

  let debounceMs = DEFAULT_DEBOUNCE_MS;
  let overlayBounds = null;
  let debounceTimer = null;
  let debounceCountdownInterval = null;
  let debounceEndsAt = 0;
  let debounceBaselineHash = "";
  let debounceBaselineText = "";
  let debounceSyncLock = false;
  let lastObservedText = "";
  let lastSentHash = "";
  let observer = null;
  let activated = false;
  let syncPaused = false;
  let previousText = "";
  let lastSentSnapshot = null;
  let panelHost = null;
  let panelShadow = null;
  let panelShell = null;
  let panelFrame = null;
  let msgChannel = "";
  let contentTabId = null;
  let hotkeys = HRCHotkeys.mergeHotkeys(null, globalThis.HRC_CONFIG);
  let passThrough = false;
  let popoutActive = false;
  let interviewMode = "coding";
  let boundsSaveTimer = null;
  let onWindowResize = null;
  let overlayGesture = null;
  let layoutRaf = null;
  let overlayPointerListenersBound = false;
  let tabCaptureHidden = false;

  function removeExtensionNodes(root) {
    if (panelHost && root.contains(panelHost)) {
      panelHost.remove();
      return;
    }
    if (panelHost?.parentNode === document.documentElement && root !== document.documentElement) {
      const last = root.lastElementChild;
      if (last?.tagName === "DIV" && last.children.length === 0) {
        last.remove();
      }
    }
  }

  async function copyTextToClipboard(text) {
    const value = text == null ? "" : String(text);
    if (!value) return false;

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
      /* fall through */
    }

    try {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }


  function extractVisibleText() {
    if (!document.body) return "";
    const clone = document.body.cloneNode(true);
    removeExtensionNodes(clone);
    clone.querySelectorAll("script, style, noscript, svg").forEach((el) => el.remove());
    return (clone.innerText || "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function extractEditorSources() {
    const sources = [];

    try {
      if (window.monaco?.editor?.getEditors) {
        window.monaco.editor.getEditors().forEach((ed, i) => {
          const val = ed.getValue()?.trim();
          if (val) sources.push(`--- Monaco editor ${i + 1} ---\n${val}`);
        });
      }
    } catch (_) {
      /* ignore */
    }

    document.querySelectorAll(".CodeMirror").forEach((el, i) => {
      if (el.CodeMirror) {
        const val = el.CodeMirror.getValue()?.trim();
        if (val) sources.push(`--- CodeMirror editor ${i + 1} ---\n${val}`);
      }
    });

    try {
      if (window.ace?.edit) {
        document.querySelectorAll(".ace_editor").forEach((el, i) => {
          try {
            const ed = window.ace.edit(el);
            const val = ed?.getValue()?.trim();
            if (val) sources.push(`--- ACE editor ${i + 1} ---\n${val}`);
          } catch (_) {
            /* ignore */
          }
        });
      }
    } catch (_) {
      /* ignore */
    }

    document.querySelectorAll("textarea").forEach((ta, i) => {
      if (panelHost?.contains(ta)) return;
      const val = ta.value?.trim();
      if (val && val.length > 8) {
        sources.push(`--- Textarea ${i + 1} ---\n${val}`);
      }
    });

    document.querySelectorAll("[contenteditable='true']").forEach((el, i) => {
      if (panelHost?.contains(el)) return;
      const val = (el.innerText || el.textContent || "").trim();
      if (val.length > 20) {
        sources.push(`--- Editable area ${i + 1} ---\n${val}`);
      }
    });

    return sources.join("\n\n");
  }

  function extractEditorLanguages() {
    const langs = [];

    try {
      if (window.monaco?.editor?.getEditors) {
        window.monaco.editor.getEditors().forEach((ed, i) => {
          const lang = ed.getModel()?.getLanguageId?.();
          if (lang) langs.push(`Monaco editor ${i + 1}: ${lang}`);
        });
      }
    } catch (_) {
      /* ignore */
    }

    document.querySelectorAll(".CodeMirror").forEach((el, i) => {
      const mode = el.CodeMirror?.getOption?.("mode");
      if (mode) langs.push(`CodeMirror editor ${i + 1}: ${mode}`);
    });

    try {
      if (window.ace?.edit) {
        document.querySelectorAll(".ace_editor").forEach((el, i) => {
          try {
            const mode = window.ace.edit(el)?.session?.getMode?.()?.$id;
            if (mode) langs.push(`ACE editor ${i + 1}: ${mode}`);
          } catch (_) {
            /* ignore */
          }
        });
      }
    } catch (_) {
      /* ignore */
    }

    return langs.join("\n");
  }

  function extractCleanHtml() {
    const root = document.documentElement.cloneNode(true);
    removeExtensionNodes(root);
    root.querySelectorAll(
      "script, style, noscript, svg, img, video, audio, iframe, link[rel='stylesheet']"
    ).forEach((el) => el.remove());

    let html = root.innerHTML
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/\s+/g, " ")
      .trim();

    return html;
  }

  function extractSnapshot() {
    return {
      title: document.title || "(untitled)",
      url: location.href,
      visibleText: extractVisibleText(),
      editorLanguages: extractEditorLanguages(),
      editors: extractEditorSources(),
      html: extractCleanHtml(),
    };
  }

  function tokenizeForDiff(text) {
    if (!text) return [];
    if (text.includes("<")) {
      return text
        .replace(/></g, ">\n<")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return text.split("\n").map((s) => s.trim()).filter(Boolean);
  }

  function formatCharDelta(before, after, label) {
    let start = 0;
    const minLen = Math.min(before.length, after.length);
    while (start < minLen && before[start] === after[start]) start++;

    let endBefore = before.length - 1;
    let endAfter = after.length - 1;
    while (endBefore >= start && endAfter >= start && before[endBefore] === after[endAfter]) {
      endBefore--;
      endAfter--;
    }

    const ctx = 60;
    const ctxStart = Math.max(0, start - ctx);
    const removed = before.slice(Math.max(0, endBefore - 400), endBefore + 1);
    const added = after.slice(Math.max(0, endAfter - 400), endAfter + 1);

    return (
      `[${label} — modified]\n` +
      `Context: …${before.slice(ctxStart, start)}▶CHANGE◀…\n\n` +
      `Before:\n${removed}\n\n` +
      `After:\n${added}`
    );
  }

  function diffSection(before, after, label) {
    before = before || "";
    after = after || "";
    if (before === after) return null;

    const oldTokens = tokenizeForDiff(before);
    const newTokens = tokenizeForDiff(after);
    const oldSet = new Set(oldTokens);
    const added = newTokens.filter((t) => !oldSet.has(t));
    const newSet = new Set(newTokens);
    const removed = oldTokens.filter((t) => !newSet.has(t));

    if (added.length === 0 && removed.length === 0) {
      return formatCharDelta(before, after, label);
    }

    const parts = [`[${label} — changed]`];
    if (removed.length) {
      parts.push(`Removed (${removed.length} fragment${removed.length === 1 ? "" : "s"}):\n${removed.slice(0, 40).join("\n")}`);
    }
    if (added.length) {
      parts.push(`Added (${added.length} fragment${added.length === 1 ? "" : "s"}):\n${added.slice(0, 40).join("\n")}`);
    }
    return parts.join("\n\n");
  }

  function buildDeltaContent(lastSnapshot, currentSnapshot) {
    const parts = [
      `[Title] ${currentSnapshot.title}`,
      `[URL] ${currentSnapshot.url}`,
      `[Manual refresh — only changes since last API call]`,
    ];

    const sections = [
      diffSection(lastSnapshot.visibleText, currentSnapshot.visibleText, "Visible Text"),
      diffSection(lastSnapshot.editors, currentSnapshot.editors, "Editor Source Code"),
      diffSection(lastSnapshot.html, currentSnapshot.html, "Page HTML"),
    ].filter(Boolean);

    if (sections.length === 0) return null;

    parts.push(...sections);
    return parts.join("\n\n---\n\n");
  }

  function isSystemDesignMode() {
    return interviewMode === "system_design";
  }

  async function capturePageScreenshot() {
    const restoreAfter = panelHost && activated && !popoutActive && !tabCaptureHidden;
    if (restoreAfter && panelHost) {
      panelHost.style.display = "none";
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await new Promise((resolve) => setTimeout(resolve, 120));

    try {
      const res = await chrome.runtime.sendMessage({ type: "CAPTURE_VISIBLE_TAB" });
      if (!res?.ok || !res.dataUrl) return null;
      const dataUrl = res.dataUrl;
      const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, "");
      return {
        data: base64,
        mimeType: "image/png",
        dataUrl,
      };
    } catch {
      return null;
    } finally {
      if (restoreAfter) {
        applyOverlayVisibility();
      }
    }
  }

  function extractPageContent() {
    const snap = extractSnapshot();
    const parts = [
      `[Title] ${snap.title}`,
      `[URL] ${snap.url}`,
    ];

    if (snap.visibleText) parts.push(`[Visible Text]\n${snap.visibleText}`);
    if (!isSystemDesignMode()) {
      if (snap.editorLanguages) parts.push(`[Editor Language]\n${snap.editorLanguages}`);
      if (snap.editors) parts.push(`[Editor Source Code]\n${snap.editors}`);
      if (snap.html) parts.push(`[Page HTML]\n${snap.html}`);
    } else if (snap.html) {
      parts.push(`[Page HTML]\n${snap.html.slice(0, 8000)}`);
    }

    let combined = parts.join("\n\n---\n\n");
    return combined;
  }

  function recordSentSnapshot() {
    lastSentSnapshot = extractSnapshot();
  }

  function hashText(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) {
      h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
    }
    return String(h);
  }

  function significantChange(a, b) {
    if (!a || !b) return true;
    if (Math.abs(a.length - b.length) > 30) return true;
    return hashText(a) !== hashText(b);
  }

  // -------------------------------------------------------------------------
  // Debounced send
  // -------------------------------------------------------------------------

  async function buildPayload(triggeredBy, isDelta) {
    const content = isDelta ? null : extractPageContent();
    let payloadContent = content;
    let delta = isDelta;

    if (isDelta) {
      const currentSnapshot = extractSnapshot();
      if (lastSentSnapshot) {
        payloadContent = buildDeltaContent(lastSentSnapshot, currentSnapshot);
        delta = true;
      } else {
        payloadContent = extractPageContent();
        delta = false;
      }
    }

    let screenshot = null;
    if (isSystemDesignMode()) {
      screenshot = await capturePageScreenshot();
    }

    return { content: payloadContent, isDelta: delta, screenshot };
  }

  async function sendContentUpdate(triggeredBy) {
    const content = extractPageContent();
    if (content.length < MIN_CHARS) {
      return;
    }
    if (!significantChange(previousText, content) && triggeredBy !== "manual") {
      return;
    }

    const hash = hashText(content);
    if (hash === lastSentHash && triggeredBy !== "manual") return;

    previousText = content;
    lastObservedText = content;
    lastSentHash = hash;
    recordSentSnapshot();
    clearDebounceCountdown();

    let screenshot = null;
    if (isSystemDesignMode()) {
      screenshot = await capturePageScreenshot();
    }

    chrome.runtime.sendMessage({
      type: triggeredBy === "manual" ? "MANUAL_REFRESH" : "CONTENT_CHANGED",
      payload: {
        content,
        url: location.href,
        title: document.title,
        charCount: content.length,
        triggeredBy,
        isDelta: false,
        screenshot,
      },
    });
  }

  async function sendDeltaSync(triggeredBy) {
    const { content, isDelta, screenshot } = await buildPayload(true, true);

    if (!content || content.length < (isSystemDesignMode() && screenshot?.data ? 1 : 10)) {
      chrome.runtime.sendMessage({ type: "NO_CHANGES" });
      return;
    }

    previousText = extractPageContent();
    lastObservedText = previousText;
    lastSentHash = hashText(previousText);
    recordSentSnapshot();
    clearDebounceCountdown();

    const isManual = triggeredBy === "manual";
    chrome.runtime.sendMessage({
      type: isManual ? "MANUAL_REFRESH" : "CONTENT_CHANGED",
      payload: {
        content,
        url: location.href,
        title: document.title,
        charCount: content.length,
        triggeredBy,
        isDelta,
        screenshot,
      },
    });
  }

  function sendManualRefresh() {
    void sendDeltaSync("manual");
  }

  function emitDebounceCountdown(active, secondsLeft) {
    chrome.runtime.sendMessage({
      type: "DEBOUNCE_TICK",
      active,
      secondsLeft,
      total: Math.round(debounceMs / 1000),
    });
  }

  function clearDebounceCountdown() {
    if (debounceCountdownInterval) {
      clearInterval(debounceCountdownInterval);
      debounceCountdownInterval = null;
    }
    emitDebounceCountdown(false, 0);
  }

  function clearAutoDebounce() {
    clearTimeout(debounceTimer);
    debounceTimer = null;
    debounceBaselineHash = "";
    debounceBaselineText = "";
    clearDebounceCountdown();
  }

  function syncContentBaseline() {
    const content = extractPageContent();
    lastObservedText = content;
    debounceBaselineText = content;
    debounceBaselineHash = hashText(content);
  }

  function hasPendingContentChange() {
    const content = extractPageContent();
    if (!significantChange(lastObservedText, content)) return false;
    if (lastSentSnapshot) {
      const delta = buildDeltaContent(lastSentSnapshot, extractSnapshot());
      return Boolean(delta && delta.length >= 10);
    }
    return content.length >= MIN_CHARS;
  }

  function setSyncPaused(paused) {
    const wasPaused = syncPaused;
    syncPaused = Boolean(paused);
    if (syncPaused) {
      clearAutoDebounce();
    } else if (wasPaused && activated) {
      syncContentBaseline();
    }
  }

  function fireDebouncedSync() {
    if (!activated || debounceSyncLock || syncPaused) return;
    if (!hasPendingContentChange()) {
      clearAutoDebounce();
      syncContentBaseline();
      chrome.runtime.sendMessage({ type: "NO_CHANGES" });
      return;
    }
    debounceSyncLock = true;
    clearAutoDebounce();
    void sendDeltaSync("auto").finally(() => {
      debounceSyncLock = false;
    });
  }

  function startDebounceCountdown() {
    if (debounceCountdownInterval) {
      clearInterval(debounceCountdownInterval);
      debounceCountdownInterval = null;
    }
    debounceEndsAt = Date.now() + debounceMs;
    const tick = () => {
      const msLeft = debounceEndsAt - Date.now();
      const secondsLeft = Math.max(0, Math.ceil(msLeft / 1000));
      emitDebounceCountdown(debounceTimer != null, secondsLeft);
      if (msLeft <= 0 && debounceTimer != null) {
        fireDebouncedSync();
      }
    };
    tick();
    debounceCountdownInterval = setInterval(tick, 250);
  }

  function onPageContentChanged() {
    if (syncPaused) return;
    const content = extractPageContent();

    if (debounceTimer != null) {
      if (!significantChange(debounceBaselineText, content)) return;
    } else if (!significantChange(lastObservedText, content)) {
      return;
    }

    lastObservedText = content;
    scheduleSend("auto");
  }

  function onDomMutated() {
    onPageContentChanged();
  }

  function scheduleSend(triggeredBy) {
    if (!activated) return;
    if (triggeredBy !== "manual" && syncPaused) return;

    clearTimeout(debounceTimer);
    clearDebounceCountdown();

    if (triggeredBy === "manual") {
      debounceBaselineHash = "";
      debounceBaselineText = "";
      sendManualRefresh();
      return;
    }

    const content = extractPageContent();
    debounceBaselineText = content;
    debounceBaselineHash = hashText(content);
    lastObservedText = content;
    debounceTimer = setTimeout(fireDebouncedSync, debounceMs);
    startDebounceCountdown();
  }

  function clampDebounceMs(ms) {
    return Math.max(3000, Math.min(120000, Math.round(ms)));
  }

  function clampOverlayMargin(px) {
    return Math.max(0, Math.min(120, Math.round(px)));
  }

  function boundsFromMargin(margin) {
    const m = clampOverlayMargin(margin);
    return {
      top: m,
      left: m,
      width: Math.max(OVERLAY_MIN_WIDTH, window.innerWidth - m * 2),
      height: Math.max(OVERLAY_MIN_HEIGHT, window.innerHeight - m * 2),
    };
  }

  function defaultOverlayBounds() {
    return boundsFromMargin(DEFAULT_OVERLAY_MARGIN);
  }

  function normalizeOverlayBounds(raw) {
    if (!raw || typeof raw !== "object") return defaultOverlayBounds();
    const top = Number(raw.top);
    const left = Number(raw.left);
    const width = Number(raw.width);
    const height = Number(raw.height);
    if (![top, left, width, height].every(Number.isFinite)) {
      return defaultOverlayBounds();
    }
    return { top, left, width, height };
  }

  function clampOverlayBounds(bounds) {
    const b = normalizeOverlayBounds(bounds);
    let { top, left, width, height } = b;
    width = Math.max(OVERLAY_MIN_WIDTH, Math.min(width, window.innerWidth));
    height = Math.max(OVERLAY_MIN_HEIGHT, Math.min(height, window.innerHeight));
    left = Math.max(0, Math.min(left, window.innerWidth - width));
    top = Math.max(0, Math.min(top, window.innerHeight - height));
    return { top, left, width, height };
  }

  function clampMoveBounds(bounds) {
    const b = normalizeOverlayBounds(bounds);
    const width = Math.max(
      OVERLAY_MIN_WIDTH,
      Math.min(b.width, window.innerWidth)
    );
    const height = Math.max(
      OVERLAY_MIN_HEIGHT,
      Math.min(b.height, window.innerHeight)
    );
    const left = Math.max(0, Math.min(b.left, window.innerWidth - width));
    const top = Math.max(0, Math.min(b.top, window.innerHeight - height));
    return { top, left, width, height };
  }

  function computeResizeBounds(start, edge, dx, dy) {
    let { top, left, width, height } = start;
    const right = left + width;
    const bottom = top + height;
    const maxW = window.innerWidth;
    const maxH = window.innerHeight;

    if (edge.includes("e")) {
      width = Math.max(OVERLAY_MIN_WIDTH, Math.min(start.width + dx, maxW - left));
    }
    if (edge.includes("w")) {
      const newLeft = Math.max(0, Math.min(left + dx, right - OVERLAY_MIN_WIDTH));
      left = newLeft;
      width = right - left;
    }
    if (edge.includes("s")) {
      height = Math.max(OVERLAY_MIN_HEIGHT, Math.min(start.height + dy, maxH - top));
    }
    if (edge.includes("n")) {
      const newTop = Math.max(0, Math.min(top + dy, bottom - OVERLAY_MIN_HEIGHT));
      top = newTop;
      height = bottom - top;
    }

    return { top, left, width, height };
  }

  function resolveOverlayBounds(settings) {
    if (settings?.overlayBounds) {
      return clampOverlayBounds(settings.overlayBounds);
    }
    if (Number.isFinite(settings?.overlayMargin)) {
      return clampOverlayBounds(boundsFromMargin(settings.overlayMargin));
    }
    return clampOverlayBounds(defaultOverlayBounds());
  }

  function scheduleOverlayBoundsSave() {
    clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      chrome.runtime.sendMessage({
        type: "SET_OVERLAY_BOUNDS",
        bounds: overlayBounds,
      });
    }, 180);
  }

  const OVERLAY_NUDGE = 100;

  function nudgeOverlayBounds(dx, dy) {
    if (!overlayBounds) return;
    overlayBounds = clampMoveBounds({
      ...overlayBounds,
      left: overlayBounds.left + dx,
      top: overlayBounds.top + dy,
    });
    paintHostLayout();
    scheduleOverlayBoundsSave();
  }

  function adjustOverlayWidth(delta) {
    if (!overlayBounds) return;
    overlayBounds = clampOverlayBounds({
      ...overlayBounds,
      width: overlayBounds.width + delta,
    });
    paintHostLayout();
    scheduleOverlayBoundsSave();
  }

  function adjustOverlayHeight(delta) {
    if (!overlayBounds) return;
    overlayBounds = clampOverlayBounds({
      ...overlayBounds,
      height: overlayBounds.height + delta,
    });
    paintHostLayout();
    scheduleOverlayBoundsSave();
  }

  function applySyncSettings(settings) {
    let rescheduleDebounce = false;
    let relayoutOverlay = false;

    const ms = Number(settings?.debounceMs);
    if (Number.isFinite(ms)) {
      const clamped = clampDebounceMs(ms);
      if (clamped !== debounceMs) {
        debounceMs = clamped;
        rescheduleDebounce = debounceTimer != null;
      }
    }

    if (settings?.overlayBounds) {
      const next = clampOverlayBounds(settings.overlayBounds);
      const prev = overlayBounds;
      if (
        !prev ||
        prev.top !== next.top ||
        prev.left !== next.left ||
        prev.width !== next.width ||
        prev.height !== next.height
      ) {
        overlayBounds = next;
        relayoutOverlay = true;
      }
    }

    if (Number.isFinite(settings?.backgroundOpacity)) {
      const opacity = Math.max(5, Math.min(100, Number(settings.backgroundOpacity)));
      if (panelFrame?.contentWindow && msgChannel) {
        panelFrame.contentWindow.postMessage(
          { ch: msgChannel, type: "BACKGROUND_OPACITY_CHANGED", opacity },
          "*"
        );
      }
    }

    if (settings?.hotkeys) {
      applyHotkeys(settings.hotkeys);
    }

    if (settings?.interviewMode) {
      interviewMode = settings.interviewMode === "system_design" ? "system_design" : "coding";
    }

    if (rescheduleDebounce && !syncPaused && debounceTimer != null) {
      scheduleSend("auto");
    }
    if (relayoutOverlay) applyHostLayout();
  }

  function loadPausedState(callback) {
    chrome.storage.local.get(["hrc_paused"], (data) => {
      setSyncPaused(Boolean(data?.hrc_paused));
      callback?.();
    });
  }

  function loadSyncSettings(callback) {
    chrome.storage.local.get(["hrc_settings"], (data) => {
      applySyncSettings(data?.hrc_settings);
      callback?.();
    });
  }

  function onContentMutated() {
    onDomMutated();
  }

  // -------------------------------------------------------------------------
  // MutationObserver — auto-sync only on DOM changes
  // -------------------------------------------------------------------------

  function startObserver() {
    if (!document.body) return;
    if (observer) observer.disconnect();

    observer = new MutationObserver(() => onContentMutated());

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "value", "contenteditable"],
    });

    syncContentBaseline();
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    clearTimeout(debounceTimer);
    clearDebounceCountdown();
  }

  function applyHotkeys(next) {
    hotkeys = HRCHotkeys.mergeHotkeys(next, globalThis.HRC_CONFIG);
  }

  function loadHotkeys(callback) {
    chrome.storage.local.get(["hrc_settings"], (data) => {
      applyHotkeys(data?.hrc_settings?.hotkeys);
      callback?.();
    });
  }

  function hotkeyTargetInPageField(target) {
    if (!target || target === document.body) return false;
    const el = target.nodeType === 1 ? target : target.parentElement;
    if (!el) return false;
    if (panelHost?.contains(el)) return false;
    return Boolean(el.closest("input, textarea, select, [contenteditable='true']"));
  }

  function pageScrollStepPx() {
    return Math.max(120, Math.round(window.innerHeight * 0.45));
  }

  function scrollHostPage(direction) {
    const delta = Number(direction) * pageScrollStepPx();
    if (!delta) return;
    window.scrollBy({ top: delta, left: 0, behavior: "auto" });
  }

  function onDocumentHotkey(event) {
    if (
      activated &&
      !popoutActive &&
      HRCHotkeys.eventMatches(event, hotkeys.passthrough)
    ) {
      event.preventDefault();
      event.stopPropagation();
      togglePassThrough();
      return;
    }

    if (hotkeyTargetInPageField(event.target)) return;

    if (HRCHotkeys.eventMatches(event, hotkeys.toggle)) {
      event.preventDefault();
      event.stopPropagation();
      if (!activated) activate();
      else removePanel();
      return;
    }

    if (!activated) return;

    if (HRCHotkeys.eventMatches(event, hotkeys.pause)) {
      event.preventDefault();
      event.stopPropagation();
      chrome.runtime.sendMessage({ type: "SET_PAUSED", paused: !syncPaused });
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.refresh)) {
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(debounceTimer);
      scheduleSend("manual");
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.moveLeft)) {
      event.preventDefault();
      event.stopPropagation();
      nudgeOverlayBounds(-OVERLAY_NUDGE, 0);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.moveRight)) {
      event.preventDefault();
      event.stopPropagation();
      nudgeOverlayBounds(OVERLAY_NUDGE, 0);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.moveUp)) {
      event.preventDefault();
      event.stopPropagation();
      nudgeOverlayBounds(0, -OVERLAY_NUDGE);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.moveDown)) {
      event.preventDefault();
      event.stopPropagation();
      nudgeOverlayBounds(0, OVERLAY_NUDGE);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.shrinkWidth)) {
      event.preventDefault();
      event.stopPropagation();
      adjustOverlayWidth(-OVERLAY_NUDGE);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.growWidth)) {
      event.preventDefault();
      event.stopPropagation();
      adjustOverlayWidth(OVERLAY_NUDGE);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.shrinkHeight)) {
      event.preventDefault();
      event.stopPropagation();
      adjustOverlayHeight(-OVERLAY_NUDGE);
      return;
    }

    if (HRCHotkeys.eventMatches(event, hotkeys.growHeight)) {
      event.preventDefault();
      event.stopPropagation();
      adjustOverlayHeight(OVERLAY_NUDGE);
      return;
    }

    if (
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      (event.key === "j" || event.key === "k")
    ) {
      event.preventDefault();
      event.stopPropagation();
      scrollHostPage(event.key === "j" ? -1 : 1);
    }
  }

  function createMsgChannel() {
    if (globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID().replace(/-/g, "");
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }

  function paintHostLayout() {
    if (!panelHost || !overlayBounds) return;
    const b = overlayBounds;
    panelHost.style.top = `${b.top}px`;
    panelHost.style.left = `${b.left}px`;
    panelHost.style.width = `${b.width}px`;
    panelHost.style.height = `${b.height}px`;
  }

  function scheduleHostLayoutPaint() {
    if (layoutRaf != null) return;
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = null;
      paintHostLayout();
    });
  }

  function ensureGestureStyle() {
    if (document.getElementById("hrc-gesture-style")) return;
    const style = document.createElement("style");
    style.id = "hrc-gesture-style";
    style.textContent =
      "html.hrc-overlay-gesture,html.hrc-overlay-gesture body{user-select:none!important;-webkit-user-select:none!important}";
    document.documentElement.appendChild(style);
  }

  function setGestureCursor(cursor) {
    document.documentElement.style.cursor = cursor || "";
  }

  function endOverlayGesture(event) {
    if (!overlayGesture) return;
    if (
      event &&
      event.type !== "pointercancel" &&
      event.type !== "blur" &&
      event.pointerId != null &&
      event.pointerId !== overlayGesture.pointerId
    ) {
      return;
    }

    const { target, pointerId } = overlayGesture;
    if (target?.releasePointerCapture && pointerId != null) {
      try {
        target.releasePointerCapture(pointerId);
      } catch (_) {
        /* ignore */
      }
    }

    overlayGesture = null;
    document.documentElement.classList.remove("hrc-overlay-gesture");
    document.body.style.userSelect = "";
    setGestureCursor("");

    if (panelHost) {
      overlayBounds = clampOverlayBounds(overlayBounds || defaultOverlayBounds());
      paintHostLayout();
      scheduleOverlayBoundsSave();
    }
  }

  function onOverlayPointerMove(event) {
    if (!overlayGesture || event.pointerId !== overlayGesture.pointerId) return;

    event.preventDefault();

    const dx = event.clientX - overlayGesture.startX;
    const dy = event.clientY - overlayGesture.startY;
    const start = overlayGesture.startBounds;

    if (overlayGesture.mode === "move") {
      overlayBounds = clampMoveBounds({
        ...start,
        top: start.top + dy,
        left: start.left + dx,
      });
    } else {
      overlayBounds = computeResizeBounds(start, overlayGesture.edge, dx, dy);
    }

    scheduleHostLayoutPaint();
  }

  function beginOverlayGesture(mode, edge, event) {
    if (event.button !== 0) return;
    if (overlayGesture) endOverlayGesture();

    event.preventDefault();
    event.stopPropagation();

    const target = event.currentTarget;
    if (target?.setPointerCapture && event.pointerId != null) {
      try {
        target.setPointerCapture(event.pointerId);
      } catch (_) {
        /* ignore */
      }
    }

    ensureGestureStyle();
    overlayGesture = {
      mode,
      edge: edge || null,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startBounds: { ...clampOverlayBounds(overlayBounds || defaultOverlayBounds()) },
      target,
    };
    overlayBounds = overlayGesture.startBounds;

    document.documentElement.classList.add("hrc-overlay-gesture");
    document.body.style.userSelect = "none";
    setGestureCursor(mode === "move" ? "grabbing" : getResizeCursor(edge));
  }

  function getResizeCursor(edge) {
    if (edge === "n" || edge === "s") return "ns-resize";
    if (edge === "e" || edge === "w") return "ew-resize";
    if (edge === "ne" || edge === "sw") return "nesw-resize";
    if (edge === "nw" || edge === "se") return "nwse-resize";
    return "default";
  }

  function ensureOverlayPointerListeners() {
    if (overlayPointerListenersBound) return;
    overlayPointerListenersBound = true;
    document.addEventListener("pointermove", onOverlayPointerMove, { passive: false });
    document.addEventListener("pointerup", endOverlayGesture);
    document.addEventListener("pointercancel", endOverlayGesture);
    window.addEventListener("blur", endOverlayGesture);
  }

  function applyHostLayout() {
    if (!panelHost) return;
    overlayBounds = clampOverlayBounds(overlayBounds || defaultOverlayBounds());
    if (!panelHost.style.position) {
      panelHost.style.cssText =
        "position:fixed;z-index:2147483646;pointer-events:none;margin:0;padding:0;border:0;background:transparent;";
    }
    paintHostLayout();
  }

  function bindOverlayInteractions(shell) {
    ensureOverlayPointerListeners();

    const dragBar = shell.querySelector(".overlay-drag-bar");
    dragBar?.addEventListener("pointerdown", (event) => {
      beginOverlayGesture("move", null, event);
    });

    shell.querySelectorAll(".resize-handle").forEach((handle) => {
      handle.addEventListener("pointerdown", (event) => {
        const edge = [...handle.classList]
          .find((cls) => cls.startsWith("resize-") && cls !== "resize-handle")
          ?.slice("resize-".length);
        if (!edge) return;
        beginOverlayGesture("resize", edge, event);
      });
    });
  }

  function ensureWindowResizeListener() {
    if (onWindowResize) return;
    onWindowResize = () => {
      if (!panelHost || !activated) return;
      overlayBounds = clampOverlayBounds(overlayBounds || defaultOverlayBounds());
      applyHostLayout();
    };
    window.addEventListener("resize", onWindowResize);
  }

  function removeWindowResizeListener() {
    if (!onWindowResize) return;
    window.removeEventListener("resize", onWindowResize);
    onWindowResize = null;
  }

  function applyOverlayVisibility() {
    if (!panelHost || !activated) return;
    const hide = popoutActive || tabCaptureHidden;
    panelHost.style.display = hide ? "none" : "";
    if (!hide) applyHostLayout();
  }

  function setTabCaptureHidden(hidden) {
    const next = Boolean(hidden);
    if (tabCaptureHidden === next) return;
    tabCaptureHidden = next;
    applyOverlayVisibility();
    forwardToPanel({ type: "TAB_CAPTURE_CHANGED", captured: tabCaptureHidden });
  }

  function syncTabCaptureState() {
    chrome.runtime.sendMessage({ type: "CHECK_TAB_CAPTURE" }, (res) => {
      if (chrome.runtime.lastError) return;
      setTabCaptureHidden(Boolean(res?.captured));
    });
  }

  function setPopoutActive(active) {
    popoutActive = Boolean(active);
    if (popoutActive && passThrough) setPassThrough(false);
    applyOverlayVisibility();
  }

  function setPassThrough(enabled) {
    if (popoutActive && enabled) return;
    passThrough = Boolean(enabled);
    if (panelFrame) {
      panelFrame.classList.toggle("pass-through", passThrough);
    }
    forwardToPanel({ type: "PASS_THROUGH_CHANGED", passThrough });
  }

  function togglePassThrough() {
    setPassThrough(!passThrough);
  }

  function teardownPanel() {
    endOverlayGesture();
    if (layoutRaf != null) {
      cancelAnimationFrame(layoutRaf);
      layoutRaf = null;
    }
    clearTimeout(boundsSaveTimer);
    boundsSaveTimer = null;
    removeWindowResizeListener();
    if (panelHost?.parentNode) {
      panelHost.parentNode.removeChild(panelHost);
    }
    panelHost = null;
    panelShadow = null;
    panelShell = null;
    panelFrame = null;
    msgChannel = "";
    contentTabId = null;
    passThrough = false;
    tabCaptureHidden = false;
  }

  function forwardToPanel(message) {
    if (!panelFrame?.contentWindow || !msgChannel) return;
    panelFrame.contentWindow.postMessage({ ch: msgChannel, ...message }, "*");
  }

  function injectPanel(onReady) {
    if (panelHost) {
      onReady?.();
      return;
    }

    if (!msgChannel) msgChannel = createMsgChannel();

    chrome.runtime.sendMessage({ type: "GET_MY_TAB_ID" }, (tabRes) => {
      contentTabId = tabRes?.tabId ?? null;

      chrome.storage.local.get(["hrc_settings"], (data) => {
        const opacity = data?.hrc_settings?.backgroundOpacity ?? globalThis.HRC_CONFIG?.BACKGROUND_OPACITY ?? 55;
        overlayBounds = resolveOverlayBounds(data?.hrc_settings);
        const title = encodeURIComponent(document.title || "Untitled");

        panelHost = document.createElement("div");
        panelShadow = panelHost.attachShadow({ mode: "closed" });

        const styleLink = document.createElement("link");
        styleLink.rel = "stylesheet";
        styleLink.href = chrome.runtime.getURL("content/content-styles.css");

        panelShell = document.createElement("div");
        panelShell.className = "shell";

        const dragBar = document.createElement("div");
        dragBar.className = "overlay-drag-bar";
        dragBar.title = "Drag to move overlay";

        panelFrame = document.createElement("iframe");
        panelFrame.className = "frame";
        const tabQuery = contentTabId != null ? `&tabId=${contentTabId}` : "";
        panelFrame.src = chrome.runtime.getURL(
          `panel/panel.html?embedded=1&ch=${encodeURIComponent(msgChannel)}&opacity=${opacity}&title=${title}${tabQuery}`
        );
        panelFrame.title = "Page Notes";
        panelFrame.setAttribute("allowtransparency", "true");
        panelFrame.setAttribute("allow", "clipboard-write");

        panelShell.appendChild(dragBar);
        panelShell.appendChild(panelFrame);

        for (const edge of ["s", "e", "w", "ne", "nw", "se", "sw"]) {
          const handle = document.createElement("div");
          handle.className = `resize-handle resize-${edge}`;
          handle.title = "Resize overlay";
          panelShell.appendChild(handle);
        }

        panelShadow.appendChild(styleLink);
        panelShadow.appendChild(panelShell);
        document.documentElement.appendChild(panelHost);
        bindOverlayInteractions(panelShell);
        ensureWindowResizeListener();
        applyHostLayout();
        syncTabCaptureState();
        if (passThrough) {
          panelFrame.classList.add("pass-through");
        }
        onReady?.();
      });
    });
  }

  // -------------------------------------------------------------------------
  // Activation — draggable / resizable overlay
  // -------------------------------------------------------------------------

  function activate() {
    if (activated) return;
    activated = true;
    if (!msgChannel) msgChannel = createMsgChannel();
    injectPanel(() => {
      loadPausedState(() => {
        loadSyncSettings(() => startObserver());
      });
    });
    chrome.runtime.sendMessage({ type: "TAB_ACTIVATED" });
  }

  function removePanel() {
    stopObserver();
    teardownPanel();
    activated = false;
    previousText = "";
    lastSentHash = "";
    lastSentSnapshot = null;
    chrome.runtime.sendMessage({ type: "TAB_DEACTIVATED" });
  }

  async function sendFollowUpPayload(prompt) {
    const content = extractPageContent();
    let screenshot = null;
    if (isSystemDesignMode()) {
      screenshot = await capturePageScreenshot();
    }
    chrome.runtime.sendMessage({
      type: "FOLLOW_UP",
      payload: {
        prompt,
        content,
        url: location.href,
        title: document.title,
        charCount: content.length,
        screenshot,
      },
    });
  }

  // -------------------------------------------------------------------------
  // Messages from background / popup panel
  // -------------------------------------------------------------------------

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "COPY_TEXT") {
      copyTextToClipboard(message.text)
        .then((ok) => sendResponse({ ok }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    switch (message.type) {
      case "ACTIVATE_OR_TOGGLE":
        if (!activated) activate();
        else removePanel();
        break;
      case "ACTIVATE":
        activate();
        break;
      case "DEACTIVATE":
        removePanel();
        break;
      case "POPOUT_MODE":
        setPopoutActive(Boolean(message.active));
        forwardToPanel(message);
        break;
      case "TAB_CAPTURE_CHANGED":
        setTabCaptureHidden(Boolean(message.captured));
        break;
      case "SYNC_SETTINGS_CHANGED":
        applySyncSettings({
          debounceMs: message.debounceMs,
          backgroundOpacity: message.backgroundOpacity,
          overlayBounds: message.overlayBounds,
          hotkeys: message.hotkeys,
          interviewMode: message.interviewMode,
        });
        forwardToPanel(message);
        break;
      case "PAUSED_CHANGED":
        setSyncPaused(message.paused);
        forwardToPanel(message);
        break;
      case "STATUS":
      case "ITERATION_STARTED":
      case "ITERATION_BATCH_STARTED":
      case "ITERATION_UPDATED":
      case "ITERATION_STREAMING":
      case "ITERATION_READY":
      case "DEBOUNCE_COUNTDOWN":
      case "ERROR":
      case "STATE_UPDATED":
      case "NO_CHANGES":
      case "CLEARED":
        forwardToPanel(message);
        if (message.type === "CLEARED") {
          lastSentSnapshot = null;
          previousText = "";
          lastSentHash = "";
        }
        break;
      case "TRIGGER_MANUAL_REFRESH":
        clearTimeout(debounceTimer);
        scheduleSend("manual");
        break;
      case "TRIGGER_FOLLOW_UP":
        clearTimeout(debounceTimer);
        void sendFollowUpPayload(message.prompt);
        break;
      case "SCROLL_PAGE":
        scrollHostPage(message.direction);
        break;
    }
  });

  window.addEventListener("message", (event) => {
    if (!msgChannel || event.data?.ch !== msgChannel) return;

    switch (event.data.type) {
      case "MANUAL_REFRESH":
        clearTimeout(debounceTimer);
        scheduleSend("manual");
        break;
      case "TOGGLE_OVERLAY":
        if (activated) removePanel();
        break;
      case "TOGGLE_PASS_THROUGH":
        if (!popoutActive) togglePassThrough();
        break;
      case "POP_OUT":
        chrome.runtime.sendMessage({ type: "OPEN_POPOUT", sourceTabId: contentTabId });
        break;
      case "DOCK_PANEL":
        chrome.runtime.sendMessage({ type: "DOCK_PANEL", sourceTabId: contentTabId });
        break;
      case "FOLLOW_UP": {
        void sendFollowUpPayload(event.data.prompt);
        break;
      }
      case "SET_PANEL_OPACITY":
        break;
      case "COPY_TEXT": {
        const requestId = event.data.requestId;
        copyTextToClipboard(event.data.text).then((ok) => {
          if (panelFrame?.contentWindow && msgChannel) {
            panelFrame.contentWindow.postMessage(
              { ch: msgChannel, type: "COPY_TEXT_RESULT", requestId, ok },
              "*"
            );
          }
        });
        break;
      }
      case "SCROLL_PAGE":
        scrollHostPage(event.data.direction);
        break;
      case "RUNTIME_MESSAGE":
        chrome.runtime.sendMessage(event.data.message, (response) => {
          if (panelFrame?.contentWindow && msgChannel) {
            panelFrame.contentWindow.postMessage(
              {
                ch: msgChannel,
                type: "RUNTIME_RESPONSE",
                requestId: event.data.requestId,
                response,
              },
              "*"
            );
          }
        });
        break;
    }
  });

  document.addEventListener("keydown", onDocumentHotkey, true);
  loadHotkeys();

})();
