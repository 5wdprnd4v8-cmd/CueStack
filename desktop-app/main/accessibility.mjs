import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AX_BINARY = path.join(__dirname, "ax-dump");
const AX_SCRIPT = path.join(__dirname, "ax-dump.swift");

function axCommand() {
  if (existsSync(AX_BINARY)) {
    return { cmd: AX_BINARY, args: [] };
  }
  return { cmd: "swift", args: [AX_SCRIPT] };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withHiddenWindows(windows, fn) {
  const toHide = (windows || []).filter((win) => win && !win.isDestroyed() && win.isVisible());
  for (const win of toHide) win.hide();
  if (toHide.length) await delay(150);
  try {
    return await fn();
  } finally {
    for (const win of toHide) {
      if (!win.isDestroyed()) win.showInactive();
    }
  }
}

export async function captureAccessibilityTree({
  hideWindows = [],
  excludePids = [],
  excludeBundles = [],
  excludeNames = [],
} = {}) {
  return withHiddenWindows(hideWindows, () =>
    runSwiftDump({ excludePids, excludeBundles, excludeNames })
  ).then((text) => {
    const parsed = parseDump(text);
    return {
      text: parsed.text,
      appName: parsed.appName,
      bundleId: parsed.bundleId,
      pid: parsed.pid,
      charCount: parsed.text.length,
    };
  });
}

function runSwiftDump({ excludePids, excludeBundles, excludeNames, extraArgs = [] }) {
  const env = { ...process.env };
  const pids = [...new Set(excludePids.map((pid) => String(pid)).filter(Boolean))];
  if (pids.length) env.EXCLUDE_PIDS = pids.join(",");
  const bundles = [...new Set(excludeBundles.filter(Boolean))];
  if (bundles.length) env.EXCLUDE_BUNDLES = bundles.join(",");
  const names = [...new Set(excludeNames.filter(Boolean))];
  if (names.length) env.EXCLUDE_NAMES = names.join(",");

  return new Promise((resolve, reject) => {
    const { cmd, args } = axCommand();
    const proc = spawn(cmd, [...args, ...extraArgs], {
      stdio: ["ignore", "pipe", "pipe"],
      env,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      finish(reject, new Error("Accessibility capture timed out after 12s"));
    }, 12000);

    proc.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    proc.on("error", (err) => finish(reject, err));
    proc.on("close", (code) => {
      if (code === 0) {
        finish(resolve, stdout);
        return;
      }
      const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
      finish(reject, new Error(detail));
    });
  });
}

function parseDump(text) {
  const trimmed = (text || "").trim();
  if (!trimmed) {
    return { text: "", appName: "Unknown", bundleId: "", pid: 0 };
  }

  const lines = trimmed.split("\n");
  let appName = "Unknown";
  let bundleId = "";
  let pid = 0;
  let bodyStart = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith("Application:")) appName = line.slice("Application:".length).trim();
    else if (line.startsWith("Bundle:")) bundleId = line.slice("Bundle:".length).trim();
    else if (line.startsWith("PID:")) pid = Number(line.slice("PID:".length).trim()) || 0;
    else if (line === "---") {
      bodyStart = i + 1;
      break;
    }
  }

  const body = lines.slice(bodyStart).join("\n").trim();
  return { text: body || trimmed, appName, bundleId, pid };
}

export function hashAccessibility(payload) {
  return createHash("sha256").update(payload?.text || "").digest("hex");
}
