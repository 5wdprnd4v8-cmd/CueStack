/**
 * System design interview mode — prompts and response sanitization.
 */
const HRCSystemDesign = (() => {
  const SECTIONS = [
    "clarifying_questions",
    "requirements",
    "core_entities",
    "estimations",
    "apis",
    "data_flow",
    "architecture",
    "modeling",
    "deep_dive",
    "future_scope",
  ];

  const SECTION_LABELS = {
    clarifying_questions: "Clarifying Questions",
    requirements: "Requirements",
    core_entities: "Core Entities",
    estimations: "Estimations",
    apis: "APIs",
    data_flow: "Data Flow",
    architecture: "Architecture",
    modeling: "Modeling",
    deep_dive: "Deep Dive",
    future_scope: "If More Time",
  };

  const SECTION_ICONS = {
    clarifying_questions: "❓",
    requirements: "📋",
    core_entities: "🧩",
    estimations: "📊",
    apis: "🔌",
    data_flow: "🔀",
    architecture: "🏗",
    modeling: "🗂",
    deep_dive: "🔬",
    future_scope: "⏳",
  };

  const SYSTEM_DESIGN_VOICE = `How to answer:
- Speak like a strong candidate in a live system design interview — clear, structured prose.
- Do NOT include programming code or algorithm implementations. No language-specific snippets.
- Use bullet lists, numbered steps, and comparison tables where helpful (mostly in Details).
- Use Mermaid diagrams in \`\`\`mermaid fences for architecture, data flow, ER/object models (\`erDiagram\`, \`classDiagram\`), and component diagrams.
- You may use plain ASCII diagrams inside unlabeled \`\`\` fences when Mermaid is not a fit.
- Reference details visible in the page screenshot and scraped text (whiteboards, diagrams, prompts, notes).
- Be interview-ready — what you'd say out loud while drawing on a whiteboard.`;

  const RESPONSE_FORMAT = `Response structure (mandatory — every section):
Use exactly these two level-2 headings in this order:

## On the whiteboard
The sketchable 1–3 minute version: 3–6 short bullets max, round numbers, one small diagram at most. No tables. What you'd draw while talking.

## Details
Fuller expansion below: tables, extra diagrams, trade-offs, edge cases, and anything from this section that would not fit on a whiteboard. Do not repeat whiteboard bullets verbatim — add new depth.`;

  const SECTION_INSTRUCTIONS = {
    clarifying_questions: `Section: CLARIFYING QUESTIONS (opening)
Whiteboard: 4–6 one-line questions only.
Details: one short line per question on why it matters or how the answer shapes the design. No solutions.`,
    requirements: `Section: REQUIREMENTS
Whiteboard: top functional needs, 3–4 NFRs, in/out scope, key assumptions (bullets only).
Details: personas, full NFR breakdown, boundaries, dependencies, and assumption rationale.
Do not jump into entities, architecture, APIs, or capacity math.`,
    core_entities: `Section: CORE ENTITIES
Whiteboard: 3–6 entity names with one-line roles; one compact erDiagram or classDiagram showing relationships only.
Details: key attributes (~5 per entity), cardinality, ownership, and lifecycle notes. No API endpoints or physical DB schemas.`,
    estimations: `Section: ESTIMATIONS
Whiteboard: 3–4 lines — assumptions, daily volume, average TPS, peak TPS, and rough storage growth/year (round aggressively, e.g. ~100K sec/day, ~1 KB/item → ~X TB/yr).
Details: same math step-by-step in a tiny table. Cover (1) throughput — average vs peak TPS with the peak multiplier; (2) storage — per-record size × write volume → daily and yearly growth, plus a multi-year total accounting for replication and retention. Keep bandwidth/cache sizing to a line only if clearly relevant.`,
    apis: `Section: API DEEP DIVE
Whiteboard: 3–5 endpoints as method + path one-liners; sketch one critical read or write flow.
Details: full endpoint tables, auth, idempotency/retries/rate limits, sequence diagrams, versioning. Show representative request/response bodies as \`\`\`json code blocks (they render as collapsible sections).`,
    data_flow: `Section: DATA FLOW
Whiteboard: one **numbered list** for the hot path (5–8 steps: Client → … → response) and one short numbered list each for 1–2 other important paths (e.g. async write, search/index).
Details: expand each path as its own numbered list with sync/async notes and which API/service/store each step touches. Optional Mermaid \`sequenceDiagram\` for the hot path. No box diagrams — save those for Architecture.`,
    architecture: `Section: HIGH-LEVEL ARCHITECTURE
Whiteboard: one simple box diagram + 4–6 component bullets (no step-by-step paths).
Details: extra diagram if helpful, queues/caches/LB, integrations. Reference APIs and data flows already defined; no table schemas or repeated numbered paths.`,
    modeling: `Section: DATA STORES & SCHEMAS
Whiteboard: each data store as **name → technology** in one line (e.g. Users → Postgres, Feed cache → Redis); optional tiny diagram with store boxes only. 3–6 bullets max.
Details: for **each store** — (1) why this technology fits (workload, scale, consistency), (2) full schema: tables/collections, columns/types, PK/FK, indexes, partition/shard/TTL keys. Use Mermaid \`erDiagram\` per relational store where helpful. Map Core Entities to stores. Event/outbox payload tables only if needed. No API endpoints.`,
    deep_dive: `Section: DEEP DIVE
Whiteboard: 2–3 critical components with one key trade-off each (short bullets).
Details: partitioning, consistency, failure modes, hot spots, observability, and diagrams per component.`,
    future_scope: `Section: IF WE HAD MORE TIME
Whiteboard: top items in now / next / later buckets (3–5 bullets total).
Details: intentional MVP cuts, phase-2 backlog, ops/security/scale extensions with effort vs impact.`,
  };

  function buildSectionPrompt(section, pageContent, pageUrl, pageTitle, prevResponse, isDelta) {
    const content = (pageContent || "").trim() || "(empty page)";
    const prev = (prevResponse || "").trim() || "(none)";
    const contentIntro = isDelta
      ? `Changes since last analysis:\n${content}`
      : `Page content:\n${content}`;
    const deltaNote = isDelta
      ? "The user clicked Refresh — focus on what changed and update this section.\n\n"
      : "";
    const sectionGuide = SECTION_INSTRUCTIONS[section] || "";

    return `You are helping a candidate during a live SYSTEM DESIGN interview. A screenshot of their browser (excluding the copilot overlay) is attached — use it together with the scraped page text.

${deltaNote}Page title: ${pageTitle || "(unknown)"}
Page URL: ${pageUrl || ""}

${contentIntro}

Your previous guidance for this section (may be stale):
${prev}

${sectionGuide}

${RESPONSE_FORMAT}

${SYSTEM_DESIGN_VOICE}

Respond with content for the "${SECTION_LABELS[section] || section}" section only.`;
  }

  function buildFollowUpPrompt(section, pageContent, pageUrl, pageTitle, history, userPrompt) {
    const content = (pageContent || "").trim() || "(empty page)";
    return `You are helping a candidate in a live SYSTEM DESIGN interview. They asked a follow-up.

Page title: ${pageTitle || "(unknown)"}
Page URL: ${pageUrl || ""}

Current page content:
${content}

Prior conversation:
${history || "(none)"}

Follow-up question:
${userPrompt}

Focus this answer on the "${SECTION_LABELS[section] || section}" section.

${RESPONSE_FORMAT}

${SYSTEM_DESIGN_VOICE}

Answer the follow-up without programming code snippets.`;
  }

  function stripProgrammingCodeBlocks(text) {
    if (!text) return text;
    return text.replace(/```(\w*)\n?([\s\S]*?)```/g, (full, lang, body) => {
      const normalized = (lang || "").trim().toLowerCase();
      if (normalized === "mermaid" || normalized === "" || normalized === "json") {
        return full;
      }
      const label = normalized || "code";
      return `[${label} block omitted in system design mode]`;
    });
  }

  function sanitizeResponse(text) {
    return stripProgrammingCodeBlocks(text);
  }

  function isSystemDesignMode(mode) {
    return mode === "system_design";
  }

  function sectionLabel(section) {
    const icon = SECTION_ICONS[section] || "";
    const name = SECTION_LABELS[section] || section;
    return icon ? `${icon} ${name}` : name;
  }

  return {
    SECTIONS,
    SECTION_LABELS,
    SECTION_ICONS,
    buildSectionPrompt,
    buildFollowUpPrompt,
    sanitizeResponse,
    isSystemDesignMode,
    sectionLabel,
  };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCSystemDesign = HRCSystemDesign;
}
