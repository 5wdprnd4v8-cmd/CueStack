import Store from "electron-store";

const store = new Store({
  name: "interview-copilot-desktop",
  projectName: "interview-copilot-desktop",
  defaults: {
    iterations: [],
    paused: true,
    activeIndex: -1,
    settings: {},
  },
});

export function getState() {
  const data = store.store;
  return {
    iterations: data.iterations || [],
    paused: Boolean(data.paused),
    activeIndex: data.activeIndex ?? -1,
    settings: data.settings || {},
  };
}

export function saveIterations(iterations, activeIndex) {
  store.set("iterations", iterations);
  store.set("activeIndex", activeIndex);
}

export function saveSettings(settings) {
  store.set("settings", settings);
}

export function setPaused(paused) {
  store.set("paused", paused);
}

export function clearIterations() {
  store.set("iterations", []);
  store.set("activeIndex", -1);
}

export function setActiveIndex(index) {
  store.set("activeIndex", index);
}
