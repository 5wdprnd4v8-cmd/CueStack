/**
 * Local HTTP bridge so the Chrome extension can use @cursor/sdk (Node-only).
 * Docs: https://cursor.com/docs/sdk/typescript
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Agent, Cursor, CursorSdkError } from "@cursor/sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.HRC_BRIDGE_PORT || 3847);
const HOST = process.env.HRC_BRIDGE_HOST || "127.0.0.1";
const WORKDIR = path.join(os.tmpdir(), "hrc-cursor-sdk");
const DEFAULT_MODEL = process.env.HRC_CURSOR_MODEL || "composer-2.5";
const BRIDGE_VERSION = "2.4.0";

fs.mkdirSync(WORKDIR, { recursive: true });

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function formatSdkError(err) {
  if (err instanceof CursorSdkError) {
    const parts = [err.message];
    if (err.code) parts.push(`code=${err.code}`);
    if (err.requestId) parts.push(`requestId=${err.requestId}`);
    if (err.helpUrl) parts.push(`helpUrl=${err.helpUrl}`);
    return parts.join(" · ");
  }
  return err?.message || String(err);
}

export async function validateApiKey(apiKey) {
  const key = apiKey?.trim();
  if (!key) throw new Error("Missing apiKey");
  const user = await Cursor.me({ apiKey: key });
  return {
    apiKeyName: user.apiKeyName,
    userEmail: user.userEmail,
    userId: user.userId,
  };
}

export async function listModels(apiKey) {
  const key = apiKey?.trim();
  if (!key) throw new Error("Missing apiKey");
  return Cursor.models.list({ apiKey: key });
}

function normalizeModel(model, modelMode) {
  let id = DEFAULT_MODEL;
  /** @type {{ id: string, value: string }[] | undefined} */
  let params;

  if (typeof model === "string") {
    const trimmed = model.trim();
    if (trimmed) id = trimmed;
  } else if (model && typeof model === "object") {
    if (typeof model.id === "string") {
      const trimmed = model.id.trim();
      if (trimmed) id = trimmed;
    }
    if (Array.isArray(model.params) && model.params.length) {
      params = model.params
        .filter((p) => p && typeof p.id === "string" && typeof p.value === "string")
        .map((p) => ({ id: p.id.trim(), value: p.value.trim() }));
    }
  }

  const selection = { id };
  if (params?.length) {
    selection.params = params;
    return selection;
  }

  // Composer fast/slow only when explicitly requested (legacy modelMode field).
  if (modelMode === "slow") {
    selection.params = [{ id: "fast", value: "false" }];
  } else if (modelMode === "fast") {
    selection.params = [{ id: "fast", value: "true" }];
  }
  return selection;
}

function extractAssistantText(message) {
  if (!message || message.type !== "assistant") return "";
  const parts = message.message?.content || [];
  let text = "";
  for (const block of parts) {
    if (block?.type === "text" && block.text) text += block.text;
  }
  return text;
}

function extractAgentError(result) {
  const err = result?.error;
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err?.message && String(err.message).trim()) return String(err.message).trim();
  const text = result?.result?.trim();
  if (text) return text;
  return "Cursor agent run failed";
}

export async function runChat({ apiKey, prompt, model, modelMode, images }) {
  const key = apiKey?.trim();
  if (!key) throw new Error("Missing apiKey");
  if (!prompt?.trim()) throw new Error("Missing prompt");

  const selection = normalizeModel(model, modelMode);
  const message = buildUserMessage(prompt, images);

  if (typeof message === "string") {
    const result = await Agent.prompt(message, {
      apiKey: key,
      model: selection,
      local: { cwd: WORKDIR },
    });
    if (result.status === "cancelled") {
      throw new Error("Cursor agent run was cancelled");
    }
    if (result.status === "error") {
      throw new Error(extractAgentError(result));
    }
    return {
      text: result.result?.trim() || "",
      model: result.model?.id || selection.id,
      requestId: result.requestId,
      durationMs: result.durationMs,
    };
  }

  const agent = await Agent.create({
    apiKey: key,
    model: selection,
    local: { cwd: WORKDIR },
  });
  try {
    const run = await agent.send(message);
    const result = await run.wait();
    if (result.status === "cancelled") {
      throw new Error("Cursor agent run was cancelled");
    }
    if (result.status === "error") {
      throw new Error(extractAgentError(result));
    }
    return {
      text: result.result?.trim() || "",
      model: result.model?.id || selection.id,
      requestId: result.requestId,
      durationMs: result.durationMs,
    };
  } finally {
    agent.close();
  }
}

function normalizeImages(images) {
  if (!Array.isArray(images) || images.length === 0) return [];
  return images
    .map((img) => {
      if (!img) return null;
      const data = String(img.data || "").replace(/^data:image\/\w+;base64,/, "").trim();
      if (!data) return null;
      return {
        data,
        mimeType: img.mimeType || img.mediaType || "image/png",
      };
    })
    .filter(Boolean);
}

function buildUserMessage(prompt, images) {
  const normalized = normalizeImages(images);
  if (normalized.length === 0) return prompt.trim();
  return {
    text: prompt.trim(),
    images: normalized,
  };
}

/** Stream chat tokens as NDJSON events: {type:"delta",text,full} then {type:"done",...} */
export async function runChatStream({ apiKey, prompt, model, modelMode, images }, onEvent) {
  const key = apiKey?.trim();
  if (!key) throw new Error("Missing apiKey");
  if (!prompt?.trim()) throw new Error("Missing prompt");

  const selection = normalizeModel(model, modelMode);
  const message = buildUserMessage(prompt, images);
  const agent = await Agent.create({
    apiKey: key,
    model: selection,
    local: { cwd: WORKDIR },
  });

  try {
    const run = await agent.send(message);
    let lastAssistantText = "";

    for await (const msg of run.stream()) {
      const full = extractAssistantText(msg);
      if (full.length > lastAssistantText.length) {
        const delta = full.slice(lastAssistantText.length);
        lastAssistantText = full;
        onEvent({ type: "delta", text: delta, full });
      }
    }

    const result = await run.wait();
    if (result.status === "cancelled") {
      throw new Error("Cursor agent run was cancelled");
    }
    if (result.status === "error") {
      throw new Error(extractAgentError(result));
    }

    const text = (result.result?.trim() || lastAssistantText.trim() || "");
    onEvent({
      type: "done",
      text,
      model: result.model?.id || selection.id,
      requestId: result.requestId,
      durationMs: result.durationMs,
    });
    return text;
  } finally {
    agent.close();
  }
}

async function route(req, res) {
  const url = new URL(req.url || "/", `http://${HOST}`);

  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, {
      ok: true,
      sdk: "typescript",
      bridgeVersion: BRIDGE_VERSION,
      supportsModelObjects: true,
      supportsModelList: true,
      supportsStreaming: true,
      supportsImages: true,
      model: DEFAULT_MODEL,
      workdir: WORKDIR,
    });
    return;
  }

  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  let body;
  try {
    body = await readJson(req);
  } catch {
    sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
    return;
  }

  try {
    if (url.pathname === "/v1/validate") {
      const user = await validateApiKey(body.apiKey);
      sendJson(res, 200, { ok: true, user });
      return;
    }

    if (url.pathname === "/v1/models") {
      const models = await listModels(body.apiKey);
      sendJson(res, 200, { ok: true, models });
      return;
    }

    if (url.pathname === "/v1/chat") {
      const chat = await runChat(body);
      sendJson(res, 200, { ok: true, ...chat });
      return;
    }

    if (url.pathname === "/v1/chat/stream") {
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      try {
        await runChatStream(body, (event) => {
          res.write(`${JSON.stringify(event)}\n`);
        });
        res.end();
      } catch (err) {
        const message = formatSdkError(err);
        res.write(`${JSON.stringify({ type: "error", error: message })}\n`);
        res.end();
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  } catch (err) {
    const message = formatSdkError(err);
    const status = err instanceof CursorSdkError && err.status ? err.status : 500;
    sendJson(res, status >= 400 && status < 600 ? status : 500, { ok: false, error: message });
  }
}

export { route, PORT, HOST, BRIDGE_VERSION };

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const server = http.createServer((req, res) => {
    route(req, res).catch((err) => {
      sendJson(res, 500, { ok: false, error: err?.message || String(err) });
    });
  });

  server.listen(PORT, HOST, () => {
    console.log(`HRC Cursor bridge v${BRIDGE_VERSION} listening on http://${HOST}:${PORT}`);
    console.log(`Workspace: ${WORKDIR}`);
    console.log(`Default model: ${DEFAULT_MODEL}`);
    console.log("Supports fast/slow model objects: { id, params }");
  });
}
