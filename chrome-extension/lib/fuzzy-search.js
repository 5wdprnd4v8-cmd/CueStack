/**
 * Text search — case-insensitive substring matching with optional bounded fuzzy fallback.
 */
const HRCFuzzySearch = (() => {
  function normalizeSearchText(text) {
    return String(text || "")
      .normalize("NFKC")
      .replace(/[\u00ad\u200b-\u200d\ufeff]/g, "");
  }

  function normalizePattern(query) {
    return normalizeSearchText(String(query || "").trim().toLowerCase()).replace(/\s+/g, "");
  }

  function queryTokens(query) {
    return normalizeSearchText(String(query || "").trim().toLowerCase())
      .replace(/\s+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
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

  function flattenMarkdownTables(md) {
    return String(md || "").replace(
      /(?:^|\n)((?:[^\n]*\|[^\n]*\n){2,})/g,
      (block) => {
        const lines = block
          .trim()
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        if (lines.length < 2) return block;

        const separatorIndex = lines.findIndex((line, index) => index > 0 && isTableSeparator(line));
        if (separatorIndex < 1) return block;

        const cells = [];
        for (const line of lines) {
          if (isTableSeparator(line)) continue;
          cells.push(...splitTableRow(line));
        }
        return cells.length ? `\n${cells.join(" ")}\n` : block;
      }
    );
  }

  function stripMarkdownForSearch(md) {
    return normalizeSearchText(
      flattenMarkdownTables(String(md || ""))
        .replace(/```[\s\S]*?```/g, (block) =>
          block.replace(/^```[^\n]*\n?/m, "").replace(/```$/m, "")
        )
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/\*\*([^*\n]+)\*\*/g, "$1")
        .replace(/__([^_\n]+)__/g, "$1")
        .replace(/\*([^*\n]+)\*/g, "$1")
        .replace(/^>\s?/gm, "")
        .replace(/^[-*+]\s+/gm, "")
        .replace(/^\d+\.\s+/gm, "")
        .replace(/\|/g, " ")
        .replace(/[-=]{3,}/g, " ")
    )
      .replace(/\s+/g, " ")
      .trim();
  }

  function isWordChar(ch) {
    return /[a-z0-9_]/i.test(ch);
  }

  function isWordBoundary(text, start, end) {
    const before = start > 0 ? text[start - 1] : "";
    const after = end < text.length ? text[end] : "";
    return (!before || !isWordChar(before)) && (!after || !isWordChar(after));
  }

  function usesWordBoundary(pattern) {
    return /^[a-z0-9_]+$/i.test(pattern);
  }

  function makeMatch(start, end) {
    const indices = [];
    for (let i = start; i < end; i++) indices.push(i);
    return {
      indices,
      ranges: [[start, end]],
      start,
      end,
    };
  }

  function findSubstringMatches(text, pattern) {
    const normalized = normalizeSearchText(text);
    const lower = normalized.toLowerCase();
    const results = [];
    const wholeWord = usesWordBoundary(pattern);
    let pos = 0;

    while (pos < lower.length) {
      const idx = lower.indexOf(pattern, pos);
      if (idx === -1) break;
      const end = idx + pattern.length;
      if (!wholeWord || isWordBoundary(lower, idx, end)) {
        results.push(makeMatch(idx, end));
      }
      pos = idx + 1;
    }

    return results;
  }

  function findAllFuzzyMatches(text, query) {
    const tokens = queryTokens(query);
    if (!tokens.length || !text) return [];

    const normalized = normalizeSearchText(text);
    if (!normalized) return [];

    if (tokens.length > 1) {
      return findSubstringMatches(normalized, tokens.join(" "));
    }

    const pattern = tokens[0];
    if (!pattern) return [];

    return findSubstringMatches(normalized, pattern);
  }

  function collectTextSegments(root, acceptNode) {
    const segments = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (acceptNode && !acceptNode(node)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    let offset = 0;
    let node;
    while ((node = walker.nextNode())) {
      const content = node.textContent || "";
      if (!content) continue;
      segments.push({ node, start: offset, end: offset + content.length });
      offset += content.length;
    }

    return { segments, text: segments.map((s) => s.node.textContent).join("") };
  }

  function clearHighlights(root) {
    if (!root) return;
    root.querySelectorAll("mark.search-highlight").forEach((mark) => {
      const parent = mark.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(mark.textContent), mark);
      parent.normalize();
    });
  }

  function wrapTextNodeRange(node, localStart, localEnd) {
    const text = node.textContent;
    const mark = document.createElement("mark");
    mark.className = "search-highlight";
    mark.textContent = text.slice(localStart, localEnd);

    const fragment = document.createDocumentFragment();
    const before = text.slice(0, localStart);
    const after = text.slice(localEnd);
    if (before) fragment.appendChild(document.createTextNode(before));
    fragment.appendChild(mark);
    if (after) fragment.appendChild(document.createTextNode(after));
    node.parentNode.replaceChild(fragment, node);
    return mark;
  }

  function findMatchesInRoot(root, query, acceptNode) {
    const { text } = collectTextSegments(root, acceptNode);
    return text ? findAllFuzzyMatches(text, query) : [];
  }

  function highlightSingleMatchInRoot(root, query, acceptNode, localIndex) {
    clearHighlights(root);
    if (!root || localIndex < 0) return [];

    const matches = findMatchesInRoot(root, query, acceptNode);
    const match = matches[localIndex];
    if (!match) return [];

    return highlightMatchRangesInRoot(root, match.ranges, acceptNode);
  }

  function highlightNeedleInRoot(root, needle, acceptNode, occurrence = 0) {
    if (!needle || !root) return [];

    const { text } = collectTextSegments(root, acceptNode);
    if (!text) return [];

    const lowerText = text.toLowerCase();
    const lowerNeedle = String(needle).toLowerCase();
    const wholeWord = usesWordBoundary(needle);
    let from = 0;
    let idx = -1;
    let seen = 0;

    while (seen <= occurrence) {
      idx = lowerText.indexOf(lowerNeedle, from);
      if (idx === -1) return [];
      const end = idx + lowerNeedle.length;
      if (!wholeWord || isWordBoundary(lowerText, idx, end)) {
        if (seen === occurrence) break;
        seen++;
      }
      from = idx + 1;
    }

    return highlightMatchRangesInRoot(root, [[idx, idx + needle.length]], acceptNode);
  }

  function highlightMatchFromSourceText(root, sourceText, query, acceptNode, localIndex) {
    const matches = findAllFuzzyMatches(sourceText, query);
    const match = matches[localIndex];
    if (!match || !root) return [];

    clearHighlights(root);
    const needle = sourceText.slice(match.start, match.end);
    let occurrence = 0;
    for (let i = 0; i < localIndex; i++) {
      const prev = sourceText.slice(matches[i].start, matches[i].end);
      if (prev.toLowerCase() === needle.toLowerCase()) occurrence++;
    }

    const marks = highlightNeedleInRoot(root, needle, acceptNode, occurrence);
    if (marks.length) return marks;

    return highlightMatchRangesInRoot(root, match.ranges, acceptNode);
  }

  function highlightMatchRangesInRoot(root, ranges, acceptNode) {
    const marks = [];
    const sortedRanges = [...ranges].sort((a, b) => b[0] - a[0]);

    for (const [rangeStart, rangeEnd] of sortedRanges) {
      const { segments } = collectTextSegments(root, acceptNode);
      for (let i = segments.length - 1; i >= 0; i--) {
        const segment = segments[i];
        if (rangeEnd <= segment.start || rangeStart >= segment.end) continue;
        if (!segment.node.parentNode) continue;

        const localStart = Math.max(0, rangeStart - segment.start);
        const localEnd = Math.min(segment.node.textContent.length, rangeEnd - segment.start);
        if (localStart >= localEnd) continue;

        marks.unshift(wrapTextNodeRange(segment.node, localStart, localEnd));
        break;
      }
    }

    return marks;
  }

  function countMatchesInRoot(root, query, acceptNode) {
    return findMatchesInRoot(root, query, acceptNode).length;
  }

  return {
    stripMarkdownForSearch,
    findAllFuzzyMatches,
    highlightSingleMatchInRoot,
    highlightNeedleInRoot,
    highlightMatchFromSourceText,
    countMatchesInRoot,
    findMatchesInRoot,
    clearHighlights,
    normalizePattern,
    normalizeSearchText,
    collectTextSegments,
  };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCFuzzySearch = HRCFuzzySearch;
}
