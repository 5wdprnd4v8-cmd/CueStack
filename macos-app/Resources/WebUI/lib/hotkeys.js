/**
 * Hotkey string helpers — shared by content script and panel.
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
    "[": "[",
    "{": "[",
    "]": "]",
    "}": "]",
    "<": "<",
    ">": ">",
    ",": "Comma",
    ".": "Period",
    comma: "Comma",
    period: "Period",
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

  function defaults(config) {
    return { ...(config?.HOTKEYS || {}) };
  }

  function mergeHotkeys(stored, config) {
    const base = defaults(config);
    const pick = (value, fallback) => normalizeCombo(value) || normalizeCombo(fallback);
    return {
      toggle: pick(stored?.toggle, base.toggle || "Meta+Backslash"),
      run: pick(stored?.run ?? stored?.refresh, base.run || base.refresh || "Meta+Shift+O"),
      focus: pick(stored?.focus, base.focus || "Meta+Shift+F"),
      passthrough: pick(stored?.passthrough, base.passthrough || "Meta+Shift+Backslash"),
      moveLeft: pick(stored?.moveLeft, base.moveLeft || "Meta+Shift+A"),
      moveRight: pick(stored?.moveRight, base.moveRight || "Meta+Shift+D"),
      moveUp: pick(stored?.moveUp, base.moveUp || "Meta+Shift+W"),
      moveDown: pick(stored?.moveDown, base.moveDown || "Meta+Shift+S"),
      shrinkWidth: pick(stored?.shrinkWidth, base.shrinkWidth || "Meta+ArrowLeft"),
      growWidth: pick(stored?.growWidth, base.growWidth || "Meta+ArrowRight"),
      shrinkHeight: pick(stored?.shrinkHeight, base.shrinkHeight || "Meta+ArrowUp"),
      growHeight: pick(stored?.growHeight, base.growHeight || "Meta+ArrowDown"),
      snapLeft: pick(stored?.snapLeft, base.snapLeft || "Meta+Shift+ArrowLeft"),
      snapRight: pick(stored?.snapRight, base.snapRight || "Meta+Shift+ArrowRight"),
      snapUp: pick(stored?.snapUp, base.snapUp || "Meta+Shift+ArrowUp"),
      snapDown: pick(stored?.snapDown, base.snapDown || "Meta+Shift+ArrowDown"),
      codePrev: pick(stored?.codePrev, base.codePrev || "Meta+Alt+ArrowLeft"),
      codeNext: pick(stored?.codeNext, base.codeNext || "Meta+Alt+ArrowRight"),
      tabPrev: pick(stored?.tabPrev, base.tabPrev || "Meta+Shift+<"),
      tabNext: pick(stored?.tabNext, base.tabNext || "Meta+Shift+>"),
    };
  }

  const HOTKEY_REFERENCE = [
    { key: "tabPrev", label: "Previous tab", description: "Switch to the previous response tab." },
    { key: "tabNext", label: "Next tab", description: "Switch to the next response tab." },
    {
      key: "codePrev",
      label: "Previous code block",
      description: "Jump to the previous code block in the active tab.",
      codingOnly: true,
    },
    {
      key: "codeNext",
      label: "Next code block",
      description: "Jump to the next code block in the active tab.",
      codingOnly: true,
    },
    { key: "moveLeft", label: "Move left", description: "Nudge the overlay 100px to the left." },
    { key: "moveRight", label: "Move right", description: "Nudge the overlay 100px to the right." },
    { key: "moveUp", label: "Move up", description: "Nudge the overlay 100px upward." },
    { key: "moveDown", label: "Move down", description: "Nudge the overlay 100px downward." },
    { key: "shrinkWidth", label: "Narrow", description: "Shrink panel width from the right edge." },
    { key: "growWidth", label: "Widen", description: "Grow panel width from the right edge." },
    { key: "shrinkHeight", label: "Shorten", description: "Shrink panel height from the bottom edge." },
    { key: "growHeight", label: "Taller", description: "Grow panel height from the bottom edge." },
    { key: "snapLeft", label: "Snap left", description: "Align to the left edge (full height). Combine with up/down for a quadrant." },
    { key: "snapRight", label: "Snap right", description: "Align to the right edge (full height). Combine with up/down for a quadrant." },
    { key: "snapUp", label: "Snap top", description: "Align to the top edge (full width). Combine with left/right for a quadrant." },
    { key: "snapDown", label: "Snap bottom", description: "Align to the bottom edge (full width). Combine with left/right for a quadrant." },
  ];

  function formatHotkeyLabel(combo) {
    const normalized = normalizeCombo(combo);
    if (!normalized) return "—";
    return normalized
      .replace(/Meta\+/g, "⌘")
      .replace(/Shift\+/g, "⇧")
      .replace(/Alt\+/g, "⌥")
      .replace(/Ctrl\+/g, "⌃")
      .replace(/ArrowLeft/g, "←")
      .replace(/ArrowRight/g, "→")
      .replace(/ArrowUp/g, "↑")
      .replace(/ArrowDown/g, "↓")
      .replace(/Backslash/g, "\\");
  }

  function renderHotkeyReference(container, hotkeyMap, options = {}) {
    if (!container || !hotkeyMap) return;
    const codingMode = options.codingMode !== false;
    container.innerHTML = HOTKEY_REFERENCE.filter(
      (entry) => !entry.codingOnly || codingMode
    )
      .map(({ key, label, description }) => {
        const combo = formatHotkeyLabel(hotkeyMap[key]);
        return `<div class="hotkey-reference-row"><span class="hotkey-reference-combo">${combo}</span><span class="hotkey-reference-desc"><strong>${label}</strong> — ${description}</span></div>`;
      })
      .join("");
  }

  return {
    formatEvent,
    normalizeCombo,
    eventMatches,
    mergeHotkeys,
    defaults,
    formatHotkeyLabel,
    renderHotkeyReference,
  };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCHotkeys = HRCHotkeys;
}
