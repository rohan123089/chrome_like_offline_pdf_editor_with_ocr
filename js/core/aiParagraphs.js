/**
 * Local-AI formatting for Markdown notes. The model never writes note text. It gets the sentences
 * of a run of plain paragraphs, numbered, and answers with the numbers that start a paragraph plus
 * short phrases to bold. Paragraphs are rebuilt from the original sentences, and bold is only
 * wrapped around a phrase that already appears there, so every word stays as written (checked
 * again before a run is replaced). A bold span that covers a whole clause is cleared. Headings,
 * lists, quotes, code and tables never move. The rule-based tidy (mdTidy.js) runs first.
 */

import { proseRuns, tidyMarkdown } from "./mdTidy.js";
import { describeEngine, resolveEngine } from "./ai.js";

const ABBREV = new Set(["e.g", "i.e", "vs", "etc", "dr", "mr", "mrs", "ms", "st", "fig", "figs", "approx", "no", "cf", "al", "inc", "jr", "sr", "mt", "resp", "ca", "esp"]);
const PROMPT_WORDS_PER_SENTENCE = 70;
const MIN_SENTENCES = 3;
const MAX_BOLD_WORDS = 5;
const MAX_BOLD_CHARS = 48;
const LONG_BOLD_WORDS = 6;
const SKIP_WORD = new Set(["the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "by", "from", "as", "at", "is", "are", "was", "were", "be", "this", "that", "these", "those", "it", "its", "if", "then", "than", "into", "over"]);

export const REGROUP_PROMPT = `You format study notes. You receive numbered sentences, in order, from one section. You never rewrite, reorder, add, or delete words.

Paragraphs:
- Group consecutive sentences so each paragraph develops one idea.
- Start a new paragraph where the topic shifts (a new organism, mechanism, comparison, step, or example).
- Keep a sentence with the sentences it explains or continues.
- Most paragraphs are 2 to 6 sentences. Use a one-sentence paragraph only when that sentence truly stands alone.

Bold:
- Bold a short label that introduces what follows, including its colon (Geography:).
- Bold a short name or term the sentence is defining or contrasting (an organism, drug, cell, or marker), usually 1 to 4 words.
- Copy the phrase exactly from that sentence. Most sentences need no bold. Skip a phrase that is already inside ** **.
- Never bold a whole sentence or a whole clause.

Reply with JSON only: {"starts":[1], "bold":[{"s":1,"t":"exact phrase"}]}.
starts lists every sentence number that begins a paragraph, in increasing order, and must include 1.
bold lists phrases to bold; s is the sentence number; t is copied exactly, without asterisks. Use an empty bold list when nothing should be bolded.`;

const STARTS_SCHEMA = {
  type: "object",
  properties: {
    starts: { type: "array", items: { type: "integer" } },
    bold: {
      type: "array",
      items: {
        type: "object",
        properties: { s: { type: "integer" }, t: { type: "string" } },
        required: ["s", "t"],
      },
    },
  },
  required: ["starts", "bold"],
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

const wordCount = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;

function stripBold(s) {
  return String(s).replace(/\*\*([^*]*)\*\*/g, "$1");
}

function mapOutsideCode(text, fn) {
  return String(text)
    .split(/(`[^`]*`|\[\[[^\]]*\]\])/)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join("");
}

/** Tighten `** word **`, and clear `**` that wraps more than a short phrase. */
function normalizeBold(text) {
  let tightened = 0;
  let removed = 0;
  const out = mapOutsideCode(text, (part) => {
    const tight = part.replace(/\*\*\s+([^*]*?)\s+\*\*/g, (all, inner) => {
      const trimmed = inner.trim();
      if (!trimmed || wordCount(trimmed) > LONG_BOLD_WORDS) return all;
      tightened += 1;
      return `**${trimmed}**`;
    });
    return tight.replace(/\*\*([^*]+)\*\*/g, (all, inner) => {
      if (wordCount(inner) <= LONG_BOLD_WORDS) return all;
      removed += 1;
      return inner;
    });
  });
  return { text: out, tightened, removed };
}

/** Phrases the model wants bold: `{s, t}` with s a sentence number, or a bare string. */
export function parseBold(raw, count) {
  const text = String(raw || "");
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  let obj = null;
  try {
    obj = JSON.parse(text.slice(a, b + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(obj?.bold)) return [];
  const out = [];
  for (const item of obj.bold) {
    if (typeof item === "string") {
      const t = item.trim();
      if (t) out.push({ s: 0, t });
      continue;
    }
    const s = Number(item?.s);
    const t = typeof item?.t === "string" ? item.t.trim() : "";
    if (!t || !Number.isInteger(s) || s < 1 || s > count) continue;
    out.push({ s, t });
  }
  return out;
}

function acceptablePhrase(phrase, sentence) {
  const t = String(phrase || "").trim();
  if (t.length < 2 || t.length > MAX_BOLD_CHARS) return false;
  if (/[*_`[\]]/.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length > MAX_BOLD_WORDS) return false;
  if (words.length === 1 && SKIP_WORD.has(words[0].toLowerCase())) return false;
  if (!/[\p{L}\p{N}]/u.test(t)) return false;
  const plain = stripBold(sentence);
  if (!plain.includes(t)) return false;
  if (squash(t) === squash(plain)) return false;
  return true;
}

function insideBold(text, index) {
  return (text.slice(0, index).split("**").length - 1) % 2 === 1;
}

/** A letter, digit, or connector, so "cell" doesn't match inside "T-cell" or "cellular". */
function glued(ch) {
  return Boolean(ch) && /[\p{L}\p{N}'’/-]/u.test(ch);
}

/** Wrap the first few exact matches that are not already bold, inside code, or inside a wikilink. */
function applyBoldPhrase(sentence, phrase) {
  const t = String(phrase || "").trim();
  if (!acceptablePhrase(t, sentence)) return sentence;
  let applied = 0;
  return mapOutsideCode(sentence, (part) => {
    let from = 0;
    let out = part;
    while (applied < 3) {
      const at = out.indexOf(t, from);
      if (at < 0) break;
      if (insideBold(out, at) || glued(out[at - 1]) || glued(out[at + t.length])) {
        from = at + t.length;
        continue;
      }
      out = `${out.slice(0, at)}**${t}**${out.slice(at + t.length)}`;
      from = at + t.length + 4;
      applied += 1;
    }
    return out;
  });
}

function applyMarks(sentences, marks) {
  const out = sentences.slice();
  let applied = 0;
  for (const mark of marks) {
    const targets = mark.s ? [mark.s - 1] : out.map((_, i) => i);
    for (const i of targets) {
      if (i < 0 || i >= out.length) continue;
      const next = applyBoldPhrase(out[i], mark.t);
      if (next === out[i]) continue;
      out[i] = next;
      applied += 1;
      if (mark.s) break;
    }
  }
  return { sentences: out, applied };
}

/** Put edited sentences back into the original paragraphs, keeping the spacing around them. */
function spliceSentences(chunk, original, next) {
  let i = 0;
  return chunk.map((p) => {
    const n = splitSentences(p).length;
    const slice = next.slice(i, i + n);
    const orig = original.slice(i, i + n);
    i += n;
    if (!n || slice.every((s, k) => s === orig[k])) return p;
    let cursor = 0;
    let built = "";
    for (let k = 0; k < n; k += 1) {
      const at = p.indexOf(orig[k], cursor);
      if (at < 0) return slice.join(" ");
      built += p.slice(cursor, at) + slice[k];
      cursor = at + orig[k].length;
    }
    return built + p.slice(cursor);
  });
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

/** Whether the note has any plain paragraph the AI can regroup or bold. */
export function canRegroup(body) {
  return runsOf(tidyMarkdown(body).text).some((r) => r.paragraphs.some((p) => splitSentences(p).length >= 1));
}

/**
 * @param {string} body note body (no frontmatter), "\n" line endings
 * @param {{ engine: { chat: Function, contextTokens?: number }, signal?: AbortSignal,
 *   onProgress?: (p: { step: number, total: number, message: string }) => void }} opts
 * @returns {Promise<{ text: string, changed: boolean, before: number, after: number, skipped: number, bolds: number, unwrapped: number, tightened: number }>}
 */
export async function regroupParagraphs(body, { engine, signal, onProgress } = {}) {
  const tidied = tidyMarkdown(body).text;
  const ctx = Number(engine.contextTokens) || 4096;
  const wordBudget = Math.max(300, Math.min(2500, Math.floor((ctx - 700) * 0.6)));
  const runs = runsOf(tidied).map((r) => ({ ...r, chunks: chunkParagraphs(r.paragraphs, wordBudget) }));
  const jobs = runs.flatMap((r) => r.chunks).filter((c) => c.flatMap(splitSentences).length >= 1);
  let step = 0;
  let before = 0;
  let after = 0;
  let skipped = 0;
  let bolds = 0;
  let unwrapped = 0;
  let tightened = 0;
  const plain = (parts) => squash(stripBold(parts.join("\n")));
  const lines = tidied.split("\n");
  for (const run of [...runs].reverse()) {
    const rebuilt = [];
    for (const chunk of [...run.chunks].reverse()) {
      const original = chunk.flatMap(splitSentences);
      before += chunk.length;
      if (!original.length) {
        rebuilt.unshift(...chunk);
        after += chunk.length;
        continue;
      }
      const normalized = original.map(normalizeBold);
      const shown = normalized.map((n) => n.text);
      step += 1;
      onProgress?.({ step, total: jobs.length, message: `Formatting the note… ${step}/${jobs.length}` });
      const raw = await engine.chat({
        system: REGROUP_PROMPT,
        user: shown.map(promptLine).join("\n"),
        json: true,
        schema: STARTS_SCHEMA,
        temperature: 0,
        maxTokens: 80 + shown.length * 20,
        signal,
      });
      const starts = parseStarts(raw, shown.length);
      const marks = parseBold(raw, shown.length);
      if (!starts && !marks.length) {
        skipped += 1;
        rebuilt.unshift(...chunk);
        after += chunk.length;
        continue;
      }
      const marked = applyMarks(shown, marks);
      const startsOk = shown.length >= MIN_SENTENCES && usable(starts, shown.length);
      let paragraphs = null;
      if (startsOk) {
        const grouped = group(marked.sentences, starts);
        if (plain(grouped) === plain(chunk)) paragraphs = grouped;
      }
      if (!paragraphs) {
        const spliced = spliceSentences(chunk, original, marked.sentences);
        if (plain(spliced) === plain(chunk)) paragraphs = spliced;
      }
      if (!paragraphs) {
        skipped += 1;
        rebuilt.unshift(...chunk);
        after += chunk.length;
        continue;
      }
      const changedChunk = paragraphs.join("\n\n") !== chunk.join("\n\n");
      if (!changedChunk && !startsOk && shown.length >= MIN_SENTENCES) skipped += 1;
      if (changedChunk) {
        bolds += marked.applied;
        for (const n of normalized) {
          unwrapped += n.removed;
          tightened += n.tightened;
        }
      }
      rebuilt.unshift(...paragraphs);
      after += paragraphs.length;
    }
    lines.splice(run.start, run.end - run.start + 1, rebuilt.join("\n\n"));
  }
  const text = lines.join("\n");
  return { text, changed: text !== body, before, after, skipped, bolds, unwrapped, tightened };
}

/** Ollama, then a downloaded built-in model. Never an online service. */
export async function pickLocalEngine(config, onProgress) {
  const { engine } = await resolveEngine("auto", config, undefined, onProgress);
  if (!engine) {
    return { engine: null, error: "AI format needs a local model: start Ollama, or download the built-in model in the AI panel." };
  }
  return { engine, label: describeEngine(engine) };
}
