/**
 * Page Notes macOS companion — scrapes page content when the app requests a scan or hotkey is pressed.
 */

(function () {
  "use strict";

  const MIN_CHARS = globalThis.HRC_CONFIG?.MIN_CONTENT_CHARS ?? 40;
  const STORAGE_KEY = "hrc_send_page_hotkey";

  let hotkeys = HRCHotkeys.mergeHotkeys(null, globalThis.HRC_CONFIG);

  function extractVisibleText() {
    if (!document.body) return "";
    const clone = document.body.cloneNode(true);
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
    } catch {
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
            const val = window.ace.edit(el)?.getValue()?.trim();
            if (val) sources.push(`--- ACE editor ${i + 1} ---\n${val}`);
          } catch {
            /* ignore */
          }
        });
      }
    } catch {
      /* ignore */
    }

    document.querySelectorAll("textarea").forEach((ta, i) => {
      const val = ta.value?.trim();
      if (val && val.length > 8) sources.push(`--- Textarea ${i + 1} ---\n${val}`);
    });

    document.querySelectorAll("[contenteditable='true']").forEach((el, i) => {
      const val = (el.innerText || el.textContent || "").trim();
      if (val.length > 20) sources.push(`--- Editable area ${i + 1} ---\n${val}`);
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
    } catch {
      /* ignore */
    }

    document.querySelectorAll(".CodeMirror").forEach((el, i) => {
      const mode = el.CodeMirror?.getOption?.("mode");
      if (mode) langs.push(`CodeMirror editor ${i + 1}: ${mode}`);
    });

    return langs.join("\n");
  }

  function extractCleanHtml() {
    const root = document.documentElement.cloneNode(true);
    root.querySelectorAll(
      "script, style, noscript, svg, img, video, audio, iframe, link[rel='stylesheet']"
    ).forEach((el) => el.remove());

    return root.innerHTML
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractPageContent() {
    const title = document.title || "(untitled)";
    const url = location.href;
    const visibleText = extractVisibleText();
    const editorLanguages = extractEditorLanguages();
    const editors = extractEditorSources();
    const html = extractCleanHtml();

    const parts = [`[Title] ${title}`, `[URL] ${url}`];
    if (visibleText) parts.push(`[Visible Text]\n${visibleText}`);
    if (editorLanguages) parts.push(`[Editor Language]\n${editorLanguages}`);
    if (editors) parts.push(`[Editor Source Code]\n${editors}`);
    if (html) parts.push(`[Page HTML]\n${html}`);

    return {
      title,
      url,
      content: parts.join("\n\n---\n\n"),
    };
  }

  function hashText(text) {
    let h = 0;
    for (let i = 0; i < text.length; i++) {
      h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
    }
    return String(h);
  }

  function isTypingTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
  }

  async function loadHotkeys() {
    const stored = await chrome.storage.local.get([STORAGE_KEY, "hrc_synced_send_page_hotkey"]);
    const sendPage = stored.hrc_synced_send_page_hotkey || stored[STORAGE_KEY];
    hotkeys = HRCHotkeys.mergeHotkeys({ sendPage }, globalThis.HRC_CONFIG);
  }

  function sendNow({ force = false, triggerAnalysis = false } = {}) {
    const payload = extractPageContent();
    if (!payload.content || payload.content.length < MIN_CHARS) return;

    chrome.runtime.sendMessage({
      type: "PAGE_CONTENT",
      ...payload,
      contentHash: hashText(payload.content),
      charCount: payload.content.length,
      force,
      triggerAnalysis,
    });
  }

  function onDocumentHotkey(e) {
    if (isTypingTarget(e.target)) return;
    if (!HRCHotkeys.eventMatches(e, hotkeys.sendPage)) return;

    e.preventDefault();
    e.stopPropagation();
    sendNow({ force: true, triggerAnalysis: true });
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === "SCAN_NOW") {
      sendNow({ force: Boolean(message.force), triggerAnalysis: true });
      return;
    }
    if (message?.type === "HOTKEYS_UPDATED") {
      void loadHotkeys();
    }
  });

  document.addEventListener("keydown", onDocumentHotkey, true);
  void loadHotkeys();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[STORAGE_KEY] || changes.hrc_synced_send_page_hotkey) {
      void loadHotkeys();
    }
  });
})();
