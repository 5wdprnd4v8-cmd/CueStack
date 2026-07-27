const HRC_CONFIG = {
  BRIDGE_URL: "http://127.0.0.1:3847",
  /** Coding interview — Composer 2.5 fast mode */
  CURSOR_MODEL_FAST: {
    id: "composer-2.5",
    params: [{ id: "fast", value: "true" }],
  },
  /** System design mode */
  CURSOR_MODEL_SYSTEM_DESIGN: {
    id: "composer-2.5",
    params: [{ id: "fast", value: "true" }],
  },
  DEBOUNCE_MS: 10000,
  POLL_INTERVAL_MS: 10000,
  MIN_CONTENT_CHARS: 40,
  BACKGROUND_OPACITY: 55,
  HIDE_FROM_SCREEN_SHARE: true,
  OVERLAY_MARGIN: 24,
  HOTKEYS: {
    toggle: "Meta+Backslash",
    pause: "Meta+Shift+P",
    refresh: "Meta+Shift+O",
    passthrough: "Meta+Shift+Backslash",
    moveLeft: "Meta+Shift+A",
    moveRight: "Meta+Shift+D",
    moveUp: "Meta+Shift+W",
    moveDown: "Meta+Shift+S",
    shrinkWidth: "Meta+ArrowLeft",
    growWidth: "Meta+ArrowRight",
    shrinkHeight: "Meta+ArrowUp",
    growHeight: "Meta+ArrowDown",
    snapLeft: "Meta+Shift+ArrowLeft",
    snapRight: "Meta+Shift+ArrowRight",
    snapUp: "Meta+Shift+ArrowUp",
    snapDown: "Meta+Shift+ArrowDown",
    codePrev: "Meta+Alt+ArrowLeft",
    codeNext: "Meta+Alt+ArrowRight",
    tabPrev: "Meta+Shift+<",
    tabNext: "Meta+Shift+>",
  },
};

if (typeof globalThis !== "undefined") {
  globalThis.HRC_CONFIG = HRC_CONFIG;
}
