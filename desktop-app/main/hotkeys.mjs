/**
 * Convert panel hotkey strings (Meta+Backslash) to Electron globalShortcut accelerators.
 */

const KEY_MAP = {
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  Space: "Space",
  Backslash: "\\",
  "<": ",",
  ">": ".",
  Comma: ",",
  Period: ".",
};

export function toElectronAccelerator(combo) {
  if (!combo || typeof combo !== "string") return "";

  const modifiers = [];
  let key = "";

  for (const raw of combo.split("+")) {
    const part = raw.trim();
    if (!part) continue;
    const lower = part.toLowerCase();

    if (["meta", "command", "cmd"].includes(lower)) {
      if (!modifiers.includes("Command")) modifiers.push("Command");
      continue;
    }
    if (["control", "ctrl"].includes(lower)) {
      if (!modifiers.includes("Control")) modifiers.push("Control");
      continue;
    }
    if (["alt", "option"].includes(lower)) {
      if (!modifiers.includes("Alt")) modifiers.push("Alt");
      continue;
    }
    if (lower === "shift") {
      if (!modifiers.includes("Shift")) modifiers.push("Shift");
      continue;
    }

    if (KEY_MAP[part]) {
      key = KEY_MAP[part];
    } else if (part === "\\") {
      key = "\\";
    } else {
      key = part.length === 1 ? part.toUpperCase() : part;
    }
  }

  if (!key) return "";

  const order = ["Control", "Alt", "Shift", "Command"];
  modifiers.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...modifiers, key].join("+");
}

export function registerElectronHotkeys(globalShortcut, hotkeys, handler) {
  const results = {};
  const entries = [
    ["toggle", hotkeys.toggle],
    ["pause", hotkeys.pause],
    ["refresh", hotkeys.refresh],
    ["passthrough", hotkeys.passthrough],
    ["moveLeft", hotkeys.moveLeft],
    ["moveRight", hotkeys.moveRight],
    ["moveUp", hotkeys.moveUp],
    ["moveDown", hotkeys.moveDown],
    ["shrinkWidth", hotkeys.shrinkWidth],
    ["growWidth", hotkeys.growWidth],
    ["shrinkHeight", hotkeys.shrinkHeight],
    ["growHeight", hotkeys.growHeight],
    ["snapLeft", hotkeys.snapLeft],
    ["snapRight", hotkeys.snapRight],
    ["snapUp", hotkeys.snapUp],
    ["snapDown", hotkeys.snapDown],
    ["tabPrev", hotkeys.tabPrev],
    ["tabNext", hotkeys.tabNext],
  ];

  for (const [action, combo] of entries) {
    const accelerator = toElectronAccelerator(combo);
    if (!accelerator) {
      results[action] = { ok: false, combo, error: "Invalid hotkey" };
      continue;
    }

    try {
      const ok = globalShortcut.register(accelerator, () => handler(action));
      results[action] = { ok, combo, accelerator };
      if (!ok) {
        console.warn(
          `Hotkey unavailable (already used by another app): ${combo} -> ${accelerator}`
        );
      } else {
        console.log(`Registered hotkey: ${combo} -> ${accelerator}`);
      }
    } catch (err) {
      results[action] = { ok: false, combo, accelerator, error: err.message };
      console.warn(`Hotkey registration failed for ${combo}:`, err.message);
    }
  }

  return results;
}
