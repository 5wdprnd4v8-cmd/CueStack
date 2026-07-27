/**
 * Markdown renderer for system design mode — full markdown + Mermaid diagrams.
 */
(function (global) {
  "use strict";

  function escapeHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeScriptContent(text) {
    return String(text).replace(/<\/script/gi, "<\\/script");
  }

  function splitTableRow(line) {
    return line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  }

  function isTableSeparator(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed) return false;
    if (!trimmed.includes("|")) {
      return /^:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)+$/.test(trimmed.replace(/\s/g, ""));
    }
    return /^\|?[\s|:-]+\|?$/.test(trimmed) && /-{3,}|:{3,}/.test(trimmed);
  }

  function renderTable(source) {
    const lines = source.trim().split("\n").filter(Boolean);
    if (lines.length < 2 || !isTableSeparator(lines[1])) return null;

    const headers = splitTableRow(lines[0]);
    const rows = lines.slice(2).map(splitTableRow);
    const headHtml = headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("");
    const bodyHtml = rows
      .map((row) => `<tr>${row.map((cell) => `<td>${renderInlineMarkdown(cell)}</td>`).join("")}</tr>`)
      .join("");

    return (
      `<div class="md-table-wrap"><table class="md-table">` +
      `<thead><tr>${headHtml}</tr></thead>` +
      `<tbody>${bodyHtml}</tbody></table></div>`
    );
  }

  function headingClass(text) {
    const normalized = String(text || "").replace(/<[^>]+>/g, "").trim().toLowerCase();
    if (normalized === "on the whiteboard") return ' class="md-section-whiteboard"';
    if (normalized === "details") return ' class="md-section-details"';
    return "";
  }

  function renderInlineMarkdown(text) {
    let out = escapeHtml(text);
    out = out.replace(/`([^`\n]+)`/g, '<code class="md-inline">$1</code>');
    out = out.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    out = out.replace(/\*(.+?)\*/g, "<em>$1</em>");
    out = out.replace(
      /\[([^\]]+)\]\(([^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    return out;
  }

  function wrapListItems(items, tag) {
    return `<${tag}>${items.join("")}</${tag}>`;
  }

  function renderBlockMarkdown(source) {
    if (!source) return "";

    const blocks = [];
    let text = source.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const normalized = (lang || "").trim().toLowerCase();
      if (normalized && normalized !== "mermaid" && normalized !== "json") {
        return "";
      }
      const id = blocks.length;
      blocks.push({ lang: normalized || "diagram", code: (code || "").trimEnd() });
      return `\x00BLOCK${id}\x00`;
    });

    const tables = [];
    text = text.replace(/(?:^|\n)((?:[^\n]*\|[^\n]*\n){2,})/g, (match) => {
      const lines = match
        .trim()
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines.length < 2) return match;
      const separatorIndex = lines.findIndex((line, index) => index > 0 && isTableSeparator(line));
      if (separatorIndex < 1) return match;

      const table = renderTable(lines.join("\n"));
      if (!table) return match;
      const id = tables.length;
      tables.push(table);
      return `\n\x00TABLE${id}\x00\n`;
    });

    const lines = text.split("\n");
    const htmlParts = [];
    let ulItems = [];
    let olItems = [];
    let paragraph = [];

    function flushParagraph() {
      if (!paragraph.length) return;
      htmlParts.push(`<p>${renderInlineMarkdown(paragraph.join("\n")).replace(/\n/g, "<br>")}</p>`);
      paragraph = [];
    }

    function flushUl() {
      if (!ulItems.length) return;
      htmlParts.push(wrapListItems(ulItems, "ul"));
      ulItems = [];
    }

    function flushOl() {
      if (!olItems.length) return;
      htmlParts.push(wrapListItems(olItems, "ol"));
      olItems = [];
    }

    function flushLists() {
      flushUl();
      flushOl();
    }

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      const trimmed = line.trim();

      if (!trimmed) {
        flushParagraph();
        flushLists();
        continue;
      }

      const tableMatch = trimmed.match(/^\x00TABLE(\d+)\x00$/);
      if (tableMatch) {
        flushParagraph();
        flushLists();
        htmlParts.push(tables[Number(tableMatch[1])] || "");
        continue;
      }

      const blockMatch = trimmed.match(/^\x00BLOCK(\d+)\x00$/);
      if (blockMatch) {
        flushParagraph();
        flushLists();
        htmlParts.push(`\x00BLOCK${blockMatch[1]}\x00`);
        continue;
      }

      if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        flushParagraph();
        flushLists();
        htmlParts.push("<hr>");
        continue;
      }

      const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
      if (heading) {
        flushParagraph();
        flushLists();
        const level = heading[1].length;
        htmlParts.push(
          `<h${level}${headingClass(heading[2])}>${renderInlineMarkdown(heading[2])}</h${level}>`
        );
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        flushParagraph();
        flushLists();
        htmlParts.push(`<blockquote>${renderInlineMarkdown(trimmed.replace(/^>\s?/, ""))}</blockquote>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
      if (ulMatch) {
        flushParagraph();
        flushOl();
        ulItems.push(`<li>${renderInlineMarkdown(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        flushParagraph();
        flushUl();
        olItems.push(`<li>${renderInlineMarkdown(olMatch[1])}</li>`);
        continue;
      }

      flushLists();
      paragraph.push(line);
    }

    flushParagraph();
    flushLists();

    let html = htmlParts.join("\n");

    tables.forEach((tableHtml, id) => {
      html = html.split(`\x00TABLE${id}\x00`).join(tableHtml);
    });

    blocks.forEach((block, id) => {
      const placeholder = `\x00BLOCK${id}\x00`;
      const lang = escapeHtml(block.lang || "diagram");

      if (block.lang === "mermaid") {
        const blockHtml =
          `<div class="md-diagram-block md-mermaid-block" data-lang="${lang}">` +
          `<div class="md-diagram-header"><span>Diagram</span></div>` +
          `<div class="md-mermaid-output" aria-live="polite"></div>` +
          `<script type="text/plain" class="md-mermaid-source">${escapeScriptContent(block.code)}</script>` +
          `</div>`;
        html = html.split(placeholder).join(blockHtml);
        return;
      }

      if (block.lang === "json") {
        const escapedJson = escapeHtml(block.code);
        const blockHtml =
          `<details class="md-json-block" open>` +
          `<summary class="md-json-summary">JSON</summary>` +
          `<pre class="md-json-pre"><code>${escapedJson}</code></pre>` +
          `</details>`;
        html = html.split(placeholder).join(blockHtml);
        return;
      }

      const escaped = escapeHtml(block.code);
      const blockHtml =
        `<pre class="md-diagram-block" data-lang="${lang}">` +
        `<div class="md-diagram-header"><span>Diagram</span></div>` +
        `<code>${escaped}</code></pre>`;
      html = html.split(placeholder).join(blockHtml);
    });

    return html;
  }

  function renderSystemDesignMarkdown(source) {
    return renderBlockMarkdown(source);
  }

  global.HRCSystemDesignMarkdown = { renderSystemDesignMarkdown, escapeHtml };
})(typeof globalThis !== "undefined" ? globalThis : window);
