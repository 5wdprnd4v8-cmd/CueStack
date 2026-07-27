/**
 * Coding language preference helpers — shared by background worker prompts.
 */
const HRCCodingLanguages = (() => {
  const CODING_LANGUAGE_OPTIONS = [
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

  function normalizeCodingLanguage(value) {
    const id = String(value ?? "auto").trim().toLowerCase();
    if (id === "auto") return "auto";
    return CODING_LANGUAGE_OPTIONS.some((option) => option.id === id) ? id : "auto";
  }

  function codingLanguageLabel(value) {
    const id = normalizeCodingLanguage(value);
    return CODING_LANGUAGE_OPTIONS.find((option) => option.id === id)?.label || "Auto";
  }

  function languageInstruction(codingLanguage) {
    const lang = normalizeCodingLanguage(codingLanguage);
    if (lang === "auto") {
      return "- Use the **exact language** shown in the page editor (check [Editor Language] / editor source). Default to Python only if no editor language is visible.";
    }
    const label = codingLanguageLabel(lang);
    return `- Use **${label}** for all code. Prefer the page editor language when it clearly differs; when ambiguous or not shown, use **${label}**.`;
  }

  function codeBlockLanguageNote(codingLanguage) {
    const lang = normalizeCodingLanguage(codingLanguage);
    if (lang === "auto") {
      return "in the language on screen (or Python if unclear)";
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
${kotlinRules}- **Comparison operators:** Write \`>\`, \`<\`, \`>=\`, \`<=\` explicitly — never omit them (wrong: \`while (i  0)\`; right: \`while (i > 0)\`).
- **Generics:** Preserve all angle-bracket type parameters in Java, Kotlin, C++, C#, TypeScript, Rust, etc.
- **No markup in code:** Raw source only — no HTML tags, no markdown, no \`&lt;\`/\`&gt;\` entities inside fences.`;
  }

  function buildInterviewVoice(codingLanguage = "auto") {
    return `How to answer:
- **Start with a Summary at the very top** — before any walkthrough. List every approach you'll discuss (brute force through optimal). For each: approach name, **Time O(…)**, **Space O(…)**, and a one-line idea. Use a compact markdown bullet list or table, then continue below.
- Speak like a strong candidate in a live interview — natural, flowing prose, not bullet-point templates.
- After the Summary, cover **every approach listed there, in the same order** — do not skip any and do not reorder.
- For **each** approach: explain the idea and trade-offs in flowing prose ("First I'd try…", "That's O(n²) so let me improve…"), then provide **complete working code** ${codeBlockLanguageNote(codingLanguage)} in its own fenced code block. Use a short heading (approach name) before each section so blocks are easy to find.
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
- Call the **final (optimal) solution** from the Solution tab — if multiple code blocks exist, test the last one unless the problem clearly specifies otherwise. Add minimal imports or stubs only if needed to compile.
- Keep prose minimal — the raw input/output list first, then the code block(s). No interview walkthrough or re-explaining the algorithm.
${buildCompileRules(codingLanguage)}`;
  }

  return {
    CODING_LANGUAGE_OPTIONS,
    normalizeCodingLanguage,
    codingLanguageLabel,
    buildCompileRules,
    buildInterviewVoice,
    buildCodingTestsVoice,
  };
})();

if (typeof globalThis !== "undefined") {
  globalThis.HRCCodingLanguages = HRCCodingLanguages;
}
