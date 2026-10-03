/**
 * Cleanup for AI-written Markdown. The note view renders through it, and "Tidy" writes its
 * output back to the file. Rules, in order:
 *
 * - Hard-wrapped lines rejoin into one line per paragraph. Wrapping is only assumed when the
 *   document shows it (several lines ending near one width); otherwise single newlines are left
 *   alone, because in Obsidian they are deliberate line breaks. Joins after "word-" or "/" take
 *   no space ("bird-" + "guano" → "bird-guano").
 * - A short title-like line directly above a paragraph becomes a heading.
 * - A very long paragraph splits before a mid-paragraph "Label:" that follows a sentence end.
 * - A short "Label:" starting a paragraph, line or sentence is bolded.
 *
 * Code, math, comments, tables, HTML, headings and callout titles are never touched. Pure (no DOM).
 */

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[^\]]\]\s+)?/;
const QUOTE_RE = /^\s{0,3}(?:>\s?)+/;
const STRUCT_RE = /^\s{0,3}(?:#{1,6}(?:\s|$)|\||<|\$\$|\[\^[^\]]+\]:|!\[\[|%%|\^[\w-]+\s*$|(?:[-*_][ \t]*){3,}$|=+\s*$|\[![\w-]+\])/;
const SETEXT_RE = /^\s{0,3}(?:=+|-+)\s*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/;
const HARD_BREAK_RE = /(?: {2,}|\\)$/;
const BLOCK_ID_END_RE = /\s\^[\w-]+\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s/;
const LABEL_RE = /(^|[.!?]["'”’)\]]?\s+)([\p{Lu}][\p{L}\p{N}'’/-]*(?: [\p{L}\p{N}'’/()-]+){0,4}?):(?=\s+\S)/gu;

const JOIN_RATIO = 0.6;
const TITLE_MAX = 90;
const SPLIT_MIN_PARAGRAPH = 600;
const SPLIT_MIN_PIECE = 150;

/** Lines inside fenced code, $$ math or %% comments: never edited. */
function protectedLines(lines) {
  const out = new Array(lines.length).fill(false);
  let fence = "";
  let math = false;
  let comment = false;
  lines.forEach((line, i) => {
    if (fence) {
      out[i] = true;
      const m = FENCE_RE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = "";
      return;
    }
    if (math || comment) {
      out[i] = true;
      if (math && /\$\$\s*$/.test(line)) math = false;
      if (comment && /%%\s*$/.test(line)) comment = false;
      return;
    }
    const f = FENCE_RE.exec(line);
    if (f) {
      out[i] = true;
      fence = f[1];
      return;
    }
    const t = line.trim();
    if (t.startsWith("$$")) {
      out[i] = true;
      math = !(t.length > 2 && t.endsWith("$$"));
      return;
    }
    if (t.startsWith("%%")) {
      out[i] = true;
      comment = !(t.length > 2 && t.endsWith("%%"));
    }
  });
  return out;
}

/**
 * Splits non-blank, unprotected lines into blocks, each a list of elements:
 * { raw: line } passes through; { unit: "prose" | "list", q, lines } may be joined/tidied.
 */
function parseBlocks(lines, prot) {
  const blocks = [];
  let block = null;
  const flush = () => {
    if (block) blocks.push(block);
    block = null;
  };
  lines.forEach((line, i) => {
    if (prot[i] || !line.trim()) {
      flush();
      blocks.push({ passthrough: [i] });
      return;
    }
    if (!block) block = { start: i, lines: [] };
    block.lines.push(line);
  });
  flush();
  for (const b of blocks) {
    if (b.passthrough) continue;
    const verbatim = b.lines[0].trimStart().startsWith("<") || b.lines.some((l) => TABLE_SEP_RE.test(l));
    b.elements = verbatim ? b.lines.map((raw) => ({ raw })) : unitsOf(b.lines);
  }
  return blocks;
}

function unitsOf(lines) {
  const els = [];
  lines.forEach((line, i) => {
    const q = QUOTE_RE.exec(line)?.[0] || "";
    const content = line.slice(q.length);
    const last = els[els.length - 1];
    const open = last && last.unit && last.q === q ? last : null;
    const nextIsUnderline = i + 1 < lines.length && SETEXT_RE.test(lines[i + 1]) && !q;
    const list = LIST_RE.exec(content);
    const interrupts = list && !(open?.unit === "prose" && /^\d/.test(list[2]) && parseInt(list[2], 10) !== 1);
    if (nextIsUnderline || STRUCT_RE.test(content) || !content.trim()) {
      els.push({ raw: line });
    } else if (interrupts) {
      els.push({ unit: "list", q, lines: [line] });
    } else if (/^(?: {4,}|\t)/.test(content) && !(open && open.unit === "list")) {
      els.push({ raw: line });
    } else if (open) {
      open.lines.push(line);
    } else {
      els.push({ unit: "prose", q, lines: [line] });
    }
  });
  return els;
}

/** The wrap width the document was written at, or 0 if it doesn't look hard-wrapped. */
function wrapWidth(blocks) {
  const lens = [];
  for (const b of blocks) {
    for (const el of b.elements || []) {
      if (!el.unit) continue;
      for (let i = 0; i < el.lines.length - 1; i += 1) lens.push(el.lines[i].trimEnd().length);
    }
  }
  if (lens.length < 3) return 0;
  lens.sort((a, b) => a - b);
  const w = lens[Math.floor(0.75 * (lens.length - 1))];
  if (w < 50 || w > 160) return 0;
  const near = lens.filter((n) => n >= 0.85 * w).length;
  return near >= 3 ? w : 0;
}

function joinPair(a, b) {
  const left = a.replace(/\s+$/, "");
  const right = b.replace(/^\s+/, "");
  if ((/\p{L}-$/u.test(left) && /^\p{L}/u.test(right)) || (/\/$/.test(left) && /^\S/.test(right))) return left + right;
  return `${left} ${right}`;
}

function continues(line) {
  const t = line.trimEnd();
  return /\p{L}-$/u.test(t) || /\p{L}\/$/u.test(t);
}

function shouldJoin(prevRaw, width) {
  if (HARD_BREAK_RE.test(prevRaw) || BLOCK_ID_END_RE.test(prevRaw)) return false;
  if (continues(prevRaw)) return true;
  return width > 0 && prevRaw.trimEnd().length >= JOIN_RATIO * width;
}

function titleText(line) {
  const t = line.trim();
  const bold = /^\*\*(.+)\*\*$/.exec(t) || /^__(.+)__$/.exec(t);
  return bold ? bold[1].trim() : t;
}

function looksLikeTitle(line, nextLen, width) {
  const t = titleText(line);
  if (t.length < 3 || t.length > TITLE_MAX) return false;
  if (!/^[\p{Lu}\p{N}]/u.test(t)) return false;
  if (/[.,;:]$/.test(t) || /[.!?]\s/.test(t)) return false;
  if (t.split(/\s+/).length > 14) return false;
  if (!width && t.includes(":")) return false;
  if (width && line.trim().length >= 0.8 * width) return false;
  return nextLen >= Math.max(40, 1.3 * t.length);
}

function boldLabels(text, counts) {
  return text
    .split(/(`[^`]*`)/)
    .map((part, i) => {
      if (i % 2) return part;
      return part.replace(LABEL_RE, (all, lead, label, offset, whole) => {
        if (label.length > 40 || whole[offset + lead.length - 1] === "*") return all;
        counts.labels += 1;
        return `${lead}**${label}:**`;
      });
    })
    .join("");
}

/** Break a long paragraph before mid-paragraph labels, keeping every piece reasonably long. */
function splitLong(text, counts) {
  if (text.length <= SPLIT_MIN_PARAGRAPH || text.includes("`")) return [text];
  const cuts = [];
  for (const m of text.matchAll(LABEL_RE)) {
    if (!m[1] || m[2].length > 40) continue;
    const at = m.index + m[1].length;
    const prev = cuts.length ? cuts[cuts.length - 1] : 0;
    if (at - prev >= SPLIT_MIN_PIECE && text.length - at >= SPLIT_MIN_PIECE) cuts.push(at);
  }
  if (!cuts.length) return [text];
  counts.splits += cuts.length;
  const pieces = [];
  let from = 0;
  for (const at of cuts) {
    pieces.push(text.slice(from, at).trimEnd());
    from = at;
  }
  pieces.push(text.slice(from));
  return pieces;
}

function joinUnit(el, width, counts) {
  const out = [el.lines[0]];
  let lastRaw = el.lines[0];
  for (let i = 1; i < el.lines.length; i += 1) {
    const raw = el.lines[i];
    if (shouldJoin(lastRaw, width)) {
      out[out.length - 1] = joinPair(out[out.length - 1], raw.slice(el.q.length));
      counts.joins += 1;
    } else {
      out.push(raw);
    }
    lastRaw = raw;
  }
  return out;
}

function tidyUnit(el, width, counts, { titleOk, headingLevel, nextLen }) {
  let lines = el.lines;
  const out = [];
  if (titleOk && el.unit === "prose" && !el.q && looksLikeTitle(lines[0], nextLen, width)) {
    out.push(`${"#".repeat(headingLevel)} ${titleText(lines[0])}`);
    counts.headings += 1;
    lines = lines.slice(1);
    if (!lines.length) return out;
  }
  const joined = joinUnit({ ...el, lines }, width, counts);
  joined.forEach((line, i) => {
    if (el.unit === "list" && i === 0) {
      const q = el.q;
      const m = LIST_RE.exec(line.slice(q.length));
      const head = q + m[0];
      out.push(head + boldLabels(line.slice(head.length), counts));
      return;
    }
    const lead = el.q || (el.unit === "list" ? /^\s*/.exec(line)[0] : "");
    const body = line.slice(lead.length);
    const pieces = el.unit === "prose" && !el.q ? splitLong(body, counts) : [body];
    pieces.forEach((piece, k) => {
      if (k) out.push("");
      out.push(lead + boldLabels(piece, counts));
    });
  });
  return out;
}

function firstParagraphLength(block, width) {
  const el = block?.elements?.[0];
  if (!el?.unit || el.unit !== "prose") return 0;
  return joinUnit(el, width, { joins: 0 })[0].length;
}

/**
 * @param {string} markdown note body (no frontmatter), "\n" line endings
 * @returns {{ text: string, changes: { joins: number, headings: number, labels: number, splits: number, total: number } }}
 */
export function tidyMarkdown(markdown) {
  const src = String(markdown || "");
  const lines = src.split("\n");
  const prot = protectedLines(lines);
  const blocks = parseBlocks(lines, prot);
  const width = wrapWidth(blocks);
  const levels = lines.filter((l, i) => !prot[i]).map((l) => HEADING_RE.exec(l)?.[1].length).filter(Boolean);
  const headingLevel = levels.length ? Math.min(Math.min(...levels) + 1, 4) : 2;
  const counts = { joins: 0, headings: 0, labels: 0, splits: 0 };
  const out = [];
  blocks.forEach((b, bi) => {
    if (b.passthrough) {
      out.push(lines[b.passthrough[0]]);
      return;
    }
    const nextBlock = blocks.slice(bi + 1).find((x) => !x.passthrough || lines[x.passthrough[0]].trim());
    b.elements.forEach((el, ei) => {
      if (!el.unit) {
        out.push(el.raw);
        return;
      }
      const single = b.elements.length === 1 && el.lines.length === 1;
      const nextLen = single ? firstParagraphLength(nextBlock, width) : el.lines.length > 1 ? joinUnit({ ...el, lines: el.lines.slice(1) }, width, { joins: 0 })[0].length : 0;
      out.push(...tidyUnit(el, width, counts, { titleOk: ei === 0, headingLevel, nextLen }));
    });
  });
  const text = out.join("\n");
  const total = counts.joins + counts.headings + counts.labels + counts.splits;
  return { text: total ? text : src, changes: { ...counts, total } };
}

/**
 * Runs of plain one-line paragraphs separated only by blank lines (no heading, list, quote, code
 * or table in between): the text AI regrouping may re-break. Line indexes into `markdown`.
 * @returns {{ start: number, end: number, lines: number[] }[]}
 */
export function proseRuns(markdown) {
  const lines = String(markdown || "").split("\n");
  const blocks = parseBlocks(lines, protectedLines(lines));
  const runs = [];
  let run = null;
  for (const b of blocks) {
    if (b.passthrough) {
      if (!lines[b.passthrough[0]].trim()) continue;
      run = null;
      continue;
    }
    const el = b.elements.length === 1 ? b.elements[0] : null;
    if (el?.unit === "prose" && !el.q && el.lines.length === 1) {
      if (!run) runs.push((run = { start: b.start, end: b.start, lines: [] }));
      run.lines.push(b.start);
      run.end = b.start;
    } else {
      run = null;
    }
  }
  return runs;
}

/** "34 wrapped lines joined, 3 headings, 9 labels bolded, 2 long paragraphs split" */
export function describeTidy(changes) {
  const parts = [];
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  if (changes.joins) parts.push(`${n(changes.joins, "wrapped line", "wrapped lines")} joined`);
  if (changes.headings) parts.push(n(changes.headings, "heading", "headings"));
  if (changes.labels) parts.push(`${n(changes.labels, "label", "labels")} bolded`);
  if (changes.splits) parts.push(`${n(changes.splits, "long paragraph split", "long paragraph splits")}`);
  return parts.join(", ");
}
