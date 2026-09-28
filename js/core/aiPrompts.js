import {
  bm25Rank,
  estimateTokens,
  locateQuotePage,
  normalizeWhitespace,
  splitSentences,
} from "./aiText.js";
import { clampInt, formatQuestionsText, rankSentences } from "./aiEngines/basic.js";

export const MAX_SUMMARY_PARTS = 8;
const MAX_TRANSLATE_PARTS = 6;
/** Headroom for the ~4 chars/token estimate: dense medical/technical text runs closer to 3.5. */
const BUDGET_SAFETY = 0.85;
const INSTRUCTION_TOKENS = 350;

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

/** Evenly spaced picks so long documents are covered end to end, not just page 1. */
export function spreadPick(items, n) {
  if (items.length <= n) return items.slice();
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(items[Math.floor((i * items.length) / n)]);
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
export function spreadPassages(pages, budgetTokens) {
  const windows = passageWindows(pages, 4);
  const perWindow = Math.max(
    1,
    windows.reduce((n, w) => n + estimateTokens(w.text), 0) / Math.max(1, windows.length),
  );
  const target = Math.max(1, Math.floor(budgetTokens / (perWindow + 4)));
  const picked = [];
  let used = 0;
  for (const w of spreadPick(windows, target)) {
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
  questions: (count, order) => {
    const orderText =
      order === 1
        ? "1st-order questions: recall and definitions (what is, define, name, list)."
        : order === 2
          ? "2nd-order questions: explain, compare, and mechanism (how and why ideas connect)."
          : "3rd-order questions: apply, predict, and what-if (use the ideas in a new scenario).";
    return [
      `Write exactly ${count} study questions from the document excerpts. They must be ${orderText}`,
      'Mostly use type "short" (short answer). You may include some "mcq" (4 choices; answer is the exact text of the correct choice) and "truefalse" (answer is "True" or "False").',
      "Every question must be answerable from the excerpts. For each one, give sourcePage (the number from the [Page N] marker the answer comes from) and sourceText (a short exact quote copied from that page).",
      'Reply with JSON only, in this form: {"questions":[{"type":"short","prompt":"...","answer":"...","choices":[],"sourcePage":1,"sourceText":"..."}]}',
    ].join("\n");
  },
};

export const QUESTIONS_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["short", "mcq", "truefalse"] },
          prompt: { type: "string" },
          answer: { type: "string" },
          choices: { type: "array", items: { type: "string" } },
          sourcePage: { type: "integer" },
          sourceText: { type: "string" },
        },
        required: ["type", "prompt", "answer", "sourcePage", "sourceText"],
      },
    },
  },
  required: ["questions"],
};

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
export function parseQuestionsReply(raw, { order, count, pages }) {
  const obj = extractJsonObject(raw);
  const list = Array.isArray(obj?.questions) ? obj.questions : Array.isArray(obj) ? obj : null;
  const source = list || parseNumberedQuestions(raw);
  const questions = [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const prompt = normalizeWhitespace(item.prompt || item.question);
    if (!prompt) continue;
    const type = ["short", "mcq", "truefalse"].includes(item.type) ? item.type : "short";
    const choices = Array.isArray(item.choices) ? item.choices.map((c) => normalizeWhitespace(c)).filter(Boolean) : [];
    const sourceText = normalizeWhitespace(item.sourceText);
    const claimed = Number.isFinite(Number(item.sourcePage)) ? Number(item.sourcePage) : null;
    const verifiedPage = sourceText ? locateQuotePage(sourceText, pages, claimed) : null;
    questions.push({
      order,
      type: type === "mcq" && choices.length < 2 ? "short" : type,
      prompt,
      answer: normalizeWhitespace(item.answer),
      ...(type === "mcq" && choices.length >= 2 ? { choices } : {}),
      sourcePage: verifiedPage,
      sourceText: verifiedPage ? sourceText : "",
    });
    if (questions.length >= count) break;
  }
  return { questions, structured: Boolean(list) };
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

async function questions({ engine, pages, order, count, onProgress, signal }) {
  const qOrder = clampInt(order, 1, 3, 1);
  const qCount = clampInt(count, 1, 20, 5);
  const budget = inputBudget(engine.contextTokens, 250 * qCount + 200);
  const excerpts = spreadPassages(pages, budget);
  onProgress?.({ phase: "generating", message: "Writing questions…" });
  const raw = await engine.chat({
    system: PROMPTS.questions(qCount, qOrder),
    user: `Document excerpts:\n${excerpts}`,
    signal,
    json: true,
    schema: QUESTIONS_SCHEMA,
  });
  const { questions: parsed, structured } = parseQuestionsReply(raw, { order: qOrder, count: qCount, pages });
  if (!parsed.length) {
    return { text: String(raw || "").trim() || "The model returned no questions.", questions: [], order: qOrder };
  }
  return {
    text: formatQuestionsText(qOrder, parsed),
    questions: parsed,
    order: qOrder,
    note: structured ? "" : "The model didn't return structured questions, so its numbered list was used.",
  };
}

/**
 * Run one action on a language-model engine.
 * @param {object} args
 * @param {{ id: string, label: string, model?: string, contextTokens: number,
 *   chat: (req: { system: string, user: string, onToken?: Function, signal?: AbortSignal, json?: boolean, schema?: object }) => Promise<string> }} args.engine
 */
export async function runLlmAction({ action, engine, text, pages, question, targetLang, order, count, onToken, onProgress, signal }) {
  const ctx = { engine, text, pages, question, targetLang, order, count, onToken, onProgress, signal };
  if (action === "summarize") return summarize(ctx);
  if (action === "explain") return explain(ctx);
  if (action === "translate") return translate(ctx);
  if (action === "ask") return ask(ctx);
  if (action === "questions") return questions(ctx);
  throw new Error(`Unknown AI action: ${action}`);
}
