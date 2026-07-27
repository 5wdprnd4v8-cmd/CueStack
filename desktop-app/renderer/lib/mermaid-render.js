/**
 * Renders Mermaid diagram blocks produced by HRCSystemDesignMarkdown.
 */
const HRCMermaid = (() => {
  let initDone = false;
  let renderGeneration = 0;

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function ensureInit() {
    if (!globalThis.mermaid) return false;
    if (initDone) return true;
    globalThis.mermaid.initialize({
      startOnLoad: false,
      theme: "dark",
      securityLevel: "strict",
      fontFamily: '"SF Pro Text", system-ui, -apple-system, sans-serif',
    });
    initDone = true;
    return true;
  }

  function uniqueId() {
    if (globalThis.crypto?.randomUUID) {
      return `mmd-${globalThis.crypto.randomUUID().replace(/-/g, "")}`;
    }
    return `mmd-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  /** Mermaid embeds `.error-text` / `.error-icon` in CSS for every SVG — only match actual error output. */
  function isMermaidErrorSvg(svg) {
    if (!svg || typeof svg !== "string") return false;
    if (svg.includes("Syntax error in text")) return true;
    if (/class=["']error-icon["']/.test(svg)) return true;
    return /viewBox=["']0 0 2412 512["']/.test(svg);
  }

  function showRawMermaid(outEl, source) {
    outEl.innerHTML =
      `<pre class="md-diagram-block md-mermaid-fallback" data-lang="mermaid">` +
      `<div class="md-diagram-header"><span>Mermaid source</span></div>` +
      `<code>${escapeHtml(source)}</code></pre>`;
  }

  function removeMermaidArtifact(id) {
    const root = document.getElementById(id);
    if (root) root.remove();
    document.querySelectorAll(`[id="${id}-svg"]`).forEach((el) => el.remove());
  }

  async function renderIn(container) {
    if (!container || !ensureInit()) return;

    const blocks = [...container.querySelectorAll(".md-mermaid-block")].filter(
      (block) => block.dataset.mermaidRendered !== "1"
    );
    if (!blocks.length) return;

    const generation = ++renderGeneration;

    for (const block of blocks) {
      if (generation !== renderGeneration) return;

      const sourceEl = block.querySelector(".md-mermaid-source");
      const outEl = block.querySelector(".md-mermaid-output");
      if (!sourceEl || !outEl) continue;

      const source = sourceEl.textContent.trim();
      if (!source) {
        block.dataset.mermaidRendered = "1";
        continue;
      }

      outEl.innerHTML = '<div class="md-mermaid-loading">Rendering diagram…</div>';

      const id = uniqueId();
      try {
        const { svg } = await globalThis.mermaid.render(id, source);
        removeMermaidArtifact(id);
        if (generation !== renderGeneration) return;

        if (isMermaidErrorSvg(svg)) {
          showRawMermaid(outEl, source);
          block.dataset.mermaidRendered = "fallback";
        } else {
          outEl.innerHTML = svg;
          block.dataset.mermaidRendered = "1";
        }
      } catch (_) {
        removeMermaidArtifact(id);
        if (generation !== renderGeneration) return;
        showRawMermaid(outEl, source);
        block.dataset.mermaidRendered = "fallback";
      }
    }
  }

  function cancelPending() {
    renderGeneration += 1;
  }

  return { renderIn, cancelPending };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCMermaid = HRCMermaid;
}
