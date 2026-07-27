/**
 * Safe cleanup for code blocks in API responses.
 * Must NOT strip angle brackets used for generics (<Int>) or comparisons (<, >).
 */
(function (global) {
  "use strict";

  /** HTML artifacts Grok or syntax highlighters may inject — not source syntax. */
  const HTML_ARTIFACTS = [
    /<\/?span\b[^>]*>/gi,
    /<\/?div\b[^>]*class="[^"]*(?:md-comment|hljs|token|comment)[^"]*"[^>]*>/gi,
    /<\/?(?:font|strong|mark)\b[^>]*>/gi,
    /\bclass="[^"]*">/g,
  ];

  function decodeHtmlEntities(text) {
    return text
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  }

  function sanitizeCodeBlock(code) {
    if (!code) return "";
    let cleaned = decodeHtmlEntities(code);
    for (const re of HTML_ARTIFACTS) {
      cleaned = cleaned.replace(re, "");
    }
    return cleaned.trimEnd();
  }

  function sanitizeFencedCodeBlocks(text) {
    if (!text) return text;
    return text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      return "```" + lang + "\n" + sanitizeCodeBlock(code) + "\n```";
    });
  }

  global.HRCCodeSanitize = { sanitizeCodeBlock, sanitizeFencedCodeBlocks, decodeHtmlEntities };
})(typeof globalThis !== "undefined" ? globalThis : window);
