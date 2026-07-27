const HRC_CONFIG = {
  RUNTIME_URL: "http://127.0.0.1:3848",
  MIN_CONTENT_CHARS: 40,
  HEALTH_POLL_MS: 1000,
  HOTKEYS: {
    sendPage: "Meta+Shift+O",
  },
};

if (typeof globalThis !== "undefined") {
  globalThis.HRC_CONFIG = HRC_CONFIG;
}
