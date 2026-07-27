/* global HRC_CONFIG, HRCCodeSanitize, HRCSystemDesign, CursorClient, HRCHotkeys */
importScripts(
  "../config.js",
  "../lib/code-sanitize.js",
  "../lib/system-design.js",
  "../lib/cursor-client.js",
  "../lib/hotkeys.js",
  "../lib/coding-languages.js"
);

const STORAGE_KEYS = {
  iterations: "hrc_iterations",
  paused: "hrc_paused",
  activeIndex: "hrc_active_index",
  settings: "hrc_settings",
};

let activeBatchCount = 0;
let lastContentHash = "";
const enabledTabs = new Set();
/** @type {Map<number, { windowId: number, tabId?: number }>} */
const popouts = new Map();
const TAB_CAPTURE_POLL_MS = 1500;
let tabCapturePollTimer = null;

function isCaptureActiveStatus(status) {
  return status === "active" || status === "pending";
}

async function isTabCaptured(tabId) {
  if (tabId == null || !chrome.tabCapture?.getCapturedTabs) return false;
  try {
    const tabs = await chrome.tabCapture.getCapturedTabs();
    return tabs.some(
      (entry) => entry.tabId === tabId && isCaptureActiveStatus(entry.status)
    );
  } catch {
    return false;
  }
}

async function syncTabCaptureVisibility(tabId) {
  if (tabId == null) return;
  const captured = await isTabCaptured(tabId);
  await broadcast({ type: "TAB_CAPTURE_CHANGED", captured }, tabId);
}

async function syncAllEnabledTabCapture() {
  await Promise.all([...enabledTabs].map((tabId) => syncTabCaptureVisibility(tabId)));
}

function ensureTabCapturePoll() {
  if (tabCapturePollTimer != null) return;
  tabCapturePollTimer = setInterval(() => {
    if (enabledTabs.size === 0) return;
    void syncAllEnabledTabCapture();
  }, TAB_CAPTURE_POLL_MS);
}

if (chrome.tabCapture?.onStatusChanged) {
  chrome.tabCapture.onStatusChanged.addListener((info) => {
    if (info?.tabId != null) {
      void syncTabCaptureVisibility(info.tabId);
      return;
    }
    void syncAllEnabledTabCapture();
  });
}

const POPUP_WIDTH = 420;
const POPUP_HEIGHT = 820;

chrome.tabs.onRemoved.addListener((tabId) => {
  enabledTabs.delete(tabId);
  if (popouts.has(tabId)) {
    closePopout(tabId);
  }
});

chrome.windows.onRemoved.addListener((windowId) => {
  for (const [tabId, info] of popouts) {
    if (info.windowId === windowId) {
      popouts.delete(tabId);
      broadcast({ type: "POPOUT_MODE", active: false }, tabId);
    }
  }
});

// ---------------------------------------------------------------------------
// Storage helpers
// ---------------------------------------------------------------------------

async function getState() {
  const data = await chrome.storage.local.get(Object.values(STORAGE_KEYS));
  return {
    iterations: data[STORAGE_KEYS.iterations] || [],
    paused: Boolean(data[STORAGE_KEYS.paused]),
    activeIndex: data[STORAGE_KEYS.activeIndex] ?? -1,
    settings: {
      debounceMs: HRC_CONFIG.DEBOUNCE_MS,
      pollIntervalMs: HRC_CONFIG.POLL_INTERVAL_MS,
      ...data[STORAGE_KEYS.settings],
      hotkeys: normalizeHotkeys(data[STORAGE_KEYS.settings]?.hotkeys),
    },
  };
}

async function getCursorSettings() {
  const state = await getState();
  return state.settings;
}

async function saveCursorSettings(updates) {
  const state = await getState();
  const next = { ...state.settings, ...updates };
  await chrome.storage.local.set({ [STORAGE_KEYS.settings]: next });
  return next;
}

async function resolveCursorSettings() {
  return getCursorSettings();
}

function authStatusFromSettings(settings) {
  const apiKey = (settings?.apiKey || "").trim();
  const bridgeUrl = (settings?.bridgeUrl || HRC_CONFIG.BRIDGE_URL || "").trim();
  return {
    configured: Boolean(apiKey),
    masked: maskApiKey(apiKey),
    hasBridgeUrl: Boolean(bridgeUrl),
  };
}

function normalizeCursorModel(value) {
  if (!value || typeof value !== "object") return null;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  if (!id) return null;
  const params = Array.isArray(value.params)
    ? value.params
        .filter((p) => p && typeof p.id === "string" && typeof p.value === "string")
        .map((p) => ({ id: p.id.trim(), value: p.value.trim() }))
    : [];
  return params.length ? { id, params } : { id };
}

function resolveCursorModel(settings, fallback = HRC_CONFIG.CURSOR_MODEL_FAST) {
  return normalizeCursorModel(settings?.cursorModel) || fallback;
}

function maskApiKey(apiKey) {
  if (!apiKey) return null;
  if (apiKey.length <= 8) return "••••••••";
  return `${apiKey.slice(0, 4)}${"•".repeat(Math.min(12, apiKey.length - 8))}${apiKey.slice(-4)}`;
}

async function saveIterations(iterations, activeIndex) {
  await chrome.storage.local.set({
    [STORAGE_KEYS.iterations]: iterations,
    [STORAGE_KEYS.activeIndex]: activeIndex,
  });
}

async function broadcast(message, tabId) {
  const targets = tabId != null ? [tabId] : [...enabledTabs];
  for (const id of targets) {
    chrome.tabs.sendMessage(id, message).catch(() => {
      enabledTabs.delete(id);
    });
  }
}

async function broadcastToPanels(message, tabId) {
  await broadcast(message, tabId);
  try {
    chrome.runtime.sendMessage({ ...message, targetTabId: tabId });
  } catch {
    /* popup panel may be closed */
  }
}

async function openPopout(sourceTabId) {
  const existing = popouts.get(sourceTabId);
  if (existing) {
    try {
      await chrome.windows.update(existing.windowId, { focused: true });
    } catch {
      popouts.delete(sourceTabId);
    }
    if (popouts.has(sourceTabId)) return;
  }

  const tab = await chrome.tabs.get(sourceTabId);
  const title = encodeURIComponent(tab.title || "Page Notes");
  let left;
  let top;
  let width = POPUP_WIDTH;
  let height = POPUP_HEIGHT;

  try {
    const hostWin = await chrome.windows.get(tab.windowId);
    width = Math.min(POPUP_WIDTH, Math.max(360, (hostWin.width || 1200) - 48));
    height = Math.min(POPUP_HEIGHT, Math.max(480, (hostWin.height || 800) - 48));
    left = Math.max(0, (hostWin.left || 0) + (hostWin.width || 1200) - width - 12);
    top = Math.max(0, (hostWin.top || 0) + 12);
  } catch {
    left = undefined;
    top = undefined;
  }

  const url = chrome.runtime.getURL(
    `panel/panel.html?mode=popup&tabId=${sourceTabId}&title=${title}`
  );

  const popup = await chrome.windows.create({
    url,
    type: "popup",
    width,
    height,
    left,
    top,
    focused: true,
  });

  popouts.set(sourceTabId, {
    windowId: popup.id,
    tabId: popup.tabs?.[0]?.id,
  });

  await broadcast({ type: "POPOUT_MODE", active: true }, sourceTabId);
}

async function closePopout(sourceTabId) {
  const info = popouts.get(sourceTabId);
  if (!info) return;
  popouts.delete(sourceTabId);
  try {
    await chrome.windows.remove(info.windowId);
  } catch {
    /* already closed */
  }
  await broadcast({ type: "POPOUT_MODE", active: false }, sourceTabId);
}

function clampOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return HRC_CONFIG.BACKGROUND_OPACITY;
  return Math.max(5, Math.min(100, Math.round(n)));
}

function clampOverlayBounds(bounds) {
  const top = Number(bounds?.top);
  const left = Number(bounds?.left);
  const width = Number(bounds?.width);
  const height = Number(bounds?.height);
  if (![top, left, width, height].every(Number.isFinite)) return null;
  const minW = 280;
  const minH = 200;
  const maxW = 4096;
  const maxH = 4096;
  const w = Math.max(minW, Math.min(width, maxW));
  const h = Math.max(minH, Math.min(height, maxH));
  const l = Math.max(0, Math.min(left, maxW - w));
  const t = Math.max(0, Math.min(top, maxH - h));
  return { top: t, left: l, width: w, height: h };
}

function normalizeOverlayBounds(bounds) {
  return clampOverlayBounds(bounds);
}

function normalizeHotkeys(hotkeys) {
  return HRCHotkeys.mergeHotkeys(hotkeys, HRC_CONFIG);
}

function normalizeInterviewMode(mode) {
  return mode === "system_design" ? "system_design" : "coding";
}

function isSystemDesignMode(settings) {
  return normalizeInterviewMode(settings?.interviewMode) === "system_design";
}

function normalizeCodingLanguage(value) {
  return HRCCodingLanguages.normalizeCodingLanguage(value);
}

function buildSyncPayload(settings) {
  return {
    debounceMs: clampDebounceMs(settings.debounceMs),
    pollIntervalMs: clampPollIntervalMs(settings.pollIntervalMs),
    backgroundOpacity: clampOpacity(settings.backgroundOpacity),
    overlayBounds: normalizeOverlayBounds(settings.overlayBounds),
    hotkeys: normalizeHotkeys(settings.hotkeys),
    interviewMode: normalizeInterviewMode(settings.interviewMode),
    codingLanguage: normalizeCodingLanguage(settings.codingLanguage),
    cursorModel: normalizeCursorModel(settings.cursorModel),
  };
}

// ---------------------------------------------------------------------------
// Cursor API
// ---------------------------------------------------------------------------

function pageContext(pageContent, pageUrl, pageTitle) {
  const content = (pageContent || "").trim() || "(empty page)";
  return { content, pageUrl, pageTitle: pageTitle || "(unknown)" };
}

function buildPrompt(pageContent, pageUrl, pageTitle, prevResponse, isDelta = false, codingLanguage = "auto") {
  const { content, pageTitle: title } = pageContext(pageContent, pageUrl, pageTitle);
  const prev = (prevResponse || "").trim() || "(none)";

  const contentIntro = isDelta
    ? `Changes since last analysis:\n${content}`
    : `Page content:\n${content}`;

  const deltaNote = isDelta
    ? "The user clicked Refresh — focus on what changed and update your walkthrough.\n\n"
    : "";

  return `You are helping a candidate during a live coding interview. Give a clear spoken-style walkthrough they can follow.

${deltaNote}Page title: ${title}
Page URL: ${pageUrl}

${contentIntro}

Your previous guidance (may be stale):
${prev}

${HRCCodingLanguages.buildInterviewVoice(codingLanguage)}

Walk through every summarized approach in order — each with explanation and its own complete code block. Be thorough but readable. Keep the Summary block with Big O time and space at the very top.`;
}

function buildCodingClarifyingQuestionsPrompt(pageContent, pageUrl, pageTitle) {
  const { content, pageTitle: title } = pageContext(pageContent, pageUrl, pageTitle);

  return `You are helping a candidate at the very START of a live **coding** interview — before any solving.

Page title: ${title}
Page URL: ${pageUrl}

Page content:
${content}

Output ONLY 4–6 clarifying questions you'd ask the interviewer. One short line per question.

Rules:
- Markdown bullet list only (no headings, no code, no algorithms).
- Each bullet ≤ 12 words.
- Entire answer ≤ 80 words.
- Focus on I/O format, constraints, edge cases, empty input, duplicates, and bounds — not solutions.`;
}

function buildTestsPrompt(pageContent, pageUrl, pageTitle, solutionResponse, codingLanguage = "auto") {
  const { content, pageTitle: title } = pageContext(pageContent, pageUrl, pageTitle);
  const solution = (solutionResponse || "").trim() || "(none)";

  return `You are helping a candidate during a live coding interview.

Page title: ${title}
Page URL: ${pageUrl}

Page content:
${content}

The **Solution** tab already contains a summary, walkthrough, and code for each approach (brute force through optimal):

${solution}

Your ONLY job now: write a **Tests** tab with copy-paste runnable test cases (assertions) against that solution.

${HRCCodingLanguages.buildCodingTestsVoice(codingLanguage)}`;
}

function buildFollowUpPrompt(pageContent, pageUrl, pageTitle, history, userPrompt, codingLanguage = "auto") {
  const { content, pageTitle: title } = pageContext(pageContent, pageUrl, pageTitle);
  return `You are helping a candidate in a live coding interview. They asked a follow-up.

Page title: ${title}
Page URL: ${pageUrl}

Current page content:
${content}

Prior conversation:
${history || "(none)"}

Follow-up question:
${userPrompt}

${HRCCodingLanguages.buildInterviewVoice(codingLanguage)}

Answer the follow-up in the same spoken, step-by-step style.`;
}

function buildConversationHistory(iterations) {
  const parts = [];
  for (const iter of iterations) {
    if (iter.pending || !iter.response) continue;
    if (iter.followUpPrompt) {
      parts.push(`[Follow-up]\nQ: ${iter.followUpPrompt}\nA: ${iter.response}`);
    } else if (iter.mode === "clarifying_questions") {
      parts.push(`[Clarifying Questions]\n${iter.response}`);
    } else if (iter.mode === "tests") {
      parts.push(`[Tests]\n${iter.response}`);
    } else {
      parts.push(`[Solution]\n${iter.response}`);
    }
  }
  return parts.join("\n\n---\n\n");
}

async function callCursor(prompt, model, onPartial, options = {}) {
  const settings = await resolveCursorSettings();
  if (!(settings.apiKey || "").trim()) {
    throw new Error("Missing Cursor API key. Open sidebar settings and add your key.");
  }

  const systemDesign = Boolean(options.systemDesign);
  const images = options.images;
  const sanitize = (text) =>
    systemDesign ? HRCSystemDesign.sanitizeResponse(text) : sanitizeResponseCodeBlocks(text);

  let lastBroadcast = 0;
  let lastText = "";
  const response = await CursorClient.callChatStream(
    prompt,
    settings,
    HRC_CONFIG,
    model,
    (text, done) => {
      const sanitized = sanitize(text);
      if (onPartial && sanitized !== lastText) {
        const now = Date.now();
        if (!done && now - lastBroadcast < 80) return;
        lastBroadcast = now;
        lastText = sanitized;
        onPartial(sanitized, done);
      }
    },
    images
  );

  if (!response?.trim()) {
    throw new Error("Cursor API returned an empty response.");
  }

  return sanitize(response);
}

function sanitizeResponseCodeBlocks(text) {
  return HRCCodeSanitize.sanitizeFencedCodeBlocks(text);
}

function findLastResponse(iterations, preferredMode) {
  if (preferredMode) {
    for (let i = iterations.length - 1; i >= 0; i--) {
      const iter = iterations[i];
      if (iter.pending || !iter.response || iter.error) continue;
      if (iter.mode === preferredMode) return iter.response;
    }
  }
  for (let i = iterations.length - 1; i >= 0; i--) {
    const iter = iterations[i];
    if (iter.pending || !iter.response || iter.error) continue;
    return iter.response;
  }
  return null;
}

let saveLock = Promise.resolve();

function withSaveLock(fn) {
  const next = saveLock.then(fn);
  saveLock = next.catch(() => {});
  return next;
}

function resolveActiveIndex(currentIndex, iterations, fallbackIndex) {
  if (Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < iterations.length) {
    return currentIndex;
  }
  if (Number.isInteger(fallbackIndex) && fallbackIndex >= 0 && fallbackIndex < iterations.length) {
    return fallbackIndex;
  }
  return iterations.length > 0 ? 0 : -1;
}

async function addPendingIteration(iteration, tabId) {
  return withSaveLock(async () => {
    const state = await getState();
    const iterations = [...state.iterations, iteration];
    const activeIndex = resolveActiveIndex(state.activeIndex, iterations, iterations.length - 1);
    await saveIterations(iterations, activeIndex);
    await broadcastToPanels(
      {
        type: "ITERATION_STARTED",
        iterations,
        activeIndex,
        batchId: iteration.batchId,
      },
      tabId
    );
  });
}

async function updateIterationStream(id, response, tabId, done) {
  return withSaveLock(async () => {
    const state = await getState();
    const index = state.iterations.findIndex((i) => i.id === id);
    if (index === -1) return;

    const iterations = [...state.iterations];
    iterations[index] = {
      ...iterations[index],
      response,
      pending: !done,
      streaming: !done,
    };
    await saveIterations(iterations, state.activeIndex);
    await broadcastToPanels(
      {
        type: done ? "ITERATION_UPDATED" : "ITERATION_STREAMING",
        iteration: iterations[index],
        index,
        iterations,
      },
      tabId
    );
  });
}

async function completeIteration(id, updates, tabId) {
  return withSaveLock(async () => {
    const state = await getState();
    const index = state.iterations.findIndex((i) => i.id === id);
    if (index === -1) return;

    const iterations = [...state.iterations];
    iterations[index] = { ...iterations[index], ...updates, pending: false, streaming: false };
    await saveIterations(iterations, state.activeIndex);
    await broadcastToPanels(
      {
        type: "ITERATION_UPDATED",
        iteration: iterations[index],
        index,
        iterations,
      },
      tabId
    );
  });
}

function clampDebounceMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return HRC_CONFIG.DEBOUNCE_MS;
  return Math.max(3000, Math.min(120000, Math.round(n)));
}

function clampPollIntervalMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return HRC_CONFIG.POLL_INTERVAL_MS;
  return Math.max(1000, Math.min(60000, Math.round(n)));
}

async function broadcastSyncSettings(syncSettings, tabId) {
  const payload = buildSyncPayload(syncSettings);
  const targets = tabId != null ? [tabId] : [...enabledTabs];
  for (const id of targets) {
    chrome.tabs.sendMessage(id, { type: "SYNC_SETTINGS_CHANGED", ...payload }).catch(() => {
      enabledTabs.delete(id);
    });
  }
  await broadcastToPanels({ type: "SYNC_SETTINGS_CHANGED", ...payload }, tabId);
}

function hashContent(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  }
  return String(h);
}

async function addPendingBatch(newIterations, tabId, options = {}) {
  return withSaveLock(async () => {
    const state = await getState();
    const next = [...state.iterations, ...newIterations];
    const batchStartIndex = next.length - newIterations.length;
    const clarifyingOffset = newIterations.findIndex((iter) => iter.mode === "clarifying_questions");
    const fastIndex = clarifyingOffset >= 0 ? batchStartIndex + clarifyingOffset : batchStartIndex;
    const activeIndex = resolveActiveIndex(
      options.activeIndex ?? state.activeIndex,
      next,
      batchStartIndex
    );

    await saveIterations(next, activeIndex);
    await broadcastToPanels(
      {
        type: "ITERATION_STARTED",
        iterations: next,
        activeIndex,
        fastIndex,
        batchId: newIterations[0]?.batchId,
      },
      tabId
    );
  });
}

// ---------------------------------------------------------------------------
// Coding interview analysis (single fast tier)
// ---------------------------------------------------------------------------

async function executeCodingAnalysis({
  content,
  url,
  title,
  charCount,
  triggeredBy,
  followUpPrompt,
  tabId,
  buildPromptFn,
  screenshot,
}) {
  const batchId = crypto.randomUUID();
  const timestamp = Date.now();
  const images = buildScreenshotImages(screenshot);
  const base = {
    batchId,
    timestamp,
    title: title || "Interview tab",
    url,
    charCount,
    contentPreview: content.slice(0, 300),
    triggeredBy,
    followUpPrompt: followUpPrompt || null,
    pending: true,
    response: null,
    hasScreenshot: Boolean(screenshot?.data),
    interviewMode: "coding",
  };

  const clarifyingId = crypto.randomUUID();
  const solutionId = crypto.randomUUID();
  const isFollowUp = Boolean(followUpPrompt) || triggeredBy === "followup";
  const testsId = isFollowUp ? null : crypto.randomUUID();
  await addPendingBatch(
    isFollowUp
      ? [{ ...base, id: solutionId, mode: "followup" }]
      : [
          { ...base, id: clarifyingId, mode: "clarifying_questions" },
          { ...base, id: solutionId, mode: "fast" },
          { ...base, id: testsId, mode: "tests" },
        ],
    tabId
  );

  await beginBatch(tabId, charCount);
  let failed = false;
  let solutionResponse = null;
  let lastBroadcast = 0;
  const settings = await resolveCursorSettings();
  const codingLanguage = normalizeCodingLanguage(settings.codingLanguage);
  const model = resolveCursorModel(settings);

  if (!isFollowUp) {
    try {
      const clarifyingPrompt = buildCodingClarifyingQuestionsPrompt(content, url, title);
      const clarifyingResponse = await callCursor(
        clarifyingPrompt,
        model,
        async (partial, done) => {
          if (done) return;
          if (!partial) return;
          const now = Date.now();
          if (now - lastBroadcast < 80) return;
          lastBroadcast = now;
          await updateIterationStream(clarifyingId, partial, tabId, false);
        },
        { images }
      );
      await completeIteration(clarifyingId, { response: clarifyingResponse }, tabId);
    } catch (err) {
      await completeIteration(
        clarifyingId,
        {
          response: `**Clarifying questions failed:** ${err.message || String(err)}`,
          error: true,
        },
        tabId
      );
    }
    lastBroadcast = 0;
  }

  try {
    const prompt = buildPromptFn();
    solutionResponse = await callCursor(
      prompt,
      model,
      async (partial, done) => {
        if (done) return;
        if (!partial) return;
        const now = Date.now();
        if (now - lastBroadcast < 80) return;
        lastBroadcast = now;
        await updateIterationStream(solutionId, partial, tabId, false);
      },
      { images }
    );
    await completeIteration(solutionId, { response: solutionResponse }, tabId);
  } catch (err) {
    failed = true;
    await completeIteration(
      solutionId,
      {
        response: `**${isFollowUp ? "Follow-up" : "Solution"} failed:** ${err.message || String(err)}`,
        error: true,
      },
      tabId
    );
    if (testsId) {
      await completeIteration(
        testsId,
        {
          response: "**Tests skipped:** the Solution tab failed.",
          error: true,
        },
        tabId
      );
    }
    await endBatch(tabId, charCount, failed);
    return;
  }

  if (isFollowUp) {
    await endBatch(tabId, charCount, failed);
    return;
  }

  lastBroadcast = 0;
  try {
    const testsPrompt = buildTestsPrompt(content, url, title, solutionResponse, codingLanguage);
    const testsResponse = await callCursor(
      testsPrompt,
      model,
      async (partial, done) => {
        if (done) return;
        if (!partial) return;
        const now = Date.now();
        if (now - lastBroadcast < 80) return;
        lastBroadcast = now;
        await updateIterationStream(testsId, partial, tabId, false);
      },
      { images }
    );
    await completeIteration(testsId, { response: testsResponse }, tabId);
  } catch (err) {
    failed = true;
    await completeIteration(
      testsId,
      {
        response: `**Tests failed:** ${err.message || String(err)}`,
        error: true,
      },
      tabId
    );
  } finally {
    await endBatch(tabId, charCount, failed);
  }
}

// ---------------------------------------------------------------------------
// System design analysis (4 sections + screenshot, no fast/slow)
// ---------------------------------------------------------------------------

function buildScreenshotImages(screenshot) {
  if (!screenshot?.data) return undefined;
  return [
    {
      data: screenshot.data,
      mimeType: screenshot.mimeType || "image/png",
    },
  ];
}

async function executeSystemDesignAnalysis({
  content,
  url,
  title,
  charCount,
  triggeredBy,
  followUpPrompt,
  tabId,
  isDelta,
  screenshot,
}) {
  const batchId = crypto.randomUUID();
  const timestamp = Date.now();
  const state = await getState();
  const images = buildScreenshotImages(screenshot);
  const sections = HRCSystemDesign.SECTIONS;

  const base = {
    batchId,
    timestamp,
    title: title || "Interview tab",
    url,
    charCount,
    contentPreview: content.slice(0, 300),
    triggeredBy,
    followUpPrompt: followUpPrompt || null,
    pending: true,
    response: null,
    interviewMode: "system_design",
    hasScreenshot: Boolean(screenshot?.data),
  };

  const iterations = sections.map((section) => ({
    ...base,
    id: crypto.randomUUID(),
    mode: section,
  }));

  await addPendingBatch(iterations, tabId);

  await beginBatch(tabId, charCount);
  let failed = false;

  async function runSection(iter) {
    const prev = findLastResponse(state.iterations, iter.mode);
    const prompt = followUpPrompt
      ? HRCSystemDesign.buildFollowUpPrompt(
          iter.mode,
          content,
          url,
          title,
          buildConversationHistory(state.iterations),
          followUpPrompt
        )
      : HRCSystemDesign.buildSectionPrompt(
          iter.mode,
          content,
          url,
          title,
          prev,
          isDelta
        );

    const settings = await resolveCursorSettings();
    const model = resolveCursorModel(settings);

    let lastBroadcast = 0;
    try {
      const response = await callCursor(
        prompt,
        model,
        async (partial, done) => {
          if (done) return;
          if (!partial) return;
          const now = Date.now();
          if (now - lastBroadcast < 80) return;
          lastBroadcast = now;
          await updateIterationStream(iter.id, partial, tabId, false);
        },
        { systemDesign: true, images }
      );
      await completeIteration(iter.id, { response }, tabId);
    } catch (err) {
      failed = true;
      const label = HRCSystemDesign.sectionLabel(iter.mode);
      await completeIteration(
        iter.id,
        {
          response: `**${label} failed:** ${err.message || String(err)}`,
          error: true,
        },
        tabId
      );
    }
  }

  try {
    await Promise.all(iterations.map((iter) => runSection(iter)));
  } finally {
    await endBatch(tabId, charCount, failed);
  }
}

// ---------------------------------------------------------------------------
// Content change & follow-up handlers
// ---------------------------------------------------------------------------

async function beginBatch(tabId, charCount) {
  activeBatchCount++;
  await broadcastToPanels({ type: "STATUS", status: "thinking", charCount }, tabId);
}

async function endBatch(tabId, charCount, batchFailed) {
  activeBatchCount = Math.max(0, activeBatchCount - 1);
  if (activeBatchCount === 0) {
    await broadcastToPanels(
      { type: "STATUS", status: batchFailed ? "error" : "idle", charCount },
      tabId
    );
  }
}

async function handleContentChange(payload, tabId) {
  const { content, url, title, charCount, triggeredBy, isDelta, screenshot } = payload;
  const isManual = triggeredBy === "manual";
  const state = await getState();

  if (state.paused && !isManual) {
    await broadcastToPanels({ type: "STATUS", status: "paused", charCount }, tabId);
    return;
  }

  if (!isDelta) {
    const hash = hashContent(content + (screenshot?.data?.slice(0, 200) || ""));
    if (hash === lastContentHash && !isManual) {
      return;
    }
    lastContentHash = hash;
  }

  if (!isManual && activeBatchCount > 0) {
    await broadcastToPanels({ type: "STATUS", status: "queued", charCount }, tabId);
    return;
  }

  if (isSystemDesignMode(state.settings)) {
    await executeSystemDesignAnalysis({
      content,
      url,
      title,
      charCount,
      triggeredBy: triggeredBy || "auto",
      tabId,
      isDelta,
      screenshot,
    });
    return;
  }

  const prev = findLastResponse(state.iterations, "fast");
  const codingLanguage = normalizeCodingLanguage(state.settings?.codingLanguage);

  await executeCodingAnalysis({
    content,
    url,
    title,
    charCount,
    triggeredBy: triggeredBy || "auto",
    tabId,
    screenshot,
    buildPromptFn: () => buildPrompt(content, url, title, prev, isDelta, codingLanguage),
  });
}

async function handleFollowUp(payload, tabId) {
  const { prompt, content, url, title, charCount, screenshot } = payload;
  const userPrompt = (prompt || "").trim();
  if (!userPrompt) return;

  const state = await getState();
  const history = buildConversationHistory(state.iterations);

  if (isSystemDesignMode(state.settings)) {
    await executeSystemDesignAnalysis({
      content: content || "(no page content)",
      url: url || "",
      title: title || "Interview tab",
      charCount: charCount || 0,
      triggeredBy: "followup",
      followUpPrompt: userPrompt,
      tabId,
      isDelta: false,
      screenshot,
    });
    return;
  }

  const codingLanguage = normalizeCodingLanguage(state.settings?.codingLanguage);

  await executeCodingAnalysis({
    content: content || "(no page content)",
    url: url || "",
    title: title || "Interview tab",
    charCount: charCount || 0,
    triggeredBy: "followup",
    followUpPrompt: userPrompt,
    tabId,
    screenshot,
    buildPromptFn: () =>
      buildFollowUpPrompt(content, url, title, history, userPrompt, codingLanguage),
  });
}

// ---------------------------------------------------------------------------
// Message router
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const tabId = message.sourceTabId ?? sender.tab?.id;

  (async () => {
    switch (message.type) {
      case "GET_MY_TAB_ID":
        sendResponse({ ok: true, tabId: sender.tab?.id ?? null });
        break;

      case "TAB_ACTIVATED":
        if (sender.tab?.id != null) {
          enabledTabs.add(sender.tab.id);
          ensureTabCapturePoll();
          void syncTabCaptureVisibility(sender.tab.id);
        }
        sendResponse({ ok: true });
        break;

      case "TAB_DEACTIVATED":
        if (sender.tab?.id != null) {
          enabledTabs.delete(sender.tab.id);
          chrome.action.setBadgeText({ tabId: sender.tab.id, text: "" });
          await closePopout(sender.tab.id);
        }
        sendResponse({ ok: true });
        break;

      case "CONTENT_CHANGED":
        await handleContentChange(message.payload, tabId);
        sendResponse({ ok: true });
        break;

      case "DEBOUNCE_TICK":
        await broadcastToPanels(
          {
            type: "DEBOUNCE_COUNTDOWN",
            active: Boolean(message.active),
            secondsLeft: message.secondsLeft ?? 0,
            total: message.total ?? 10,
          },
          sender.tab?.id
        );
        sendResponse({ ok: true });
        break;

      case "CHECK_TAB_CAPTURE": {
        const captureTabId = message.tabId ?? sender.tab?.id;
        const captured =
          captureTabId != null ? await isTabCaptured(captureTabId) : false;
        sendResponse({ ok: true, captured });
        break;
      }

      case "CAPTURE_VISIBLE_TAB": {
        const tab = sender.tab;
        if (!tab?.windowId) {
          sendResponse({ ok: false, error: "No tab window" });
          break;
        }
        try {
          const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
          sendResponse({ ok: true, dataUrl });
        } catch (err) {
          sendResponse({ ok: false, error: err.message || String(err) });
        }
        break;
      }

      case "GET_STATE": {
        const state = await getState();
        sendResponse({
          ok: true,
          state,
          inFlight: activeBatchCount > 0,
          apiKey: authStatusFromSettings(state.settings),
          settings: {
            debounceMs: clampDebounceMs(state.settings.debounceMs ?? HRC_CONFIG.DEBOUNCE_MS),
            pollIntervalMs: clampPollIntervalMs(
              state.settings.pollIntervalMs ?? HRC_CONFIG.POLL_INTERVAL_MS
            ),
            backgroundOpacity: clampOpacity(state.settings.backgroundOpacity),
            overlayBounds: normalizeOverlayBounds(state.settings.overlayBounds),
            hotkeys: normalizeHotkeys(state.settings.hotkeys),
            interviewMode: normalizeInterviewMode(state.settings.interviewMode),
            bridgeUrl: state.settings.bridgeUrl || HRC_CONFIG.BRIDGE_URL,
            hasBridgeUrl: Boolean((state.settings.bridgeUrl || HRC_CONFIG.BRIDGE_URL || "").trim()),
            cursorModel: normalizeCursorModel(state.settings.cursorModel),
          },
        });
        break;
      }

      case "GET_API_KEY": {
        const settings = await getCursorSettings();
        sendResponse({ ok: true, ...authStatusFromSettings(settings) });
        break;
      }

      case "TEST_BRIDGE": {
        const settings = await getCursorSettings();
        const bridgeUrl = (message.bridgeUrl || settings.bridgeUrl || HRC_CONFIG.BRIDGE_URL).trim();
        try {
          const health = await CursorClient.checkBridgeHealth({ ...settings, bridgeUrl }, HRC_CONFIG);
          sendResponse({ ok: true, bridgeUrl: health.bridgeUrl, model: health.model });
        } catch (err) {
          sendResponse({ ok: false, error: err.message || String(err), bridgeUrl });
        }
        break;
      }

      case "LIST_MODELS": {
        const settings = await getCursorSettings();
        if (!(settings.apiKey || "").trim()) {
          sendResponse({ ok: false, error: "Missing Cursor API key" });
          break;
        }
        try {
          const models = await CursorClient.listModels(settings, HRC_CONFIG);
          sendResponse({ ok: true, models });
        } catch (err) {
          sendResponse({ ok: false, error: err.message || String(err) });
        }
        break;
      }

      case "SET_CURSOR_MODEL": {
        const cursorModel = normalizeCursorModel(message.cursorModel);
        const settings = await saveCursorSettings({ cursorModel });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, cursorModel: settings.cursorModel ?? null });
        break;
      }

      case "SET_API_KEY": {
        const state = await getState();
        const keepExistingKey = Boolean(message.keepExistingKey);
        const nextSettings = {
          ...state.settings,
          apiKey: keepExistingKey
            ? (state.settings.apiKey || "").trim()
            : (message.apiKey || "").trim(),
          bridgeUrl: (message.bridgeUrl ?? state.settings.bridgeUrl ?? HRC_CONFIG.BRIDGE_URL).trim(),
          debounceMs: clampDebounceMs(
            message.debounceMs ?? state.settings.debounceMs ?? HRC_CONFIG.DEBOUNCE_MS
          ),
          pollIntervalMs: clampPollIntervalMs(
            message.pollIntervalMs ?? state.settings.pollIntervalMs ?? HRC_CONFIG.POLL_INTERVAL_MS
          ),
          backgroundOpacity: clampOpacity(
            message.backgroundOpacity ?? state.settings.backgroundOpacity ?? HRC_CONFIG.BACKGROUND_OPACITY
          ),
          overlayBounds:
            normalizeOverlayBounds(message.overlayBounds) ??
            normalizeOverlayBounds(state.settings.overlayBounds),
          hotkeys: normalizeHotkeys({
            ...state.settings.hotkeys,
            ...message.hotkeys,
          }),
          interviewMode: normalizeInterviewMode(
            message.interviewMode ?? state.settings.interviewMode
          ),
          codingLanguage: normalizeCodingLanguage(
            message.codingLanguage ?? state.settings.codingLanguage
          ),
          cursorModel: normalizeCursorModel(
            message.cursorModel !== undefined
              ? message.cursorModel
              : state.settings.cursorModel
          ),
        };
        await chrome.storage.local.set({ [STORAGE_KEYS.settings]: nextSettings });
        await broadcastSyncSettings(nextSettings, tabId);

        if (!nextSettings.apiKey) {
          sendResponse({ ok: true, ...authStatusFromSettings(nextSettings) });
          break;
        }

        if (keepExistingKey && !message.apiKey) {
          sendResponse({ ok: true, ...authStatusFromSettings(nextSettings) });
          break;
        }

        try {
          await CursorClient.validateAuth(nextSettings, HRC_CONFIG);
          sendResponse({ ok: true, validated: true, ...authStatusFromSettings(nextSettings) });
        } catch (err) {
          sendResponse({
            ok: false,
            validated: false,
            error: err.message || String(err),
            ...authStatusFromSettings(nextSettings),
          });
        }
        break;
      }

      case "SET_DEBOUNCE_MS": {
        const debounceMs = clampDebounceMs(message.debounceMs);
        const settings = await saveCursorSettings({ debounceMs });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, debounceMs: settings.debounceMs });
        break;
      }

      case "SET_POLL_INTERVAL_MS": {
        const pollIntervalMs = clampPollIntervalMs(message.pollIntervalMs);
        const settings = await saveCursorSettings({ pollIntervalMs });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, pollIntervalMs: settings.pollIntervalMs });
        break;
      }

      case "SET_BACKGROUND_OPACITY": {
        const backgroundOpacity = clampOpacity(message.opacity);
        const settings = await saveCursorSettings({ backgroundOpacity });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, backgroundOpacity: settings.backgroundOpacity });
        break;
      }

      case "SET_OVERLAY_BOUNDS": {
        const overlayBounds = normalizeOverlayBounds(message.bounds);
        if (!overlayBounds) {
          sendResponse({ ok: false, error: "Invalid overlay bounds" });
          break;
        }
        const settings = await saveCursorSettings({ overlayBounds });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, overlayBounds: settings.overlayBounds });
        break;
      }

      case "SET_HOTKEYS": {
        const state = await getState();
        const settings = await saveCursorSettings({
          hotkeys: normalizeHotkeys({
            ...state.settings.hotkeys,
            ...message.hotkeys,
          }),
        });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, hotkeys: normalizeHotkeys(settings.hotkeys) });
        break;
      }

      case "SET_INTERVIEW_MODE": {
        const interviewMode = normalizeInterviewMode(message.interviewMode);
        const settings = await saveCursorSettings({ interviewMode });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, interviewMode: settings.interviewMode });
        break;
      }

      case "SET_CODING_LANGUAGE": {
        const codingLanguage = normalizeCodingLanguage(message.codingLanguage);
        const settings = await saveCursorSettings({ codingLanguage });
        await broadcastSyncSettings(settings, tabId);
        sendResponse({ ok: true, codingLanguage: settings.codingLanguage });
        break;
      }

      case "SET_PAUSED": {
        const paused = Boolean(message.paused);
        await chrome.storage.local.set({ [STORAGE_KEYS.paused]: paused });
        await broadcastToPanels({ type: "PAUSED_CHANGED", paused }, tabId);
        for (const id of enabledTabs) {
          chrome.tabs.sendMessage(id, { type: "PAUSED_CHANGED", paused }).catch(() => {
            enabledTabs.delete(id);
          });
        }
        sendResponse({ ok: true });
        break;
      }

      case "NO_CHANGES":
        await broadcastToPanels({ type: "NO_CHANGES" }, tabId);
        sendResponse({ ok: true });
        break;

      case "SET_ACTIVE_INDEX": {
        await chrome.storage.local.set({
          [STORAGE_KEYS.activeIndex]: message.index,
        });
        sendResponse({ ok: true });
        break;
      }

      case "CLEAR_ITERATIONS": {
        lastContentHash = "";
        await saveIterations([], -1);
        await broadcastToPanels({ type: "CLEARED" }, tabId);
        sendResponse({ ok: true });
        break;
      }

      case "MANUAL_REFRESH": {
        await handleContentChange(
          {
            ...message.payload,
            triggeredBy: "manual",
          },
          tabId
        );
        sendResponse({ ok: true });
        break;
      }

      case "FOLLOW_UP": {
        await handleFollowUp(message.payload, tabId);
        sendResponse({ ok: true });
        break;
      }

      case "OPEN_POPOUT": {
        const sourceTabId = message.sourceTabId ?? sender.tab?.id;
        if (sourceTabId == null) {
          sendResponse({ ok: false, error: "No tab id" });
          break;
        }
        await openPopout(sourceTabId);
        sendResponse({ ok: true });
        break;
      }

      case "DOCK_PANEL": {
        const sourceTabId = message.sourceTabId ?? sender.tab?.id;
        if (sourceTabId == null) {
          sendResponse({ ok: false, error: "No tab id" });
          break;
        }
        await closePopout(sourceTabId);
        sendResponse({ ok: true });
        break;
      }

      case "PANEL_RELAY": {
        const targetTabId = message.panelTabId;
        if (targetTabId == null) {
          sendResponse({ ok: false, error: "Missing panelTabId" });
          break;
        }
        switch (message.action) {
          case "MANUAL_REFRESH":
            await chrome.tabs.sendMessage(targetTabId, { type: "TRIGGER_MANUAL_REFRESH" });
            break;
          case "FOLLOW_UP":
            await chrome.tabs.sendMessage(targetTabId, {
              type: "TRIGGER_FOLLOW_UP",
              prompt: message.prompt,
            });
            break;
          case "COPY_TEXT": {
            try {
              const result = await chrome.tabs.sendMessage(targetTabId, {
                type: "COPY_TEXT",
                text: message.text,
              });
              sendResponse({ ok: Boolean(result?.ok) });
            } catch {
              sendResponse({ ok: false });
            }
            return;
          }
          case "SCROLL_PAGE":
            await chrome.tabs.sendMessage(targetTabId, {
              type: "SCROLL_PAGE",
              direction: message.direction,
            });
            break;
          default:
            sendResponse({ ok: false, error: "Unknown panel action" });
            return;
        }
        sendResponse({ ok: true });
        break;
      }

      case "DELETE_ITERATION": {
        const state = await getState();
        const iterations = state.iterations.filter((_, i) => i !== message.index);
        const activeIndex = Math.min(
          state.activeIndex >= message.index
            ? Math.max(0, state.activeIndex - 1)
            : state.activeIndex,
          iterations.length - 1
        );
        await saveIterations(iterations, activeIndex);
        await broadcastToPanels({ type: "STATE_UPDATED", iterations, activeIndex }, tabId);
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: "Unknown message type" });
    }
  })();

  return true;
});

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "ACTIVATE_OR_TOGGLE" });
  } catch {
    /* content scripts cannot run on chrome:// or Web Store pages */
  }
});
