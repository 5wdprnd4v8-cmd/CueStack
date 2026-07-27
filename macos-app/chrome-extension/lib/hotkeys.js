/**
 * Hotkey string helpers — shared by content script and options page.
 */
const HRCHotkeys = (() => {
  const MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Meta"];
  const MODIFIER_SET = new Set(MODIFIER_ORDER);
  const MODIFIER_KEYS = new Set(["Control", "Alt", "Shift", "Meta"]);

  const KEY_ALIASES = {
    left: "ArrowLeft",
    right: "ArrowRight",
    up: "ArrowUp",
    down: "ArrowDown",
    arrowleft: "ArrowLeft",
    arrowright: "ArrowRight",
    arrowup: "ArrowUp",
    arrowdown: "ArrowDown",
    backslash: "Backslash",
    "\\": "Backslash",
  };

  function canonicalKey(part) {
    const p = String(part || "").trim();
    if (!p) return "";
    const lower = p.toLowerCase();
    if (lower === "control" || lower === "ctrl") return "Ctrl";
    if (lower === "command" || lower === "cmd" || lower === "meta") return "Meta";
    if (lower === "alt" || lower === "option") return "Alt";
    if (lower === "shift") return "Shift";
    if (lower === "space") return "Space";
    if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
    if (KEY_ALIASES[p]) return KEY_ALIASES[p];
    return p.length === 1 ? p.toUpperCase() : p;
  }

  function formatEvent(event) {
    if (!event?.key) return "";
    if (MODIFIER_KEYS.has(event.key)) return "";

    const parts = [];
    if (event.ctrlKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");

    const key = canonicalKey(event.key === " " ? "space" : event.key);
    if (!key) return "";
    parts.push(key);
    return normalizeCombo(parts.join("+"));
  }

  function normalizeCombo(combo) {
    if (!combo || typeof combo !== "string") return "";

    const modifiers = [];
    let mainKey = "";
    for (const raw of combo.split("+")) {
      const part = canonicalKey(raw);
      if (!part) continue;
      if (MODIFIER_SET.has(part)) modifiers.push(part);
      else mainKey = part;
    }
    if (!mainKey) return "";

    modifiers.sort((a, b) => MODIFIER_ORDER.indexOf(a) - MODIFIER_ORDER.indexOf(b));
    return [...modifiers, mainKey].join("+");
  }

  function eventMatches(event, combo) {
    const target = normalizeCombo(combo);
    if (!target) return false;
    return normalizeCombo(formatEvent(event)) === target;
  }

  function mergeHotkeys(stored, config) {
    const base = config?.HOTKEYS || {};
    const pick = (value, fallback) => normalizeCombo(value) || normalizeCombo(fallback);
    return {
      sendPage: pick(stored?.sendPage, base.sendPage || "Meta+Shift+O"),
    };
  }

  return { formatEvent, normalizeCombo, eventMatches, mergeHotkeys };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCHotkeys = HRCHotkeys;
}
