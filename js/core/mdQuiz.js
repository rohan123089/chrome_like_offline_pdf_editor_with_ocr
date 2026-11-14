import { splitFrontmatter, parseFrontmatter } from "../home/homeModel.js";

/**
 * Reads practice questions out of an ordinary Markdown note so Study can quiz on them without
 * copying them anywhere. Pure (no DOM, no file access); the note is never modified.
 *
 * Understood layouts (mixable in one note):
 * - Numbered or "Q1:" stems with lettered choices (`* A. text`, `a) text`, `(a) text`), answers from an
 *   `Answer key: 1 B · 2 A` line, a key list/table, an "Answers and breakdown" section, or inline.
 * - An answer written under the question (`**Answer: B.**`, `**Correct answer: C**`, `### Breakdown`)
 *   or a key at the end (`### 1. Correct: B — …`, `### Answer 1 — C) …`), with Trace / Distractors /
 *   Look back kept on that question whether the labels are bold, plain, or headings.
 * - `**Q:** / **A:**` pairs, `### heading` questions, `> [!question]` + `> [!success]- Answer` callouts.
 * - Flashcards: `Front::Back` lines, and `Question` / `?` / `Answer` blocks.
 * - Study Journey notes: only the `Part X recall` prompts (`Step 9: ...?`) with answers from the `Answers` block.
 * - A shared "Look back" section (`Q1: (a) ... (b) ... → Note Title, Other Note`): recall prompts and the notes to open.
 */

const LETTERS = "ABCDEFGH";

// ---------- small helpers ----------

function oneLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

function norm(text) {
  return oneLine(text).normalize("NFKC").toLowerCase();
}

/** Short stable hash (FNV-1a, base 36): ids that survive edits elsewhere in the note. */
export function hashKey(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function stripMd(text) {
  return String(text || "")
    .replace(/^\s*[-*+]\s+/, "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/\*\*|__/g, "")
    .replace(/^\s+|\s+$/g, "");
}

// ---------- links ----------

/**
 * Wikilinks, embeds, markdown links and bare URLs in a piece of text.
 * @returns {Array<{ kind: "wiki"|"md"|"url", target: string, subpath: string, label: string, page?: number, embed?: boolean }>}
 */
export function findRefs(text) {
  const out = [];
  const src = String(text || "");
  const re = /(!?)\[\[([^\]\n]+?)\]\]|\[([^\]\n]*)\]\(([^)\s]+)\)|(https?:\/\/[^\s)<>\]]+)/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[2] != null) {
      const inner = m[2].replace(/\\\|/g, "|");
      const bar = inner.indexOf("|");
      const main = bar >= 0 ? inner.slice(0, bar) : inner;
      const alias = bar >= 0 ? inner.slice(bar + 1).trim() : "";
      const hash = main.indexOf("#");
      const target = (hash >= 0 ? main.slice(0, hash) : main).trim();
      const subpath = hash >= 0 ? main.slice(hash + 1).trim() : "";
      if (!target && !subpath) continue;
      out.push(refOf({ kind: "wiki", target, subpath, label: alias || target || subpath, embed: m[1] === "!" }));
    } else if (m[4] != null) {
      let target = m[4];
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) {
        out.push({ kind: "url", target, subpath: "", label: m[3] || target });
        continue;
      }
      const [pathPart, sub = ""] = target.split("#");
      try {
        target = decodeURIComponent(pathPart);
      } catch {
        target = pathPart;
      }
      out.push(refOf({ kind: "md", target, subpath: sub, label: m[3] || target.replace(/^.*\//, "").replace(/\.md$/i, "") }));
    } else if (m[5]) {
      const url = m[5].replace(/[.,;:]+$/, "");
      out.push({ kind: "url", target: url, subpath: "", label: url });
    }
  }
  return out;
}

function refOf(ref) {
  const page = /(?:^|&)page=(\d+)/.exec(ref.subpath || "");
  return page ? { ...ref, page: Number(page[1]) } : ref;
}

/**
 * "Title One, Title — With, Commas, Other Title" → titles. Real titles contain commas, so the
 * longest run of comma pieces that `isKnown` accepts wins; without a vault to ask, a piece that has
 * no " — " continues the previous title when that one has one.
 */
export function splitTitleList(raw, isKnown = null) {
  const pieces = String(raw || "")
    .split(/,\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  let i = 0;
  while (i < pieces.length) {
    let took = 0;
    if (isKnown) {
      for (let j = pieces.length; j > i; j--) {
        if (isKnown(pieces.slice(i, j).join(", "))) {
          out.push(pieces.slice(i, j).join(", "));
          took = j - i;
          break;
        }
      }
    }
    if (took) {
      i += took;
      continue;
    }
    const piece = pieces[i];
    const prev = out[out.length - 1];
    if (!isKnown && prev !== undefined && /\s[—–]\s/.test(prev) && !/\s[—–]\s/.test(piece)) out[out.length - 1] = `${prev}, ${piece}`;
    else out.push(piece);
    i += 1;
  }
  return out.map((t) => t.replace(/[.;]+$/, "").trim()).filter(Boolean);
}

/**
 * Same as splitTitleList, but `exists` is asynchronous (a vault lookup), so titles that contain
 * commas are found by trying the longest run of pieces first.
 */
export async function resolveTitleList(raw, exists) {
  const pieces = String(raw || "")
    .split(/,\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out = [];
  let i = 0;
  while (i < pieces.length) {
    let took = 0;
    for (let j = Math.min(pieces.length, i + 8); j > i; j--) {
      const title = pieces.slice(i, j).join(", ").replace(/[.;]+$/, "");
      if (await exists(title)) {
        out.push({ title, found: true });
        took = j - i;
        break;
      }
    }
    if (!took) {
      out.push({ title: pieces[i].replace(/[.;]+$/, ""), found: false });
      took = 1;
    }
    i += took;
  }
  return out;
}

// ---------- line model ----------

const SECTION_NAMES = [
  { kind: "questions", re: /^(?:practice\s+)?questions?(?:\s+set)?$|^problems$|^quiz$|^self[- ]?test$|^test yourself$/i },
  { kind: "answers", re: /^(?:answers?(?:\s+(?:and|&)\s+(?:breakdown|explanations?|rationales?|reasoning|discussion))?|explanations?|rationales?|breakdown|solutions?|answer\s+explanations?)$/i },
  { kind: "lookback", re: /^(?:look\s?back|references?|resources|further\s+reading|see\s+also|review\s+notes?|go\s+back\s+to)$/i },
  { kind: "meta", re: /^(?:seen\s+in|broader\s+topic|related(?:\s+concepts?|\s+notes?)?|tags?|sources?|links?)$/i },
];
const KEY_RE = /^answer\s*key\b\s*(?:\(.*\))?\s*:?\s*(.*)$/i;
/** A label that belongs to the question or answer already open, not a new note section. */
const INNER_LABEL_RE = /^(?:answer|ans|correct(?:\s+answer)?|breakdown|trace|distractors?|why the distractors fail|look\s?back|links?|see(?:\s+also)?)$/i;
const STOP_RE = /^STOP\s+(\d+)\b\s*(?:[—–:-]\s*)?(.*)$/i;
const PART_RE = /^Part\s+([A-Z0-9]+)\s*[.:—–-]\s*(.+)$/i;
const RECALL_RE = /^Part\s+([A-Z0-9]+)\s+recall\b/i;
const STEP_OUTLINE_RE = /^Step\s+(\d+)\s*\.\s+(.+)$/i;
const BULLET_RE = /^\s*[-*+]\s+/;
const CHOICE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:\(([A-Ha-h])\)|([A-Ha-h])[.):])(?:\*\*)?\s+(\S.*)$/;
const QSTART_RE = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:(?:Q(?:uestion)?\s*)?(\d{1,3})|Q(?:uestion)?)(?:\*\*)?\s*[.):]\s*(?:\*\*)?\s*(\S.*)$/i;
const INLINE_ANSWER_RE = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:Answer|Ans|Correct(?:\s+answer)?)(?:\*\*)?\s*[:\-–—]\s*(?:\*\*)?\s*(.*)$/i;
/** Bold or bare "A:" as the answer half of a Q:/A: pair (bare only when no lettered choices follow). */
const SHORT_ANSWER_RE = /^\s*(?:[-*+]\s+)?(?:\*\*A(?:\.|:)\*\*|\*\*A\*\*\s*[:.]|A:)\s*(?:\*\*)?\s*(\S.*)$/;
const EXPLAIN_RE = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:Explanation|Rationale|Why|Reason|Reasoning)(?:\*\*)?\s*[:\-–—]\s*(?:\*\*)?\s*(.*)$/i;

function toLines(body) {
  const lines = [];
  let fence = null;
  String(body || "")
    .split("\n")
    .forEach((raw, idx) => {
      const f = /^\s*(```|~~~)/.exec(raw);
      if (f) {
        if (!fence) fence = f[1];
        else if (raw.trim().startsWith(fence)) fence = null;
        return;
      }
      if (fence) return;
      let text = raw.replace(/\s+$/, "");
      let callout = null;
      if (/^\s*>/.test(text)) {
        const stripped = text.replace(/^(?:\s*>)+\s?/, "");
        const head = /^\[!([A-Za-z-]+)\]([+-]?)\s*(.*)$/.exec(stripped);
        if (head) callout = { type: head[1].toLowerCase(), fold: head[2], title: head[3].trim() };
        text = head ? head[3].trim() : stripped;
      }
      lines.push({ text, idx, callout });
    });
  return lines;
}

function headerOf(line) {
  const t = line.text.trim();
  if (!t || line.callout) return null;
  const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(t);
  const bold = /^\*\*([^*]+?)\*\*\s*:?$/.exec(t);
  const label = stripMd(heading ? heading[1] : bold ? bold[1] : t).replace(/\s*\(.*\)\s*:?$/, "").replace(/:$/, "").trim();
  const loose = Boolean(heading || bold);
  // How it was written: a Markdown heading (with its level), a bold-only line, or a plain line.
  const how = { via: heading ? "heading" : bold ? "bold" : "plain", level: heading ? /^#+/.exec(t)[0].length : 0 };
  const stop = STOP_RE.exec(label);
  // "STOP 1 — Transplantation" is a Study Journey stop. "Stop 4 Practice Questions — …" is a note title.
  if (stop && label.length < 140 && !/practice\s+questions?/i.test(label)) return { kind: "stop", num: stop[1], title: label, ...how };
  if (RECALL_RE.test(label)) return { kind: "recall", part: RECALL_RE.exec(label)[1].toUpperCase(), title: label, ...how };
  const part = PART_RE.exec(label);
  if (part && label.length < 140 && !/\?\s*$/.test(label)) return { kind: "part", part: part[1].toUpperCase(), title: label, ...how };
  const key = KEY_RE.exec(stripMd(t));
  if (key && t.length < 400) return { kind: "key", inline: key[1] || "", title: "Answer key", ...how };
  // "**Look back:**" and "Look back:" belong to the open question. "## Look back" and a longer
  // plain line ("Look back (answer from memory…)") still open the shared section.
  if (INNER_LABEL_RE.test(label)) {
    if (!heading) {
      const bare = stripMd(t).replace(/:$/, "").trim();
      if (bold || bare.toLowerCase() === label.toLowerCase()) return null;
    } else if (how.level >= 3) return null;
  }
  if (label.length > 90) return null;
  for (const { kind, re } of SECTION_NAMES) {
    if (re.test(label) && (loose || t.length < 120)) return { kind, title: label, ...how };
  }
  return null;
}

/** Heading level of a line that starts one question's answer (`### 1. Correct: B`, `### Answer 1 — C)`), else 0. */
function entryHeadingLevel(text) {
  const heading = /^(#{1,6})\s+/.exec(String(text || "").trim());
  if (!heading || !answerEntryOf(text)) return 0;
  return heading[1].length;
}

// ---------- keys, answers, look back ----------

/** "1 B · 2 A · 3 D", "1-B, 2-A", "1. b" … → Map(number → letter). */
export function parseKeyPairs(text) {
  const map = new Map();
  const re = /(?:^|[\s·,;|(])(?:Q\s*)?(\d{1,3})\s*[.):\-–—=|]?\s*\|?\s*\(?([A-Ha-h]|True|False)\)?(?=$|[\s·,;|).:])/gi;
  let m;
  const src = String(text || "").replace(/\*\*/g, "");
  while ((m = re.exec(src))) {
    const n = Number(m[1]);
    // True / false questions list their two options as A (True) and B (False).
    const v = /^true$/i.test(m[2]) ? "A" : /^false$/i.test(m[2]) ? "B" : m[2].toUpperCase();
    if (!map.has(n)) map.set(n, v);
  }
  return map;
}

const BASE_LABELS = ["Stem", "Answer", "Distractors?", "Background", "Source flag", "Source", "Explanation", "Rationale", "Why", "Note"];
const BASE_LABEL_NAMES = new Set(["stem", "answer", "distractor", "distractors", "background", "source flag", "source", "explanation", "rationale", "why", "note"]);
const escapeRe = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function labelRegex(extra = []) {
  return new RegExp(`(?:^|\\s)(${[...BASE_LABELS, ...extra.map(escapeRe)].join("|")})\\s*:\\s+`, "g");
}

/**
 * Labels this note uses in every (or most) explanations without being on the usual list
 * ("Mnemonic: …", "Common mistake: …"), found by counting capitalised "Label:" openings per entry.
 */
export function learnLabels(texts) {
  const entries = texts.filter(Boolean);
  if (entries.length < 2) return [];
  const counts = new Map();
  for (const t of entries) {
    const seen = new Set();
    const src = oneLine(t).replace(/\*\*|__/g, "");
    for (const m of src.matchAll(/(?:^|[.!?)"”]\s+)([A-Z][A-Za-z'’/-]*(?:\s[A-Za-z'’/-]+){0,3}):\s+(?=\S)/g)) {
      const label = m[1].trim();
      if (label.length < 3 || label.length > 32 || BASE_LABEL_NAMES.has(label.toLowerCase())) continue;
      seen.add(label);
    }
    for (const l of seen) counts.set(l, (counts.get(l) || 0) + 1);
  }
  const need = Math.max(2, Math.ceil(entries.length * 0.5));
  return [...counts].filter(([, n]) => n >= need).map(([l]) => l);
}

/** Splits "Stem: … Answer: … Distractors: A: … C: … Source flag: …" into labelled parts. */
export function splitExplanation(text, extraLabels = []) {
  // Labels may be written bold (`**Stem:** …`); the labels are structure, so drop their markup.
  const names = [...BASE_LABELS, ...extraLabels.map(escapeRe)].join("|");
  const src = oneLine(text)
    .replace(new RegExp(`(?:\\*\\*|__)\\s*(${names})\\s*:?\\s*(?:\\*\\*|__)\\s*:?\\s*`, "g"), "$1: ")
    .replace(/^(?:\*\*|__)\s*/, "");
  const parts = { lead: "", title: "", stem: "", answer: "", distractors: {}, background: "", sourceFlag: "", other: "", extra: [] };
  const hits = [...src.matchAll(labelRegex(extraLabels))];
  if (!hits.length) {
    parts.lead = src;
    return parts;
  }
  parts.lead = src.slice(0, hits[0].index).trim();
  hits.forEach((h, i) => {
    const label = h[1].toLowerCase();
    const start = h.index + h[0].length;
    const end = i + 1 < hits.length ? hits[i + 1].index : src.length;
    const body = src.slice(start, end).trim();
    if (label === "stem") parts.stem = body;
    else if (label === "answer") parts.answer = body;
    else if (label.startsWith("distractor")) parts.distractors = splitDistractors(body);
    else if (label === "background") parts.background = body;
    else if (label === "source flag" || label === "source") parts.sourceFlag = body;
    else if (BASE_LABEL_NAMES.has(label)) parts.other = [parts.other, body].filter(Boolean).join(" ");
    else parts.extra.push({ label: h[1].trim(), text: body });
  });
  return parts;
}

function splitDistractors(text) {
  const out = {};
  const re = /(?:^|(?<=[.;!?)"”']\s))([A-H])(?:\s*(?:,|and|&)\s*([A-H]))?\s*:\s+/g;
  const hits = [...String(text || "").matchAll(re)];
  hits.forEach((h, i) => {
    const start = h.index + h[0].length;
    const end = i + 1 < hits.length ? hits[i + 1].index : text.length;
    const body = text.slice(start, end).trim();
    for (const letter of [h[1], h[2]].filter(Boolean)) out[letter] = body;
  });
  return out;
}

/** "B", "B.", "C) title", "(C)", "B — title". Bold is ignored. "A patient" is not a letter. */
function leadLetter(text) {
  const src = String(text || "").replace(/\*\*|__/g, "").replace(/^\s+/, "");
  const m = /^(?:\(([A-Ha-h])\)|([A-Ha-h])[.):]|([A-Ha-h])\s*[—–-]|([A-Ha-h])(?=\s*$))\s*(.*)$/.exec(src);
  if (!m) return { letter: null, rest: src };
  return { letter: (m[1] || m[2] || m[3] || m[4]).toUpperCase(), rest: (m[5] || "").trim() };
}

/** A line that names one question and its choice, or null. Compact "1 B · 2 A" lines are left to parseKeyPairs. */
function answerEntryOf(text) {
  let src = String(text || "").trim().replace(/^#{1,6}\s+/, "").replace(/\s*#+\s*$/, "").replace(/^(?:[-*+]\s+)/, "");
  src = src.replace(/\*\*|__/g, "").trim();
  if (!src || isCompactKey(src)) return null;
  const m = /^(?:answer\s+|question\s+|q(?=\d))?\s*(\d{1,3})\b\s*(?:[.):]\s*|[—–-]\s+|\s+)(.*)$/i.exec(src);
  if (!m) return null;
  let rest = m[2].trim().replace(/^(?:correct(?:\s+answer)?|answer|ans)\s*[:\-–—]?\s*/i, "");
  const lead = leadLetter(rest);
  if (!lead.letter) return null;
  // "1. A. Answer: … Mnemonic: …" is one line of labelled prose, not a heading with a body under it.
  const heading = /^#{1,6}\s+/.test(String(text || "").trim());
  if (!heading && /\b(?:stem|answer|distractors?|source flag)\s*:/i.test(`${rest} ${lead.rest}`)) return null;
  return { n: Number(m[1]), letter: lead.letter, title: lead.rest.replace(/^[\s:\-–—.)]+/, "") };
}

/**
 * "1 B · 2 A" or "6 A · 7 B · 8 D" on one line. A digit inside a title ("beta-3 agonist") is not a pair:
 * the letter has to stand alone, not start a word.
 */
function isCompactKey(text) {
  const src = String(text || "").replace(/\*\*|__/g, "").trim();
  const strict = [...src.matchAll(/(?:^|[\s·,;|(])(?:Q\s*)?\d{1,3}\s*[.):\-–—=|]\s*\(?[A-Ha-h]\)?(?![A-Za-z])/gi)];
  if (strict.length >= 2) return true;
  const loose = [...src.matchAll(/(?:^|[\s·,;|(])(?:Q\s*)?\d{1,3}\s+\(?[A-Ha-h]\)?(?![A-Za-z])/gi)];
  return loose.length >= 2 && src.length <= 160;
}

/** "- A) …", "A is wrong: …", "**C is correct.** …" → { letter, correct, text } or null. */
function classifyDistractor(text) {
  const s = String(text || "").replace(/\*\*|__/g, "").replace(/^\s*[-*+]\s+/, "").trim();
  const marked = /^([A-H])\s+is\s+(correct|right|wrong|incorrect)\b\s*[:.\-–—]?\s*([\s\S]*)$/i.exec(s);
  if (marked) return { letter: marked[1].toUpperCase(), correct: /correct|right/i.test(marked[2]), text: marked[3].trim() };
  const lead = /^\(?([A-H])[.):]\s*([\s\S]*)$/i.exec(s);
  if (lead) return { letter: lead[1].toUpperCase(), correct: false, text: lead[2].trim() };
  return null;
}

/** "(case)" / "(recall)" on a question heading is a tag, not the start of the stem. */
function stripQuestionTag(text) {
  return String(text || "").replace(/^\((?:case|recall|vignette|short(?:\s+answer)?)\)\s*/i, "").trim();
}

/** Entries of a numbered section ("1. …", "Q2: …", "Step 9: …"): [{ n, label, text }]. */
function numberedEntries(lines, { allowStep = false } = {}) {
  const entries = [];
  const re = allowStep
    ? /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:(Step|Q|Question)\s*)?(\d{1,3})(?:\*\*)?\s*[.:)]\s*(?:\*\*)?\s*(.*)$/i
    : /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:(Q|Question)\s*)?(\d{1,3})(?:\*\*)?\s*[.:)]\s*(?:\*\*)?\s*(.*)$/i;
  let cur = null;
  for (const line of lines) {
    const m = re.exec(line.text);
    if (m) {
      cur = { n: Number(m[2]), label: m[1] ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}` : m[2], text: m[3], line: line.idx };
      entries.push(cur);
    } else if (cur && line.text.trim() && !SEPARATOR_RE.test(line.text) && !headerOf(line)) {
      cur.text += ` ${line.text.trim()}`;
    } else if (!line.text.trim() && cur && /\S/.test(cur.text)) {
      cur = null;
    }
  }
  return entries;
}

function parseLookBack(lines) {
  const out = new Map();
  for (const e of numberedEntries(lines)) {
    const arrow = /\s*(?:→|->|=>|➜|➔)\s*/.exec(e.text);
    const left = arrow ? e.text.slice(0, arrow.index) : e.text;
    const right = arrow ? e.text.slice(arrow.index + arrow[0].length) : "";
    const split = left.split(/\s*\(([a-z])\)\s+/);
    const prompts = [];
    if (split.length > 1) {
      for (let i = 1; i + 1 < split.length; i += 2) prompts.push({ key: split[i], text: oneLine(split[i + 1]) });
    } else if (oneLine(left)) prompts.push({ key: "a", text: oneLine(left) });
    out.set(e.n, { prompts, refsRaw: oneLine(right), refs: findRefs(e.text) });
  }
  return out;
}

// ---------- answers written as one heading per question ----------

const LABEL_LINE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)\s*([^*_\n:]{2,60}?)\s*(?::\s*(?:\*\*|__)|(?:\*\*|__)\s*:)\s*(.*)$/;
const PLAIN_LABEL_RE = /^\s*(?:[-*+]\s+)?([A-Za-z][A-Za-z'’ /-]{1,58}?)\s*:\s*(.*)$/;
const SEPARATOR_RE = /^\s*(?:[-*_]\s*){3,}$/;

/** A bold label, or a plain one when the name is a known answer-block label (`Look back:`, `Trace:`). */
function labelLine(text) {
  const bold = LABEL_LINE_RE.exec(text);
  if (bold) return { label: bold[1].trim(), rest: bold[2] || "" };
  const plain = PLAIN_LABEL_RE.exec(text);
  if (!plain) return null;
  const name = plain[1].trim();
  if (!/^(?:answer|ans|correct(?:\s+answer)?|breakdown|trace|explanation|rationale|why|reason(?:ing)?|distractors?|why the distractors fail|look\s?back|recall|self[- ]?test|links?|see(?:\s+also)?|references?|stem|background|source(?:\s+flag)?|note)$/i.test(name)) return null;
  return { label: name, rest: plain[2] || "" };
}

/** Items of a bulleted or numbered list ("- A. text", "1) text"); wrapped lines join the item above. */
function listItems(lines) {
  const items = [];
  for (const raw of lines) {
    const m = /^\s*(?:[-*+]|\d{1,3}[.)])\s+(.*)$/.exec(raw);
    if (m) items.push(m[1].trim());
    else if (raw.trim() && items.length) items[items.length - 1] += ` ${raw.trim()}`;
  }
  return items;
}

/**
 * The body of one answer entry: paragraphs introduced by a bold label (`**Trace:** …`,
 * `**Why the distractors fail:**` + a list, `**Look back:**` + a numbered list, `**Links:** [[a]] · [[b]]`).
 */
function parseEntryBody(lines, isKnownTitle = null) {
  const blocks = [{ label: "", lines: [] }];
  for (const line of lines) {
    if (SEPARATOR_RE.test(line.text)) continue;
    // A later heading (## Cover more material) is the next section, not more of this answer.
    if (/^#{1,6}\s+\S/.test(line.text.trim()) && !labelLine(line.text)) break;
    const m = labelLine(line.text);
    if (m) blocks.push({ label: m.label, lines: m.rest ? [m.rest] : [] });
    else blocks[blocks.length - 1].lines.push(line.text);
  }
  const parts = { lead: "", title: "", stem: "", answer: "", distractors: {}, background: "", sourceFlag: "", other: "", extra: [] };
  const lookBack = [];
  const refs = [];
  let titleRaw = "";
  for (const b of blocks) {
    const body = b.lines.join("\n").trim();
    if (!body) continue;
    const L = b.label.toLowerCase();
    if (!L) parts.lead = oneLine(body);
    else if (/^look\s?back|^recall|^self[- ]?test/.test(L)) {
      const items = listItems(b.lines.filter((l) => !/^\s*see\s+\[\[/i.test(l)));
      const inline = body.split(/\s*\(([a-z])\)\s+/);
      if (items.length) items.forEach((t, i) => lookBack.push({ key: String(i + 1), text: oneLine(t) }));
      else if (inline.length > 2) for (let i = 1; i + 1 < inline.length; i += 2) lookBack.push({ key: inline[i], text: oneLine(inline[i + 1]) });
      else lookBack.push({ key: "a", text: oneLine(body) });
    } else if (/distractor|why (the )?(others?|wrong|incorrect)|why not|wrong answers?|other options|why the other|breakdown/.test(L)) {
      const items = listItems(b.lines);
      const distractors = {};
      const corrects = [];
      let used = false;
      for (const item of items) {
        const c = classifyDistractor(item);
        if (!c) continue;
        used = true;
        if (c.correct) corrects.push(c.text);
        else distractors[c.letter] = c.text;
      }
      if (used && (Object.keys(distractors).length || corrects.length)) {
        if (Object.keys(distractors).length) parts.distractors = distractors;
        if (corrects.length) parts.answer = [parts.answer, ...corrects].filter(Boolean).join(" ");
        if (/^breakdown$/i.test(b.label)) parts.extra.push({ label: "Breakdown", text: body });
      } else if (/^breakdown$/i.test(b.label)) parts.extra.push({ label: "Breakdown", text: body });
      else parts.distractors = splitDistractors(items.length ? items.map((t) => t.replace(/^\(?([A-H])[.):]\s*/i, "$1: ")).join(" ") : oneLine(body));
    } else if (/^(links?|see( also)?|references?|resources?|review( notes?)?|go back to|notes?|study)$/.test(L)) {
      const found = findRefs(body);
      refs.push(...found);
      if (!found.length) titleRaw = oneLine(body).replace(/\s+[·•|]\s+/g, ", ");
    } else if (L === "stem") parts.stem = oneLine(body);
    else if (/^(answer|why (this is )?(right|correct)|correct( answer)?)$/.test(L)) parts.answer = oneLine(body);
    else if (L === "background") parts.background = oneLine(body);
    else if (/^source( flag)?$/.test(L)) parts.sourceFlag = oneLine(body);
    else parts.extra.push({ label: b.label.replace(/\s+/g, " "), text: body });
  }
  // Links anywhere in the answer (Trace, distractor bullets, Look back, …) count too, not just the Links line.
  refs.push(...findRefs(lines.filter((l) => !SEPARATOR_RE.test(l.text)).map((l) => l.text).join("\n")));
  return { parts, lookBack, refs, titleRaw: titleRaw ? splitTitleList(titleRaw, isKnownTitle).join(", ") : "" };
}

/**
 * One answer per question inside an Answer Key or Answers section. A line is an entry when it names
 * the question and a choice (`### 1. Correct: B — …`, `### Answer 1 — C) …`, `1. B`, `2) a – because`).
 * The body runs until the next entry or a shallower heading (`## Cover more material`).
 * @returns {Map<number, object>|null} null when the section isn't written that way
 */
function headingEntries(lines, isKnownTitle = null) {
  const marks = [];
  lines.forEach((l, i) => {
    if (SEPARATOR_RE.test(l.text)) return;
    const entry = answerEntryOf(l.text);
    if (!entry) return;
    const heading = /^(#{1,6})\s+/.exec(l.text.trim());
    marks.push({ i, level: heading ? heading[1].length : 0, entry });
  });
  if (!marks.length) return null;
  const out = new Map();
  marks.forEach((h, k) => {
    let end = k + 1 < marks.length ? marks[k + 1].i : lines.length;
    for (let i = h.i + 1; i < end; i++) {
      const lv = /^(#{1,6})\s+\S/.exec(lines[i].text.trim());
      if (!lv || answerEntryOf(lines[i].text)) continue;
      const level = lv[1].length;
      if (h.level === 0 || level < h.level) {
        end = i;
        break;
      }
    }
    const body = parseEntryBody(lines.slice(h.i + 1, end), isKnownTitle);
    body.parts.title = oneLine(h.entry.title);
    if (!out.has(h.entry.n)) out.set(h.entry.n, { n: h.entry.n, structured: true, letter: h.entry.letter, ...body, line: lines[h.i].idx });
  });
  return out.size ? out : null;
}

// ---------- choices written inside one paragraph ----------

/**
 * "…which is best? A. First B. Second C. Third" → the stem and its choices. Used when the choices
 * aren't on their own lines. Needs letters in order starting at A (so "vitamin A." in a stem is
 * ignored unless B, C… follow it), uppercase, each followed by "." or ")" and a space.
 * @returns {{ stem: string, choices: Array<{ letter: string, text: string }> }|null}
 */
export function splitInlineChoices(text) {
  const src = String(text || "");
  const marks = [...src.matchAll(/(?:^|\s)\(?([A-H])[.)]\s+(?=\S)/g)].map((m) => ({ letter: m[1], at: m.index, end: m.index + m[0].length, lead: m[0].length - m[0].trimStart().length }));
  // The last "A." that is followed by B, C, … in order is where the choices begin.
  for (let a = marks.length - 1; a >= 0; a--) {
    if (marks[a].letter !== "A") continue;
    const run = [marks[a]];
    for (let i = a + 1; i < marks.length; i++) {
      const want = LETTERS[LETTERS.indexOf(run[run.length - 1].letter) + 1];
      if (marks[i].letter === want) run.push(marks[i]);
    }
    if (run.length < 2) continue;
    const choices = run.map((m, i) => {
      const stop = i + 1 < run.length ? run[i + 1].at : src.length;
      return { letter: m.letter, text: src.slice(m.end, stop).replace(/\s+/g, " ").trim() };
    });
    if (choices.some((c) => !c.text)) continue;
    return { stem: src.slice(0, run[0].at).replace(/\s+/g, " ").trim(), choices };
  }
  return null;
}

// ---------- question blocks ----------

function newBlock(label, n, stem, line, group) {
  return { n, label, stem: stem ? [stem] : [], choices: [], answerLines: [], explainLines: [], lookBack: [], distractors: {}, inlineLetter: null, line, group, mode: "stem", raw: [] };
}

function pushAnswerText(block, text) {
  const t = text.trim();
  if (!t) return;
  const { letter, rest } = leadLetter(t);
  if (letter && block.choices.length && !block.inlineLetter) {
    block.inlineLetter = letter;
    if (oneLine(rest)) block.answerLines.push(rest);
  } else block.answerLines.push(t);
}

/** "**Correct answer: C**", "Look back:", "### Breakdown" — a label inside the open question. */
function blockLabel(text) {
  const m = /^(?:#{1,6}\s+)?(?:[-*+]\s+)?(?:\*\*|__)?(Answer|Ans|Correct(?:\s+answer)?|Breakdown|Trace|Explanation|Rationale|Why|Reason(?:ing)?|Distractors?|Why the distractors fail|Look\s?back|Links?|See(?:\s+also)?)\s*(?:\*\*|__)?\s*[:\-–—]\s*(?:\*\*|__)?\s*(.*)$/i.exec(String(text || "").trim());
  return m ? { name: m[1], rest: m[2].replace(/\*\*|__/g, "").trim() } : null;
}

function isExplicitQuestion(text) {
  const t = String(text || "").trim();
  if (/^\*\*\d{1,3}\*\*/.test(t)) return true;
  const bare = t.replace(/^#{1,6}\s+/, "").replace(/^(?:[-*+]\s+)/, "").replace(/\*\*|__/g, "").trim();
  return /^(?:question\s+\d|q\s*\d)/i.test(bare) || /^q\s*[:.)]/i.test(bare);
}

function answerOpen(cur) {
  return Boolean(cur && (cur.choices.length || cur.inlineLetter || cur.lookBack.length || cur.mode === "answer" || cur.mode === "explain" || cur.mode === "lookback" || cur.mode === "distractors"));
}

/** A numbered line followed by A/B/True choices is the next question, not a look-back prompt. */
function followedByChoices(lines, from) {
  let prose = 0;
  for (let k = from + 1; k < lines.length && k < from + 8; k++) {
    const raw = lines[k].text;
    const t = raw.trim();
    if (!t || SEPARATOR_RE.test(raw)) continue;
    if (CHOICE_RE.test(raw)) {
      const m = CHOICE_RE.exec(raw);
      return (m[1] || m[2]).toUpperCase() === "A";
    }
    if (/^[-*+]\s+(True|False)\s*$/i.test(t)) return true;
    const lab = blockLabel(raw);
    if (lab && /^(?:answer|ans|correct(?:\s+answer)?)$/i.test(lab.name)) return true;
    if (/^#{1,6}\s+/.test(t) || lab || isExplicitQuestion(raw)) return false;
    prose += 1;
    if (prose >= 3) return false;
  }
  return false;
}

function applyBlockLabel(cur, lab) {
  const L = lab.name.toLowerCase();
  if (/^look\s?back/.test(L)) cur.mode = "lookback";
  else if (/distractor|why the distractors fail/.test(L)) cur.mode = "distractors";
  else if (/^(answer|ans|correct(?:\s+answer)?)$/.test(L)) {
    cur.mode = "answer";
    pushAnswerText(cur, lab.rest);
  } else {
    cur.mode = "explain";
    if (lab.rest) cur.explainLines.push(lab.rest);
  }
}

function collectBlocks(lines, group) {
  const blocks = [];
  let cur = null;
  const startBlock = (label, n, stem, line) => {
    cur = newBlock(label, n, stripQuestionTag(stem), line, group);
    blocks.push(cur);
  };
  const shortAnswer = (t, at) => {
    const m = SHORT_ANSWER_RE.exec(t);
    if (!m) return null;
    if (/^\s*(?:[-*+]\s+)?\*\*/.test(t)) return m;
    const next = lines.slice(at + 1).find((l) => l.text.trim());
    const nextChoice = next && CHOICE_RE.exec(next.text);
    return cur && !cur.choices.length && nextChoice && (nextChoice[1] || nextChoice[2]).toUpperCase() === "B" ? null : m;
  };
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const t = line.text;
    const trimmed = t.trim();
    const co = line.callout;
    if (co && /^(question|quiz|faq|q)$/.test(co.type)) {
      startBlock(`Q${blocks.length + 1}`, blocks.length + 1, co.title, line.idx);
      continue;
    }
    if (co && /^(success|answer|check|tip|done)$/.test(co.type) && cur) {
      cur.mode = "answer";
      if (co.title && !/^(answer|show answer|reveal|solution|click to reveal)s?$/i.test(co.title)) pushAnswerText(cur, co.title);
      continue;
    }
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(trimmed);
    if (heading) {
      const h = stripMd(heading[1]);
      const bare = /^(?:question|q)\s*(\d{1,3})\b\s*[.:)\-–—]?\s*(.*)$/i.exec(h);
      if (bare) {
        startBlock(`Q${bare[1]}`, Number(bare[1]), bare[2], line.idx);
        continue;
      }
      const qs = QSTART_RE.exec(h);
      if (qs) {
        startBlock(qs[1] ? `Q${qs[1]}` : `Q${blocks.length + 1}`, qs[1] ? Number(qs[1]) : blocks.length + 1, qs[2], line.idx);
        continue;
      }
      const lab = blockLabel(trimmed);
      if (lab && cur) {
        applyBlockLabel(cur, lab);
        continue;
      }
      if (cur) cur = null;
      continue;
    }
    const qs = QSTART_RE.exec(t);
    if (qs && !CHOICE_RE.test(t) && (!answerOpen(cur) || isExplicitQuestion(t) || followedByChoices(lines, li))) {
      startBlock(qs[1] ? `Q${qs[1]}` : `Q${blocks.length + 1}`, qs[1] ? Number(qs[1]) : blocks.length + 1, qs[2], line.idx);
      continue;
    }
    if (!cur) continue;
    if (SEPARATOR_RE.test(t)) continue; // a horizontal rule between questions
    cur.raw.push(t);
    if (!trimmed) {
      if (cur.mode === "stem" && cur.stem.length && cur.choices.length) cur.mode = "afterChoices";
      continue;
    }
    const lab = blockLabel(t);
    if (lab) {
      applyBlockLabel(cur, lab);
      continue;
    }
    if (cur.mode === "lookback") {
      if (/^\s*see\s+\[\[/i.test(trimmed)) continue;
      const item = /^\s*(?:\d{1,3}[.)]|[-*+])\s+(.*)$/.exec(trimmed);
      if (item) cur.lookBack.push({ key: String(cur.lookBack.length + 1), text: oneLine(item[1]) });
      continue;
    }
    if (cur.mode === "distractors" || cur.mode === "explain") {
      const classified = classifyDistractor(trimmed);
      if (classified) {
        if (classified.correct) {
          if (classified.text) cur.explainLines.push(classified.text);
          if (!cur.inlineLetter) cur.inlineLetter = classified.letter;
        } else cur.distractors[classified.letter] = classified.text;
        continue;
      }
    }
    // Choices laid out as a table: | A | text |  or  | A. text |  (header and separator rows are skipped).
    let choice = CHOICE_RE.exec(t);
    if (!choice && /^\s*\|/.test(t)) {
      const cells = t.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const lead = /^\(?([A-Ha-h])[.)]?\)?$/.exec(cells[0] || "");
      const merged = /^\(?([A-Ha-h])[.)]\s+(\S.*)$/.exec(cells[0] || "");
      if (lead && cells[1]) choice = [t, undefined, lead[1], cells.slice(1).filter(Boolean).join(" — ")];
      else if (merged) choice = [t, undefined, merged[1], [merged[2], ...cells.slice(1)].filter(Boolean).join(" — ")];
      else if (cur.mode !== "answer" && cur.mode !== "explain") continue;
    }
    const ans = INLINE_ANSWER_RE.exec(t) || shortAnswer(t, li);
    const exp = EXPLAIN_RE.exec(t);
    if (ans && cur.mode !== "explain") {
      cur.mode = "answer";
      pushAnswerText(cur, ans[1]);
    } else if (exp) {
      cur.mode = "explain";
      if (exp[1]) cur.explainLines.push(exp[1]);
    } else if (cur.mode === "answer") {
      if (!cur.answerLines.length && !cur.inlineLetter) pushAnswerText(cur, trimmed);
      else cur.answerLines.push(trimmed);
    }
    else if (cur.mode === "explain") cur.explainLines.push(trimmed);
    else if (choice && (cur.choices.length || (choice[1] || choice[2]).toUpperCase() === "A")) {
      cur.mode = "choices";
      cur.choices.push({ letter: (choice[1] || choice[2]).toUpperCase(), text: choice[3].trim() });
    } else if (cur.mode === "choices" && !choice && /^\s{2,}\S/.test(t) && cur.choices.length) {
      cur.choices[cur.choices.length - 1].text += ` ${trimmed}`;
    } else if (cur.mode === "stem" || cur.mode === "afterChoices") {
      if (/^[-*+]\s+(True|False)\s*$/i.test(trimmed)) cur.choices.push({ letter: /true/i.test(trimmed) ? "A" : "B", text: /true/i.test(trimmed) ? "True" : "False", tf: true });
      else cur.stem.push(trimmed);
    } else cur.explainLines.push(trimmed);
  }
  return blocks;
}

/** The write-up that was printed under the question (breakdown, distractors, look back). */
function inlineParts(block) {
  const explain = block.explainLines.map((l) => l.trim()).filter(Boolean).join("\n\n");
  const hasD = Object.keys(block.distractors || {}).length > 0;
  if (!explain && !hasD && !(block.lookBack || []).length) return null;
  return {
    lead: "",
    title: "",
    stem: "",
    answer: "",
    distractors: { ...block.distractors },
    background: "",
    sourceFlag: "",
    other: "",
    extra: explain ? [{ label: "Breakdown", text: explain }] : [],
  };
}

function richness(parts, lookBack) {
  if (!parts && !(lookBack || []).length) return 0;
  return (parts?.extra?.length || 0) + Object.keys(parts?.distractors || {}).length + (lookBack?.length || 0) + (parts?.stem ? 1 : 0) + (parts?.answer ? 1 : 0) + (parts?.title ? 1 : 0);
}

/** `Front::Back` lines and `Question` / `?` / `Answer` blocks. */
function collectCards(lines, group) {
  const cards = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text.trim();
    const m = /^(?:[-*+]\s+)?(?!.*(?:https?|ftp):\/\/)(.+?)\s*::\s*(.+)$/.exec(t);
    if (m && !QSTART_RE.test(t)) {
      cards.push({ prompt: stripMd(m[1]), answer: oneLine(m[2]), line: lines[i].idx, group });
      continue;
    }
    const front = /^(?:\*\*)?Front(?:\*\*)?\s*[:\-]\s*(?:\*\*)?\s*(.+)$/i.exec(t);
    if (front) {
      const back = lines.slice(i + 1, i + 4).map((l) => /^(?:\*\*)?Back(?:\*\*)?\s*[:\-]\s*(?:\*\*)?\s*(.+)$/i.exec(l.text.trim())).find(Boolean);
      if (back) cards.push({ prompt: oneLine(front[1]), answer: oneLine(back[1]), line: lines[i].idx, group });
      continue;
    }
    if (t === "?" && i > 0) {
      const q = [];
      for (let k = i - 1; k >= 0 && lines[k].text.trim(); k--) q.unshift(lines[k].text.trim());
      const a = [];
      for (let k = i + 1; k < lines.length && lines[k].text.trim(); k++) a.push(lines[k].text.trim());
      if (q.length && a.length) cards.push({ prompt: oneLine(q.join(" ")), answer: oneLine(a.join(" ")), line: lines[i].idx, group });
    }
  }
  return cards;
}

// ---------- the parser ----------

/**
 * @param {string} text note text (frontmatter allowed)
 * @param {{ path?: string, name?: string, isKnownTitle?: (title: string) => boolean }} [opts]
 * @returns {{
 *   kind: "practice"|"journey"|"cards"|"none", title: string, order: number|null, preamble: string,
 *   questions: object[], related: object[], warnings: string[]
 * }}
 */
export function parseQuizNote(text, { path = "", name = "", isKnownTitle = null } = {}) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const lines = toLines(body);
  const warnings = [];
  const sourceKey = path || name;

  // ----- sections -----
  const sections = [];
  let cur = { kind: "front", title: "", lines: [], group: { stop: "", part: "" } };
  sections.push(cur);
  const group = { stop: "", part: "" };
  let sawJourney = false;
  for (const line of lines) {
    let h = headerOf(line);
    // Inside an answer section written as one heading per question, bold labels like "**Look back:**"
    // and deeper headings belong to that question's answer; they don't start a new section.
    if (h && (cur.kind === "key" || cur.kind === "answers") && cur.entryLevel && (h.via === "bold" || (h.via === "heading" && h.level > cur.entryLevel))) h = null;
    if (h) {
      if (h.kind === "stop") {
        group.stop = h.title;
        group.part = "";
        sawJourney = true;
      } else if (h.kind === "part") group.part = h.title;
      else if (h.kind === "recall") {
        sawJourney = true;
        group.part = group.part && group.part.toUpperCase().startsWith(`PART ${h.part}`) ? group.part : `Part ${h.part}`;
      }
      cur = { kind: h.kind, title: h.title, part: h.part || "", lines: [], group: { ...group } };
      sections.push(cur);
      if (h.kind === "key" && h.inline) cur.lines.push({ text: h.inline, idx: line.idx, callout: null });
      continue;
    }
    cur.lines.push(line);
    if (!cur.entryLevel && (cur.kind === "key" || cur.kind === "answers")) cur.entryLevel = entryHeadingLevel(line.text);
  }

  const title =
    (typeof meta.title === "string" && meta.title) ||
    stripMd(((lines.find((l) => /^#\s+/.test(l.text.trim())) || lines.find((l) => l.text.trim()) || { text: "" }).text.trim()).replace(/^#\s+/, "")) ||
    name.replace(/\.md$/i, "");
  const orderMatch = /\((\d)(?:st|nd|rd|th)[-\s]order\)/i.exec(title) || /\b(\d)(?:st|nd|rd|th)[-\s]order\b/i.exec(sections[0].lines.map((l) => l.text).join(" "));
  const order = orderMatch ? Math.min(3, Math.max(1, Number(orderMatch[1]))) : null;
  const preamble = sections[0].lines
    .map((l) => l.text.trim())
    .filter(Boolean)
    .slice(1)
    .join(" ");

  const ofKind = (k) => sections.filter((s) => s.kind === k);
  const questions = [];

  // ----- journey recall prompts -----
  const outline = new Map();
  for (const s of sections) {
    for (const l of [{ text: s.title }, ...s.lines]) {
      const m = STEP_OUTLINE_RE.exec(l.text.trim());
      if (m) outline.set(Number(m[1]), { title: oneLine(m[2]), refs: findRefs(l.text) });
    }
  }
  const answerSections = ofKind("answers");
  const journeyAnswers = [];
  if (sawJourney) {
    for (const s of answerSections) {
      for (const e of numberedEntries(s.lines, { allowStep: true })) journeyAnswers.push({ ...e, group: s.group });
    }
  }

  const recalls = sections.filter((s) => s.kind === "recall");
  let journeyCount = 0;
  for (const s of recalls) {
    const entries = [];
    let curEntry = null;
    for (const line of s.lines) {
      const t = line.text.trim();
      if (!t) {
        curEntry = null;
        continue;
      }
      const m = /^(?:[-*+]\s+)?(?:\*\*)?(?:(Step|Q|Question)\s*)?(\d{1,3})(?:\*\*)?\s*[:.)]\s*(?:\*\*)?\s*(.+)$/i.exec(t);
      if (m && /[:)]/.test(t.slice(0, t.indexOf(m[3])))) {
        curEntry = { n: Number(m[2]), label: m[1] ? `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}` : `Q${m[2]}`, text: m[3], line: line.idx };
        entries.push(curEntry);
      } else if (curEntry && !STEP_OUTLINE_RE.test(t)) curEntry.text += ` ${t}`;
      else if (/\?\s*$/.test(t) && !curEntry) {
        curEntry = { n: entries.length + 1, label: `Q${entries.length + 1}`, text: t.replace(BULLET_RE, ""), line: line.idx };
        entries.push(curEntry);
      }
    }
    for (const e of entries) {
      const pick =
        journeyAnswers.find((a) => a.n === e.n && a.group.part === s.group.part && a.group.stop === s.group.stop) ||
        journeyAnswers.find((a) => a.n === e.n && a.group.stop === s.group.stop) ||
        journeyAnswers.find((a) => a.n === e.n);
      const step = outline.get(e.n);
      journeyCount += 1;
      questions.push({
        kind: "recall",
        type: "short",
        n: e.n,
        label: e.label,
        prompt: oneLine(e.text),
        choices: [],
        correct: null,
        answer: pick ? oneLine(pick.text) : "",
        explanation: "",
        parts: null,
        lookBack: [],
        refs: step?.refs || [],
        stepTitle: step ? `Step ${e.n}. ${step.title}` : "",
        group: { ...s.group },
        line: e.line,
      });
      if (!pick) warnings.push(`${e.label}: no answer found in an Answers block.`);
    }
  }

  // ----- practice-set style questions -----
  const qSections = ofKind("questions");
  let region = qSections.length ? qSections.flatMap((s) => s.lines) : sections.filter((s) => s.kind === "front" || (!sawJourney && s.kind === "part")).flatMap((s) => s.lines);
  if (qSections.length === 0 && sections[0].lines.length) region = sections[0].lines.slice();
  const blocks = collectBlocks(region, { stop: "", part: "" });

  // A key written per question ("### Answer 1 — C)", "### 1. Correct: B"), or as a list/table ("1. B", "| 1 | B |").
  const answerEntries = new Map();
  if (!sawJourney) {
    for (const s of [...ofKind("key"), ...answerSections]) {
      const byHeading = headingEntries(s.lines, isKnownTitle);
      if (byHeading) for (const [n, e] of byHeading) if (!answerEntries.has(n)) answerEntries.set(n, e);
    }
    for (const s of answerSections) {
      if (s.entryLevel) continue;
      for (const e of numberedEntries(s.lines)) if (!answerEntries.has(e.n)) answerEntries.set(e.n, e);
    }
  }
  const keyMap = new Map();
  for (const s of ofKind("key")) {
    // Once each question has its own entry, a number inside the explanation must not become the key.
    const structured = headingEntries(s.lines, isKnownTitle);
    const text = structured
      ? s.lines.filter((l) => isCompactKey(l.text)).map((l) => l.text).join(" · ")
      : s.lines.map((l) => l.text).join(" · ");
    for (const [n, letter] of parseKeyPairs(text)) if (!keyMap.has(n)) keyMap.set(n, letter);
  }
  const lookBack = new Map();
  for (const s of ofKind("lookback")) for (const [n, v] of parseLookBack(s.lines)) lookBack.set(n, v);

  // Labels this note repeats in its explanations beyond the usual ones become their own sections.
  const learned = learnLabels([...answerEntries.values()].filter((e) => !e.structured).map((e) => leadLetter(e.text).rest));

  const seenKeys = new Set();
  for (const b of blocks) {
    let stem = oneLine(b.stem.join(" "));
    if (!stem) continue;
    // Choices that share a paragraph ("A. … B. … C. …"), with or without a first one on its own line.
    let blockChoices = b.choices;
    {
      const joined = blockChoices.length ? blockChoices.map((c) => `${c.letter}. ${c.text}`).join(" ") : stem;
      const inline = splitInlineChoices(joined);
      if (inline && inline.choices.length > blockChoices.length) {
        if (!blockChoices.length) stem = inline.stem;
        blockChoices = inline.choices;
      }
      if (!stem) continue;
    }
    const entry = answerEntries.get(b.n);
    const flat = entry && !entry.structured ? leadLetter(entry.text) : { letter: null, rest: "" };
    const entryLetter = entry?.structured ? entry.letter : flat.letter;
    const rest = flat.rest;
    const fromEntry = entry?.structured ? entry.parts : entry ? splitExplanation(rest, learned) : null;
    const fromInline = inlineParts(b);
    const parts = richness(fromInline, b.lookBack) > richness(fromEntry, entry?.lookBack) ? fromInline : fromEntry;
    const inlineText = oneLine(b.answerLines.join(" "));
    const explainText = b.explainLines.map((l) => l.trim()).filter(Boolean).join("\n\n");
    const stated = entryLetter || b.inlineLetter || null;
    let correct = stated || keyMap.get(b.n) || null;
    if (keyMap.get(b.n) && stated && keyMap.get(b.n) !== stated) correct = keyMap.get(b.n);
    const choices = blockChoices.map((c) => ({ ...c }));
    const isTF = choices.length === 2 && choices.every((c) => c.tf || /^(true|false)$/i.test(c.text));
    let type = "short";
    if (isTF) {
      type = "truefalse";
      if (!correct && /^(t(rue)?|f(alse)?)\b/i.test(inlineText)) correct = /^t/i.test(inlineText) ? "A" : "B";
    } else if (choices.length >= 2 && correct && LETTERS.includes(correct) && choices.some((c) => c.letter === correct)) type = "mcq";
    if (type === "short" && choices.length >= 2) {
      stem = `${stem}\n\n${choices.map((c) => `- ${c.letter}. ${c.text}`).join("\n")}`;
      if (!correct) warnings.push(`${b.label}: no answer key found for this multiple-choice question.`);
    }
    const kc = keyMap.get(b.n) && stated && keyMap.get(b.n) !== stated;
    if (kc) warnings.push(`${b.label}: answer key says ${keyMap.get(b.n)} but the breakdown starts with ${stated}.`);
    const choiceTexts = type === "mcq" || type === "truefalse" ? choices.map((c) => c.text) : [];
    const picked = choices.find((c) => c.letter === correct);
    let answer = inlineText || (parts?.answer ? parts.answer : "");
    if (type === "mcq" && picked) answer = picked.text;
    if (type === "truefalse" && picked) answer = picked.text;
    if (!answer && parts?.lead) answer = parts.lead;
    const lb = lookBack.get(b.n);
    const refs = [
      ...findRefs(`${b.stem.join("\n")} ${inlineText} ${explainText} ${b.raw.join("\n")} ${entry && !entry.structured ? entry.text : ""}`),
      ...(entry?.structured ? entry.refs : []),
      ...(lb ? lb.refs : []),
    ];
    const titleRaw = entry?.structured && entry.titleRaw ? entry.titleRaw : lb && lb.refsRaw && !lb.refs.length ? lb.refsRaw : "";
    const titleRefs = titleRaw ? splitTitleList(titleRaw, isKnownTitle).map((t) => ({ kind: "wiki", target: t, subpath: "", label: t, plain: true })) : [];
    const explanation = explainText || (parts?.extra?.length ? parts.extra.map((x) => x.text).join("\n\n") : "") || (entry && !entry.structured ? oneLine(rest) : "");
    const key = hashKey(`${sourceKey}|${norm(stem)}|${choiceTexts.map(norm).join("|")}`);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    questions.push({
      kind: "practice",
      type,
      n: b.n,
      label: b.label,
      prompt: stem,
      choices: choiceTexts,
      correct: type === "mcq" || type === "truefalse" ? correct : null,
      answer,
      explanation,
      parts: parts && (parts.stem || parts.answer || parts.title || parts.extra?.length || Object.keys(parts.distractors).length || parts.background || parts.sourceFlag) ? parts : null,
      lookBack: (entry?.structured && entry.lookBack.length ? entry.lookBack : b.lookBack.length ? b.lookBack : lb ? lb.prompts : []),
      refs: dedupeRefs([...refs, ...titleRefs]),
      titleRaw,
      stepTitle: "",
      group: { stop: "", part: "" },
      line: b.line,
    });
  }

  // ----- flashcards -----
  const cardRegion = [...region, ...(qSections.length ? [] : sections.filter((s) => !["key", "answers", "lookback", "meta", "recall"].includes(s.kind)).flatMap((s) => s.lines))];
  const seenCardLines = new Set();
  for (const c of collectCards(cardRegion, { stop: "", part: "" })) {
    if (seenCardLines.has(c.line)) continue;
    seenCardLines.add(c.line);
    const key = hashKey(`${sourceKey}|${norm(c.prompt)}|card`);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    questions.push({
      kind: "cards",
      type: "flashcard",
      n: questions.length + 1,
      label: "Card",
      prompt: c.prompt,
      choices: [],
      correct: null,
      answer: c.answer,
      explanation: "",
      parts: null,
      lookBack: [],
      refs: findRefs(`${c.prompt} ${c.answer}`),
      stepTitle: "",
      group: c.group,
      line: c.line,
    });
  }

  // ----- finish -----
  const related = [];
  for (const s of ofKind("meta")) {
    if (!/related|links?/i.test(s.title)) continue;
    const joined = s.lines.map((l) => l.text.trim()).filter(Boolean).join(", ");
    const found = findRefs(joined);
    if (found.length) related.push(...found);
    else for (const t of splitTitleList(joined.replace(BULLET_RE, ""), isKnownTitle)) related.push({ kind: "wiki", target: t, subpath: "", label: t, plain: true });
  }
  if (sawJourney) {
    const lookup = /Lookup\s*:\s*([^\n]+)/i.exec(body);
    if (lookup) {
      const tail = lookup[1].split(/\s+·\s+/);
      for (const part of tail) for (const t of splitTitleList(part, isKnownTitle)) related.push({ kind: "wiki", target: t.replace(/\.$/, ""), subpath: "", label: t.replace(/\.$/, ""), plain: true });
    }
  }

  questions.forEach((q, i) => {
    q.key = hashKey(`${sourceKey}|${norm(q.prompt)}|${q.choices.map(norm).join("|")}`);
    q.index = i;
    q.order = order;
  });

  let kind = "none";
  if (questions.length) kind = sawJourney && journeyCount ? "journey" : questions.some((q) => q.kind === "practice") ? "practice" : "cards";
  return { kind, title: oneLine(title), order, preamble: oneLine(preamble).slice(0, 1200), questions, related: dedupeRefs(related), warnings, profile: profileOf(questions, kind) };
}

/**
 * What the reader found, for the status line: how many questions have choices, answers, explanations,
 * look-back prompts and links, and which ones are missing something that their kind normally has.
 */
export function profileOf(questions, kind = "practice") {
  const list = questions || [];
  const hasAnswer = (q) => Boolean(q.correct || (q.answer && q.answer.trim()));
  const mcqLike = list.filter((q) => q.type === "mcq" || q.type === "truefalse" || /^- [A-H]\. /m.test(q.prompt || ""));
  const out = {
    kind,
    total: list.length,
    // Choices that were found but couldn't be scored (no answer) stay listed in the question text.
    withChoices: list.filter((q) => (q.choices || []).length >= 2 || /^- [A-H]\. /m.test(q.prompt || "")).length,
    answered: list.filter(hasAnswer).length,
    explained: list.filter((q) => q.explanation || q.parts).length,
    lookBack: list.filter((q) => (q.lookBack || []).length).length,
    links: list.reduce((n, q) => n + (q.refs || []).filter((r) => r.kind !== "url").length, 0),
    missingAnswers: list.filter((q) => !hasAnswer(q) || (q.type === "short" && /^- [A-H]\. /m.test(q.prompt || ""))).map((q) => q.label),
    // A question that looks like multiple choice but came out without choices (or the reverse) was probably misread.
    oddChoices: list.filter((q) => q.kind === "practice" && q.type === "short" && !(q.choices || []).length && mcqLike.includes(q)).map((q) => q.label),
  };
  out.problems = [];
  if (!out.total) out.problems.push("no questions found");
  if (out.missingAnswers.length) out.problems.push(`no answer for ${out.missingAnswers.slice(0, 4).join(", ")}${out.missingAnswers.length > 4 ? ` and ${out.missingAnswers.length - 4} more` : ""}`);
  return out;
}

/** The detection line: "10 questions · choices, answers, explanations, look back, 24 links". */
export function describeProfile(p) {
  if (!p || !p.total) return "";
  const bits = [];
  const part = (n, what) => (n === p.total ? what : n ? `${what} (${n}/${p.total})` : "");
  if (p.withChoices) bits.push(part(p.withChoices, "choices"));
  bits.push(part(p.answered, "answers") || "no answers");
  if (p.explained) bits.push(part(p.explained, "explanations"));
  if (p.lookBack) bits.push(part(p.lookBack, "look back"));
  if (p.links) bits.push(`${p.links} link${p.links === 1 ? "" : "s"}`);
  return `${p.total} question${p.total === 1 ? "" : "s"} · ${bits.filter(Boolean).join(", ")}`;
}

function dedupeRefs(refs) {
  const seen = new Set();
  const out = [];
  for (const r of refs) {
    const k = `${r.kind}|${String(r.target).toLowerCase()}|${r.subpath}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

/** One-line description for pickers: "10 questions", "2 recall cards", "No questions found". */
export function describeParse(result) {
  const n = result?.questions?.length || 0;
  if (!n) return "No questions found";
  const word = result.kind === "journey" ? "recall card" : result.kind === "cards" ? "flashcard" : "question";
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}
