const STORAGE_KEY = "hrc_send_page_hotkey";

const input = document.getElementById("hotkey-send-page");
const statusEl = document.getElementById("status");
let recording = false;

function showStatus(text) {
  statusEl.textContent = text || "";
  if (text) setTimeout(() => { statusEl.textContent = ""; }, 1800);
}

async function loadHotkey() {
  const stored = await chrome.storage.local.get([STORAGE_KEY]);
  const hotkeys = HRCHotkeys.mergeHotkeys({ sendPage: stored[STORAGE_KEY] }, globalThis.HRC_CONFIG);
  input.value = hotkeys.sendPage || "";
}

async function saveHotkey(combo) {
  await chrome.storage.local.set({ [STORAGE_KEY]: combo || "" });
  input.value = combo || "";
  showStatus("Saved");
  chrome.runtime.sendMessage({ type: "HOTKEYS_CHANGED" }).catch(() => {});
}

input.addEventListener("click", () => {
  recording = true;
  input.classList.add("recording");
  input.value = "Press a key combo…";
});

input.addEventListener("keydown", (e) => {
  if (!recording) return;
  e.preventDefault();
  e.stopPropagation();

  if (e.key === "Escape") {
    recording = false;
    input.classList.remove("recording");
    void loadHotkey();
    return;
  }

  if (e.key === "Backspace") {
    recording = false;
    input.classList.remove("recording");
    void saveHotkey("");
    return;
  }

  const combo = HRCHotkeys.formatEvent(e);
  if (!combo) return;

  recording = false;
  input.classList.remove("recording");
  void saveHotkey(combo);
});

void loadHotkey();
