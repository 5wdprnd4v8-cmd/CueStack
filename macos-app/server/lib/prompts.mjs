/**
 * Screenshot-only prompt builders for the desktop app.
 */

export const CODING_LANGUAGE_OPTIONS = [
  { id: "auto", label: "Auto (detect from screen)" },
  { id: "python", label: "Python" },
  { id: "javascript", label: "JavaScript" },
  { id: "typescript", label: "TypeScript" },
  { id: "java", label: "Java" },
  { id: "kotlin", label: "Kotlin" },
  { id: "cpp", label: "C++" },
  { id: "c", label: "C" },
  { id: "csharp", label: "C#" },
  { id: "go", label: "Go" },
  { id: "rust", label: "Rust" },
  { id: "ruby", label: "Ruby" },
  { id: "swift", label: "Swift" },
];

export function normalizeCodingLanguage(value) {
  const id = String(value ?? "auto").trim().toLowerCase();
  if (id === "auto") return "auto";
  return CODING_LANGUAGE_OPTIONS.some((option) => option.id === id) ? id : "auto";
}

export function codingLanguageLabel(value) {
  const id = normalizeCodingLanguage(value);
  return CODING_LANGUAGE_OPTIONS.find((option) => option.id === id)?.label || "Auto";
}

function languageInstruction(codingLanguage) {
  const lang = normalizeCodingLanguage(codingLanguage);
  if (lang === "auto") {
    return "- Infer the **programming language** visible in the screenshot (editor, syntax highlighting, problem statement). Default to Python only if unclear.";
  }
  const label = codingLanguageLabel(lang);
  return `- Use **${label}** for all code. Prefer what is visible on screen when it clearly differs; when ambiguous or not shown, use **${label}**.`;
}

function codeBlockLanguageNote(codingLanguage) {
  const lang = normalizeCodingLanguage(codingLanguage);
  if (lang === "auto") {
    return "in the language visible on screen (or Python if unclear)";
  }
  const label = codingLanguageLabel(lang);
  return `in **${label}** (prefer the visible editor language when it clearly differs)`;
}

function buildCompileRules(codingLanguage = "auto") {
  const lang = normalizeCodingLanguage(codingLanguage);
  const kotlinRules =
    lang === "auto" || lang === "kotlin"
      ? `- **Kotlin:** Always specify generic type arguments — \`mutableListOf<Int>()\`, \`ArrayDeque<Int>()\`, \`HashMap<String, Int>()\` — never bare \`mutableListOf()\` or \`arrayOf()\` when types are required.
`
      : "";
  return `- **Compile-ready code (mandatory):** Every code block must compile and run as-is. Mentally compile-check before outputting.
${languageInstruction(codingLanguage)}
${kotlinRules}- **Comparison operators:** Write \`>\`, \`<\`, \`>=\`, \`<=\` explicitly — never omit them.
- **Generics:** Preserve all angle-bracket type parameters in Java, Kotlin, C++, C#, TypeScript, Rust, etc.
- **No markup in code:** Raw source only — no HTML tags, no markdown, no entities inside fences.`;
}

function buildInterviewVoice(codingLanguage = "auto") {
  return `How to answer:
- **Start with a Summary at the very top** — before any walkthrough. List every approach you'll discuss (brute force through optimal). For each: approach name, **Time O(…)**, **Space O(…)**, and a one-line idea. Use a compact markdown bullet list or table, then continue below.
- Speak like a strong candidate in a live interview — natural, flowing prose, not bullet-point templates.
- After the Summary, cover **every approach listed there, in the same order** — do not skip any and do not reorder.
- For **each** approach: explain the idea and trade-offs in flowing prose, then provide **complete working code** ${codeBlockLanguageNote(codingLanguage)} in its own fenced code block. Use a short heading (approach name) before each section so blocks are easy to find.
- Build from naive/brute-force through better to optimal organically; each step gets both explanation **and** code — not just the final approach.
- Mention edge cases briefly after the last approach; **do not** write a full test harness here — a separate **Tests** tab will hold runnable assertions.
- No length limit — be as thorough as the problem requires.
- **Code blocks:** ONLY raw, compilable source code. No HTML, markdown, or markup inside code.
${buildCompileRules(codingLanguage)}`;
}

function buildCodingTestsVoice(codingLanguage = "auto") {
  const lang = normalizeCodingLanguage(codingLanguage);
  const languageHint =
    lang === "auto"
      ? "Use the testing style natural to the solution language (e.g. Python `assert` script, JUnit, Jest-style asserts, Go `testing`, etc.)."
      : `Use the testing style natural to **${codingLanguageLabel(lang)}** (e.g. standard asserts or test framework for that language).`;
  return `How to answer (Tests tab only):
- **First**, before any code, list every test case as raw input → expected output. Use a compact markdown table (Case | Input | Expected Output) or a plain \`input → output\` bullet list. Keep values literal and copy-pasteable — no code syntax or assertions in this part.
- **Then** output **runnable test code** covering exactly those cases, that the candidate can paste into an editor or REPL to verify the solution.
- ${languageHint}
- Cover typical cases, edge cases (empty/single element, boundaries), and any examples visible on screen.
- Call the **final (optimal) solution** from the Solution tab — if multiple code blocks exist, test the last one unless the problem clearly specifies otherwise.
- Keep prose minimal — the raw input/output list first, then the code block(s). No interview walkthrough or re-explaining the algorithm.
${buildCompileRules(codingLanguage)}`;
}

function sourceNoteForMode({ captureMode, displayLabel, pageContent }) {
  const body = (pageContent || "").trim() || "(empty)";
  if (captureMode === "browser") {
    return `Structured page content from the candidate's browser tab is provided below — title, URL, visible text, editor source, and HTML. Use it to reconstruct the problem, editor code, and UI state.

Tab: ${displayLabel || "browser tab"}

Page content:
${body}`;
  }
  return `A screenshot of the candidate's monitor is attached — read the problem statement, editor code, test cases, and any visible UI from the image.

Monitor: ${displayLabel || "primary display"}`;
}

function followUpSourceNoteForMode({ captureMode, displayLabel, pageContent }) {
  const body = (pageContent || "").trim() || "(empty)";
  if (captureMode === "browser") {
    return `Tab: ${displayLabel || "browser tab"}

Page content:
${body}`;
  }
  return `A fresh screenshot of the candidate's monitor is attached.

Monitor: ${displayLabel || "primary display"}`;
}

export function buildCodingPrompt({
  prevResponse,
  isDelta,
  displayLabel,
  pageContent,
  captureMode,
  codingLanguage = "auto",
}) {
  const prev = (prevResponse || "").trim() || "(none)";
  const deltaNote = isDelta
    ? "The user clicked Refresh — focus on what changed and update your walkthrough.\n\n"
    : "";

  const sourceNote = sourceNoteForMode({ captureMode, displayLabel, pageContent });

  return `You are helping a candidate during a live coding interview.

${deltaNote}${sourceNote}

Your previous guidance (may be stale):
${prev}

${buildInterviewVoice(codingLanguage)}

Walk through every summarized approach in order — each with explanation and its own complete code block. Keep the Summary block with Big O time and space at the very top.`;
}

export function buildCodingClarifyingQuestionsPrompt({ displayLabel, pageContent, captureMode }) {
  const sourceNote = sourceNoteForMode({ captureMode, displayLabel, pageContent });

  return `You are helping a candidate at the very START of a live **coding** interview — before any solving.

${sourceNote}

Output ONLY 4–6 clarifying questions you'd ask the interviewer. One short line per question.

Rules:
- Markdown bullet list only (no headings, no code, no algorithms).
- Each bullet ≤ 12 words.
- Entire answer ≤ 80 words.
- Focus on I/O format, constraints, edge cases, empty input, duplicates, and bounds — not solutions.`;
}

export function buildCodingTestsPrompt({
  solutionResponse,
  displayLabel,
  pageContent,
  captureMode,
  codingLanguage = "auto",
}) {
  const sourceNote = sourceNoteForMode({ captureMode, displayLabel, pageContent });
  const solution = (solutionResponse || "").trim() || "(none)";

  return `You are helping a candidate during a live coding interview.

${sourceNote}

The **Solution** tab already contains a summary, walkthrough, and code for each approach (brute force through optimal):

${solution}

Your ONLY job now: write a **Tests** tab with copy-paste runnable test cases (assertions) against that solution.

${buildCodingTestsVoice(codingLanguage)}`;
}

export function buildCodingFollowUpPrompt({
  history,
  userPrompt,
  displayLabel,
  pageContent,
  captureMode,
  codingLanguage = "auto",
}) {
  const sourceNote = followUpSourceNoteForMode({ captureMode, displayLabel, pageContent });

  return `You are helping a candidate in a live coding interview. They asked a follow-up.

${sourceNote}

Prior conversation:
${history || "(none)"}

Follow-up question:
${userPrompt}

${buildInterviewVoice(codingLanguage)}

Answer the follow-up in the same spoken, step-by-step style.`;
}

export function buildSimpleFollowUpPrompt({ userPrompt, interviewMode, codingLanguage = "auto" }) {
  const question = (userPrompt || "").trim();
  if (interviewMode === "system_design") {
    return `Answer this system design interview follow-up. Use clear prose and diagrams only if essential. No programming code.

${question}`;
  }
  return `Answer this coding interview follow-up.

${question}

${buildInterviewVoice(codingLanguage)}`;
}

export function buildClarifyingQuestionsPrompt({ displayLabel, pageContent, captureMode }) {
  const sourceNote = sourceNoteForMode({ captureMode, displayLabel, pageContent });

  return `You are helping a candidate at the very START of a live system design interview — before any design work.

${sourceNote}

Output ONLY 4–6 clarifying questions you'd ask the interviewer. One short line per question.

Rules:
- Markdown bullet list only (no headings, no Mermaid, no tables, no architecture).
- Each bullet ≤ 12 words.
- Entire answer ≤ 80 words.
- Focus on scope, scale, users, constraints, and success metrics — not solutions.`;
}

export function buildSystemDesignSectionPrompt({
  section,
  prevResponse,
  isDelta,
  displayLabel,
  sectionGuide,
  sectionLabel,
  pageContent,
  captureMode,
}) {
  const prev = (prevResponse || "").trim() || "(none)";
  const deltaNote = isDelta
    ? "The user clicked Refresh — focus on what changed and update this section.\n\n"
    : "";

  const sourceNote = sourceNoteForMode({ captureMode, displayLabel, pageContent });

  return `You are helping a candidate during a live SYSTEM DESIGN interview.

${deltaNote}${sourceNote}

Your previous guidance for this section (may be stale):
${prev}

${sectionGuide}

${SYSTEM_DESIGN_RESPONSE_FORMAT}

How to answer:
- Speak like a strong candidate in a live system design interview — clear, structured prose.
- Do NOT include programming code or algorithm implementations. No language-specific snippets.
- Use bullet lists, numbered steps, and comparison tables where helpful (mostly in Details).
- Use Mermaid diagrams in \`\`\`mermaid fences for architecture, data flow, ER/object models, and component diagrams.
- Reference details visible in the screenshot.
- Be interview-ready — what you'd say out loud while drawing on a whiteboard.

Respond with content for the "${sectionLabel}" section only.`;
}

export function buildSystemDesignFollowUpPrompt({
  section,
  history,
  userPrompt,
  displayLabel,
  sectionLabel,
  pageContent,
  captureMode,
}) {
  const sourceNote = followUpSourceNoteForMode({ captureMode, displayLabel, pageContent });

  return `You are helping a candidate in a live SYSTEM DESIGN interview. They asked a follow-up.

${sourceNote}

Prior conversation:
${history || "(none)"}

Follow-up question:
${userPrompt}

Focus this answer on the "${sectionLabel}" section.

${SYSTEM_DESIGN_RESPONSE_FORMAT}

How to answer:
- Speak like a strong candidate in a live system design interview — clear, structured prose.
- Do NOT include programming code or algorithm implementations.
- Use Mermaid diagrams where helpful.
- Reference details visible in the screenshot.

Answer the follow-up without programming code snippets.`;
}

export const SYSTEM_DESIGN_RESPONSE_FORMAT = `Response structure (mandatory — every section):
Use exactly these two level-2 headings in this order:

## On the whiteboard
The sketchable 1–3 minute version: 3–6 short bullets max, round numbers, one small diagram at most. No tables. What you'd draw while talking.

## Details
Fuller expansion below: tables, extra diagrams, trade-offs, edge cases, and anything from this section that would not fit on a whiteboard. Do not repeat whiteboard bullets verbatim — add new depth.`;

export const SYSTEM_DESIGN_SECTIONS = [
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

export const SYSTEM_DESIGN_LABELS = {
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

export const SYSTEM_DESIGN_ICONS = {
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

export const SYSTEM_DESIGN_INSTRUCTIONS = {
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

export function sectionLabel(section) {
  const icon = SYSTEM_DESIGN_ICONS[section] || "";
  const name = SYSTEM_DESIGN_LABELS[section] || section;
  return icon ? `${icon} ${name}` : name;
}

export function sanitizeSystemDesignResponse(text) {
  if (!text) return text;
  return text.replace(/```(\w*)\n?([\s\S]*?)```/g, (full, lang) => {
    const normalized = (lang || "").trim().toLowerCase();
    if (normalized === "mermaid" || normalized === "" || normalized === "json") return full;
    const label = normalized || "code";
    return `[${label} block omitted in system design mode]`;
  });
}

export function sanitizeCodingResponse(text) {
  if (!text) return text;
  return text.replace(/```(\w*)\n?([\s\S]*?)```/g, (full, lang, body) => {
    const normalized = (lang || "").trim().toLowerCase();
    if (!normalized || normalized === "mermaid") return full;
    const cleaned = body
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
    return `\`\`\`${lang}\n${cleaned}\`\`\``;
  });
}
