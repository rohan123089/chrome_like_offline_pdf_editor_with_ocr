import {
  bm25Rank,
  estimateTokens,
  locateQuotePage,
  normalizeWhitespace,
  splitSentences,
} from "./aiText.js";
import {
  MAX_QUESTIONS,
  QUESTION_MIXES,
  batchPlan,
  clampInt,
  consumePlan,
  formatQuestionsText,
  rankSentences,
  typePlan,
} from "./aiEngines/basic.js";

export const MAX_SUMMARY_PARTS = 8;
const MAX_TRANSLATE_PARTS = 6;
/** Headroom for the ~4 chars/token estimate: dense medical/technical text runs closer to 3.5. */
const BUDGET_SAFETY = 0.85;
const INSTRUCTION_TOKENS = 350;
/** Characters kept from the student's own instructions for questions. */
export const MAX_INSTRUCTIONS = 600;

const LANGUAGE_NAMES = {
  es: "Spanish",
  fr: "French",
  de: "German",
  en: "English",
  pt: "Portuguese",
  it: "Italian",
};

export function abortError() {
  const err = new Error("Stopped.");
  err.name = "AbortError";
  return err;
}

export function isAbortError(err) {
  return err?.name === "AbortError";
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
}

/** Tokens of document text that fit alongside instructions and the reply. */
export function inputBudget(contextTokens, replyTokens) {
  return Math.max(400, Math.floor((contextTokens - replyTokens - INSTRUCTION_TOKENS) * BUDGET_SAFETY));
}

function splitLongText(text, maxTokens) {
  const parts = [];
  let current = "";
  const sentences = splitSentences(text);
  for (const sentence of sentences.length ? sentences : [text]) {
    let s = sentence;
    while (estimateTokens(s) > maxTokens) {
      const cut = maxTokens * 4;
      if (current) {
        parts.push(current);
        current = "";
      }
      parts.push(s.slice(0, cut));
      s = s.slice(cut);
    }
    if (current && estimateTokens(`${current} ${s}`) > maxTokens) {
      parts.push(current);
      current = s;
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Group pages into chunks that each fit `maxTokens`. Oversized pages are split on sentences.
 * @returns {Array<{ text: string, pageStart: number, pageEnd: number, segments: Array<{page:number,text:string}> }>}
 */
export function chunkPages(pages, maxTokens) {
  const segments = [];
  for (const p of pages) {
    if (estimateTokens(p.text) <= maxTokens) segments.push({ page: p.page, text: p.text });
    else for (const part of splitLongText(p.text, maxTokens)) segments.push({ page: p.page, text: part });
  }
  const chunks = [];
  let current = null;
  let used = 0;
  for (const seg of segments) {
    const cost = estimateTokens(seg.text) + 4;
    if (current && used + cost > maxTokens) {
      chunks.push(current);
      current = null;
      used = 0;
    }
    if (!current) current = { segments: [], pageStart: seg.page, pageEnd: seg.page };
    current.segments.push(seg);
    current.pageEnd = seg.page;
    used += cost;
  }
  if (current) chunks.push(current);
  return chunks.map((c) => ({ ...c, text: formatSegments(c.segments) }));
}

/** Render segments with `[Page N]` markers so the model can cite pages. */
export function formatSegments(segments) {
  const out = [];
  let lastPage = null;
  for (const seg of segments) {
    if (seg.page !== lastPage) {
      out.push(`[Page ${seg.page}]`);
      lastPage = seg.page;
    }
    out.push(seg.text);
  }
  return out.join("\n");
}

/** Shrink pages proportionally with extractive ranking so the whole document fits `targetTokens`. */
export function condensePages(pages, targetTokens) {
  const total = pages.reduce((n, p) => n + estimateTokens(p.text), 0);
  if (total <= targetTokens) return pages;
  const ratio = targetTokens / total;
  return pages
    .map((p) => {
      const sentences = splitSentences(p.text);
      if (sentences.length <= 1) return { page: p.page, text: p.text.slice(0, Math.max(200, Math.floor(p.text.length * ratio))) };
      const keep = Math.max(1, Math.floor(sentences.length * ratio));
      return { page: p.page, text: rankSentences(p.text, keep).join(" ") };
    })
    .filter((p) => p.text);
}

/**
 * Evenly spaced picks so long documents are covered end to end, not just page 1. `phase` (0–1)
 * shifts every pick by that fraction of the spacing, for a different but still even slice.
 */
export function spreadPick(items, n, phase = 0) {
  if (items.length <= n) return items.slice();
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(items[Math.floor(((i + phase) * items.length) / n) % items.length]);
  return out;
}

/** Sentence windows (~3 sentences) tagged with their page, used for retrieval. */
export function passageWindows(pages, sentencesPerWindow = 3) {
  const windows = [];
  for (const p of pages) {
    const sentences = splitSentences(p.text);
    if (!sentences.length) {
      windows.push({ page: p.page, text: p.text });
      continue;
    }
    for (let i = 0; i < sentences.length; i += sentencesPerWindow) {
      windows.push({ page: p.page, text: sentences.slice(i, i + sentencesPerWindow).join(" ") });
    }
  }
  return windows.map((w, order) => ({ ...w, order }));
}

/** BM25-ranked passages for `question` that fit `budgetTokens`, returned in document order. */
export function pickPassages(question, pages, budgetTokens) {
  const windows = passageWindows(pages);
  if (!windows.length) return { text: "", matched: false, segments: [] };
  const ranked = bm25Rank(
    question,
    windows.map((w) => w.text),
  );
  const order = ranked.length ? ranked.map((r) => windows[r.index]) : windows;
  const picked = [];
  let used = 0;
  for (const w of order) {
    const cost = estimateTokens(w.text) + 4;
    if (used + cost > budgetTokens) {
      if (picked.length) break;
      continue;
    }
    picked.push(w);
    used += cost;
  }
  picked.sort((a, b) => a.order - b.order);
  return { text: formatSegments(picked), matched: ranked.length > 0, segments: picked };
}

/** Passages spread across the document that fit `budgetTokens` (for question generation). */
export function spreadPassages(pages, budgetTokens, phase = 0) {
  const windows = passageWindows(pages, 4);
  const perWindow = Math.max(
    1,
    windows.reduce((n, w) => n + estimateTokens(w.text), 0) / Math.max(1, windows.length),
  );
  const target = Math.max(1, Math.floor(budgetTokens / (perWindow + 4)));
  const picked = [];
  let used = 0;
  for (const w of spreadPick(windows, target, phase)) {
    const cost = estimateTokens(w.text) + 4;
    if (used + cost > budgetTokens) break;
    picked.push(w);
    used += cost;
  }
  return formatSegments(picked);
}

function truncateToTokens(text, maxTokens) {
  const s = normalizeWhitespace(text);
  const maxChars = maxTokens * 4;
  return s.length <= maxChars ? s : `${s.slice(0, maxChars)}…`;
}

export const PROMPTS = {
  summarizeWhole:
    "You summarize documents for a busy reader. Using only the document text provided, write a clear summary: a one-sentence overview, then concise bullet points with the key facts, findings, and any numbers, dates, or definitions that matter. Do not invent anything that is not in the text.",
  summarizePart:
    "You are summarizing one part of a longer document. Using only this part, list its key points as short bullets. Keep specific facts, numbers, and definitions. Do not add an introduction or conclusion.",
  summarizeCombine:
    "Below are bullet-point notes from consecutive parts of one document. Merge them into a single clear summary: a one-sentence overview, then well-organized bullet points. Remove repetition. Do not add facts that are not in the notes.",
  explain:
    "Explain the user's selected text in plain language for a busy professional or student. Define technical terms briefly, explain what it means and why it matters, and keep it concise. Base the explanation on the text; if you add general background knowledge, say so.",
  translate: (lang) =>
    `Translate the user's text into ${lang}. Preserve meaning, numbers, and formatting. Return only the translation, with no notes or preamble.`,
  ask:
    "Answer the question using only the excerpts from the user's document. Each excerpt starts with a [Page N] marker; cite pages like (p. 3). If the excerpts do not contain the answer, say you could not find it in the document. Be concise.",
  /**
   * @param {number} count items in this reply
   * @param {1|2|3} order
   * @param {string[]} [relatedNotes]
   * @param {{ mix?: { mcq?: number, flashcard?: number, short?: number, truefalse?: number }, avoid?: string[], instructions?: string }} [opts]
   */
  questions: (count, order, relatedNotes = [], { mix = null, avoid = [], instructions = "" } = {}) => {
    const orderText =
      order === 1
        ? "1st-order questions: recall and definitions (what is, define, name, list)."
        : order === 2
          ? "2nd-order questions: explain, compare, and mechanism (how and why ideas connect)."
          : "3rd-order questions: apply, predict, and what-if (use the ideas in a new scenario).";
    const split = mix ? Object.entries(mix).filter(([, n]) => n > 0) : [["short", count]];
    const splitText = split.map(([t, n]) => `${n} "${t}"`).join(", ");
    const notes = relatedNotes.length
      ? [
          `The student's notes include these topics:\n${relatedNotes.map((t) => `- ${t}`).join("\n")}`,
          'For each question, set "related" to the titles (copied exactly, at most 2) of topics from that list that cover it, or [] if none fit.',
        ]
      : [];
    const avoidList = avoid.slice(-30).map((p) => `- ${p.length > 110 ? `${p.slice(0, 109)}…` : p}`);
    const wish = normalizeWhitespace(instructions).slice(0, MAX_INSTRUCTIONS).replace(/"/g, "'");
    return [
      `Write exactly ${count} study items from the document excerpts: ${splitText}. They must be ${orderText}`,
      ...(wish
        ? [`The student's instructions for these questions: "${wish}". Follow them closely (topic, style, wording, difficulty), but keep the item types and count above, and every item must still be answerable from the excerpts.`]
        : []),
      "Types:",
      '- "mcq": a question with exactly 4 choices. "answer" is copied exactly from the correct choice. The 3 wrong choices are plausible (the same kind of thing as the answer, from the same topic) but clearly wrong according to the excerpts.',
      '- "flashcard": "prompt" is the front (a term or cue) and "answer" is the back (the definition or explanation, one or two sentences). "choices" is [].',
      '- "short": a question with a short written answer. "choices" is [].',
      '- "truefalse": a statement; "answer" is "True" or "False". "choices" is [].',
      "Every item must be answerable from the excerpts. For each one, give sourcePage (the number from the [Page N] marker the answer comes from) and sourceText (a short exact quote copied from that page).",
      ...notes,
      ...(avoidList.length ? ["These were already asked; write different ones:", ...avoidList] : []),
      "Examples of the format (about a different topic; write yours about the excerpts):",
      '{"type":"mcq","prompt":"Which hormone raises blood glucose between meals?","answer":"Glucagon","choices":["Insulin","Glucagon","Somatostatin","Amylin"],"sourcePage":3,"sourceText":"Glucagon raises blood glucose"}',
      '{"type":"flashcard","prompt":"Gluconeogenesis","answer":"Making new glucose from non-carbohydrate sources such as lactate and amino acids.","choices":[],"sourcePage":4,"sourceText":"Gluconeogenesis makes new glucose"}',
      '{"type":"truefalse","prompt":"Insulin is secreted by pancreatic alpha cells.","answer":"False","choices":[],"sourcePage":2,"sourceText":"beta cells secrete insulin"}',
      relatedNotes.length
        ? `Reply with JSON only, in this form: {"questions":[ ...${count} items, each also with "related":[] ]}`
        : `Reply with JSON only, in this form: {"questions":[ ...${count} items ]}`,
    ].join("\n");
  },
};

export const QUESTION_TYPES = ["short", "mcq", "truefalse", "flashcard"];

/** Reply schema; `count` pins the array length (minItems = maxItems) so small models don't stop at one. */
export function questionsSchema(count = 0, types = QUESTION_TYPES) {
  const list = {
    type: "array",
    items: {
      type: "object",
      properties: {
        type: { type: "string", enum: types },
        prompt: { type: "string" },
        answer: { type: "string" },
        choices: { type: "array", items: { type: "string" }, maxItems: 4 },
        sourcePage: { type: "integer" },
        sourceText: { type: "string" },
        related: { type: "array", items: { type: "string" }, maxItems: 2 },
      },
      required: ["type", "prompt", "answer", "choices", "sourcePage", "sourceText"],
    },
  };
  if (count > 0) Object.assign(list, { minItems: count, maxItems: count });
  return { type: "object", properties: { questions: list }, required: ["questions"] };
}

export const QUESTIONS_SCHEMA = questionsSchema();

/**
 * Complete question objects from a reply that was cut off mid-JSON (the token limit hit),
 * found by brace matching inside the `questions` array.
 */
export function salvageQuestionObjects(raw) {
  const text = String(raw || "");
  const key = text.search(/"questions"\s*:\s*\[/);
  let i = key >= 0 ? text.indexOf("[", key) + 1 : text.indexOf("[") + 1;
  if (i <= 0) return [];
  const out = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        try {
          out.push(JSON.parse(text.slice(start, i + 1)));
        } catch {
          /* a malformed object: skip it, keep the rest */
        }
        start = -1;
      }
    } else if (ch === "]" && depth === 0) break;
  }
  return out;
}

function extractJsonObject(raw) {
  const text = String(raw || "").trim();
  try {
    return JSON.parse(text);
  } catch {
    /* fall through */
  }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* fall through */
    }
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  return null;
}

function parseNumberedQuestions(raw) {
  const questions = [];
  let current = null;
  for (const line of String(raw || "").split(/\r?\n/)) {
    const q = line.match(/^\s*(?:Q\s*)?(\d+)[.):]\s+(.*\S)/i);
    if (q) {
      if (current) questions.push(current);
      current = { type: "short", prompt: q[2].replace(/^\*+|\*+$/g, "").trim(), answer: "" };
      continue;
    }
    const a = line.match(/^\s*(?:[-*]\s*)?(?:\*\*)?answer(?:\*\*)?\s*[:\-]\s*(.*\S)/i);
    if (a && current) current.answer = a[1].trim();
  }
  if (current) questions.push(current);
  return questions.filter((q) => q.prompt);
}

/**
 * Turn a model reply into validated structured questions. Quotes that don't appear in the
 * document are dropped (with their page), because small models invent them.
 */
function looseKey(text) {
  return normalizeWhitespace(text).toLowerCase().replace(/[^a-z0-9 ]+/g, "").trim();
}

/** The choice an MCQ answer names: exact text, or a letter ("B", "B) Glucagon"); null when it names none. */
function matchChoice(answer, choices) {
  const a = looseKey(answer);
  const exact = choices.find((c) => looseKey(c) === a);
  if (exact) return exact;
  const letter = /^\s*\(?([A-D])(?:[).:]|\s|$)/i.exec(String(answer || ""));
  return letter ? choices["ABCD".indexOf(letter[1].toUpperCase())] || null : null;
}

/** Same question asked twice (exact, or ≥85% of the same words). */
export function isDuplicatePrompt(prompt, existing) {
  const key = looseKey(prompt);
  const words = new Set(key.split(" ").filter((w) => w.length > 2));
  return existing.some((other) => {
    const k = looseKey(other);
    if (k === key) return true;
    const o = new Set(k.split(" ").filter((w) => w.length > 2));
    if (words.size < 3 || o.size < 3) return false;
    let shared = 0;
    for (const w of words) if (o.has(w)) shared += 1;
    return shared / (words.size + o.size - shared) >= 0.85;
  });
}

export function parseQuestionsReply(raw, { order, count, pages, relatedNotes = [] }) {
  const allowed = new Map(relatedNotes.map((t) => [normalizeWhitespace(t).toLowerCase(), t]));
  const obj = extractJsonObject(raw);
  let list = Array.isArray(obj?.questions) ? obj.questions : Array.isArray(obj) ? obj : null;
  let salvaged = false;
  if (!list) {
    const partial = salvageQuestionObjects(raw);
    if (partial.length) {
      list = partial;
      salvaged = true;
    }
  }
  const source = list || parseNumberedQuestions(raw);
  const questions = [];
  let rejected = 0;
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const prompt = normalizeWhitespace(item.prompt || item.question || item.front);
    if (!prompt) continue;
    const type = QUESTION_TYPES.includes(item.type) ? item.type : "short";
    let answer = normalizeWhitespace(item.answer ?? item.back);
    const choices = Array.isArray(item.choices) ? item.choices.map((c) => normalizeWhitespace(c)).filter(Boolean) : [];
    if (type === "mcq") {
      const hit = choices.length === 4 && new Set(choices.map(looseKey)).size === 4 ? matchChoice(answer, choices) : null;
      if (!hit) {
        rejected += 1;
        continue;
      }
      answer = hit;
    }
    if (type === "flashcard" && !answer) {
      rejected += 1;
      continue;
    }
    if (type === "truefalse") {
      if (/^t(rue)?\.?$/i.test(answer)) answer = "True";
      else if (/^f(alse)?\.?$/i.test(answer)) answer = "False";
    }
    const sourceText = normalizeWhitespace(item.sourceText);
    const claimed = Number.isFinite(Number(item.sourcePage)) ? Number(item.sourcePage) : null;
    const verifiedPage = sourceText ? locateQuotePage(sourceText, pages, claimed) : null;
    const related = Array.isArray(item.related)
      ? [...new Set(item.related.map((t) => allowed.get(normalizeWhitespace(t).toLowerCase())).filter(Boolean))].slice(0, 2)
      : [];
    questions.push({
      order,
      type,
      prompt,
      answer,
      ...(type === "mcq" ? { choices } : {}),
      sourcePage: verifiedPage,
      sourceText: verifiedPage ? sourceText : "",
      ...(related.length ? { related } : {}),
    });
    if (questions.length >= count) break;
  }
  return { questions, structured: Boolean(list), salvaged, rejected };
}

async function summarize({ engine, pages, onToken, onProgress, signal }) {
  const budget = inputBudget(engine.contextTokens, 800);
  const total = pages.reduce((n, p) => n + estimateTokens(p.text), 0);
  if (total <= budget) {
    onProgress?.({ phase: "generating", message: "Writing summary…" });
    const text = await engine.chat({
      system: PROMPTS.summarizeWhole,
      user: formatSegments(pages.map((p) => ({ page: p.page, text: p.text }))),
      onToken,
      signal,
    });
    return { text };
  }

  let working = pages;
  let condensed = false;
  if (total > budget * MAX_SUMMARY_PARTS) {
    working = condensePages(pages, Math.floor(budget * MAX_SUMMARY_PARTS * 0.9));
    condensed = true;
  }
  let chunks = chunkPages(working, budget);
  if (chunks.length > MAX_SUMMARY_PARTS) chunks = spreadPick(chunks, MAX_SUMMARY_PARTS);

  const notes = [];
  for (let i = 0; i < chunks.length; i += 1) {
    throwIfAborted(signal);
    onProgress?.({
      phase: "generating",
      step: i + 1,
      total: chunks.length,
      message: `Summarizing part ${i + 1} of ${chunks.length}…`,
    });
    const c = chunks[i];
    const partNotes = await engine.chat({ system: PROMPTS.summarizePart, user: c.text, signal });
    const range = c.pageStart === c.pageEnd ? `Page ${c.pageStart}` : `Pages ${c.pageStart}–${c.pageEnd}`;
    notes.push(`${range}:\n${partNotes.trim()}`);
  }
  throwIfAborted(signal);
  onProgress?.({ phase: "generating", message: "Combining the parts into one summary…" });
  const perNote = Math.floor(budget / Math.max(1, notes.length));
  const combinedInput = notes.map((n) => truncateToTokens(n, perNote)).join("\n\n");
  const text = await engine.chat({ system: PROMPTS.summarizeCombine, user: combinedInput, onToken, signal });
  const note = condensed
    ? "Long document: the key sentences from every page were summarized in parts, then combined."
    : `Summarized in ${chunks.length} parts, then combined.`;
  return { text, note };
}

async function explain({ engine, text, onToken, onProgress, signal }) {
  const budget = inputBudget(engine.contextTokens, 800);
  onProgress?.({ phase: "generating", message: "Explaining…" });
  const reply = await engine.chat({ system: PROMPTS.explain, user: truncateToTokens(text, budget), onToken, signal });
  return { text: reply, note: estimateTokens(text) > budget ? "Only the first part of a long selection was explained." : "" };
}

async function translate({ engine, text, targetLang, onToken, onProgress, signal }) {
  const lang = LANGUAGE_NAMES[targetLang] || targetLang || "Spanish";
  const budget = Math.max(300, Math.floor(inputBudget(engine.contextTokens, 0) / 2));
  let parts = splitLongText(normalizeWhitespace(text), budget);
  const truncated = parts.length > MAX_TRANSLATE_PARTS;
  if (truncated) parts = parts.slice(0, MAX_TRANSLATE_PARTS);
  let done = "";
  for (let i = 0; i < parts.length; i += 1) {
    throwIfAborted(signal);
    onProgress?.({
      phase: "generating",
      step: i + 1,
      total: parts.length,
      message: parts.length > 1 ? `Translating part ${i + 1} of ${parts.length}…` : "Translating…",
    });
    const prefix = done ? `${done}\n\n` : "";
    const piece = await engine.chat({
      system: PROMPTS.translate(lang),
      user: parts[i],
      signal,
      onToken: onToken ? (_delta, full) => onToken(null, `${prefix}${full}`) : undefined,
    });
    done = `${prefix}${piece.trim()}`;
  }
  return { text: done, note: truncated ? `Only the first ${MAX_TRANSLATE_PARTS} parts were translated.` : "" };
}

async function ask({ engine, pages, question, onToken, onProgress, signal }) {
  const budget = inputBudget(engine.contextTokens, 700);
  const picked = pickPassages(question, pages, budget);
  onProgress?.({ phase: "generating", message: "Answering…" });
  const text = await engine.chat({
    system: PROMPTS.ask,
    user: `Document excerpts:\n${picked.text}\n\nQuestion: ${question}`,
    onToken,
    signal,
  });
  return { text, note: picked.matched ? "" : "No passages matched your question's words, so the start of the document was used." };
}

/** Reply tokens per question (JSON keys, 4 choices, the quote) plus fixed overhead. */
export const TOKENS_PER_QUESTION = 220;
const REPLY_OVERHEAD = 100;
/** Format rules and the three examples on top of the base instructions. */
const QUESTION_PROMPT_TOKENS = 450;
const MAX_BATCH = 4;
const MIN_EXCERPT_TOKENS = 500;

export function replyTokensFor(n) {
  return TOKENS_PER_QUESTION * n + REPLY_OVERHEAD;
}

/** Largest batch (≤ 4) whose reply still leaves room for document excerpts in this context. */
export function questionBatchSize(contextTokens, extraTokens = 0) {
  for (let n = MAX_BATCH; n > 1; n -= 1) {
    const room = (contextTokens - replyTokensFor(n) - INSTRUCTION_TOKENS - QUESTION_PROMPT_TOKENS - extraTokens) * BUDGET_SAFETY;
    if (room >= MIN_EXCERPT_TOKENS) return n;
  }
  return 1;
}

/**
 * Questions in batches of up to 4, each with its own exact type split and a list of what was
 * already asked. Stops when `count` is reached, or after 2 batches in a row add nothing.
 */
async function questions({ engine, pages, order, count, types, relatedNotes, instructions = "", onProgress, signal }) {
  const qOrder = clampInt(order, 1, 3, 1);
  const qCount = clampInt(count, 1, MAX_QUESTIONS, 5);
  const mix = QUESTION_MIXES.includes(types) ? types : "short";
  const remaining = typePlan(qCount, mix);
  const notes = (Array.isArray(relatedNotes) ? relatedNotes : []).map((t) => normalizeWhitespace(t)).filter(Boolean).slice(0, 20);
  const notesTokens = estimateTokens(notes.join("\n")) + estimateTokens(String(instructions || "").slice(0, MAX_INSTRUCTIONS));
  const size = questionBatchSize(engine.contextTokens, notesTokens + 300);
  const collected = [];
  const asked = [];
  let emptyStreak = 0;
  let batches = 0;
  let structuredAny = false;
  let salvagedAny = false;
  let lastRaw = "";
  let failure = "";
  const maxBatches = Math.ceil(qCount / size) + 4;
  while (collected.length < qCount && emptyStreak < 2 && batches < maxBatches) {
    throwIfAborted(signal);
    const want = Math.min(size, qCount - collected.length);
    const split = batchPlan(remaining, want);
    const avoidTokens = estimateTokens(asked.slice(-30).join("\n"));
    const budget = inputBudget(engine.contextTokens, replyTokensFor(want) + QUESTION_PROMPT_TOKENS + notesTokens + avoidTokens);
    // A different slice of the document each batch (golden-ratio offsets), so batches don't overlap.
    const excerpts = spreadPassages(pages, budget, (batches * 0.618) % 1);
    onProgress?.({
      phase: "generating",
      step: collected.length,
      total: qCount,
      message: qCount > want || collected.length ? `Writing questions… ${collected.length}/${qCount}` : "Writing questions…",
    });
    let raw;
    try {
      raw = await engine.chat({
        system: PROMPTS.questions(want, qOrder, notes, { mix: split, avoid: asked, instructions }),
        user: `Document excerpts:\n${excerpts}`,
        signal,
        json: true,
        schema: questionsSchema(want, QUESTION_TYPES),
        maxTokens: replyTokensFor(want),
      });
    } catch (err) {
      if (isAbortError(err) || signal?.aborted || !collected.length) throw err;
      failure = err?.message || String(err);
      break;
    }
    batches += 1;
    lastRaw = raw;
    const parsed = parseQuestionsReply(raw, { order: qOrder, count: want, pages, relatedNotes: notes });
    structuredAny ||= parsed.structured;
    salvagedAny ||= parsed.salvaged;
    let added = 0;
    for (const q of parsed.questions) {
      if (collected.length >= qCount) break;
      if (isDuplicatePrompt(q.prompt, asked)) continue;
      collected.push(q);
      asked.push(q.prompt);
      consumePlan(remaining, q.type);
      added += 1;
    }
    emptyStreak = added ? 0 : emptyStreak + 1;
  }
  // Throwing lets Auto fall back (built-in model, then Quick) instead of showing the raw reply.
  if (!collected.length) {
    const peek = String(lastRaw || "").trim().slice(0, 60).replace(/\s+/g, " ");
    throw new Error(peek ? `the reply had no usable questions ("${peek}${String(lastRaw).trim().length > 60 ? "…" : ""}")` : "the model returned no questions");
  }
  const notesOut = [];
  if (!structuredAny) notesOut.push("The model didn't return structured questions, so its numbered list was used.");
  if (salvagedAny) notesOut.push("A reply was cut off; the complete questions in it were kept.");
  if (collected.length < qCount) notesOut.push(`Got ${collected.length} of ${qCount}${failure ? ` (${failure})` : ": the model ran out of new questions for these pages"}.`);
  return {
    text: formatQuestionsText(qOrder, collected),
    questions: collected,
    order: qOrder,
    note: notesOut.join(" "),
  };
}

/**
 * Run one action on a language-model engine.
 * @param {object} args
 * @param {{ id: string, label: string, model?: string, contextTokens: number,
 *   chat: (req: { system: string, user: string, onToken?: Function, signal?: AbortSignal, json?: boolean, schema?: object }) => Promise<string> }} args.engine
 */
export async function runLlmAction({ action, engine, text, pages, question, targetLang, order, count, types, relatedNotes, instructions, onToken, onProgress, signal }) {
  const ctx = { engine, text, pages, question, targetLang, order, count, types, relatedNotes, instructions, onToken, onProgress, signal };
  if (action === "summarize") return summarize(ctx);
  if (action === "explain") return explain(ctx);
  if (action === "translate") return translate(ctx);
  if (action === "ask") return ask(ctx);
  if (action === "questions") return questions(ctx);
  throw new Error(`Unknown AI action: ${action}`);
}
