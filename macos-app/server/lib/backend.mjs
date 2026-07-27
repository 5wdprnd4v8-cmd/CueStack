import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import * as CursorClient from "./cursor-client.mjs";
import {
  buildCodingPrompt,
  buildCodingTestsPrompt,
  buildCodingClarifyingQuestionsPrompt,
  buildClarifyingQuestionsPrompt,
  buildSimpleFollowUpPrompt,
  buildSystemDesignFollowUpPrompt,
  buildSystemDesignSectionPrompt,
  normalizeCodingLanguage,
  sanitizeCodingResponse,
  sanitizeSystemDesignResponse,
  sectionLabel,
  SYSTEM_DESIGN_INSTRUCTIONS,
  SYSTEM_DESIGN_SECTIONS,
} from "./prompts.mjs";
import {
  clearIterations,
  getState,
  saveIterations,
  saveSettings,
  setActiveIndex,
  setPaused,
} from "./storage.mjs";

const require = createRequire(import.meta.url);
const configPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "config.js");
const HRC_CONFIG = require(configPath);

let activeBatchCount = 0;
let lastContentHash = "";
let saveLock = Promise.resolve();
let broadcastFn = () => {};
let captureFn = async () => null;
let browserScanRequested = false;
/** @type {{ resolve: Function, reject: Function, timeout: NodeJS.Timeout } | null} */
let pendingBrowserManualRun = null;
const BROWSER_SCAN_TIMEOUT_MS = 15000;

function normalizeCaptureMode(mode) {
  if (mode === "browser") return "browser";
  return "screenshot";
}

function capturePreviewAndUrl({ captureMode, sourceLabel, screenshot, browser }) {
  if (captureMode === "browser") {
    return {
      preview: `Browser · ${sourceLabel || "tab"}`,
      url: browser?.url || "browser://tab",
    };
  }
  return {
    preview: `Screenshot ${screenshot?.width || "?"}×${screenshot?.height || "?"}`,
    url: "screenshot://monitor",
  };
}

export function hashContent(text) {
  let h = 0;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return String(h);
}

function resolveCaptureDetails(capture, settings) {
  const captureMode = normalizeCaptureMode(settings.captureMode);
  const screenshot = capture?.screenshot ?? null;
  const browser = capture?.browser ?? null;
  const pageContent = browser?.text || "";
  let sourceLabel = screenshot?.displayLabel || "Monitor";
  let charCount = screenshot?.byteLength || 0;

  if (captureMode === "browser") {
    sourceLabel = browser?.title || browser?.url || "Browser tab";
    charCount = browser?.charCount || pageContent.length;
  }

  const hasPayload =
    captureMode === "browser" ? Boolean(pageContent.trim()) : Boolean(screenshot?.data);

  return { captureMode, screenshot, browser, pageContent, sourceLabel, charCount, hasPayload };
}

export function setBroadcast(fn) {
  broadcastFn = fn;
}

export function setCaptureProvider(fn) {
  captureFn = fn;
}

export function isBrowserScanRequested() {
  return browserScanRequested;
}

function beginBrowserManualRun() {
  if (pendingBrowserManualRun) {
    return pendingBrowserManualRun.promise;
  }
  browserScanRequested = true;
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  const timeout = setTimeout(() => {
    if (!pendingBrowserManualRun) return;
    pendingBrowserManualRun = null;
    browserScanRequested = false;
    rejectPromise(
      new Error(
        "Timed out waiting for the Chrome extension. Open a page in Chrome with the Page Notes companion loaded."
      )
    );
  }, BROWSER_SCAN_TIMEOUT_MS);
  pendingBrowserManualRun = {
    resolve: resolvePromise,
    reject: rejectPromise,
    timeout,
    promise,
  };
  return promise;
}

export async function ingestBrowserContent(capture, options = {}) {
  const settings = await getCursorSettings();
  if (normalizeCaptureMode(settings.captureMode) !== "browser") {
    return { ok: true, ignored: true, reason: "screenshot mode" };
  }

  const charCount = capture?.browser?.charCount ?? capture?.browser?.text?.length ?? 0;
  broadcast({
    type: "BROWSER_CONTENT_STORED",
    charCount,
    title: capture?.browser?.title || "",
    url: capture?.browser?.url || "",
  });

  const contentHash = capture?.contentHash || hashContent(capture?.browser?.text || "");
  const shouldAnalyze = Boolean(options.triggerAnalysis) || Boolean(pendingBrowserManualRun);

  if (!shouldAnalyze) {
    return { ok: true, stored: true };
  }

  if (pendingBrowserManualRun) {
    browserScanRequested = false;
    const waiter = pendingBrowserManualRun;
    pendingBrowserManualRun = null;
    clearTimeout(waiter.timeout);

    try {
      await handleCaptureChange({
        capture,
        triggeredBy: "browser",
        isDelta: true,
        contentHash,
      });
      waiter.resolve({ ok: true });
      return { ok: true, analyzed: true };
    } catch (err) {
      waiter.reject(err);
      return { ok: false, error: err.message || String(err) };
    }
  }

  try {
    await handleCaptureChange({
      capture,
      triggeredBy: "browser",
      isDelta: true,
      contentHash,
    });
    return { ok: true, analyzed: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}

async function runManualCapture() {
  const settings = await getCursorSettings();
  const captureMode = normalizeCaptureMode(settings.captureMode);

  if (captureMode === "browser") {
    return beginBrowserManualRun();
  }

  const capture = await captureFn();
  const { hasPayload, pageContent } = resolveCaptureDetails(capture, settings);
  console.log(
    "[MANUAL_RUN] mode=%s hasPayload=%s pageChars=%d screenshotBytes=%d",
    captureMode,
    hasPayload,
    pageContent.length,
    capture?.screenshot?.byteLength || 0
  );
  if (!hasPayload) {
    const message = "Screenshot capture failed.";
    broadcast({ type: "ERROR", message });
    return { ok: false, error: message };
  }
  const contentHash = capture?.contentHash || "";
  await handleCaptureChange({
    capture,
    triggeredBy: "manual",
    isDelta: true,
    contentHash,
  });
  return { ok: true };
}

function broadcast(message) {
  broadcastFn(message);
}

function withSaveLock(fn) {
  const next = saveLock.then(fn);
  saveLock = next.catch(() => {});
  return next;
}

function clampDebounceMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return HRC_CONFIG.DEBOUNCE_MS;
  return Math.max(3000, Math.min(120000, Math.round(n)));
}

function clampPollIntervalMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return HRC_CONFIG.POLL_INTERVAL_MS;
  return Math.max(5000, Math.min(60000, Math.round(n)));
}

function clampOpacity(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return HRC_CONFIG.BACKGROUND_OPACITY;
  return Math.max(5, Math.min(100, Math.round(n)));
}

function normalizeHotkeys(hotkeys) {
  const base = HRC_CONFIG.HOTKEYS || {};
  const pick = (value, fallback) => String(value || fallback || "").trim() || fallback;
  return {
    toggle: pick(hotkeys?.toggle, base.toggle),
    run: pick(hotkeys?.run ?? hotkeys?.refresh ?? hotkeys?.pause, base.run || base.refresh),
    focus: pick(hotkeys?.focus, base.focus),
    passthrough: pick(hotkeys?.passthrough, base.passthrough),
    moveLeft: pick(hotkeys?.moveLeft, base.moveLeft),
    moveRight: pick(hotkeys?.moveRight, base.moveRight),
    moveUp: pick(hotkeys?.moveUp, base.moveUp),
    moveDown: pick(hotkeys?.moveDown, base.moveDown),
    shrinkWidth: pick(hotkeys?.shrinkWidth, base.shrinkWidth),
    growWidth: pick(hotkeys?.growWidth, base.growWidth),
    shrinkHeight: pick(hotkeys?.shrinkHeight, base.shrinkHeight),
    growHeight: pick(hotkeys?.growHeight, base.growHeight),
    codePrev: pick(hotkeys?.codePrev, base.codePrev),
    codeNext: pick(hotkeys?.codeNext, base.codeNext),
    tabPrev: pick(hotkeys?.tabPrev, base.tabPrev),
    tabNext: pick(hotkeys?.tabNext, base.tabNext),
  };
}

function normalizeInterviewMode(mode) {
  return mode === "system_design" ? "system_design" : "coding";
}

function isSystemDesignMode(settings) {
  return normalizeInterviewMode(settings?.interviewMode) === "system_design";
}

function maskApiKey(apiKey) {
  if (!apiKey) return null;
  if (apiKey.length <= 8) return "••••••••";
  return `${apiKey.slice(0, 4)}${"•".repeat(Math.min(12, apiKey.length - 8))}${apiKey.slice(-4)}`;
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

async function getCursorSettings() {
  const state = await getState();
  return {
    debounceMs: HRC_CONFIG.DEBOUNCE_MS,
    pollIntervalMs: HRC_CONFIG.POLL_INTERVAL_MS,
    backgroundOpacity: HRC_CONFIG.BACKGROUND_OPACITY,
    displayId: null,
    hideFromScreenShare: HRC_CONFIG.HIDE_FROM_SCREEN_SHARE,
    ...state.settings,
    captureMode: normalizeCaptureMode(state.settings?.captureMode),
    hotkeys: normalizeHotkeys(state.settings?.hotkeys),
  };
}

async function saveCursorSettings(updates) {
  const state = await getState();
  const next = { ...state.settings, ...updates };
  saveSettings(next);
  return next;
}

function buildSyncPayload(settings) {
  return {
    debounceMs: clampDebounceMs(settings.debounceMs),
    pollIntervalMs: clampPollIntervalMs(settings.pollIntervalMs),
    backgroundOpacity: clampOpacity(settings.backgroundOpacity),
    hotkeys: normalizeHotkeys(settings.hotkeys),
    interviewMode: normalizeInterviewMode(settings.interviewMode),
    codingLanguage: normalizeCodingLanguage(settings.codingLanguage),
    displayId: settings.displayId ?? null,
    captureMode: normalizeCaptureMode(settings.captureMode),
    hideFromScreenShare: normalizeHideFromScreenShare(settings.hideFromScreenShare),
    cursorModel: normalizeCursorModel(settings.cursorModel),
  };
}

function normalizeHideFromScreenShare(value) {
  if (value === undefined || value === null) return HRC_CONFIG.HIDE_FROM_SCREEN_SHARE;
  return Boolean(value);
}

async function broadcastSyncSettings(syncSettings) {
  broadcast({ type: "SYNC_SETTINGS_CHANGED", ...buildSyncPayload(syncSettings) });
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

async function callCursor(prompt, model, onPartial, options = {}) {
  const settings = await getCursorSettings();
  if (!(settings.apiKey || "").trim()) {
    throw new Error("Missing Cursor API key. Open settings and add your key.");
  }

  const systemDesign = Boolean(options.systemDesign);
  const images = options.images;
  const sanitize = (text) =>
    systemDesign ? sanitizeSystemDesignResponse(text) : sanitizeCodingResponse(text);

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

async function addPendingBatch(newIterations, options = {}) {
  return withSaveLock(async () => {
    const state = await getState();
    const iterations = [...state.iterations, ...newIterations];
    const fallbackIndex = iterations.length - newIterations.length;
    const activeIndex = options.switchToBatch
      ? fallbackIndex
      : resolveActiveIndex(state.activeIndex, iterations, fallbackIndex);
    const clarifyingOffset = newIterations.findIndex((iter) => iter.mode === "clarifying_questions");
    const fastIndex = clarifyingOffset >= 0 ? fallbackIndex + clarifyingOffset : fallbackIndex;
    saveIterations(iterations, activeIndex);
    broadcast({
      type: "ITERATION_BATCH_STARTED",
      iterations,
      activeIndex,
      fastIndex,
      batchId: newIterations[0]?.batchId,
      switchToBatch: Boolean(options.switchToBatch),
    });
  });
}

async function updateIterationStream(id, response) {
  return withSaveLock(async () => {
    const state = await getState();
    const iterations = state.iterations.map((iter) =>
      iter.id === id ? { ...iter, response, pending: true, streaming: true } : iter
    );
    const index = iterations.findIndex((iter) => iter.id === id);
    saveIterations(iterations, state.activeIndex);
    broadcast({
      type: "ITERATION_STREAMING",
      iterations,
      index,
      iteration: iterations[index],
    });
  });
}

async function completeIteration(id, patch) {
  return withSaveLock(async () => {
    const state = await getState();
    const iterations = state.iterations.map((iter) =>
      iter.id === id ? { ...iter, ...patch, pending: false, streaming: false } : iter
    );
    const index = iterations.findIndex((iter) => iter.id === id);
    const allDone = iterations.every((iter) => !iter.pending);
    const activeIndex = resolveActiveIndex(state.activeIndex, iterations, index);
    saveIterations(iterations, activeIndex);
    broadcast({
      type: "ITERATION_UPDATED",
      iterations,
      index,
      iteration: iterations[index],
    });
    if (allDone) {
      broadcast({
        type: "ITERATION_READY",
        iterations,
        activeIndex,
        iteration: iterations[index],
      });
    }
  });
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

async function beginBatch(charCount) {
  activeBatchCount++;
  broadcast({ type: "STATUS", status: "thinking", charCount });
}

async function endBatch(charCount, batchFailed, failureMessage = null) {
  activeBatchCount = Math.max(0, activeBatchCount - 1);
  if (activeBatchCount === 0) {
    if (batchFailed) {
      broadcast({
        type: "ERROR",
        message:
          failureMessage ||
          "Analysis failed. Check the latest tab for details or verify your Cursor API key in settings.",
      });
    }
    broadcast({ type: "STATUS", status: "idle", charCount });
  }
}

function buildScreenshotImages(screenshot) {
  if (!screenshot?.data) return undefined;
  return [{ data: screenshot.data, mimeType: screenshot.mimeType || "image/png" }];
}

async function executeCodingAnalysis({
  screenshot,
  pageContent,
  captureMode,
  sourceLabel,
  charCount,
  triggeredBy,
  followUpPrompt,
  buildPromptFn,
  browser = null,
}) {
  const batchId = crypto.randomUUID();
  const timestamp = Date.now();
  const images = captureMode === "screenshot" ? buildScreenshotImages(screenshot) : undefined;
  const { preview, url } = capturePreviewAndUrl({ captureMode, sourceLabel, screenshot, browser });
  const base = {
    batchId,
    timestamp,
    title: sourceLabel || "Capture",
    url,
    charCount,
    contentPreview: preview,
    triggeredBy,
    followUpPrompt: followUpPrompt || null,
    pending: true,
    response: null,
    hasScreenshot: captureMode === "screenshot" && Boolean(screenshot?.data),
    captureMode,
    interviewMode: "coding",
  };

  const clarifyingId = crypto.randomUUID();
  const solutionId = crypto.randomUUID();
  const isFollowUp = Boolean(followUpPrompt) || triggeredBy === "followup";
  const testsId = isFollowUp ? null : crypto.randomUUID();
  const iterations = isFollowUp
    ? [{ ...base, id: solutionId, mode: "followup" }]
    : [
        { ...base, id: clarifyingId, mode: "clarifying_questions" },
        { ...base, id: solutionId, mode: "fast" },
        { ...base, id: testsId, mode: "tests" },
      ];

  await addPendingBatch(iterations);
  await beginBatch(charCount);
  let failed = false;
  let failureMessage = null;
  let solutionResponse = null;
  const settings = await getCursorSettings();
  const codingLanguage = normalizeCodingLanguage(settings.codingLanguage);
  const model = resolveCursorModel(settings);

  if (!isFollowUp) {
    try {
      const clarifyingPrompt = buildCodingClarifyingQuestionsPrompt({
        displayLabel: sourceLabel,
        pageContent,
        captureMode,
      });
      const clarifyingResponse = await callCursor(
        clarifyingPrompt,
        model,
        async (partial) => {
          await updateIterationStream(clarifyingId, partial);
        },
        { images }
      );
      await completeIteration(clarifyingId, { response: clarifyingResponse });
    } catch (err) {
      await completeIteration(clarifyingId, {
        response: `**Clarifying questions failed:** ${err.message || String(err)}`,
        error: true,
      });
    }
  }

  try {
    const prompt = buildPromptFn();
    solutionResponse = await callCursor(
      prompt,
      model,
      async (partial) => {
        await updateIterationStream(solutionId, partial);
      },
      { images }
    );
    await completeIteration(solutionId, { response: solutionResponse });
  } catch (err) {
    failed = true;
    failureMessage = err.message || String(err);
    await completeIteration(solutionId, {
      response: `**${isFollowUp ? "Follow-up" : "Solution"} failed:** ${failureMessage}`,
      error: true,
    });
    if (testsId) {
      await completeIteration(testsId, {
        response: "**Tests skipped:** the Solution tab failed.",
        error: true,
      });
    }
    await endBatch(charCount, failed, failureMessage);
    return;
  }

  if (isFollowUp) {
    await endBatch(charCount, failed, failureMessage);
    return;
  }

  try {
    const testsPrompt = buildCodingTestsPrompt({
      solutionResponse,
      displayLabel: sourceLabel,
      pageContent,
      captureMode,
      codingLanguage,
    });
    const testsResponse = await callCursor(
      testsPrompt,
      model,
      async (partial) => {
        await updateIterationStream(testsId, partial);
      },
      { images }
    );
    await completeIteration(testsId, { response: testsResponse });
  } catch (err) {
    failed = true;
    failureMessage = err.message || String(err);
    await completeIteration(testsId, {
      response: `**Tests failed:** ${failureMessage}`,
      error: true,
    });
  } finally {
    await endBatch(charCount, failed, failureMessage);
  }
}

async function executeSystemDesignAnalysis({
  screenshot,
  pageContent,
  captureMode,
  sourceLabel,
  charCount,
  triggeredBy,
  followUpPrompt,
  isDelta,
  browser = null,
}) {
  const batchId = crypto.randomUUID();
  const timestamp = Date.now();
  const state = await getState();
  const images = captureMode === "screenshot" ? buildScreenshotImages(screenshot) : undefined;
  const { preview, url } = capturePreviewAndUrl({ captureMode, sourceLabel, screenshot, browser });
  const base = {
    batchId,
    timestamp,
    title: sourceLabel || "Capture",
    url,
    charCount,
    contentPreview: preview,
    triggeredBy,
    followUpPrompt: followUpPrompt || null,
    pending: true,
    response: null,
    interviewMode: "system_design",
    hasScreenshot: captureMode === "screenshot" && Boolean(screenshot?.data),
    captureMode,
  };

  const iterations = SYSTEM_DESIGN_SECTIONS.map((section) => ({
    ...base,
    id: crypto.randomUUID(),
    mode: section,
  }));

  await addPendingBatch(iterations);
  await beginBatch(charCount);
  let failed = false;
  let failureMessage = null;

  async function runSection(iter) {
    const prev = findLastResponse(state.iterations, iter.mode);
    const isClarifying = iter.mode === "clarifying_questions";
    const prompt = isClarifying
      ? buildClarifyingQuestionsPrompt({
          displayLabel: sourceLabel,
          pageContent,
          captureMode,
        })
      : followUpPrompt
        ? buildSystemDesignFollowUpPrompt({
            section: iter.mode,
            history: buildConversationHistory(state.iterations),
            userPrompt: followUpPrompt,
            displayLabel: sourceLabel,
            sectionLabel: sectionLabel(iter.mode),
            pageContent,
            captureMode,
          })
        : buildSystemDesignSectionPrompt({
            section: iter.mode,
            prevResponse: prev,
            isDelta,
            displayLabel: sourceLabel,
            sectionGuide: SYSTEM_DESIGN_INSTRUCTIONS[iter.mode] || "",
            sectionLabel: sectionLabel(iter.mode),
            pageContent,
            captureMode,
          });

    const settings = await getCursorSettings();
    const model = resolveCursorModel(settings);

    try {
      const response = await callCursor(
        prompt,
        model,
        async (partial) => {
          await updateIterationStream(iter.id, partial);
        },
        { systemDesign: true, images }
      );
      await completeIteration(iter.id, { response });
    } catch (err) {
      failed = true;
      failureMessage = err.message || String(err);
      const label = sectionLabel(iter.mode);
      await completeIteration(iter.id, {
        response: `**${label} failed:** ${err.message || String(err)}`,
        error: true,
      });
    }
  }

  const clarifying = iterations.find((iter) => iter.mode === "clarifying_questions");
  const otherSections = iterations.filter((iter) => iter.mode !== "clarifying_questions");

  try {
    if (clarifying) {
      await runSection(clarifying);
    }
    await Promise.all(otherSections.map((iter) => runSection(iter)));
  } finally {
    await endBatch(charCount, failed, failureMessage);
  }
}

export async function handleCaptureChange({
  capture,
  triggeredBy = "auto",
  isDelta = false,
  contentHash,
}) {
  const state = await getState();
  const settings = await getCursorSettings();
  const isImmediate = triggeredBy === "manual" || triggeredBy === "browser";
  const {
    captureMode,
    screenshot,
    browser,
    pageContent,
    sourceLabel,
    charCount,
    hasPayload,
  } = resolveCaptureDetails(capture, settings);

  if (state.paused && !isImmediate) {
    broadcast({ type: "STATUS", status: "paused", charCount });
    return;
  }

  if (!hasPayload) {
    broadcast({ type: "STATUS", status: "waiting", charCount: 0 });
    return;
  }

  if (captureMode === "browser" && triggeredBy !== "browser" && triggeredBy !== "manual") {
    return;
  }

  if (captureMode === "screenshot" && triggeredBy === "browser") {
    return;
  }

  if (!isDelta && contentHash === lastContentHash && !isImmediate) {
    return;
  }

  if (!isImmediate && activeBatchCount > 0) {
    broadcast({ type: "STATUS", status: "queued", charCount });
    return;
  }

  lastContentHash = contentHash;

  if (isSystemDesignMode(settings)) {
    await executeSystemDesignAnalysis({
      screenshot,
      pageContent,
      captureMode,
      sourceLabel,
      charCount,
      triggeredBy,
      isDelta,
      browser,
    });
    return;
  }

  const stateNow = await getState();
  const prev = findLastResponse(stateNow.iterations, "fast");
  const codingLanguage = normalizeCodingLanguage(settings.codingLanguage);

  await executeCodingAnalysis({
    screenshot,
    pageContent,
    captureMode,
    sourceLabel,
    charCount,
    triggeredBy,
    browser,
    buildPromptFn: () =>
      buildCodingPrompt({
        prevResponse: prev,
        isDelta,
        displayLabel: sourceLabel,
        pageContent,
        captureMode,
        codingLanguage,
      }),
  });
}

/** @deprecated use handleCaptureChange */
export const handleScreenshotChange = handleCaptureChange;

export async function handleFollowUp({ prompt }) {
  const userPrompt = (prompt || "").trim();
  if (!userPrompt) return;

  const settings = await getCursorSettings();
  const interviewMode = isSystemDesignMode(settings) ? "system_design" : "coding";
  const batchId = crypto.randomUUID();
  const iterId = crypto.randomUUID();
  const iter = {
    id: iterId,
    batchId,
    timestamp: Date.now(),
    title: "Follow-up",
    url: "",
    charCount: 0,
    contentPreview: userPrompt.slice(0, 120),
    triggeredBy: "followup",
    followUpPrompt: userPrompt,
    pending: true,
    response: null,
    mode: "followup",
    interviewMode,
    hasScreenshot: false,
    captureMode: settings.captureMode || "screenshot",
  };

  const promptText = buildSimpleFollowUpPrompt({
    userPrompt,
    interviewMode,
    codingLanguage: normalizeCodingLanguage(settings.codingLanguage),
  });
  const model = resolveCursorModel(settings);
  const systemDesign = interviewMode === "system_design";

  await addPendingBatch([iter], { switchToBatch: true });
  await beginBatch(0);
  let failed = false;
  let failureMessage = null;

  try {
    const response = await callCursor(
      promptText,
      model,
      async (partial) => {
        await updateIterationStream(iterId, partial);
      },
      { systemDesign }
    );
    await completeIteration(iterId, { response });
  } catch (err) {
    failed = true;
    failureMessage = err.message || String(err);
    await completeIteration(iterId, {
      response: `**Follow-up failed:** ${failureMessage}`,
      error: true,
    });
  } finally {
    await endBatch(0, failed, failureMessage);
  }
}

async function stripInterviewPlanTabs() {
  return withSaveLock(async () => {
    const state = await getState();
    const iterations = state.iterations.filter((iter) => iter.mode !== "interview_plan");
    if (iterations.length === state.iterations.length) return false;

    let activeIndex = state.activeIndex;
    const activeIter = state.iterations[activeIndex];
    if (activeIter?.mode === "interview_plan") {
      const nextIndex = iterations.length ? 0 : -1;
      activeIndex = nextIndex;
    } else if (activeIter?.id) {
      const idx = iterations.findIndex((iter) => iter.id === activeIter.id);
      activeIndex = idx >= 0 ? idx : Math.min(activeIndex, iterations.length - 1);
    } else {
      activeIndex = Math.min(activeIndex, iterations.length - 1);
    }

    saveIterations(iterations, activeIndex);
    broadcast({
      type: "STATE_UPDATED",
      iterations,
      activeIndex,
    });
    return true;
  });
}

export async function handleRuntimeMessage(message) {
  switch (message.type) {
    case "GET_STATE": {
      await stripInterviewPlanTabs();
      const state = await getState();
      const settings = await getCursorSettings();
      return {
        ok: true,
        state,
        inFlight: activeBatchCount > 0,
        apiKey: authStatusFromSettings(settings),
        settings: {
          ...buildSyncPayload(settings),
          bridgeUrl: settings.bridgeUrl || HRC_CONFIG.BRIDGE_URL,
          hasBridgeUrl: Boolean((settings.bridgeUrl || HRC_CONFIG.BRIDGE_URL || "").trim()),
          displayId: settings.displayId ?? null,
        },
      };
    }

    case "GET_API_KEY": {
      const settings = await getCursorSettings();
      return { ok: true, ...authStatusFromSettings(settings) };
    }

    case "GET_DISPLAYS": {
      const { listDisplays } = await import("./capture-stub.mjs");
      const settings = await getCursorSettings();
      return {
        ok: true,
        displays: listDisplays(),
        displayId: settings.displayId ?? null,
      };
    }

    case "TEST_BRIDGE": {
      const settings = await getCursorSettings();
      const bridgeUrl = HRC_CONFIG.BRIDGE_URL.trim();
      try {
        const health = await CursorClient.checkBridgeHealth({ ...settings, bridgeUrl }, HRC_CONFIG);
        return { ok: true, bridgeUrl: health.bridgeUrl, model: health.model };
      } catch (err) {
        return { ok: false, error: err.message || String(err), bridgeUrl };
      }
    }

    case "LIST_MODELS": {
      const settings = await getCursorSettings();
      if (!(settings.apiKey || "").trim()) {
        return { ok: false, error: "Missing Cursor API key" };
      }
      try {
        const models = await CursorClient.listModels(settings, HRC_CONFIG);
        return { ok: true, models };
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    }

    case "SET_CURSOR_MODEL": {
      const cursorModel = normalizeCursorModel(message.cursorModel);
      const settings = await saveCursorSettings({ cursorModel });
      await broadcastSyncSettings(settings);
      return { ok: true, cursorModel: settings.cursorModel ?? null };
    }

    case "SET_API_KEY": {
      const state = await getState();
      const keepExistingKey = Boolean(message.keepExistingKey);
      const nextSettings = {
        ...state.settings,
        apiKey: keepExistingKey
          ? (state.settings.apiKey || "").trim()
          : (message.apiKey || "").trim(),
        bridgeUrl: HRC_CONFIG.BRIDGE_URL.trim(),
        debounceMs: clampDebounceMs(
          message.debounceMs ?? state.settings.debounceMs ?? HRC_CONFIG.DEBOUNCE_MS
        ),
        pollIntervalMs: clampPollIntervalMs(
          message.pollIntervalMs ?? state.settings.pollIntervalMs ?? HRC_CONFIG.POLL_INTERVAL_MS
        ),
        backgroundOpacity: clampOpacity(
          message.backgroundOpacity ?? state.settings.backgroundOpacity ?? HRC_CONFIG.BACKGROUND_OPACITY
        ),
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
        displayId:
          message.displayId !== undefined ? message.displayId : state.settings.displayId ?? null,
        captureMode: normalizeCaptureMode(
          message.captureMode ?? state.settings.captureMode
        ),
        hideFromScreenShare: normalizeHideFromScreenShare(
          message.hideFromScreenShare ?? state.settings.hideFromScreenShare
        ),
        cursorModel: normalizeCursorModel(
          message.cursorModel !== undefined
            ? message.cursorModel
            : state.settings.cursorModel
        ),
      };
      saveSettings(nextSettings);
      await broadcastSyncSettings(nextSettings);

      if (!nextSettings.apiKey) {
        return { ok: true, ...authStatusFromSettings(nextSettings) };
      }

      if (keepExistingKey && !message.apiKey) {
        return { ok: true, ...authStatusFromSettings(nextSettings) };
      }

      try {
        await CursorClient.validateAuth(nextSettings, HRC_CONFIG);
        return { ok: true, validated: true, ...authStatusFromSettings(nextSettings) };
      } catch (err) {
        return {
          ok: false,
          validated: false,
          error: err.message || String(err),
          ...authStatusFromSettings(nextSettings),
        };
      }
    }

    case "SET_DEBOUNCE_MS": {
      const debounceMs = clampDebounceMs(message.debounceMs);
      const settings = await saveCursorSettings({ debounceMs });
      await broadcastSyncSettings(settings);
      return { ok: true, debounceMs: settings.debounceMs };
    }

    case "SET_POLL_INTERVAL_MS": {
      const pollIntervalMs = clampPollIntervalMs(message.pollIntervalMs);
      const settings = await saveCursorSettings({ pollIntervalMs });
      await broadcastSyncSettings(settings);
      return { ok: true, pollIntervalMs: settings.pollIntervalMs };
    }

    case "SET_BACKGROUND_OPACITY": {
      const backgroundOpacity = clampOpacity(message.opacity);
      const settings = await saveCursorSettings({ backgroundOpacity });
      await broadcastSyncSettings(settings);
      return { ok: true, backgroundOpacity: settings.backgroundOpacity };
    }

    case "SET_HOTKEYS": {
      const state = await getState();
      const settings = await saveCursorSettings({
        hotkeys: normalizeHotkeys({
          ...state.settings.hotkeys,
          ...message.hotkeys,
        }),
      });
      await broadcastSyncSettings(settings);
      return { ok: true, hotkeys: normalizeHotkeys(settings.hotkeys) };
    }

    case "SET_INTERVIEW_MODE": {
      const interviewMode = normalizeInterviewMode(message.interviewMode);
      const settings = await saveCursorSettings({ interviewMode });
      await broadcastSyncSettings(settings);
      await stripInterviewPlanTabs();
      return { ok: true, interviewMode: settings.interviewMode };
    }

    case "SET_CODING_LANGUAGE": {
      const codingLanguage = normalizeCodingLanguage(message.codingLanguage);
      const settings = await saveCursorSettings({ codingLanguage });
      await broadcastSyncSettings(settings);
      return { ok: true, codingLanguage: settings.codingLanguage };
    }

    case "SET_DISPLAY_ID": {
      const settings = await saveCursorSettings({ displayId: message.displayId ?? null });
      await broadcastSyncSettings(settings);
      return { ok: true, displayId: settings.displayId };
    }

    case "SET_CAPTURE_MODE": {
      const captureMode = normalizeCaptureMode(message.captureMode);
      const settings = await saveCursorSettings({ captureMode });
      lastContentHash = "";
      await broadcastSyncSettings(settings);
      broadcast({ type: "CAPTURE_MODE_CHANGED", captureMode: settings.captureMode });
      return { ok: true, captureMode: settings.captureMode };
    }

    case "SET_HIDE_FROM_SCREEN_SHARE": {
      const hideFromScreenShare = normalizeHideFromScreenShare(message.enabled);
      const settings = await saveCursorSettings({ hideFromScreenShare });
      await broadcastSyncSettings(settings);
      return { ok: true, hideFromScreenShare: settings.hideFromScreenShare };
    }

    case "SET_PAUSED": {
      const paused = Boolean(message.paused);
      setPaused(paused);
      broadcast({ type: "PAUSED_CHANGED", paused });
      return { ok: true };
    }

    case "SET_ACTIVE_INDEX": {
      setActiveIndex(message.index);
      return { ok: true };
    }

    case "CLEAR_ITERATIONS": {
      lastContentHash = "";
      clearIterations();
      broadcast({ type: "CLEARED" });
      return { ok: true };
    }

    case "MANUAL_RUN":
    case "MANUAL_REFRESH": {
      try {
        return await runManualCapture();
      } catch (err) {
        return { ok: false, error: err.message || String(err) };
      }
    }

    case "FOLLOW_UP": {
      await handleFollowUp({ prompt: message.payload?.prompt });
      return { ok: true };
    }

    case "DEBOUNCE_TICK":
      broadcast({
        type: "DEBOUNCE_COUNTDOWN",
        active: Boolean(message.active),
        secondsLeft: message.secondsLeft ?? 0,
        total: message.total ?? 10,
      });
      return { ok: true };

    default:
      return { ok: false, error: `Unknown message type: ${message.type}` };
  }
}

export { clampDebounceMs, clampPollIntervalMs, getCursorSettings };
