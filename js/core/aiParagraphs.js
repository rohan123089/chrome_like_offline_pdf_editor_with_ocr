/**
 * Local-AI paragraph regrouping for Markdown notes. The model never writes note text: it gets
 * the sentences of a run of plain paragraphs, numbered, and answers only with the numbers that
 * start a paragraph. Paragraphs are rebuilt from the original sentences, so every word stays as
 * written (checked again before a run is replaced). Headings, lists, quotes, code and tables are
 * outside the runs and never move. The rule-based tidy (mdTidy.js) runs first.
 */

import { proseRuns, tidyMarkdown } from "./mdTidy.js";
import { describeEngine, resolveEngine } from "./ai.js";

const ABBREV = new Set(["e.g", "i.e", "vs", "etc", "dr", "mr", "mrs", "ms", "st", "fig", "figs", "approx", "no", "cf", "al", "inc", "jr", "sr", "mt", "resp", "ca", "esp"]);
const PROMPT_WORDS_PER_SENTENCE = 45;
const MIN_SENTENCES = 3;

export const REGROUP_PROMPT = `You decide where paragraphs break in study notes.
You receive numbered sentences, in order, from one section of a note. Group consecutive sentences into paragraphs so each paragraph develops one idea:
- Start a new paragraph where the topic or focus shifts (a new organism, mechanism, comparison, step, or example).
- Keep a sentence together with the sentences it explains, qualifies, or continues.
- Most paragraphs should be 2 to 6 sentences. Use a one-sentence paragraph only for a sentence that truly stands alone.
- Never reorder or rewrite anything; you only choose break points.
Reply with JSON only: {"starts": [...]} listing, in increasing order, the number of every sentence that begins a paragraph. The list must include 1.`;

const STARTS_SCHEMA = {
  type: "object",
  properties: { starts: { type: "array", items: { type: "integer" } } },
  required: ["starts"],
};

/** Sentences of one paragraph as exact substrings (trailing space dropped). */
export function splitSentences(text) {
  const src = String(text || "");
  const out = [];
  let from = 0;
  for (const m of src.matchAll(/[.!?]+["'”’)\]*_]*\s+/gu)) {
    const end = m.index + m[0].length;
    if (!/^["'“‘(\[*_]*[\p{Lu}\p{N}]/u.test(src.slice(end))) continue;
    const before = src.slice(from, m.index);
    if (m[0][0] === ".") {
      const word = (/(\S+)$/.exec(before)?.[1] || "").replace(/^[("'“‘[*_]+/, "").toLowerCase();
      if (ABBREV.has(word) || /^\p{L}$/u.test(word) || /\.\p{L}$/u.test(word)) continue;
    }
    const head = src.slice(0, m.index);
    if ((head.match(/\[\[/g) || []).length > (head.match(/\]\]/g) || []).length) continue;
    if ((head.match(/`/g) || []).length % 2) continue;
    out.push(src.slice(from, end).trimEnd());
    from = end;
  }
  const rest = src.slice(from).trim();
  if (rest) out.push(rest);
  return out;
}

const squash = (s) => s.replace(/\s+/g, " ").trim();

function promptLine(sentence, i) {
  const words = sentence.split(/\s+/);
  const shown = words.length > PROMPT_WORDS_PER_SENTENCE ? `${words.slice(0, PROMPT_WORDS_PER_SENTENCE).join(" ")} …` : sentence;
  return `${i + 1}. ${shown}`;
}

/** Paragraph-start numbers from a reply, or null if it has none. Always includes 1. */
export function parseStarts(raw, count) {
  const text = String(raw || "");
  let list = null;
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a >= 0 && b > a) {
    try {
      const obj = JSON.parse(text.slice(a, b + 1));
      list = Array.isArray(obj?.starts) ? obj.starts : null;
    } catch {
      /* fall through to a bare list */
    }
  }
  if (!list) {
    const m = /\[([\d,\s]*)\]/.exec(text);
    if (m) list = m[1].split(",");
  }
  if (!list) return null;
  const set = new Set(list.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= count));
  set.add(1);
  return [...set].sort((x, y) => x - y);
}

/** Answers that don't group anything (every sentence alone, or one wall of text) are ignored. */
function usable(starts, count) {
  if (!starts) return false;
  if (count >= 4 && starts.length === count) return false;
  if (count >= 10 && starts.length === 1) return false;
  return true;
}

function group(sentences, starts) {
  const out = [];
  starts.forEach((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] - 1 : sentences.length;
    out.push(sentences.slice(s - 1, end).join(" "));
  });
  return out;
}

/** Splits a run's paragraphs into prompt-sized chunks, breaking only at existing paragraph breaks. */
function chunkParagraphs(paragraphs, wordBudget) {
  const chunks = [];
  let cur = [];
  let words = 0;
  for (const p of paragraphs) {
    const n = p.split(/\s+/).length;
    if (cur.length && words + n > wordBudget) {
      chunks.push(cur);
      cur = [];
      words = 0;
    }
    cur.push(p);
    words += n;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function runsOf(text) {
  const lines = text.split("\n");
  return proseRuns(text).map((r) => ({ ...r, paragraphs: r.lines.map((i) => lines[i]) }));
}

/** Whether the note has any run of plain paragraphs long enough to regroup. */
export function canRegroup(body) {
  return runsOf(tidyMarkdown(body).text).some((r) => r.paragraphs.flatMap(splitSentences).length >= MIN_SENTENCES);
}

/**
 * @param {string} body note body (no frontmatter), "\n" line endings
 * @param {{ engine: { chat: Function, contextTokens?: number }, signal?: AbortSignal,
 *   onProgress?: (p: { step: number, total: number, message: string }) => void }} opts
 * @returns {Promise<{ text: string, changed: boolean, before: number, after: number, skipped: number }>}
 */
export async function regroupParagraphs(body, { engine, signal, onProgress } = {}) {
  const tidied = tidyMarkdown(body).text;
  const ctx = Number(engine.contextTokens) || 4096;
  const wordBudget = Math.max(300, Math.min(2500, Math.floor((ctx - 700) * 0.6)));
  const runs = runsOf(tidied).map((r) => ({ ...r, chunks: chunkParagraphs(r.paragraphs, wordBudget) }));
  const jobs = runs.flatMap((r) => r.chunks).filter((c) => c.flatMap(splitSentences).length >= MIN_SENTENCES);
  let step = 0;
  let before = 0;
  let after = 0;
  let skipped = 0;
  const lines = tidied.split("\n");
  for (const run of [...runs].reverse()) {
    const rebuilt = [];
    for (const chunk of [...run.chunks].reverse()) {
      const sentences = chunk.flatMap(splitSentences);
      before += chunk.length;
      if (sentences.length < MIN_SENTENCES) {
        rebuilt.unshift(...chunk);
        after += chunk.length;
        continue;
      }
      step += 1;
      onProgress?.({ step, total: jobs.length, message: `Regrouping paragraphs… ${step}/${jobs.length}` });
      const raw = await engine.chat({
        system: REGROUP_PROMPT,
        user: sentences.map(promptLine).join("\n"),
        json: true,
        schema: STARTS_SCHEMA,
        temperature: 0,
        maxTokens: 40 + sentences.length * 6,
        signal,
      });
      const starts = parseStarts(raw, sentences.length);
      const paragraphs = usable(starts, sentences.length) ? group(sentences, starts) : null;
      if (!paragraphs || squash(paragraphs.join(" ")) !== squash(chunk.join(" "))) {
        skipped += 1;
        rebuilt.unshift(...chunk);
        after += chunk.length;
        continue;
      }
      rebuilt.unshift(...paragraphs);
      after += paragraphs.length;
    }
    lines.splice(run.start, run.end - run.start + 1, rebuilt.join("\n\n"));
  }
  const text = lines.join("\n");
  return { text, changed: text !== body, before, after, skipped };
}

/** Ollama, then a downloaded built-in model. Never an online service. */
export async function pickLocalEngine(config, onProgress) {
  const { engine } = await resolveEngine("auto", config, undefined, onProgress);
  if (!engine) {
    return { engine: null, error: "AI paragraphs needs a local model: start Ollama, or download the built-in model in the AI panel." };
  }
  return { engine, label: describeEngine(engine) };
}
