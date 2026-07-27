import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { screen } from "electron";
import screenshot from "screenshot-desktop";

export function listDisplays() {
  return screen.getAllDisplays().map((display, index) => ({
    id: display.id,
    index,
    label: display.label || `Display ${index + 1}`,
    primary: display.id === screen.getPrimaryDisplay().id,
    bounds: display.bounds,
    size: display.size,
    scaleFactor: display.scaleFactor,
  }));
}

export function resolveDisplay(displayId) {
  const displays = screen.getAllDisplays();
  if (displayId != null) {
    const match = displays.find((d) => d.id === displayId);
    if (match) return match;
  }
  return screen.getPrimaryDisplay();
}

function displayIndexForId(displayId) {
  const displays = screen.getAllDisplays();
  const index = displays.findIndex((d) => d.id === displayId);
  return index >= 0 ? index : 0;
}

export async function captureDisplay(displayId, { hideWindow } = {}) {
  const display = resolveDisplay(displayId);
  const displayIndex = displayIndexForId(display.id);
  let hidden = false;

  if (hideWindow && !hideWindow.isDestroyed() && hideWindow.isVisible()) {
    hideWindow.hide();
    hidden = true;
    await delay(150);
  }

  const tempFile = path.join(
    os.tmpdir(),
    `screen-copilot-${Date.now()}-${Math.random().toString(36).slice(2)}.png`
  );

  try {
    await screenshot({
      screen: displayIndex,
      filename: tempFile,
      format: "png",
    });

    const png = await fs.readFile(tempFile);
    const data = png.toString("base64");

    return {
      data,
      mimeType: "image/png",
      width: display.size.width,
      height: display.size.height,
      displayId: display.id,
      displayLabel: display.label || `Display ${displayIndex + 1}`,
      byteLength: png.length,
    };
  } catch (err) {
    const message = err?.message || String(err);
    if (message.includes("permission") || message.includes("Permission")) {
      throw new Error(
        "Screen Recording permission is required. Open System Settings → Privacy & Security → Screen Recording and enable Page Notes."
      );
    }
    throw new Error(`Screenshot capture failed: ${message}`);
  } finally {
    await fs.unlink(tempFile).catch(() => {});
    if (hidden && hideWindow && !hideWindow.isDestroyed()) {
      hideWindow.showInactive();
    }
  }
}

export function hashScreenshot(screenshot) {
  if (!screenshot?.data) return "";
  const sample = screenshot.data.slice(0, 4000) + screenshot.data.slice(-4000);
  return createHash("sha256").update(sample).digest("hex").slice(0, 16);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
