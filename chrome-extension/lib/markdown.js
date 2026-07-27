/**
 * Lightweight markdown → HTML renderer.
 * Code blocks are plain escaped text only — no inline HTML highlighting.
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

  function sanitizeCode(code) {
    if (global.HRCCodeSanitize?.sanitizeCodeBlock) {
      return global.HRCCodeSanitize.sanitizeCodeBlock(code);
    }
    return (code || "").trimEnd();
  }

  function isTableSeparator(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed) return false;
    if (!trimmed.includes("|")) {
      return /^:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)+$/.test(trimmed.replace(/\s/g, ""));
    }
    return /^\|?[\s|:-]+\|?$/.test(trimmed) && /-{3,}|:{3,}/.test(trimmed);
  }

  function splitTableRow(line) {
    const trimmed = String(line || "").trim();
    if (!trimmed.includes("|")) return trimmed ? [trimmed] : [];
    return trimmed
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim())
      .filter(Boolean);
  }

  function renderTable(source) {
    const lines = source.trim().split("\n").filter(Boolean);
    if (lines.length < 2) return null;

    const separatorIndex = lines.findIndex((line, index) => index > 0 && isTableSeparator(line));
    if (separatorIndex < 1) return null;

    const headers = splitTableRow(lines[0]);
    const rows = lines.slice(separatorIndex + 1).map(splitTableRow).filter((row) => row.length);
    if (!headers.length) return null;

    const headHtml = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
    const bodyHtml = rows
      .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
      .join("");

    return (
      `<div class="md-table-wrap"><table class="md-table">` +
      `<thead><tr>${headHtml}</tr></thead>` +
      `<tbody>${bodyHtml}</tbody></table></div>`
    );
  }

  function renderMarkdown(source) {
    if (!source) return "";

    const blocks = [];
    let text = source.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const id = blocks.length;
      blocks.push({ lang: (lang || "text").trim(), code: sanitizeCode(code) });
      return `\x00CODE${id}\x00`;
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

    text = escapeHtml(text);

    text = text.replace(/^###### (.+)$/gm, "<h6>$1</h6>");
    text = text.replace(/^##### (.+)$/gm, "<h5>$1</h5>");
    text = text.replace(/^#### (.+)$/gm, "<h4>$1</h4>");
    text = text.replace(/^### (.+)$/gm, "<h3>$1</h3>");
    text = text.replace(/^## (.+)$/gm, "<h2>$1</h2>");
    text = text.replace(/^# (.+)$/gm, "<h1>$1</h1>");

    text = text.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/\*(.+?)\*/g, "<em>$1</em>");
    text = text.replace(/`([^`]+)`/g, '<code class="md-inline">$1</code>');

    text = text.replace(/^\s*[-*] (.+)$/gm, "<li>$1</li>");
    text = text.replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`);
    text = text.replace(/^\s*\d+\. (.+)$/gm, "<li>$1</li>");

    text = text.replace(/\n\n/g, "</p><p>");
    text = `<p>${text}</p>`;
    text = text.replace(/<p><\/p>/g, "");
    text = text.replace(/<p>(<h[1-6]>)/g, "$1");
    text = text.replace(/(<\/h[1-6]>)<\/p>/g, "$1");
    text = text.replace(/<p>(<ul>)/g, "$1");
    text = text.replace(/(<\/ul>)<\/p>/g, "$1");
    text = text.replace(/\n/g, "<br>");

    tables.forEach((tableHtml, id) => {
      text = text.split(`\x00TABLE${id}\x00`).join(tableHtml);
    });

    blocks.forEach((block, id) => {
      const raw = block.code;
      const escaped = escapeHtml(raw);
      const lang = escapeHtml(block.lang || "code");
      const placeholder = `\x00CODE${id}\x00`;
      const html =
        `<pre class="md-code-block" data-lang="${lang}">` +
        `<div class="md-code-header"><span>${lang}</span>` +
        `<button type="button" class="md-copy-btn" data-copy>Copy</button></div>` +
        `<code>${escaped}</code></pre>`;
      text = text.split(placeholder).join(html);
    });

    return text;
  }

  global.HRCMarkdown = { renderMarkdown, escapeHtml, sanitizeCode };
})(typeof globalThis !== "undefined" ? globalThis : window);
