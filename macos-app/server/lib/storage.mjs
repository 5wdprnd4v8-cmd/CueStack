import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const configDir =
  process.env.HRC_DATA_DIR ||
  path.join(os.homedir(), "Library", "Application Support", "screen-copilot-native");
const configPath = path.join(configDir, "config.json");

const defaults = {
  iterations: [],
  paused: true,
  activeIndex: -1,
  settings: {},
};

function ensureDir() {
  fs.mkdirSync(configDir, { recursive: true });
}

function readStore() {
  ensureDir();
  try {
    const raw = fs.readFileSync(configPath, "utf8");
    return { ...defaults, ...JSON.parse(raw) };
  } catch {
    return { ...defaults };
  }
}

function writeStore(data) {
  ensureDir();
  const tmpPath = `${configPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, configPath);
}

function update(mutator) {
  const data = readStore();
  mutator(data);
  writeStore(data);
}

export function getState() {
  const data = readStore();
  return {
    iterations: data.iterations || [],
    paused: Boolean(data.paused),
    activeIndex: data.activeIndex ?? -1,
    settings: data.settings || {},
  };
}

export function saveIterations(iterations, activeIndex) {
  update((data) => {
    data.iterations = iterations;
    data.activeIndex = activeIndex;
  });
}

export function saveSettings(settings) {
  update((data) => {
    data.settings = settings;
  });
}

export function setPaused(paused) {
  update((data) => {
    data.paused = paused;
  });
}

export function clearIterations() {
  update((data) => {
    data.iterations = [];
    data.activeIndex = -1;
  });
}

export function setActiveIndex(index) {
  update((data) => {
    data.activeIndex = index;
  });
}
