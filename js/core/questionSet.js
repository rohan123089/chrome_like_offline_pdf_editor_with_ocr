/**
 * Question sets from several files: PDFs and notes become one numbered list of "pages" for the
 * AI (so it cites [Page N] as usual), each question is traced back to its file and page, and the
 * whole set is written as one Obsidian-friendly Markdown file ("<title> - Questions.md").
 */

import { splitFrontmatter } from "../home/homeModel.js";
import { formatPageRanges, orderLabel, wikilink, ymd } from "./studyDeck.js";

const LETTERS = "ABCDEFGH";
export const NOTE_CHUNK_CHARS = 2400;
export const ANSWER_LAYOUTS = ["folded", "inline", "key"];
const TYPE_LABEL = { short: "Short answer", mcq: "Multiple choice", truefalse: "True / false", flashcard: "Flashcard" };
const MIX_LABEL = { mixed: "Mixed", mcq: "Multiple choice", flashcard: "Flashcards", short: "Short answer", truefalse: "True / false" };

function oneLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function yamlString(v) {
  return `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** A note's body (no frontmatter) in pieces of about NOTE_CHUNK_CHARS, split at headings or blank lines. */
export function notePages(text, max = NOTE_CHUNK_CHARS) {
  const body = splitFrontmatter(String(text || "").replace(/\r\n?/g, "\n")).body;
  const blocks = body.split(/\n(?=#{1,6}\s)|\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const out = [];
  let cur = "";
  let heading = "";
  let curHeading = "";
  const flush = () => {
    if (cur.trim()) out.push({ page: out.length + 1, text: cur.trim(), heading: curHeading });
    cur = "";
  };
  for (const block of blocks) {
    const h = /^#{1,6}\s+(.+)$/m.exec(block.split("\n")[0]);
    if (h) heading = h[1].replace(/\s*#+\s*$/, "").trim();
    for (let i = 0; i < block.length; i += max) {
      const piece = block.slice(i, i + max);
      if (cur && cur.length + piece.length + 2 > max) flush();
      if (!cur) curHeading = heading;
      cur += (cur ? "\n\n" : "") + piece;
    }
  }
  flush();
  return out;
}

/**
 * Number every page of every source 1..N in order.
 * @param {Array<{ name: string, kind: "pdf"|"md", pages: Array<{ page: number, text: string, heading?: string }> }>} sources
 * @returns {{ pages: Array<{ page: number, text: string }>, where: Map<number, { source: number, page: number, heading: string }> }}
 */
export function combineSources(sources) {
  const pages = [];
  const where = new Map();
  sources.forEach((src, si) => {
    for (const p of src.pages || []) {
      const text = String(p.text || "").trim();
      if (!text) continue;
      const n = pages.length + 1;
      pages.push({ page: n, text });
      where.set(n, { source: si, page: p.page, heading: p.heading || "" });
    }
  });
  return { pages, where };
}

/** Questions with `source: { index, page, heading }` in place of the combined page number. */
export function traceQuestions(questions, where) {
  return (questions || []).map((q) => {
    const hit = q.sourcePage ? where.get(Number(q.sourcePage)) : null;
    return { ...q, source: hit ? { index: hit.source, page: hit.page, heading: hit.heading } : null };
  });
}

/** "Adrenal Lecture + 2 more" from the picked files. */
export function defaultTitle(sources) {
  const names = sources.map((s) => String(s.name || "").replace(/\.(pdf|md|markdown|txt)$/i, "")).filter(Boolean);
  if (!names.length) return "Questions";
  return names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`;
}

export function questionSetFileName(title) {
  const safe = String(title || "Questions").replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Questions";
  return `${safe} - Questions.md`;
}

function sourceLink(src, { subpath = "", label } = {}) {
  return wikilink({ path: src.link || src.name, label: src.name.replace(/\.md$/i, "") }, { subpath, label });
}

function whereLink(q, sources) {
  const s = q.source;
  if (!s || !sources[s.index]) return "";
  const src = sources[s.index];
  const short = src.name.replace(/\.(pdf|md|markdown|txt)$/i, "");
  if (src.kind === "pdf") return sourceLink(src, { subpath: `page=${s.page}`, label: `${short}, p. ${s.page}` });
  return s.heading ? sourceLink(src, { subpath: s.heading.replace(/[#|^[\]]/g, " ").trim(), label: `${short} › ${s.heading}` }) : sourceLink(src);
}

function answerText(q) {
  if (q.type === "mcq" && q.choices?.length) {
    const i = q.choices.findIndex((c) => oneLine(c) === oneLine(q.answer));
    return i >= 0 ? `${LETTERS[i]}) ${oneLine(q.answer)}` : oneLine(q.answer);
  }
  return oneLine(q.answer) || "(no answer given)";
}

/**
 * The Markdown file. `answers`: "folded" (a collapsed callout under each question, so the file
 * doubles as a quiz), "inline" (answer printed under each question) or "key" (all answers at the end).
 * @param {{ title: string, sources: Array<{ name: string, kind: string, link?: string, pages?: number[] }>,
 *   questions: object[], order?: number, types?: string, instructions?: string, engineLabel?: string,
 *   answers?: string, now?: Date }} set
 */
export function serializeQuestionSet({ title, sources, questions, order = 1, types = "mixed", instructions = "", engineLabel = "", answers = "folded", now = new Date() }) {
  const layout = ANSWER_LAYOUTS.includes(answers) ? answers : "folded";
  const hasCards = layout === "inline" && questions.some((q) => q.type === "flashcard");
  const wish = oneLine(instructions);
  const out = [
    "---",
    "type: question-set",
    `date: ${ymd(now)}`,
    "status: active",
    "tags:",
    "  - type/question-set",
    ...(hasCards ? ["  - flashcards"] : []),
    "sources:",
    ...sources.map((s) => `  - ${yamlString(sourceLink(s))}`),
    `questions: ${questions.length}`,
    `order: ${order}`,
    `types: ${types}`,
    ...(wish ? [`instructions: ${yamlString(wish)}`] : []),
    ...(engineLabel ? [`engine: ${yamlString(engineLabel)}`] : []),
    "---",
    `# ${oneLine(title) || "Questions"}`,
    "",
    `${questions.length} question${questions.length === 1 ? "" : "s"} · ${orderLabel(order)} · ${MIX_LABEL[types] || "Mixed"}${engineLabel ? ` · made with ${engineLabel}` : ""}`,
    "",
    "## Sources",
    "",
    ...sources.map((s) => `- ${sourceLink(s)}${s.kind === "pdf" && s.pages?.length ? ` (p. ${formatPageRanges(s.pages)})` : ""}`),
    "",
  ];
  if (wish) out.push("> [!note] Instructions", `> ${wish}`, "");
  out.push("## Questions", "");
  const key = [];
  questions.forEach((q, i) => {
    const n = i + 1;
    const where = whereLink(q, sources);
    out.push(`### ${n}. ${TYPE_LABEL[q.type] || "Question"}${where ? ` · ${where}` : ""}`, "");
    out.push(q.type === "flashcard" ? `**Front:** ${oneLine(q.prompt)}` : `**Q:** ${oneLine(q.prompt)}`, "");
    if (q.type === "mcq" && q.choices?.length) {
      q.choices.forEach((c, k) => out.push(`- ${LETTERS[k]}) ${oneLine(c)}`));
      out.push("");
    } else if (q.type === "truefalse") {
      out.push("- True", "- False", "");
    }
    const answer = answerText(q);
    const quote = q.sourceText ? `"${oneLine(q.sourceText).replace(/"/g, "'")}"` : "";
    const label = q.type === "flashcard" ? "Back" : "Answer";
    if (layout === "folded") {
      out.push(`> [!success]- ${label}`, `> ${answer}`);
      if (quote) out.push(">", `> ${where ? `${where}: ` : ""}${quote}`);
      out.push("");
    } else if (layout === "inline") {
      out.push(`**${label === "Back" ? "Back" : "A"}:** ${answer}`, "");
      if (quote) out.push(`> ${where ? `${where}: ` : ""}${quote}`, "");
    } else {
      key.push(`${n}. ${answer}${where ? ` (${where})` : ""}`);
    }
    // Spaced Repetition's `Front::Back` line shows the answer, so only when answers are shown anyway.
    if (layout === "inline" && q.type === "flashcard" && q.answer) {
      const side = (t) => oneLine(t).replace(/::/g, ":");
      out.push(`${side(q.prompt)}::${side(q.answer)}`, "");
    }
  });
  if (layout === "key" && key.length) out.push("## Answer key", "", ...key, "");
  return out.join("\n");
}

/** The note paths (no .md, lower case) that `[[...]]` links in the study queue point at. */
export function queuedStems(text) {
  const out = new Set();
  for (const m of String(text || "").matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) out.add(m[1].trim().replace(/\.md$/i, "").toLowerCase());
  return out;
}
