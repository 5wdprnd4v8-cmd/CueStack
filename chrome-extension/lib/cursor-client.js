/**
 * Chrome extension client for the local @cursor/sdk bridge server.
 * @see https://cursor.com/docs/sdk/typescript
 */
const CursorClient = (() => {
  const BRIDGE_UNREACHABLE =
    "Cannot reach the local SDK bridge. In a terminal, run:\n" +
    "cd hackerrank-copilot-extension/server && npm install && npm start\n" +
    "Leave that terminal open, then try again.";

  function normalizeBridgeUrl(settings, config) {
    const raw = (settings?.bridgeUrl || config.BRIDGE_URL || "http://127.0.0.1:3847").trim();
    return raw.replace(/\/$/, "");
  }

  function requireApiKey(settings) {
    const apiKey = (settings?.apiKey || "").trim();
    if (!apiKey) {
      throw new Error(
        "Missing Cursor API key. Add your key from cursor.com/dashboard → API Keys."
      );
    }
    return apiKey;
  }

  function bridgeFetchError(err, bridgeUrl) {
    const message = err?.message || String(err);
    if (
      message === "Failed to fetch" ||
      message.includes("NetworkError") ||
      message.includes("net::ERR_CONNECTION_REFUSED")
    ) {
      return new Error(`${BRIDGE_UNREACHABLE}\n\nBridge URL: ${bridgeUrl}`);
    }
    return err instanceof Error ? err : new Error(message);
  }

  async function bridgeFetch(bridgeUrl, path, init) {
    try {
      return await fetch(`${bridgeUrl}${path}`, init);
    } catch (err) {
      throw bridgeFetchError(err, bridgeUrl);
    }
  }

  async function parseBridgeResponse(res, bridgeUrl) {
    let data;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok || !data?.ok) {
      const detail = data?.error || `HTTP ${res.status}`;
      throw new Error(`Cursor bridge error: ${detail} (${bridgeUrl})`);
    }
    return data;
  }

  async function checkBridgeHealth(settings, config) {
    const bridgeUrl = normalizeBridgeUrl(settings, config);
    const res = await bridgeFetch(bridgeUrl, "/health", { method: "GET" });
    const data = await parseBridgeResponse(res, bridgeUrl);
    if (!data.supportsModelObjects && !data.bridgeVersion) {
      console.warn(
        "[Page Notes] Bridge is outdated — restart with: cd hackerrank-copilot-extension/server && npm start"
      );
    }
    return { ok: true, bridgeUrl, ...data };
  }

  async function validateAuth(settings, config) {
    const apiKey = requireApiKey(settings);
    const bridgeUrl = normalizeBridgeUrl(settings, config);
    await checkBridgeHealth(settings, config);
    const res = await bridgeFetch(bridgeUrl, "/v1/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey }),
    });
    const data = await parseBridgeResponse(res, bridgeUrl);
    return { ok: true, user: data.user, bridgeUrl };
  }

  async function listModels(settings, config) {
    const apiKey = requireApiKey(settings);
    const bridgeUrl = normalizeBridgeUrl(settings, config);
    const res = await bridgeFetch(bridgeUrl, "/v1/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey }),
    });
    if (res.status === 404) {
      throw new Error(
        "Bridge is outdated (missing /v1/models). Restart it:\n" +
          "cd chrome-extension/server && npm start"
      );
    }
    const data = await parseBridgeResponse(res, bridgeUrl);
    return Array.isArray(data.models) ? data.models : [];
  }

  function buildModelPayload(model, config, settings) {
    const source = model ?? settings?.cursorModel ?? config.CURSOR_MODEL_FAST;
    let id = "composer-2.5";
    let params;

    if (typeof source === "string") {
      id = source.trim() || id;
    } else if (source && typeof source.id === "string") {
      id = source.id.trim() || id;
      if (Array.isArray(source.params)) {
        params = source.params
          .filter((p) => p && typeof p.id === "string" && typeof p.value === "string")
          .map((p) => ({ id: p.id.trim(), value: p.value.trim() }));
      }
    }

    const selection = { id };
    if (params?.length) selection.params = params;
    return { model: selection };
  }

  async function callChat(prompt, settings, config, model) {
    const apiKey = requireApiKey(settings);
    const bridgeUrl = normalizeBridgeUrl(settings, config);
    const modelPayload = buildModelPayload(model, config, settings);
    const res = await bridgeFetch(bridgeUrl, "/v1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiKey,
        prompt,
        ...modelPayload,
      }),
    });
    const data = await parseBridgeResponse(res, bridgeUrl);
    const text = data.text?.trim() || "";
    if (!text) {
      throw new Error("Cursor SDK returned an empty response.");
    }
    return text;
  }

  function normalizeImages(images) {
    if (!Array.isArray(images) || images.length === 0) return undefined;
    return images
      .map((img) => {
        if (!img) return null;
        const data = String(img.data || "")
          .replace(/^data:image\/\w+;base64,/, "")
          .trim();
        if (!data) return null;
        return {
          data,
          mimeType: img.mimeType || img.mediaType || "image/png",
        };
      })
      .filter(Boolean);
  }

  async function callChatStream(prompt, settings, config, model, onUpdate, images) {
    const apiKey = requireApiKey(settings);
    const bridgeUrl = normalizeBridgeUrl(settings, config);
    const modelPayload = buildModelPayload(model, config, settings);
    const payload = {
      apiKey,
      prompt,
      ...modelPayload,
    };
    const normalizedImages = normalizeImages(images);
    if (normalizedImages?.length) payload.images = normalizedImages;

    const res = await bridgeFetch(bridgeUrl, "/v1/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = await res.json();
        detail = errBody?.error || detail;
      } catch {
        /* ignore */
      }
      throw new Error(`Cursor bridge error: ${detail} (${bridgeUrl})`);
    }

    if (!res.body) {
      throw new Error(`Cursor bridge returned no stream body (${bridgeUrl})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let event;
        try {
          event = JSON.parse(trimmed);
        } catch {
          continue;
        }

        if (event.type === "error") {
          throw new Error(event.error || "Stream failed");
        }
        if (event.type === "delta") {
          fullText = event.full || fullText + (event.text || "");
          onUpdate(fullText, false);
        }
        if (event.type === "done") {
          fullText = (event.text || fullText).trim();
          onUpdate(fullText, true);
        }
      }
    }

    if (!fullText.trim()) {
      throw new Error("Cursor SDK returned an empty response.");
    }
    return fullText.trim();
  }

  return {
    callChat,
    callChatStream,
    validateAuth,
    checkBridgeHealth,
    listModels,
  };
})();

if (typeof globalThis !== "undefined") {
  globalThis.CursorClient = CursorClient;
}
