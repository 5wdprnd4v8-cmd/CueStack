/**
 * Page Notes — panel UI
 */

(function () {
  "use strict";

  const params = new URLSearchParams(location.search);
  const isEmbedded = params.get("embedded") === "1" || params.get("mode") !== "popup";
  const isPopup = params.get("mode") === "popup";
  const isElectron = Boolean(window.electronAPI);
  const msgChannel = params.get("ch") || "";
  const boundTabId = Number(params.get("tabId"));

  const $ = (sel) => document.querySelector(sel);

  const els = {
    tabs: $("#iteration-tabs"),
    welcome: $("#welcome"),
    errorBox: $("#error-box"),
    response: $("#response"),
    statusDot: $("#status-dot"),
    statusText: $("#status-text"),
    charCount: $("#char-count"),
    btnRun: $("#btn-run"),
    btnRunFocus: $("#btn-run-focus"),
    btnDock: $("#btn-dock"),
    btnPassthrough: $("#btn-passthrough"),
    btnSearch: $("#btn-search"),
    btnFocus: $("#btn-focus"),
    btnFocusHeader: $("#btn-focus-header"),
    searchBar: $("#search-bar"),
    searchInput: $("#search-input"),
    searchCount: $("#search-count"),
    btnSearchPrev: $("#btn-search-prev"),
    btnSearchNext: $("#btn-search-next"),
    btnSearchClose: $("#btn-search-close"),
    btnSettings: $("#btn-settings"),
    settingsPanel: $("#settings-panel"),
    apiKeyInput: $("#api-key-input"),
    modelSelect: $("#model-select"),
    modelHint: $("#model-hint"),
    debounceSlider: $("#debounce-slider"),
    debounceValue: $("#debounce-value"),
    bgOpacitySlider: $("#bg-opacity-slider"),
    bgOpacityValue: $("#bg-opacity-value"),
    hideFromShare: $("#hide-from-share"),
    hotkeyToggle: $("#hotkey-toggle"),
    hotkeyRun: $("#hotkey-run"),
    hotkeyPassthrough: $("#hotkey-passthrough"),
    hotkeyFocus: $("#hotkey-focus"),
    hotkeyReferenceList: $("#hotkey-reference-list"),
    passThroughBadge: $("#pass-through-badge"),
    apiKeyStatus: $("#api-key-status"),
    btnSaveKey: $("#btn-save-key"),
    btnTestBridge: $("#btn-test-bridge"),
    btnClearKey: $("#btn-clear-key"),
    btnToggleKey: $("#btn-toggle-key"),
    btnCopy: $("#btn-copy"),
    btnPrevCode: $("#btn-prev-code"),
    btnNextCode: $("#btn-next-code"),
    codeNavLabel: $("#code-nav-label"),
    btnExport: $("#btn-export"),
    btnClear: $("#btn-clear"),
    followupInput: $("#followup-input"),
    btnFollowup: $("#btn-followup"),
    modeCoding: $("#mode-coding"),
    modeSystemDesign: $("#mode-system-design"),
    codingLanguageSelect: $("#coding-language-select"),
    displaySelect: $("#display-select"),
    sourceScreenshot: $("#source-screenshot"),
    sourceBrowser: $("#source-browser"),
  };

  let state = { iterations: [], activeIndex: -1 };

  function withoutInterviewPlanTabs(iterations) {
    return (iterations || []).filter((iter) => iter.mode !== "interview_plan");
  }

  function syncIterationsPreserveTab(iterations, options = {}) {
    const prev = state.activeIndex;
    const prevIter = state.iterations[prev];
    state.iterations = withoutInterviewPlanTabs(iterations);
    if (!state.iterations.length) {
      state.activeIndex = -1;
      syncTabDwellTimer();
      return;
    }
    if (
      Number.isFinite(options.forceIndex) &&
      options.forceIndex >= 0 &&
      options.forceIndex < state.iterations.length
    ) {
      state.activeIndex = options.forceIndex;
      syncTabDwellTimer();
      return;
    }
    if (prevIter?.id) {
      const idx = state.iterations.findIndex((iter) => iter.id === prevIter.id);
      if (idx >= 0) {
        state.activeIndex = idx;
        syncTabDwellTimer();
        return;
      }
    }
    if (prev >= 0 && prev < state.iterations.length) {
      state.activeIndex = prev;
      syncTabDwellTimer();
      return;
    }
    if (prev < 0) {
      const preferred = options.preferredIndex;
      if (Number.isFinite(preferred) && preferred >= 0 && preferred < state.iterations.length) {
        state.activeIndex = preferred;
      } else {
        state.activeIndex = 0;
      }
      syncTabDwellTimer();
      return;
    }
    state.activeIndex = Math.min(prev, state.iterations.length - 1);
    syncTabDwellTimer();
  }

  let interviewMode = "coding";
  let codingLanguage = "auto";
  let captureMode = "screenshot";
  /** When set, ignore remote capture-mode updates that disagree (prevents stale GET_STATE/SSE races). */
  let pendingCaptureMode = null;
  let permissions = { hasScreenRecording: true };
  let apiKeyConfigured = false;
  let cursorModel = null;
  /** @type {Array<{id: string, params?: Array<{id: string, value: string}>, label: string, description?: string}>} */
  let modelOptions = [];
  let activeCodeBlockIndex = -1;
  let hotkeys = HRCHotkeys.mergeHotkeys(null, globalThis.HRC_CONFIG);
  let passThrough = false;
  let focusMode = false;
  /** @type {Map<string, number>} */
  const scrollByIterationKey = new Map();
  let scrollSaveTimer = null;
  let scrollContainerEl = null;

  /** Accumulated dwell time (ms) per iteration while viewing that tab. */
  const tabDwellMs = new Map();
  let activeDwellKey = null;
  let activeDwellStartedAt = null;
  let tabDwellInterval = null;

  function stripTooltips(root = document) {
    root.querySelectorAll("[title]").forEach((el) => {
      if (el.tagName === "TITLE") return;
      el.removeAttribute("title");
    });
  }

  function installTooltipGuard() {
    stripTooltips();
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes" && mutation.attributeName === "title") {
          const el = mutation.target;
          if (el.nodeType === Node.ELEMENT_NODE && el.tagName !== "TITLE") {
            el.removeAttribute("title");
          }
        }
        mutation.addedNodes.forEach((node) => {
          if (node.nodeType === Node.ELEMENT_NODE) stripTooltips(node);
        });
      }
    });
    observer.observe(document.body, {
      attributes: true,
      subtree: true,
      attributeFilter: ["title"],
      childList: true,
    });
  }

  installTooltipGuard();

  function getScrollContainer() {
    if (!els.response || els.response.classList.contains("hidden")) return null;
    return (
      els.response.querySelector(".md-body, .streaming-text") ||
      els.response
    );
  }

  function onScrollContainerScroll() {
    clearTimeout(scrollSaveTimer);
    scrollSaveTimer = setTimeout(saveActiveScrollPosition, 80);
  }

  function bindScrollContainer() {
    const el = getScrollContainer();
    if (el === scrollContainerEl) return;
    if (scrollContainerEl) {
      scrollContainerEl.removeEventListener("scroll", onScrollContainerScroll);
    }
    scrollContainerEl = el;
    el?.addEventListener("scroll", onScrollContainerScroll, { passive: true });
  }
  const searchState = {
    open: false,
    query: "",
    /** @type {{ tabIndex: number, ordinalOnTab: number }[]} */
    matches: [],
    activeMatchIndex: -1,
    /** @type {{ tabIndex: number, ordinalOnTab: number } | null} */
    pendingTarget: null,
  };
  let searchApplyTimer = null;

  function iterationScrollKey(iter, index) {
    if (iter?.id) return String(iter.id);
    if (Number.isFinite(index) && index >= 0) return `index:${index}`;
    return null;
  }

  function saveActiveScrollPosition() {
    const iter = state.iterations[state.activeIndex];
    const key = iterationScrollKey(iter, state.activeIndex);
    const container = getScrollContainer();
    if (!key || !container) return;
    scrollByIterationKey.set(key, container.scrollTop);
  }

  function getSavedScrollPosition(iter, index) {
    const key = iterationScrollKey(iter, index);
    if (!key || !scrollByIterationKey.has(key)) return null;
    return scrollByIterationKey.get(key);
  }

  function restoreScrollPosition(scrollTop) {
    const container = getScrollContainer();
    if (!container || scrollTop == null) return;
    const top = Math.max(0, scrollTop);
    container.scrollTop = top;
    requestAnimationFrame(() => {
      const el = getScrollContainer();
      if (el) el.scrollTop = top;
    });
  }

  function getSearchRoot() {
    if (!els.response || els.response.classList.contains("hidden")) return null;
    return els.response;
  }

  function getSearchableRoot() {
    return getSearchRoot();
  }

  function tabSearchText(tabIndex) {
    const iter = state.iterations[tabIndex];
    if (!iter?.response) return "";
    return HRCFuzzySearch.stripMarkdownForSearch(iter.response);
  }

  function searchAcceptNode(node) {
    const parent = node.parentElement;
    return !parent?.closest("mark.search-highlight, .meta-bar, .md-mermaid-source");
  }

  function countTabMatches(tabIndex, query) {
    if (tabIndex === state.activeIndex) {
      const root = getSearchRoot();
      if (root) {
        const domCount = HRCFuzzySearch.countMatchesInRoot(root, query, searchAcceptNode);
        if (domCount) return domCount;
      }
    }
    const text = tabSearchText(tabIndex);
    if (!text) return 0;
    return HRCFuzzySearch.findAllFuzzyMatches(text, query).length;
  }

  function findGlobalIndexForTarget(target) {
    if (!target) return -1;
    return searchState.matches.findIndex(
      (m) => m.tabIndex === target.tabIndex && m.ordinalOnTab === target.ordinalOnTab
    );
  }

  function rebuildGlobalSearchMatches(query) {
    const trimmed = String(query || "").trim();
    searchState.matches = [];
    if (!trimmed || !HRCFuzzySearch.normalizePattern(trimmed)) {
      return;
    }

    clearSearchHighlights();

    state.iterations.forEach((_, tabIndex) => {
      const count = countTabMatches(tabIndex, trimmed);
      for (let ordinalOnTab = 0; ordinalOnTab < count; ordinalOnTab++) {
        searchState.matches.push({ tabIndex, ordinalOnTab });
      }
    });
  }

  function clearSearchHighlights() {
    const root = getSearchableRoot() || els.response;
    HRCFuzzySearch.clearHighlights(root);
  }

  function tabLabelShort(iter) {
    if (HRCSystemDesign?.SECTIONS?.includes(iter.mode)) {
      return HRCSystemDesign.sectionLabel(iter.mode);
    }
    if (iter.mode === "fast" || iter.mode === "slow") return "Solution";
    if (iter.mode === "tests") return "Tests";
    return "Note";
  }

  function updateSearchCount() {
    if (!els.searchCount) return;
    const total = searchState.matches.length;
    if (!searchState.query) {
      els.searchCount.textContent = "";
      return;
    }
    if (!total) {
      els.searchCount.textContent = "No matches";
      return;
    }
    const active = searchState.matches[searchState.activeMatchIndex];
    const tabName = active ? tabLabelShort(state.iterations[active.tabIndex] || {}) : "";
    const tabSuffix = tabName ? ` · ${tabName}` : "";
    els.searchCount.textContent = `${searchState.activeMatchIndex + 1} / ${total}${tabSuffix}`;
  }

  function syncSearchUi() {
    updateSearchCount();
    if (searchState.open) renderTabs();
  }

  function syncSearchQueryFromInput() {
    const query = (els.searchInput?.value || "").trim();
    if (query) searchState.query = query;
    return query;
  }

  function searchScrollTarget(element) {
    if (!element) return null;
    if (element.nodeType === Node.TEXT_NODE) {
      element = element.parentElement;
    }
    if (!element) return null;
    return (
      element.closest?.(
        "mark.search-highlight, p, h1, h2, h3, h4, h5, h6, li, td, th, pre, blockquote, .md-code-block, .md-table-wrap, .md-diagram-block"
      ) || element
    );
  }

  function scrollToMatchRatio(match) {
    const container = getScrollContainer();
    if (!container || !match) return false;

    const root = match.tabIndex === state.activeIndex ? getSearchRoot() : null;
    let text = "";
    let matches = [];

    if (root) {
      text = HRCFuzzySearch.collectTextSegments(root, searchAcceptNode).text;
      matches = text ? HRCFuzzySearch.findAllFuzzyMatches(text, searchState.query) : [];
    }
    if (!matches.length) {
      text = tabSearchText(match.tabIndex);
      matches = text ? HRCFuzzySearch.findAllFuzzyMatches(text, searchState.query) : [];
    }

    const hit = matches[match.ordinalOnTab];
    if (!hit || !text.length) return false;

    const maxScroll = container.scrollHeight - container.clientHeight;
    if (maxScroll <= 0) return false;

    const ratio = hit.start / text.length;
    container.scrollTop = Math.max(0, Math.min(ratio * maxScroll, maxScroll));
    return true;
  }

  function scrollElementInResponse(element) {
    const anchor = searchScrollTarget(element);
    if (!anchor?.isConnected) return false;

    anchor.scrollIntoView({ behavior: "auto", block: "center", inline: "nearest" });
    return true;
  }

  function focusDomSearchMatch(match) {
    if (!match || match.tabIndex !== state.activeIndex) return false;
    clearSearchHighlights();

    const root = getSearchableRoot();
    if (!root || !searchState.query) {
      return scrollToMatchRatio(match);
    }

    let marks = HRCFuzzySearch.highlightSingleMatchInRoot(
      root,
      searchState.query,
      searchAcceptNode,
      match.ordinalOnTab
    );

    if (!marks.length) {
      marks = HRCFuzzySearch.highlightMatchFromSourceText(
        root,
        HRCFuzzySearch.collectTextSegments(root, searchAcceptNode).text,
        searchState.query,
        searchAcceptNode,
        match.ordinalOnTab
      );
    }

    if (!marks.length) {
      const sourceText = tabSearchText(match.tabIndex);
      if (sourceText) {
        marks = HRCFuzzySearch.highlightMatchFromSourceText(
          root,
          sourceText,
          searchState.query,
          searchAcceptNode,
          match.ordinalOnTab
        );
      }
    }

    if (marks.length) {
      marks.forEach((mark) => mark.classList.add("search-highlight-active"));
      scrollElementInResponse(marks[0]);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => scrollElementInResponse(marks[0]));
      });
      return true;
    }

    return scrollToMatchRatio(match);
  }

  function revealSearchMatchAtGlobalIndex(globalIndex) {
    if (globalIndex < 0 || globalIndex >= searchState.matches.length) return;

    searchState.activeMatchIndex = globalIndex;
    const match = searchState.matches[globalIndex];
    if (!match) return;

    if (match.tabIndex !== state.activeIndex) {
      searchState.pendingTarget = {
        tabIndex: match.tabIndex,
        ordinalOnTab: match.ordinalOnTab,
      };
      selectIteration(match.tabIndex, { fromSearchNav: true });
      return;
    }

    searchState.pendingTarget = null;
    requestAnimationFrame(() => {
      focusDomSearchMatch(match);
      syncSearchUi();
    });
  }

  function applySearchHighlight(query) {
    const trimmed = String(query || "").trim();
    searchState.query = trimmed;

    rebuildGlobalSearchMatches(trimmed);
    clearSearchHighlights();

    if (!trimmed || !HRCFuzzySearch.normalizePattern(trimmed)) {
      searchState.activeMatchIndex = -1;
      searchState.pendingTarget = null;
      syncSearchUi();
      return;
    }

    if (!searchState.matches.length) {
      searchState.activeMatchIndex = -1;
      searchState.pendingTarget = null;
      syncSearchUi();
      return;
    }

    const startIndex =
      searchState.activeMatchIndex >= 0 && searchState.activeMatchIndex < searchState.matches.length
        ? searchState.activeMatchIndex
        : 0;
    revealSearchMatchAtGlobalIndex(startIndex);
  }

  function refreshSearchHighlight() {
    if (!searchState.open || !searchState.query) return;

    rebuildGlobalSearchMatches(searchState.query);

    if (!searchState.matches.length) {
      searchState.activeMatchIndex = -1;
      searchState.pendingTarget = null;
      clearSearchHighlights();
      syncSearchUi();
      return;
    }

    if (searchState.pendingTarget) {
      const idx = findGlobalIndexForTarget(searchState.pendingTarget);
      searchState.pendingTarget = null;
      if (idx >= 0) {
        requestAnimationFrame(() => {
          revealSearchMatchAtGlobalIndex(idx);
        });
        return;
      }
    }

    if (searchState.activeMatchIndex < 0 || searchState.activeMatchIndex >= searchState.matches.length) {
      searchState.activeMatchIndex = 0;
    }

    const match = searchState.matches[searchState.activeMatchIndex];
    if (match.tabIndex !== state.activeIndex) {
      clearSearchHighlights();
      syncSearchUi();
      return;
    }

    requestAnimationFrame(() => {
      focusDomSearchMatch(match);
      syncSearchUi();
    });
  }

  function scheduleSearchApply() {
    clearTimeout(searchApplyTimer);
    searchApplyTimer = setTimeout(() => {
      searchState.activeMatchIndex = 0;
      searchState.pendingTarget = null;
      applySearchHighlight(els.searchInput?.value || "");
    }, 120);
  }

  function goToSearchMatch(delta) {
    const query = syncSearchQueryFromInput();
    if (!query) return;

    clearSearchHighlights();
    rebuildGlobalSearchMatches(query);
    const total = searchState.matches.length;
    if (!total) {
      searchState.activeMatchIndex = -1;
      syncSearchUi();
      return;
    }

    let base = searchState.activeMatchIndex;
    if (base < 0) {
      base = delta > 0 ? -1 : 0;
    }
    revealSearchMatchAtGlobalIndex((base + delta + total) % total);
  }

  function setSearchOpen(open) {
    searchState.open = Boolean(open);
    els.searchBar?.classList.toggle("hidden", !searchState.open);
    els.btnSearch?.classList.toggle("active", searchState.open);
    if (searchState.open) {
      els.searchInput?.focus();
      els.searchInput?.select();
      refreshSearchHighlight();
    } else {
      clearSearchHighlights();
      if (els.searchInput) els.searchInput.value = "";
      searchState.query = "";
      searchState.matches = [];
      searchState.activeMatchIndex = -1;
      searchState.pendingTarget = null;
      syncSearchUi();
    }
  }

  function toggleSearch(forceOpen) {
    const next = forceOpen == null ? !searchState.open : Boolean(forceOpen);
    setSearchOpen(next);
  }

  function isSystemDesignIteration(iter) {
    if (!iter) return interviewMode === "system_design";
    if (iter.interviewMode === "system_design") return true;
    return HRCSystemDesign?.SECTIONS?.includes(iter.mode);
  }

  function applyCodingLanguage(lang) {
    const next = lang == null || lang === "" ? "auto" : String(lang);
    codingLanguage = next;
    if (els.codingLanguageSelect && els.codingLanguageSelect.value !== next) {
      els.codingLanguageSelect.value = next;
    }
  }

  function applyInterviewMode(mode) {
    interviewMode = mode === "system_design" ? "system_design" : "coding";
    document.body.classList.toggle("system-design-mode", interviewMode === "system_design");
    if (els.modeCoding) els.modeCoding.checked = interviewMode === "coding";
    if (els.modeSystemDesign) els.modeSystemDesign.checked = interviewMode === "system_design";
    document.querySelectorAll(".welcome-coding").forEach((el) => {
      el.classList.toggle("hidden", interviewMode === "system_design");
    });
    document.querySelectorAll(".welcome-system-design").forEach((el) => {
      el.classList.toggle("hidden", interviewMode !== "system_design");
    });
    if (interviewMode === "system_design") {
      resetCodeBlockNav();
    }
    HRCHotkeys.renderHotkeyReference(els.hotkeyReferenceList, hotkeys, {
      codingMode: interviewMode === "coding",
    });
  }

  function renderMarkdownForIteration(iter, response) {
    if (isSystemDesignIteration(iter)) {
      return HRCSystemDesignMarkdown.renderSystemDesignMarkdown(response);
    }
    return HRCMarkdown.renderMarkdown(response);
  }

  function iterationModeLabel(iter) {
    if (iter.mode === "followup") return "follow-up";
    if (HRCSystemDesign?.SECTIONS?.includes(iter.mode)) {
      return HRCSystemDesign.sectionLabel(iter.mode).toLowerCase();
    }
    if (iter.mode === "fast" || iter.mode === "slow") return "analysis";
    if (iter.mode === "tests") return "tests";
    return iter.triggeredBy || "auto";
  }

  function getCodeBlocks() {
    return [...els.response.querySelectorAll(".md-code-block")];
  }

  function clearCodeBlockHighlight() {
    getCodeBlocks().forEach((block) => block.classList.remove("md-code-block-active"));
  }

  function updateCodeNavButtons() {
    const blocks = getCodeBlocks();
    const total = blocks.length;
    const onBlock = activeCodeBlockIndex >= 0 && activeCodeBlockIndex < total;

    if (els.btnPrevCode) {
      els.btnPrevCode.disabled = total === 0 || (onBlock && activeCodeBlockIndex === 0);
    }
    if (els.btnNextCode) {
      els.btnNextCode.disabled = total === 0 || (onBlock && activeCodeBlockIndex === total - 1);
    }
    if (els.codeNavLabel) {
      els.codeNavLabel.textContent = total > 0
        ? onBlock
          ? `${activeCodeBlockIndex + 1}/${total}`
          : `—/${total}`
        : "";
    }
  }

  function resetCodeBlockNav() {
    activeCodeBlockIndex = -1;
    clearCodeBlockHighlight();
    updateCodeNavButtons();
  }

  function scrollToCodeBlock(direction) {
    const blocks = getCodeBlocks();
    const total = blocks.length;
    if (!total) return;

    if (activeCodeBlockIndex < 0) {
      activeCodeBlockIndex = direction > 0 ? 0 : total - 1;
    } else {
      activeCodeBlockIndex = Math.max(0, Math.min(total - 1, activeCodeBlockIndex + direction));
    }

    clearCodeBlockHighlight();
    const block = blocks[activeCodeBlockIndex];
    block.classList.add("md-code-block-active");
    block.scrollIntoView({ behavior: "smooth", block: "center" });
    updateCodeNavButtons();
  }

  function navigateIteration(direction) {
    if (!state.iterations.length) return;
    const current = state.activeIndex < 0 ? 0 : state.activeIndex;
    const next = Math.max(0, Math.min(state.iterations.length - 1, current + direction));
    if (next !== state.activeIndex) {
      selectIteration(next);
    }
  }

  function handleCodeNavigation(direction) {
    if (interviewMode === "system_design") {
      navigateIteration(direction);
      return;
    }
    scrollToCodeBlock(direction);
  }

  function setSettingsOpen(open) {
    els.settingsPanel?.classList.toggle("hidden", !open);
    els.btnSettings?.classList.toggle("active", open);
    document.body.classList.toggle("settings-open", Boolean(open));
    if (open) void refreshModelOptions();
  }

  function applyCursorModel(model) {
    cursorModel = model?.id ? model : null;
    if (modelOptions.length) populateModelSelect(cursorModel);
  }

  function selectedCursorModel() {
    const key = els.modelSelect?.value;
    if (!key) return cursorModel;
    const option = modelOptions.find((opt) => HRCModelPicker.optionKey(opt) === key);
    return option ? HRCModelPicker.toSelection(option) : cursorModel;
  }

  function populateModelSelect(saved) {
    if (!els.modelSelect) return;
    els.modelSelect.innerHTML = "";
    for (const option of modelOptions) {
      const el = document.createElement("option");
      el.value = HRCModelPicker.optionKey(option);
      el.textContent = option.label;
      if (option.description) el.title = option.description;
      els.modelSelect.appendChild(el);
    }
    const resolved = HRCModelPicker.resolveSelection(modelOptions, saved);
    if (resolved) {
      cursorModel = resolved;
      els.modelSelect.value = HRCModelPicker.optionKey(resolved);
      const match = modelOptions.find((opt) => HRCModelPicker.modelsMatch(HRCModelPicker.toSelection(opt), resolved));
      if (els.modelHint) els.modelHint.textContent = match?.description || "";
    } else if (els.modelHint) {
      els.modelHint.textContent = "";
    }
  }

  async function refreshModelOptions() {
    if (!els.modelSelect) return;
    if (!apiKeyConfigured) {
      els.modelSelect.innerHTML = '<option value="">Save API key to load models</option>';
      els.modelSelect.disabled = true;
      if (els.modelHint) els.modelHint.textContent = "";
      modelOptions = [];
      return;
    }

    els.modelSelect.disabled = true;
    els.modelSelect.innerHTML = '<option value="">Loading models…</option>';
    const res = await sendRuntime({ type: "LIST_MODELS" });
    if (!res?.ok) {
      els.modelSelect.innerHTML = '<option value="">Could not load models</option>';
      if (els.modelHint) {
        els.modelHint.textContent = res?.error || "Failed to load models from Cursor";
      }
      modelOptions = [];
      return;
    }

    modelOptions = HRCModelPicker.flattenModels(res.models);
    const previousKey = cursorModel ? HRCModelPicker.modelKey(cursorModel) : "";
    populateModelSelect(cursorModel);
    els.modelSelect.disabled = modelOptions.length === 0;
    if (!modelOptions.length && els.modelHint) {
      els.modelHint.textContent = "No models returned for this account";
      return;
    }
    if (cursorModel?.id && HRCModelPicker.modelKey(cursorModel) !== previousKey) {
      await sendRuntime({ type: "SET_CURSOR_MODEL", cursorModel });
    }
  }

  function applyDisplayMode() {
    if (els.btnDock) els.btnDock.classList.toggle("hidden", !isPopup);
  }
  applyDisplayMode();

  function relayToSourceTab(action, extra = {}) {
    if (!Number.isFinite(boundTabId)) {
      return Promise.resolve({ ok: false, error: "No source tab" });
    }
    return sendRuntime({ type: "PANEL_RELAY", panelTabId: boundTabId, action, ...extra });
  }

  function dockPanel() {
    if (isPopup) {
      sendRuntime({ type: "DOCK_PANEL", sourceTabId: boundTabId }).finally(() => {
        window.close();
      });
      return;
    }
    postToParent("DOCK_PANEL");
  }

  function applyBackgroundOpacity(percent) {
    const clamped = Math.max(5, Math.min(100, Number(percent) || 55));
    const alpha = clamped / 100;
    document.documentElement.style.setProperty("--panel-bg-alpha", String(alpha));
    if (els.bgOpacitySlider) els.bgOpacitySlider.value = String(clamped);
    if (els.bgOpacityValue) els.bgOpacityValue.textContent = `${clamped}%`;
  }

  const initialOpacity = Number(params.get("opacity"));
  if (Number.isFinite(initialOpacity)) {
    applyBackgroundOpacity(initialOpacity);
  }

  function applyHotkeys(next) {
    hotkeys = HRCHotkeys.mergeHotkeys(next, globalThis.HRC_CONFIG);
    if (els.hotkeyToggle) els.hotkeyToggle.value = hotkeys.toggle;
    if (els.hotkeyRun) els.hotkeyRun.value = hotkeys.run;
    if (els.hotkeyPassthrough) els.hotkeyPassthrough.value = hotkeys.passthrough;
    if (els.hotkeyFocus) els.hotkeyFocus.value = hotkeys.focus;
    HRCHotkeys.renderHotkeyReference(els.hotkeyReferenceList, hotkeys, {
      codingMode: interviewMode === "coding",
    });
  }

  function applyPassThrough(enabled) {
    passThrough = Boolean(enabled);
    document.documentElement.classList.toggle("pass-through-mode", passThrough);
    if (els.passThroughBadge) {
      els.passThroughBadge.classList.toggle("hidden", !passThrough);
    }
    updatePassThroughButton();
  }

  function updatePassThroughButton() {
    if (!els.btnPassthrough) return;
    els.btnPassthrough.classList.toggle("active", passThrough);
    els.btnPassthrough.setAttribute("aria-pressed", passThrough ? "true" : "false");
  }

  async function togglePassThrough() {
    if (isPopup) return;
    if (window.electronAPI?.panelAction) {
      const res = await window.electronAPI.panelAction({ type: "TOGGLE_PASS_THROUGH" });
      if (res?.passThrough != null) applyPassThrough(res.passThrough);
      return;
    }
    postToParent("TOGGLE_PASS_THROUGH");
  }

  function updateFocusButtons() {
    for (const btn of [els.btnFocus, els.btnFocusHeader]) {
      if (!btn) continue;
      btn.classList.toggle("active", focusMode);
      btn.setAttribute("aria-pressed", focusMode ? "true" : "false");
    }
  }

  function applyFocusMode(enabled) {
    focusMode = Boolean(enabled);
    document.body.classList.toggle("focus-mode", focusMode);
    if (focusMode) {
      setSettingsOpen(false);
      toggleSearch(false);
    }
    updateFocusButtons();
  }

  function toggleFocusMode() {
    applyFocusMode(!focusMode);
  }

  function bindHotkeyInput(input, key) {
    if (!input) return;
    input.addEventListener("focus", () => input.classList.add("recording"));
    input.addEventListener("blur", () => input.classList.remove("recording"));
    input.addEventListener("keydown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        input.value = hotkeys[key] || "";
        input.blur();
        return;
      }
      if (e.key === "Backspace") {
        input.value = "";
        applyHotkeys({ ...hotkeys, [key]: "" });
        sendRuntime({ type: "SET_HOTKEYS", hotkeys: { [key]: "" } });
        input.blur();
        return;
      }
      const combo = HRCHotkeys.formatEvent(e);
      if (!combo) return;
      input.value = combo;
      applyHotkeys({ ...hotkeys, [key]: combo });
      sendRuntime({ type: "SET_HOTKEYS", hotkeys: { [key]: combo } });
      input.blur();
    });
  }

  bindHotkeyInput(els.hotkeyToggle, "toggle");
  bindHotkeyInput(els.hotkeyRun, "run");
  if (!isPopup) bindHotkeyInput(els.hotkeyPassthrough, "passthrough");
  bindHotkeyInput(els.hotkeyFocus, "focus");

  function applyApiKeyStatus(info) {
    apiKeyConfigured = Boolean(info?.configured);
    if (!els.apiKeyStatus) return;
    els.apiKeyStatus.classList.remove("saved", "missing");
    if (apiKeyConfigured) {
      const parts = [];
      if (info.masked) parts.push(info.masked);
      if (info.hasBridgeUrl) parts.push("bridge configured");
      if (info.validated) parts.push("verified");
      els.apiKeyStatus.textContent = parts.join(" · ");
      els.apiKeyStatus.classList.add("saved");
      if (els.apiKeyInput && !els.apiKeyInput.value.trim()) {
        els.apiKeyInput.placeholder = info.masked || "API key saved";
      }
    } else {
      els.apiKeyStatus.textContent = "API key not saved";
      els.apiKeyStatus.classList.add("missing");
      if (els.apiKeyInput) {
        els.apiKeyInput.placeholder = "CURSOR_API_KEY from dashboard";
      }
    }
  }

  function applyDebounceSeconds(seconds) {
    const clamped = Math.max(3, Math.min(120, Number(seconds) || 10));
    if (els.debounceSlider) els.debounceSlider.value = String(clamped);
    if (els.debounceValue) els.debounceValue.textContent = `${clamped}s`;
    return clamped;
  }

  function applyPollSeconds(seconds) {
    const clamped = Math.max(1, Math.min(60, Number(seconds) || 3));
    return clamped;
  }

  function shouldApplyRemoteCaptureMode(remoteMode) {
    const normalized = remoteMode === "browser" ? "browser" : "screenshot";
    if (pendingCaptureMode == null) return true;
    return normalized === pendingCaptureMode;
  }

  function applyCaptureMode(mode) {
    captureMode = mode === "browser" ? "browser" : "screenshot";
    document.documentElement.classList.toggle("browser-mode", captureMode === "browser");
    document.documentElement.classList.toggle("screenshot-mode", captureMode === "screenshot");
    if (els.sourceScreenshot) {
      const active = captureMode === "screenshot";
      els.sourceScreenshot.classList.toggle("active", active);
      els.sourceScreenshot.setAttribute("aria-selected", active ? "true" : "false");
    }
    if (els.sourceBrowser) {
      const active = captureMode === "browser";
      els.sourceBrowser.classList.toggle("active", active);
      els.sourceBrowser.setAttribute("aria-selected", active ? "true" : "false");
    }
    updateWelcomeForCaptureMode();
  }

  function updateWelcomeForCaptureMode() {
    const intro = $("#welcome-intro");
    if (intro) {
      intro.textContent =
        captureMode === "browser"
          ? "The Chrome companion extension sends page content to Cursor for analysis."
          : "A transparent overlay watches your monitor and sends screenshots to Cursor.";
    }
    document.querySelectorAll(".welcome-screenshot").forEach((el) => {
      el.classList.toggle("hidden", captureMode === "browser");
    });
    document.querySelectorAll(".welcome-browser").forEach((el) => {
      el.classList.toggle("hidden", captureMode !== "browser");
    });
  }

  async function switchCaptureMode(mode) {
    const nextMode = mode === "browser" ? "browser" : "screenshot";
    if (nextMode === captureMode && pendingCaptureMode == null) return;

    const previousMode = captureMode;
    pendingCaptureMode = nextMode;
    applyCaptureMode(nextMode);
    showError(null);

    try {
      const res = await sendRuntime({ type: "SET_CAPTURE_MODE", captureMode: nextMode });
      const confirmed = res?.captureMode === "browser" ? "browser" : "screenshot";
      if (res?.ok && confirmed === nextMode) {
        pendingCaptureMode = confirmed;
        applyCaptureMode(confirmed);
        if (!hasPendingIterations()) setStatus("ready");
        return;
      }

      pendingCaptureMode = null;
      applyCaptureMode(previousMode);
      showError(
        res?.ok
          ? "Capture mode did not change. Quit Page Notes completely (menu bar ⬡ → Quit) and reopen it."
          : formatRuntimeError(res?.error)
      );
    } catch (err) {
      pendingCaptureMode = null;
      applyCaptureMode(previousMode);
      showError(formatRuntimeError(err?.message || String(err)));
    }
  }

  function displaySizeLabel(display) {
    const width = display?.size?.width ?? display?.bounds?.width;
    const height = display?.size?.height ?? display?.bounds?.height;
    if (width == null || height == null) return "";
    return `${width}×${height}`;
  }

  async function loadDisplays(selectedId) {
    if (!els.displaySelect || !window.electronAPI?.listDisplays) return;
    const res = await window.electronAPI.listDisplays();
    if (!res?.ok || !Array.isArray(res.displays)) return;

    els.displaySelect.innerHTML = "";
    for (const display of res.displays) {
      const option = document.createElement("option");
      option.value = String(display.id);
      const primary = display.primary ? " (primary)" : "";
      const sizeLabel = displaySizeLabel(display);
      option.textContent = `${display.label}${primary}${sizeLabel ? ` — ${sizeLabel}` : ""}`;
      els.displaySelect.appendChild(option);
    }

    const targetId =
      selectedId != null
        ? String(selectedId)
        : res.displays.find((d) => d.primary)?.id ?? res.displays[0]?.id;
    if (targetId != null) {
      els.displaySelect.value = String(targetId);
    }
  }

  function selectedDisplayId() {
    const value = els.displaySelect?.value;
    if (!value) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : value;
  }

  function applyHideFromScreenShare(enabled) {
    if (els.hideFromShare) {
      els.hideFromShare.checked = Boolean(enabled);
    }
  }

  async function saveSettings() {
    const apiKey = els.apiKeyInput?.value.trim() || "";
    const debounceMs = applyDebounceSeconds(els.debounceSlider?.value) * 1000;
    const pollIntervalMs = applyPollSeconds(3) * 1000;
    const backgroundOpacity = Number(els.bgOpacitySlider?.value) || 55;
    const hideFromScreenShare = Boolean(els.hideFromShare?.checked);
    const nextInterviewMode = els.modeSystemDesign?.checked ? "system_design" : "coding";
    const nextCodingLanguage = els.codingLanguageSelect?.value || codingLanguage || "auto";
    const displayId = selectedDisplayId();
    const nextCursorModel = selectedCursorModel();

    if (!apiKey) {
      if (apiKeyConfigured) {
        els.apiKeyStatus.textContent = "Existing API key kept";
        els.apiKeyStatus.classList.add("saved");
        applyBackgroundOpacity(backgroundOpacity);
        await sendRuntime({
          type: "SET_API_KEY",
          apiKey: "",
          backgroundOpacity,
          hideFromScreenShare,
          debounceMs,
          pollIntervalMs,
          hotkeys,
          interviewMode: nextInterviewMode,
          codingLanguage: nextCodingLanguage,
          displayId,
          cursorModel: nextCursorModel,
          keepExistingKey: true,
        });
        applyInterviewMode(nextInterviewMode);
        applyCodingLanguage(nextCodingLanguage);
        return;
      }
      els.apiKeyStatus.textContent = "Enter a Cursor API key first";
      els.apiKeyStatus.classList.remove("saved");
      els.apiKeyStatus.classList.add("missing");
      await sendRuntime({ type: "SET_DEBOUNCE_MS", debounceMs });
      await sendRuntime({ type: "SET_POLL_INTERVAL_MS", pollIntervalMs });
      await sendRuntime({ type: "SET_BACKGROUND_OPACITY", opacity: backgroundOpacity });
      applyBackgroundOpacity(backgroundOpacity);
      return;
    }

    els.apiKeyStatus.textContent = "Verifying…";
    const res = await sendRuntime({
      type: "SET_API_KEY",
      apiKey,
      backgroundOpacity,
      hideFromScreenShare,
      debounceMs,
      pollIntervalMs,
      hotkeys,
      interviewMode: nextInterviewMode,
      codingLanguage: nextCodingLanguage,
      displayId,
      cursorModel: nextCursorModel,
    });

    if (res?.ok) {
      applyInterviewMode(nextInterviewMode);
      applyCodingLanguage(nextCodingLanguage);
      applyApiKeyStatus(res);
      applyCursorModel(nextCursorModel);
      void refreshModelOptions();
      applyBackgroundOpacity(res.backgroundOpacity ?? backgroundOpacity);
      if (els.apiKeyInput) els.apiKeyInput.value = "";
      showError(null);
    } else {
      applyApiKeyStatus(res);
      showError(res?.error || "Cursor SDK verification failed");
    }
  }

  async function clearSettings() {
    const res = await sendRuntime({
      type: "SET_API_KEY",
      apiKey: "",
    });
    if (res?.ok) {
      if (els.apiKeyInput) els.apiKeyInput.value = "";
      applyApiKeyStatus(res);
    }
  }

  function formatTime(ts) {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function tabDwellKey(iter, index) {
    return iterationScrollKey(iter, index);
  }

  function formatDwellDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function getTabDwellMs(iter, index, includeActiveSession = true) {
    const key = tabDwellKey(iter, index);
    let ms = tabDwellMs.get(key) || 0;
    if (includeActiveSession && key === activeDwellKey && activeDwellStartedAt != null) {
      ms += Date.now() - activeDwellStartedAt;
    }
    return ms;
  }

  function stopTabDwellTimer() {
    if (activeDwellKey != null && activeDwellStartedAt != null) {
      const elapsed = Date.now() - activeDwellStartedAt;
      tabDwellMs.set(activeDwellKey, (tabDwellMs.get(activeDwellKey) || 0) + elapsed);
    }
    activeDwellKey = null;
    activeDwellStartedAt = null;
    if (tabDwellInterval) {
      clearInterval(tabDwellInterval);
      tabDwellInterval = null;
    }
  }

  function clearTabDwellTimers() {
    stopTabDwellTimer();
    tabDwellMs.clear();
  }

  function ensureTabDwellInterval() {
    if (tabDwellInterval) return;
    tabDwellInterval = setInterval(updateActiveTabDwellDisplay, 1000);
  }

  function updateActiveTabDwellDisplay() {
    if (state.activeIndex < 0) return;
    const iter = state.iterations[state.activeIndex];
    if (!iter) return;
    const label = formatDwellDuration(getTabDwellMs(iter, state.activeIndex));
    const btn = els.tabs?.children[state.activeIndex];
    const timeEl = btn?.querySelector(".tab-time");
    if (timeEl) timeEl.textContent = label;
    const metaTime = els.response?.querySelector(".meta-dwell-time");
    if (metaTime) metaTime.textContent = label;
  }

  function syncTabDwellTimer() {
    const iter = state.iterations[state.activeIndex];
    if (!iter || state.activeIndex < 0) {
      stopTabDwellTimer();
      return;
    }
    const key = tabDwellKey(iter, state.activeIndex);
    if (key === activeDwellKey) return;
    if (activeDwellKey != null) stopTabDwellTimer();
    activeDwellKey = key;
    activeDwellStartedAt = Date.now();
    ensureTabDwellInterval();
    updateActiveTabDwellDisplay();
  }

  function postToParent(type, data = {}) {
    if (isElectron && window.electronAPI?.panelAction) {
      void window.electronAPI.panelAction({ type, ...data });
      return;
    }
    if (isEmbedded && msgChannel) {
      window.parent.postMessage({ ch: msgChannel, type, ...data }, "*");
    }
  }

  function withSourceTab(message) {
    return Number.isFinite(boundTabId) ? { ...message, sourceTabId: boundTabId } : message;
  }

  let requestCounter = 0;

  function sendRuntime(message) {
    const payload = withSourceTab(message);
    return new Promise((resolve) => {
      if (window.electronAPI?.runtimeMessage) {
        window.electronAPI.runtimeMessage(payload).then(resolve);
        return;
      }
      if (!isEmbedded && chrome?.runtime?.sendMessage) {
        chrome.runtime.sendMessage(payload, resolve);
        return;
      }
      if (!msgChannel) {
        resolve({ ok: false, error: "Panel channel unavailable" });
        return;
      }
      const requestId = ++requestCounter;
      const handler = (event) => {
        if (
          event.data?.ch === msgChannel &&
          event.data.type === "RUNTIME_RESPONSE" &&
          event.data.requestId === requestId
        ) {
          window.removeEventListener("message", handler);
          resolve(event.data.response);
        }
      };
      window.addEventListener("message", handler);
      window.parent.postMessage(
        { ch: msgChannel, type: "RUNTIME_MESSAGE", requestId, message: payload },
        "*"
      );
    });
  }

  function hasPendingIterations() {
    return state.iterations.some((i) => i.pending);
  }

  function setStatus(status, charCount) {
    els.statusDot.className = "status-dot";
    if (status === "thinking" || status === "sending" || status === "queued" || hasPendingIterations()) {
      els.statusDot.classList.add("spinning");
    } else if (status === "error") {
      els.statusDot.classList.add("error");
    }

    const labels = {
      ready: captureMode === "browser" ? "Ready — click Run to fetch page" : "Ready — click Run to capture",
      waiting: captureMode === "browser" ? "Ready — click Run to fetch page" : "Ready — click Run to capture",
      sending: "Syncing…",
      thinking: captureMode === "browser" ? "Fetching page…" : "Analyzing…",
      idle: "Up to date",
      error: "Error occurred",
      queued: "Request queued…",
    };

    els.statusText.textContent = labels[status] || status;

    if (charCount != null) {
      const label =
        captureMode === "browser"
          ? `${charCount.toLocaleString()} page chars`
          : charCount > 100000
            ? `${(charCount / 1024).toFixed(0)} KB screenshot`
            : `${charCount.toLocaleString()} bytes captured`;
      els.charCount.textContent = label;
    }
  }

  function showError(msg) {
    if (!msg) {
      els.errorBox.classList.add("hidden");
      return;
    }
    els.errorBox.textContent = msg;
    els.errorBox.classList.remove("hidden");
  }

  function getBatchNumber(iterations, iter) {
    const batches = [];
    iterations.forEach((i) => {
      const bid = i.batchId || i.id;
      if (!batches.includes(bid)) batches.push(bid);
    });
    const bid = iter.batchId || iter.id;
    return batches.indexOf(bid) + 1;
  }

  function tabLabel(iter) {
    const round = getBatchNumber(state.iterations, iter);
    const tag = iter.followUpPrompt ? "💬 " : "";
    if (HRCSystemDesign?.SECTIONS?.includes(iter.mode)) {
      return `${tag}${HRCSystemDesign.sectionLabel(iter.mode)} #${round}`;
    }
    if (iter.mode === "followup") return `${tag}Follow-up #${round}`;
    if (iter.mode === "fast" || iter.mode === "slow") return `${tag}Solution #${round}`;
    if (iter.mode === "tests") return `${tag}Tests #${round}`;
    return `${tag}Note #${round}`;
  }

  function tabSearchHitCount(tabIndex) {
    if (!searchState.open || !searchState.query) return 0;
    return searchState.matches.filter((m) => m.tabIndex === tabIndex).length;
  }

  function renderTabs() {
    els.tabs.innerHTML = "";
    state.iterations.forEach((iter, i) => {
      const btn = document.createElement("button");
      btn.className =
        "tab" +
        (i === state.activeIndex ? " active" : "") +
        (iter.pending ? " tab-pending" : "");
      btn.type = "button";
      const spinner = iter.pending ? '<span class="tab-spinner" aria-hidden="true"></span>' : "";
      const hits = tabSearchHitCount(i);
      const hitBadge = hits
        ? `<span class="tab-search-hits">${hits}</span>`
        : "";
      btn.innerHTML =
        `${tabLabel(iter)}${spinner}${hitBadge}<span class="tab-time" title="Time on tab">${formatDwellDuration(getTabDwellMs(iter, i))}</span>`;
      btn.addEventListener("click", () => {
        searchState.pendingTarget = null;
        selectIteration(i);
      });
      els.tabs.appendChild(btn);
    });
    scrollActiveTabIntoView();
  }

  let lastScrolledTabIndex = -1;
  function scrollActiveTabIntoView() {
    if (state.activeIndex === lastScrolledTabIndex) return;
    const activeBtn = els.tabs.querySelector(".tab.active");
    if (!activeBtn) return;
    lastScrolledTabIndex = state.activeIndex;
    activeBtn.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }

  function selectIteration(index, options = {}) {
    saveActiveScrollPosition();
    if (!options.fromSearchNav) {
      searchState.pendingTarget = null;
    }
    state.activeIndex = index;
    sendRuntime({ type: "SET_ACTIVE_INDEX", index });
    renderTabs();
    const iter = state.iterations[index];
    renderActiveResponse({
      restoreScroll: !options.fromSearchNav && isSystemDesignIteration(iter),
      fromSearchNav: Boolean(options.fromSearchNav),
    });
    syncTabDwellTimer();
  }

  function loadingHtml() {
    return (
      `<div class="response-loading">` +
      `<div class="spinner"></div>` +
      `<p>Waiting for response…</p>` +
      `</div>`
    );
  }

  function renderMetaBar(iter, streamingBadge) {
    const dwellLabel = formatDwellDuration(getTabDwellMs(iter, state.activeIndex));
    return `
      <div class="meta-bar">
        <span class="meta-dwell-time" title="Time on this tab">${dwellLabel}</span>
        <span>${iter.charCount?.toLocaleString() || "?"} chars</span>
        <span>${iterationModeLabel(iter)}</span>
        ${iter.hasScreenshot ? "<span>📷 screenshot</span>" : ""}
        ${streamingBadge}
      </div>
    `;
  }

  function bindCodeCopyButtons() {
    els.response.querySelectorAll(".md-copy-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const code = btn.closest(".md-code-block")?.querySelector("code")?.textContent;
        if (code == null) return;
        const ok = await copyText(code.trimEnd() + "\n");
        btn.textContent = ok ? "Copied!" : "Failed";
        setTimeout(() => {
          btn.textContent = "Copy";
        }, 1500);
      });
    });
  }

  function applyResponseScroll(scrollTop, options = {}) {
    if (options.fromSearchNav) return;
    const el = getScrollContainer();
    if (!el) return;
    const iter = options.iter;
    const codingTab = iter ? !isSystemDesignIteration(iter) : false;
    const followStream = Boolean(options.followStream) && !codingTab;
    const preserveScroll = Boolean(options.preserveScroll);
    const exact = Boolean(options.exact) || (preserveScroll && !options.streaming);
    if (followStream) {
      el.scrollTop = el.scrollHeight;
      return;
    }
    if (exact) {
      restoreScrollPosition(scrollTop);
      return;
    }
    if (preserveScroll) {
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
      el.scrollTop = !codingTab && nearBottom ? el.scrollHeight : scrollTop;
    } else {
      el.scrollTop = 0;
      resetCodeBlockNav();
    }
  }

  function renderStreamingBody(iter) {
    const container = getScrollContainer();
    const scrollTop = container?.scrollTop ?? 0;
    const followUpBlock = iter.followUpPrompt
      ? `<div class="followup-quote"><span class="followup-quote-label">Your follow-up</span>${escapeHtml(iter.followUpPrompt)}</div>`
      : "";
    const streamingBadge = `<span class="streaming-badge">Streaming…</span>`;
    const bodyHtml = renderMarkdownForIteration(iter, iter.response);

    els.response.innerHTML =
      renderMetaBar(iter, streamingBadge) +
      followUpBlock +
      `<div class="md-body is-streaming">${bodyHtml}</div>`;

    if (isSystemDesignIteration(iter)) {
      resetCodeBlockNav();
    } else {
      bindCodeCopyButtons();
    }

    applyResponseScroll(scrollTop, { followStream: isSystemDesignIteration(iter), iter });
    updateCodeNavButtons();
    bindScrollContainer();
    refreshSearchHighlight();
  }

  async function renderMermaidDiagrams() {
    if (!globalThis.HRCMermaid?.renderIn) return;
    await globalThis.HRCMermaid.renderIn(els.response);
  }

  function renderIterationBody(iter, options = {}) {
    const fromSearchNav = Boolean(options.fromSearchNav);
    const preserveScroll = Boolean(options.preserveScroll);
    const restoreScroll = Boolean(options.restoreScroll) && !fromSearchNav;
    let scrollTop = preserveScroll ? (getScrollContainer()?.scrollTop ?? 0) : 0;
    if (restoreScroll && !preserveScroll) {
      const saved = getSavedScrollPosition(iter, state.activeIndex);
      if (saved != null) scrollTop = saved;
    }

    if (iter.pending && iter.response) {
      globalThis.HRCMermaid?.cancelPending?.();
      renderStreamingBody(iter);
      return;
    }

    if (!iter.response) {
      els.response.innerHTML = loadingHtml();
      if (!preserveScroll) {
        const container = getScrollContainer();
        if (container) container.scrollTop = 0;
      }
      resetCodeBlockNav();
      return;
    }

    const html = renderMarkdownForIteration(iter, iter.response);
    const followUpBlock = iter.followUpPrompt
      ? `<div class="followup-quote"><span class="followup-quote-label">Your follow-up</span>${escapeHtml(iter.followUpPrompt)}</div>`
      : "";
    const streamingBadge = iter.pending && iter.streaming
      ? `<span class="streaming-badge">Streaming…</span>`
      : "";

    els.response.innerHTML =
      renderMetaBar(iter, streamingBadge) +
      followUpBlock +
      `<div class="md-body">${html}</div>`;

    if (isSystemDesignIteration(iter)) {
      resetCodeBlockNav();
      void renderMermaidDiagrams().then(() => {
        if ((restoreScroll || preserveScroll) && !fromSearchNav) {
          restoreScrollPosition(scrollTop);
        }
        refreshSearchHighlight();
      });
    } else {
      globalThis.HRCMermaid?.cancelPending?.();
      bindCodeCopyButtons();
    }
    applyResponseScroll(scrollTop, {
      preserveScroll,
      exact: restoreScroll && !preserveScroll,
      streaming: Boolean(iter.streaming),
      fromSearchNav,
      iter,
    });
    if (!iter.pending && preserveScroll) {
      activeCodeBlockIndex = -1;
      clearCodeBlockHighlight();
    }
    updateCodeNavButtons();
    bindScrollContainer();
    refreshSearchHighlight();
  }

  function renderActiveResponse(options = {}) {
    const iter = state.iterations[state.activeIndex];

    if (!iter) {
      els.welcome.classList.remove("hidden");
      els.response.classList.add("hidden");
      if (els.btnCopy) els.btnCopy.disabled = true;
      if (els.btnExport) els.btnExport.disabled = true;
      resetCodeBlockNav();
      return;
    }

    els.welcome.classList.add("hidden");
    els.response.classList.remove("hidden");

    if (iter.pending) {
      if (els.btnCopy) els.btnCopy.disabled = !iter.response;
      if (els.btnExport) els.btnExport.disabled = true;
      renderIterationBody(iter, { preserveScroll: Boolean(iter.streaming || options.preserveScroll) });
      return;
    }

    if (els.btnCopy) els.btnCopy.disabled = false;
    if (els.btnExport) els.btnExport.disabled = false;
    renderIterationBody(iter, options);
  }

  function applyState(newState, flight) {
    const prevIndex = state.activeIndex;
    const iterations = withoutInterviewPlanTabs(newState.iterations ?? state.iterations);
    state = { ...state, ...newState, iterations };
    if (prevIndex >= 0 && prevIndex < iterations.length) {
      state.activeIndex = prevIndex;
    }
    renderTabs();
    renderActiveResponse();
    syncTabDwellTimer();
    if (flight || hasPendingIterations()) {
      setStatus("thinking");
    } else if (!hasPendingIterations()) {
      setStatus("ready");
    }
  }

  function syncAfterIterationChange(charCount, options = {}) {
    const activeIndex = options.activeIndex ?? state.activeIndex;
    renderTabs();
    if (options.renderActive !== false && activeIndex === state.activeIndex) {
      renderActiveResponse({
        preserveScroll: Boolean(options.preserveScroll),
      });
    }
    updateFollowUpButton();
    if (hasPendingIterations()) {
      setStatus("thinking", charCount);
    } else {
      setStatus("ready", charCount);
    }
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function copyTextLocal(text) {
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

  let copyRequestCounter = 0;

  async function copyTextViaParent(text) {
    if (isPopup) {
      const res = await relayToSourceTab("COPY_TEXT", { text });
      return Boolean(res?.ok);
    }
    if (!isEmbedded || !msgChannel) return false;
    return new Promise((resolve) => {
      const requestId = ++copyRequestCounter;
      const timeout = setTimeout(() => {
        window.removeEventListener("message", handler);
        resolve(false);
      }, 2500);

      function handler(event) {
        if (
          event.data?.ch !== msgChannel ||
          event.data?.type !== "COPY_TEXT_RESULT" ||
          event.data?.requestId !== requestId
        ) {
          return;
        }
        clearTimeout(timeout);
        window.removeEventListener("message", handler);
        resolve(Boolean(event.data.ok));
      }

      window.addEventListener("message", handler);
      window.parent.postMessage({ ch: msgChannel, type: "COPY_TEXT", text, requestId }, "*");
    });
  }

  async function copyText(text) {
    if (await copyTextLocal(text)) return true;
    return copyTextViaParent(text);
  }

  function sendFollowUp() {
    const prompt = els.followupInput.value.trim();
    if (!prompt) return;
    showError(null);
    setStatus("thinking");
    if (isPopup) {
      relayToSourceTab("FOLLOW_UP", { prompt });
    } else if (window.electronAPI?.panelAction) {
      void window.electronAPI.panelAction({ type: "FOLLOW_UP", prompt });
    } else {
      postToParent("FOLLOW_UP", { prompt });
    }
    els.followupInput.value = "";
    updateFollowUpButton();
  }

  function updateFollowUpButton() {
    els.btnFollowup.disabled = !els.followupInput.value.trim();
  }

  els.followupInput.addEventListener("input", updateFollowUpButton);
  els.followupInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendFollowUp();
    }
  });
  els.btnFollowup.addEventListener("click", sendFollowUp);

  function setRunButtonsDisabled(disabled) {
    if (els.btnRun) els.btnRun.disabled = disabled;
    if (els.btnRunFocus) els.btnRunFocus.disabled = disabled;
  }

  async function runManualAnalysis() {
    showError(null);
    setStatus("thinking");
    try {
      let res;
      if (isPopup) {
        res = await relayToSourceTab("MANUAL_RUN");
      } else if (window.electronAPI?.panelAction) {
        res = await window.electronAPI.panelAction({ type: "MANUAL_RUN" });
      } else {
        res = await sendRuntime({ type: "MANUAL_RUN" });
      }
      if (!res?.ok) {
        showError(res?.error || "Run failed");
        if (!hasPendingIterations()) setStatus("error");
        return;
      }
      if (!hasPendingIterations()) setStatus("ready");
    } catch (err) {
      showError(formatRuntimeError(err?.message || String(err)));
      if (!hasPendingIterations()) setStatus("error");
    }
  }

  els.btnRun?.addEventListener("click", () => {
    void runManualAnalysis();
  });

  els.btnRunFocus?.addEventListener("click", () => {
    void runManualAnalysis();
  });

  els.btnDock?.addEventListener("click", () => {
    dockPanel();
  });

  els.btnPassthrough?.addEventListener("click", () => {
    togglePassThrough();
  });

  els.btnFocus?.addEventListener("click", () => {
    toggleFocusMode();
  });

  els.btnFocusHeader?.addEventListener("click", () => {
    toggleFocusMode();
  });

  els.btnSettings?.addEventListener("click", () => {
    const open = els.settingsPanel?.classList.contains("hidden");
    setSettingsOpen(Boolean(open));
  });

  els.modelSelect?.addEventListener("change", async () => {
    const model = selectedCursorModel();
    if (!model?.id) return;
    cursorModel = model;
    const match = modelOptions.find((opt) => HRCModelPicker.optionKey(opt) === els.modelSelect.value);
    if (els.modelHint) els.modelHint.textContent = match?.description || "";
    await sendRuntime({ type: "SET_CURSOR_MODEL", cursorModel: model });
  });

  async function testBridge() {
    els.apiKeyStatus.textContent = "Testing bridge…";
    const res = await sendRuntime({ type: "TEST_BRIDGE" });
    if (res?.ok) {
      els.apiKeyStatus.textContent = `Bridge OK · ${res.bridgeUrl}`;
      els.apiKeyStatus.classList.add("saved");
      showError(null);
    } else {
      els.apiKeyStatus.textContent = "Bridge unreachable";
      els.apiKeyStatus.classList.add("missing");
      showError(res?.error || "Bridge test failed");
    }
  }

  els.modeCoding?.addEventListener("change", () => {
    if (els.modeCoding.checked) {
      applyInterviewMode("coding");
      sendRuntime({ type: "SET_INTERVIEW_MODE", interviewMode: "coding" });
    }
  });

  els.modeSystemDesign?.addEventListener("change", () => {
    if (els.modeSystemDesign.checked) {
      applyInterviewMode("system_design");
      sendRuntime({ type: "SET_INTERVIEW_MODE", interviewMode: "system_design" });
    }
  });

  els.codingLanguageSelect?.addEventListener("change", () => {
    const lang = els.codingLanguageSelect.value || "auto";
    applyCodingLanguage(lang);
    void sendRuntime({ type: "SET_CODING_LANGUAGE", codingLanguage: lang });
  });

  els.displaySelect?.addEventListener("change", async () => {
    const displayId = selectedDisplayId();
    await sendRuntime({ type: "SET_DISPLAY_ID", displayId });
  });

  els.sourceScreenshot?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void switchCaptureMode("screenshot");
  });

  els.sourceBrowser?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void switchCaptureMode("browser");
  });

  els.btnSaveKey?.addEventListener("click", () => {
    saveSettings();
  });

  els.btnTestBridge?.addEventListener("click", () => {
    testBridge();
  });

  els.btnClearKey?.addEventListener("click", () => {
    clearSettings();
  });

  els.debounceSlider?.addEventListener("input", () => {
    applyDebounceSeconds(els.debounceSlider.value);
  });

  els.debounceSlider?.addEventListener("change", () => {
    const debounceMs = applyDebounceSeconds(els.debounceSlider.value) * 1000;
    sendRuntime({ type: "SET_DEBOUNCE_MS", debounceMs });
  });

  let opacityDebounce = null;
  els.bgOpacitySlider?.addEventListener("input", () => {
    applyBackgroundOpacity(els.bgOpacitySlider.value);
    clearTimeout(opacityDebounce);
    opacityDebounce = setTimeout(() => {
      sendRuntime({ type: "SET_BACKGROUND_OPACITY", opacity: Number(els.bgOpacitySlider.value) || 55 });
    }, 120);
  });

  els.hideFromShare?.addEventListener("change", () => {
    sendRuntime({
      type: "SET_HIDE_FROM_SCREEN_SHARE",
      enabled: Boolean(els.hideFromShare.checked),
    });
  });

  els.btnToggleKey?.addEventListener("click", () => {
    if (!els.apiKeyInput) return;
    const show = els.apiKeyInput.type === "password";
    els.apiKeyInput.type = show ? "text" : "password";
    els.btnToggleKey.textContent = show ? "🙈" : "👁";
  });

  els.apiKeyInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveSettings();
    }
  });

  els.btnPrevCode?.addEventListener("click", () => handleCodeNavigation(-1));
  els.btnNextCode?.addEventListener("click", () => handleCodeNavigation(1));

  els.btnSearch?.addEventListener("click", () => toggleSearch(true));
  els.btnSearchClose?.addEventListener("click", () => toggleSearch(false));
  els.btnSearchPrev?.addEventListener("click", (e) => {
    e.preventDefault();
    goToSearchMatch(-1);
  });
  els.btnSearchNext?.addEventListener("click", (e) => {
    e.preventDefault();
    goToSearchMatch(1);
  });
  els.searchInput?.addEventListener("input", scheduleSearchApply);
  els.searchInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      goToSearchMatch(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      toggleSearch(false);
    }
  });

  els.btnCopy?.addEventListener("click", async () => {
    const iter = state.iterations[state.activeIndex];
    if (!iter?.response || iter.pending) return;
    const ok = await copyText(iter.response);
    if (!els.btnCopy) return;
    els.btnCopy.textContent = ok ? "Copied!" : "Copy failed";
    setTimeout(() => {
      if (els.btnCopy) els.btnCopy.textContent = "Copy response";
    }, 1500);
  });

  els.btnExport?.addEventListener("click", () => {
    const iter = state.iterations[state.activeIndex];
    if (!iter || iter.pending) return;
    const round = getBatchNumber(state.iterations, iter);
    const md = `# Page Notes — Note #${round}\n\n` +
      `Time: ${new Date(iter.timestamp).toISOString()}\n` +
      `URL: ${iter.url}\n\n---\n\n${iter.response}`;
    const blob = new Blob([md], { type: "text/markdown" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `page-notes-${round}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  els.btnClear?.addEventListener("click", async () => {
    await sendRuntime({ type: "CLEAR_ITERATIONS" });
    scrollByIterationKey.clear();
    clearTabDwellTimers();
    toggleSearch(false);
    state.iterations = [];
    state.activeIndex = -1;
    renderTabs();
    renderActiveResponse();
    els.welcome.classList.remove("hidden");
    showError(null);
  });

  window.addEventListener("message", (event) => {
    if (!msgChannel || event.data?.ch !== msgChannel) return;
    handleBackgroundMessage(event.data);
  });

  if (isPopup && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg.targetTabId != null && msg.targetTabId !== boundTabId) return;
      handleBackgroundMessage(msg);
    });
  }

  if (window.electronAPI?.onRuntimeBroadcast) {
    window.electronAPI.onRuntimeBroadcast(handleBackgroundMessage);
    window.electronAPI.onSetOpacity?.((opacity) => {
      if (!isPopup) applyBackgroundOpacity(opacity);
    });
  }

  function handleBackgroundMessage(msg) {
    switch (msg.type) {
      case "STATUS":
        if (msg.status === "thinking" || msg.status === "sending") {
          setStatus(msg.status, msg.charCount);
        } else if (msg.status === "error") {
          if (!hasPendingIterations()) setStatus("error", msg.charCount);
        } else if (!hasPendingIterations()) {
          setStatus(msg.status === "idle" ? "idle" : "ready", msg.charCount);
        }
        break;

      case "ITERATION_STARTED":
      case "ITERATION_BATCH_STARTED":
        showError(null);
        saveActiveScrollPosition();
        syncIterationsPreserveTab(msg.iterations, {
          ...(msg.switchToBatch && Number.isFinite(msg.activeIndex)
            ? { forceIndex: msg.activeIndex }
            : { preferredIndex: msg.activeIndex ?? msg.fastIndex }),
        });
        renderTabs();
        renderActiveResponse({ preserveScroll: !msg.switchToBatch });
        updateFollowUpButton();
        if (hasPendingIterations()) {
          setStatus("thinking", state.iterations[state.activeIndex]?.charCount);
        }
        break;

      case "ITERATION_UPDATED":
        state.iterations = withoutInterviewPlanTabs(msg.iterations);
        syncAfterIterationChange(msg.iteration?.charCount, {
          activeIndex: msg.index,
          preserveScroll: true,
          renderActive: msg.index === state.activeIndex,
        });
        break;

      case "ITERATION_STREAMING":
        state.iterations = withoutInterviewPlanTabs(msg.iterations);
        renderTabs();
        if (msg.index === state.activeIndex) {
          renderActiveResponse({ preserveScroll: true });
        }
        if (hasPendingIterations()) {
          setStatus("thinking", state.iterations[state.activeIndex]?.charCount);
        }
        break;

      case "DEBOUNCE_COUNTDOWN":
        break;

      case "PERMISSIONS_STATUS":
        permissions = {
          hasScreenRecording: Boolean(msg.hasScreenRecording),
        };
        break;

      case "SYNC_SETTINGS_CHANGED":
        applyDebounceSeconds(Math.round((msg.debounceMs || 10000) / 1000));
        if (!isPopup && msg.backgroundOpacity != null) applyBackgroundOpacity(msg.backgroundOpacity);
        if (msg.hotkeys) applyHotkeys(msg.hotkeys);
        if (msg.interviewMode) applyInterviewMode(msg.interviewMode);
        if (msg.codingLanguage != null) applyCodingLanguage(msg.codingLanguage);
        if (msg.captureMode && shouldApplyRemoteCaptureMode(msg.captureMode)) {
          applyCaptureMode(msg.captureMode);
          pendingCaptureMode = msg.captureMode === "browser" ? "browser" : "screenshot";
        }
        if (msg.hideFromScreenShare != null) applyHideFromScreenShare(msg.hideFromScreenShare);
        if (msg.displayId != null) loadDisplays(msg.displayId);
        if (msg.cursorModel !== undefined) applyCursorModel(msg.cursorModel);
        break;

      case "CAPTURE_MODE_CHANGED": {
        const mode = msg.captureMode === "browser" ? "browser" : "screenshot";
        pendingCaptureMode = mode;
        applyCaptureMode(mode);
        if (!hasPendingIterations()) setStatus("ready");
        break;
      }

      case "HOTKEY_ACTION":
        if (msg.action === "codePrev") handleCodeNavigation(-1);
        if (msg.action === "codeNext") handleCodeNavigation(1);
        if (msg.action === "tabPrev") navigateIteration(-1);
        if (msg.action === "tabNext") navigateIteration(1);
        if (msg.action === "run") void runManualAnalysis();
        if (msg.action === "focus") toggleFocusMode();
        break;

      case "BACKGROUND_OPACITY_CHANGED":
        if (!isPopup) applyBackgroundOpacity(msg.opacity);
        break;

      case "ITERATION_READY":
        syncIterationsPreserveTab(msg.iterations);
        showError(null);
        syncAfterIterationChange(msg.iteration?.charCount, { preserveScroll: true });
        setRunButtonsDisabled(false);
        break;

      case "ERROR":
        showError(msg.message);
        if (!hasPendingIterations()) {
          setStatus("error");
        }
        break;

      case "NO_CHANGES":
        setStatus("idle");
        els.statusText.textContent = "No changes since last run";
        setTimeout(() => {
          if (!hasPendingIterations()) setStatus("ready");
        }, 2500);
        break;

      case "BROWSER_CONTENT_STORED":
        if (msg.charCount != null) {
          els.charCount.textContent = `${Number(msg.charCount).toLocaleString()} page chars`;
        }
        break;

      case "PAUSED_CHANGED":
        break;

      case "PASS_THROUGH_CHANGED":
        if (!isPopup) applyPassThrough(msg.passThrough);
        break;

      case "CLEARED":
        scrollByIterationKey.clear();
        clearTabDwellTimers();
        toggleSearch(false);
        state.iterations = [];
        state.activeIndex = -1;
        renderTabs();
        renderActiveResponse();
        els.welcome.classList.remove("hidden");
        setStatus("ready");
        break;

      case "STATE_UPDATED":
        syncIterationsPreserveTab(msg.iterations);
        syncAfterIterationChange(undefined, { preserveScroll: true });
        break;
    }
  }

  function handlePageScrollKey(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
    if (event.key !== "j" && event.key !== "k") return false;
    const inTextField = Boolean(
      event.target?.matches?.("input, textarea, select, [contenteditable='true']")
    );
    if (inTextField) return false;
    event.preventDefault();
    event.stopPropagation();
    const direction = event.key === "j" ? -1 : 1;
    if (isPopup) {
      relayToSourceTab("SCROLL_PAGE", { direction });
    } else if (isEmbedded) {
      postToParent("SCROLL_PAGE", { direction });
    }
    return true;
  }

  document.addEventListener("keydown", (e) => {
    if (e.target?.closest?.(".hotkey-input")) return;
    if (e.target?.id === "api-key-input") return;

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
      if (els.response && !els.response.classList.contains("hidden")) {
        e.preventDefault();
        toggleSearch(true);
        return;
      }
    }

    if (searchState.open && e.key === "Escape" && e.target !== els.searchInput) {
      e.preventDefault();
      toggleSearch(false);
      return;
    }

    const inTextField = Boolean(
      e.target?.matches?.("input, textarea, select, [contenteditable='true']")
    );

    if (handlePageScrollKey(e)) return;

    if (HRCHotkeys.eventMatches(e, hotkeys.toggle)) {
      e.preventDefault();
      if (isPopup) dockPanel();
      else postToParent("TOGGLE_OVERLAY");
      return;
    }
    if (HRCHotkeys.eventMatches(e, hotkeys.run)) {
      e.preventDefault();
      void runManualAnalysis();
      return;
    }
    if (!isPopup && HRCHotkeys.eventMatches(e, hotkeys.passthrough)) {
      e.preventDefault();
      togglePassThrough();
      return;
    }
    if (HRCHotkeys.eventMatches(e, hotkeys.focus)) {
      e.preventDefault();
      toggleFocusMode();
      return;
    }
    if (HRCHotkeys.eventMatches(e, hotkeys.codePrev)) {
      if (inTextField) return;
      e.preventDefault();
      handleCodeNavigation(-1);
      return;
    }
    if (HRCHotkeys.eventMatches(e, hotkeys.codeNext)) {
      if (inTextField) return;
      e.preventDefault();
      handleCodeNavigation(1);
      return;
    }
    if (HRCHotkeys.eventMatches(e, hotkeys.tabPrev)) {
      if (inTextField) return;
      e.preventDefault();
      navigateIteration(-1);
      return;
    }
    if (HRCHotkeys.eventMatches(e, hotkeys.tabNext)) {
      if (inTextField) return;
      e.preventDefault();
      navigateIteration(1);
    }
  }, true);

  function formatRuntimeError(error) {
    const text = error == null ? "" : String(error);
    if (!text) {
      return "Could not connect to the Page Notes runtime. Rebuild the app in Xcode (⌘B) and ensure Node.js 22+ is installed.";
    }
    if (/could not connect to the server/i.test(text)) {
      return "Page Notes runtime is not running. Quit and reopen the app. If it persists, install Node.js (`brew install node`) and rebuild in Xcode.";
    }
    return text;
  }

  async function loadInitialState(attempt = 0) {
    try {
      const res = await sendRuntime({ type: "GET_STATE" });
      if (res?.ok) {
        applyState(res.state, res.inFlight);
        if (res.apiKey) {
          applyApiKeyStatus(res.apiKey);
          if (!res.apiKey.configured) {
            setSettingsOpen(true);
          }
        }
        applyDebounceSeconds(Math.round((res.settings?.debounceMs ?? 10000) / 1000));
        if (!isPopup) {
          applyBackgroundOpacity(res.settings?.backgroundOpacity ?? 55);
        }
        applyHotkeys(res.settings?.hotkeys);
        applyInterviewMode(res.settings?.interviewMode || "coding");
        applyCodingLanguage(res.settings?.codingLanguage || "auto");
        const savedMode = res.settings?.captureMode === "browser" ? "browser" : "screenshot";
        if (pendingCaptureMode == null) {
          applyCaptureMode(savedMode);
        }
        applyHideFromScreenShare(
          res.settings?.hideFromScreenShare ?? globalThis.HRC_CONFIG?.HIDE_FROM_SCREEN_SHARE ?? true
        );
        applyCursorModel(res.settings?.cursorModel ?? null);
        if (res.apiKey?.configured) void refreshModelOptions();
        await loadDisplays(res.settings?.displayId);
        if (res.inFlight || hasPendingIterations()) setStatus("thinking");
        else setStatus("ready");
        updateFollowUpButton();
        return;
      }
      if (attempt < 20) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return loadInitialState(attempt + 1);
      }
      setStatus("error");
      showError(formatRuntimeError(res?.error));
    } catch (err) {
      if (attempt < 20) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return loadInitialState(attempt + 1);
      }
      setStatus("error");
      showError(formatRuntimeError(err?.message || String(err)));
    }
  }

  loadInitialState();
})();
