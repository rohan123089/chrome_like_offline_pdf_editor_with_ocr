import { splitFrontmatter, parseFrontmatter } from "../home/homeModel.js";

/**
 * Study deck: AI questions practiced with Leitner boxes, stored as an Obsidian-friendly
 * Markdown file next to the lecture PDF ("<lecture> - Study.md").
 *
 * Boxes: 0 = new, 1 = missed (last answer wrong), 2-4 = learning, 5 = mastered.
 * A question is due again BOX_DAYS[box] days after its last answer.
 */

export const BOX_DAYS = [0, 0, 1, 3, 7, 21];
const MAX_BOX = 5;
const LETTERS = "ABCDEFGH";
export const QUESTION_TYPES = ["short", "mcq", "truefalse", "flashcard"];
const KNOWN_FM = new Set(["type", "date", "course", "lecture", "hub", "status", "tags", "pages", "covered", "questions", "mastered", "missed", "updated"]);

// ---------- small helpers ----------

function pad(n) {
  return String(n).padStart(2, "0");
}

export function ymd(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function stamp(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return ymd(new Date(y, m - 1, d + days));
}

function oneLine(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Comparison form of a prompt or choice. Keeps any script's letters, digits, decimal points
 * ("1.5" ≠ "15") and symbols ("↑ K+" ≠ "↓ K+"); drops other punctuation.
 */
function normalizePrompt(text) {
  return oneLine(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(\d)[.,](?=\d)/g, "$1\u0000")
    .replace(/[^\p{L}\p{M}\p{N}\p{S}\u0000-]+/gu, " ")
    .replace(/(^|\s)-+(?=\s|$)/g, " ")
    .replace(/\u0000/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenSet(text) {
  return new Set(normalizePrompt(text).split(" ").filter((t) => t.length > 2 || /[\p{N}\p{S}]/u.test(t)));
}

function nearDuplicate(a, b) {
  const na = normalizePrompt(a);
  const nb = normalizePrompt(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const sa = tokenSet(a);
  const sb = tokenSet(b);
  if (sa.size < 3 || sb.size < 3) return false;
  let shared = 0;
  for (const t of sa) if (sb.has(t)) shared += 1;
  return shared / (sa.size + sb.size - shared) >= 0.85;
}

export function baseName(pdfName) {
  return String(pdfName || "Lecture").replace(/^.*[\\/]/, "").replace(/\.pdf$/i, "");
}

export function studyFileName(pdfName) {
  return `${baseName(pdfName)} - Study.md`;
}

export function orderLabel(order) {
  return order === 3 ? "3rd order" : order === 2 ? "2nd order" : "1st order";
}

/** [1,2,3,5,7,8] → "1-3, 5, 7-8" */
export function formatPageRanges(pages) {
  const list = [...new Set((pages || []).map(Number).filter((n) => n > 0))].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < list.length; i++) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    parts.push(j > i ? `${list[i]}-${list[j]}` : `${list[i]}`);
    i = j;
  }
  return parts.join(", ");
}

export function parsePageRanges(text) {
  const out = new Set();
  for (const part of String(text || "").split(/[,;]/)) {
    const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(part);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let p = Math.min(a, b); p <= Math.max(a, b) && p - Math.min(a, b) < 5000; p++) out.add(p);
  }
  return [...out].sort((x, y) => x - y);
}

/** Wikilink text for `{ path, label }`; notes drop ".md", PDFs keep their extension. */
export function wikilink(link, { subpath = "", label } = {}) {
  if (!link?.path) return "";
  const text = label ?? link.label ?? "";
  // Obsidian can't put # | [ ] ^ inside a [[target]]; a Markdown link with an encoded path can.
  if (/[#|[\]^]/.test(link.path)) {
    const href = link.path.split("/").map(encodeURIComponent).join("/") + (subpath ? `#${subpath}` : "");
    const shown = (text || link.path.replace(/^.*\//, "").replace(/\.md$/i, "")).replace(/[[\]]/g, "");
    return `[${shown}](${href})`;
  }
  const target = link.path.replace(/\.md$/i, "") + (subpath ? `#${subpath}` : "");
  const plainName = target.replace(/^.*\//, "");
  return text && text !== plainName ? `[[${target}|${text}]]` : `[[${target}]]`;
}

function parseLinks(text) {
  const out = [];
  const re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]|\[([^\]]*)\]\(([^)\s]+)\)/g;
  const defaultLabel = (path) => path.replace(/^.*\//, "").replace(/\.md$/i, "");
  let m;
  while ((m = re.exec(String(text || "")))) {
    if (m[1] != null) {
      const path = m[1].trim();
      out.push({ path, label: (m[2] || defaultLabel(path)).trim() });
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(m[4])) continue;
    let path = m[4].split("#")[0];
    try {
      path = decodeURIComponent(path);
    } catch {
      /* keep raw */
    }
    if (path) out.push({ path, label: (m[3] || defaultLabel(path)).trim() });
  }
  return out;
}

// ---------- deck model ----------

export function createDeck({ pdfName, pageCount = 0, now = new Date(), links = null, course = "" } = {}) {
  return {
    pdfName: String(pdfName || "Lecture.pdf").replace(/^.*[\\/]/, ""),
    title: baseName(pdfName),
    pageCount: Number(pageCount) || 0,
    created: ymd(now),
    updated: "",
    course: course || "",
    links: links || { lecture: null, hub: null, notes: [] },
    covered: [],
    questions: [],
    sessions: [],
    session: null,
    extraFrontmatter: "",
    extraTags: [],
  };
}

function nextId(deck) {
  let max = 0;
  for (const q of deck.questions) {
    const m = /^q(\d+)$/.exec(q.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `q${max + 1}`;
}

function correctLetter(choices, answer) {
  const exact = (s) => oneLine(s).normalize("NFKC").toLowerCase();
  let idx = choices.findIndex((c) => exact(c) === exact(answer));
  if (idx < 0) {
    const a = normalizePrompt(answer);
    const hits = a ? choices.flatMap((c, i) => (normalizePrompt(c) === a ? [i] : [])) : [];
    if (hits.length === 1) idx = hits[0];
  }
  if (idx >= 0) return LETTERS[idx];
  const m = /^\s*([A-H])[).:\s]/i.exec(String(answer || ""));
  return m && LETTERS.indexOf(m[1].toUpperCase()) < choices.length ? m[1].toUpperCase() : null;
}

/**
 * Adds AI/Quick questions, skipping near-duplicates of existing prompts.
 * @returns {object[]} the questions actually added
 */
export function addQuestions(deck, questions, { engineLabel = "", pages = [], now = new Date() } = {}) {
  const added = [];
  for (const raw of questions || []) {
    const prompt = oneLine(raw?.prompt);
    const answer = oneLine(raw?.answer);
    if (!prompt) continue;
    if ([...deck.questions, ...added].some((q) => nearDuplicate(q.prompt, prompt))) continue;
    let type = QUESTION_TYPES.includes(raw.type) ? raw.type : "short";
    if (type === "flashcard" && !answer) type = "short";
    let choices = [];
    let correct = null;
    if (type === "mcq") {
      choices = (raw.choices || []).map(oneLine).filter(Boolean).slice(0, LETTERS.length);
      correct = choices.length >= 2 ? correctLetter(choices, answer) : null;
      if (!correct) type = "short";
    } else if (type === "truefalse") {
      const t = /^t(rue)?$/i.test(answer) ? "A" : /^f(alse)?$/i.test(answer) ? "B" : null;
      if (t) {
        choices = ["True", "False"];
        correct = t;
      } else type = "short";
    }
    if (type === "short" || type === "flashcard") choices = [];
    const q = {
      id: "",
      order: [1, 2, 3].includes(Number(raw.order)) ? Number(raw.order) : 1,
      type,
      prompt,
      answer: answer || (type === "mcq" && correct ? choices[LETTERS.indexOf(correct)] : ""),
      choices,
      correct,
      sourcePage: Number(raw.sourcePage) || null,
      sourceText: oneLine(raw.sourceText),
      related: (raw.related || []).filter((r) => r?.path).map((r) => ({ path: r.path, label: r.label || r.path })),
      box: 0,
      right: 0,
      wrong: 0,
      last: "",
      due: "",
      added: ymd(now),
    };
    q.id = nextId({ questions: [...deck.questions, ...added] });
    added.push(q);
  }
  deck.questions.push(...added);
  const pageList = (pages || []).map(Number).filter((n) => n > 0);
  deck.covered = [...new Set([...deck.covered, ...pageList, ...added.map((q) => q.sourcePage).filter(Boolean)])].sort((a, b) => a - b);
  if (added.length) {
    const s = ensureSession(deck, now);
    s.generated.push(`generated ${added.length}${engineLabel ? ` with ${engineLabel}` : ""}${pageList.length ? ` from p. ${formatPageRanges(pageList)}` : ""}`);
  }
  return added;
}

/**
 * Pages of the PDF moved / were removed / were added: follow each question's source page and the
 * covered list. `oldToNew(page)` returns the new page number, or 0 when the page is gone.
 * @returns {boolean} whether anything changed
 */
export function remapDeckPages(deck, oldToNew, pageCount) {
  if (!deck) return false;
  let changed = false;
  for (const q of deck.questions || []) {
    if (!q.sourcePage) continue;
    const next = oldToNew(q.sourcePage) || null;
    if (next !== q.sourcePage) {
      q.sourcePage = next;
      changed = true;
    }
  }
  const covered = [...new Set((deck.covered || []).map((p) => oldToNew(p)).filter((p) => p > 0))].sort((a, b) => a - b);
  if (covered.join() !== (deck.covered || []).join()) {
    deck.covered = covered;
    changed = true;
  }
  if (pageCount && deck.pageCount !== pageCount) {
    deck.pageCount = pageCount;
    changed = true;
  }
  return changed;
}

export function statusOf(q) {
  if (!q.box) return "new";
  if (q.box === 1) return "missed";
  if (q.box >= MAX_BOX) return "mastered";
  return "learning";
}

export function isDue(q, now = new Date()) {
  if (!q.box) return false;
  return !q.due || q.due <= ymd(now);
}

function ensureSession(deck, now) {
  if (!deck.session) deck.session = { start: stamp(now), answered: 0, right: 0, wrong: 0, missed: [], generated: [] };
  return deck.session;
}

export function startSession(deck, now = new Date()) {
  return ensureSession(deck, now);
}

function sessionLine(s) {
  const parts = [s.start];
  if (s.answered) {
    parts.push(`${s.answered} answered`, `${s.right} right`, `${s.wrong} wrong${s.missed.length ? ` (${s.missed.join(", ")})` : ""}`);
  }
  parts.push(...s.generated);
  return parts.join(" · ");
}

function sessionHasActivity(s) {
  return Boolean(s && (s.answered || s.generated.length));
}

/** Freezes the current session into the Sessions list. */
export function endSession(deck) {
  const s = deck.session;
  deck.session = null;
  if (!sessionHasActivity(s)) return null;
  const line = sessionLine(s);
  deck.sessions = deck.sessions.filter((l) => !l.startsWith(s.start));
  deck.sessions.push(line);
  return line;
}

/** Records an answer and schedules the next review. */
export function grade(deck, id, correct, now = new Date()) {
  const q = deck.questions.find((x) => x.id === id);
  if (!q) return null;
  const today = ymd(now);
  if (correct) {
    q.right += 1;
    q.box = Math.min(MAX_BOX, Math.max(q.box, 1) + 1);
  } else {
    q.wrong += 1;
    q.box = 1;
  }
  q.last = today;
  q.due = addDays(today, BOX_DAYS[q.box]);
  const s = ensureSession(deck, now);
  s.answered += 1;
  if (correct) s.right += 1;
  else {
    s.wrong += 1;
    const label = q.id.toUpperCase();
    if (!s.missed.includes(label)) s.missed.push(label);
  }
  return q;
}

export function removeQuestion(deck, id) {
  const before = deck.questions.length;
  deck.questions = deck.questions.filter((q) => q.id !== id);
  return deck.questions.length < before;
}

/**
 * Next card for a practice mode ("due" | "missed" | "new" | "all"), skipping ids in `exclude`.
 * Due cards come lowest box first, then oldest due date.
 */
export function pickNext(deck, mode = "due", now = new Date(), exclude = new Set()) {
  const pool = deck.questions.filter((q) => !exclude.has(q.id));
  const idNum = (q) => Number(q.id.slice(1)) || 0;
  let list;
  if (mode === "new") list = pool.filter((q) => !q.box);
  else if (mode === "missed") list = pool.filter((q) => q.box === 1);
  else if (mode === "all") list = pool;
  else list = pool.filter((q) => isDue(q, now));
  list.sort((a, b) => a.box - b.box || String(a.due).localeCompare(String(b.due)) || idNum(a) - idNum(b));
  return list[0] || null;
}

export function stats(deck, now = new Date()) {
  const out = { total: deck.questions.length, new: 0, missed: 0, learning: 0, mastered: 0, due: 0 };
  for (const q of deck.questions) {
    out[statusOf(q)] += 1;
    if (isDue(q, now)) out.due += 1;
  }
  return out;
}

export function uncoveredPages(deck) {
  const covered = new Set(deck.covered);
  const out = [];
  for (let p = 1; p <= deck.pageCount; p++) if (!covered.has(p)) out.push(p);
  return out;
}

/** Linked notes with their question ids and missed counts, most-missed first. */
export function relatedSummary(deck) {
  const map = new Map();
  for (const q of deck.questions) {
    for (const r of q.related || []) {
      const key = r.path.toLowerCase();
      if (!map.has(key)) map.set(key, { link: r, ids: [], missed: 0 });
      const e = map.get(key);
      e.ids.push(q.id.toUpperCase());
      if (q.box === 1) e.missed += 1;
    }
  }
  return [...map.values()].sort((a, b) => b.missed - a.missed || b.ids.length - a.ids.length || a.link.label.localeCompare(b.link.label));
}

// ---------- Markdown ----------

function yamlString(v) {
  return `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function lecturePath(deck) {
  return deck.links?.lecture || { path: deck.pdfName, label: deck.title };
}

function tagFor(course) {
  const t = String(course || "").trim().replace(/\s+/g, "-").replace(/[^\w/-]/g, "");
  return t ? `source/${t}` : "";
}

export function serializeDeck(deck, now = new Date()) {
  const st = stats(deck, now);
  const lecture = lecturePath(deck);
  const hub = deck.links?.hub;
  const hasCards = deck.questions.some((q) => q.type === "flashcard");
  // Obsidian Spaced Repetition only picks up `Front::Back` cards in notes tagged #flashcards.
  const tags = ["type/study-log", tagFor(deck.course), ...(hasCards ? ["flashcards"] : []), ...(deck.extraTags || [])].filter(Boolean);
  const uniqTags = [...new Map(tags.map((t) => [t.toLowerCase(), t])).values()];
  const fm = [
    "---",
    "type: study-log",
    `date: ${deck.created || ymd(now)}`,
    ...(deck.course ? [`course: ${yamlString(deck.course)}`] : []),
    `lecture: ${yamlString(wikilink(lecture))}`,
    ...(hub ? [`hub: ${yamlString(wikilink(hub))}`] : []),
    "status: active",
    "tags:",
    ...uniqTags.map((t) => `  - ${t}`),
    ...(deck.pageCount ? [`pages: ${deck.pageCount}`] : []),
    `covered: ${yamlString(formatPageRanges(deck.covered))}`,
    `questions: ${st.total}`,
    `mastered: ${st.mastered}`,
    `missed: ${st.missed}`,
    `updated: ${stamp(now).replace(" ", "T")}`,
    ...(deck.extraFrontmatter ? [deck.extraFrontmatter.replace(/\n+$/, "")] : []),
    "---",
  ];

  const out = [...fm, `# ${deck.title} - Study`, ""];
  const header = [`Lecture: ${wikilink(lecture, { label: "PDF" })}`];
  if (hub) header.push(`Course: ${wikilink(hub)}`);
  const notes = deck.links?.notes || [];
  if (notes.length) header.push(`Notes: ${notes.map((n) => wikilink(n)).join(", ")}`);
  out.push(header.join(" · "), "");

  const coveredText = deck.covered.length ? `Pages covered ${formatPageRanges(deck.covered)}${deck.pageCount ? ` of ${deck.pageCount}` : ""}` : "No pages covered yet";
  out.push(
    "> [!info] Progress",
    `> ${coveredText} · Mastered ${st.mastered} · Learning ${st.learning} · Missed ${st.missed} · New ${st.new} · Due today ${st.due}`,
    "",
  );

  const related = relatedSummary(deck);
  const weak = related.filter((r) => r.missed > 0);
  if (weak.length) {
    out.push("> [!warning] Weak spots");
    for (const w of weak) out.push(`> - ${wikilink(w.link)} - ${w.missed} missed of ${w.ids.length}`);
    out.push("");
  }

  out.push("## Questions", "");
  deck.questions.forEach((q) => {
    const num = q.id.toUpperCase();
    const bits = [num, orderLabel(q.order)];
    if (q.sourcePage) bits.push(`p. ${q.sourcePage}`);
    bits.push(statusOf(q));
    out.push(`### ${bits.join(" · ")}`, "", `**Q:** ${oneLine(q.prompt)} ^${q.id}`, "");
    if (q.choices.length) {
      q.choices.forEach((c, k) => out.push(`- ${LETTERS[k]}) ${oneLine(c)}`));
      out.push("");
    }
    out.push(`**A:** ${oneLine(q.answer) || "(no answer given)"}`, "");
    if (q.type === "flashcard" && q.answer) {
      const side = (t) => oneLine(t).replace(/::/g, ":");
      out.push(`${side(q.prompt)}::${side(q.answer)}`, "");
    }
    if (q.sourceText || q.sourcePage) {
      const pageRef = q.sourcePage ? wikilink(lecture, { subpath: `page=${q.sourcePage}`, label: `p. ${q.sourcePage}` }) : "Source";
      out.push(`> ${pageRef}: "${oneLine(q.sourceText).replace(/"/g, "'")}"`, "");
    }
    if (q.related?.length) out.push(`**See:** ${q.related.map((r) => wikilink(r)).join(", ")}`, "");
    const meta = [
      `id=${q.id}`,
      `order=${q.order}`,
      `type=${q.type}`,
      ...(q.sourcePage ? [`page=${q.sourcePage}`] : []),
      ...(q.correct ? [`correct=${q.correct}`] : []),
      `box=${q.box}`,
      `right=${q.right}`,
      `wrong=${q.wrong}`,
      ...(q.last ? [`last=${q.last}`] : []),
      ...(q.due ? [`due=${q.due}`] : []),
      ...(q.added ? [`added=${q.added}`] : []),
    ];
    out.push(`<!-- study ${meta.join(" ")} -->`, "");
  });

  if (related.length) {
    out.push("## Related notes", "");
    for (const r of related) out.push(`- ${wikilink(r.link)} - ${r.ids.join(", ")}`);
    out.push("");
  }

  const sessions = [...deck.sessions];
  if (sessionHasActivity(deck.session)) {
    const live = sessionLine(deck.session);
    const at = sessions.findIndex((l) => l.startsWith(deck.session.start));
    if (at >= 0) sessions[at] = live;
    else sessions.push(live);
  }
  out.push("## Sessions", "");
  if (sessions.length) for (const l of sessions) out.push(`- ${l}`);
  else out.push("- (none yet)");
  out.push("");
  return out.join("\n");
}

function splitFmBlocks(fm) {
  const blocks = [];
  for (const line of String(fm || "").split("\n")) {
    const kv = /^([A-Za-z0-9_-]+)\s*:/.exec(line);
    if (kv) blocks.push({ key: kv[1].toLowerCase(), lines: [line] });
    else if (blocks.length) blocks[blocks.length - 1].lines.push(line);
  }
  return blocks;
}

function linkFromValue(v) {
  const links = parseLinks(Array.isArray(v) ? `[${v.join(",")}]` : v);
  return links[0] || null;
}

function sectionBody(body, heading) {
  const re = new RegExp(`^##\\s+${heading}\\s*$`, "mi");
  const m = re.exec(body);
  if (!m) return "";
  const rest = body.slice(m.index + m[0].length);
  const next = /^##\s+\S/m.exec(rest);
  return next ? rest.slice(0, next.index) : rest;
}

function paragraphAfter(lines, startIdx, firstText) {
  const parts = [firstText];
  for (let i = startIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim() || /^(\*\*[A-Za-z]+:\*\*|[-*]\s+[A-H]\)|>|<!--|###)/.test(l.trim())) break;
    parts.push(l.trim());
  }
  return oneLine(parts.join(" "));
}

function parseQuestionBlock(block) {
  const lines = block.split("\n");
  const heading = lines[0] || "";
  const q = {
    id: "",
    order: 1,
    type: "short",
    prompt: "",
    answer: "",
    choices: [],
    correct: null,
    sourcePage: null,
    sourceText: "",
    related: [],
    box: 0,
    right: 0,
    wrong: 0,
    last: "",
    due: "",
    added: "",
  };
  const ord = /(\d)(?:st|nd|rd|th)\s+order/i.exec(heading);
  if (ord) q.order = Math.min(3, Math.max(1, Number(ord[1])));
  const hp = /p\.\s*(\d+)/i.exec(heading);
  if (hp) q.sourcePage = Number(hp[1]);
  const meta = /<!--\s*study\s+([\s\S]*?)-->/.exec(block);
  const kv = {};
  if (meta) for (const m of meta[1].matchAll(/([a-z]+)=(\S+)/g)) kv[m[1]] = m[2];
  lines.forEach((line, i) => {
    const t = line.trim();
    let m;
    if ((m = /^\*\*Q:\*\*\s*(.*)$/.exec(t))) q.prompt = paragraphAfter(lines, i, m[1]);
    else if ((m = /^\*\*A:\*\*\s*(.*)$/.exec(t))) q.answer = paragraphAfter(lines, i, m[1]);
    else if ((m = /^[-*]\s+([A-H])\)\s+(.*)$/.exec(t))) q.choices.push(oneLine(m[2]));
    else if ((m = /^\*\*See:\*\*\s*(.*)$/.exec(t))) q.related = parseLinks(m[1]);
    else if ((m = /^>\s*(.*?):\s*"(.*)"\s*$/.exec(t))) {
      const pm = /#page=(\d+)/.exec(m[1]) || /p\.\s*(\d+)/.exec(m[1]);
      if (pm) q.sourcePage = Number(pm[1]);
      q.sourceText = oneLine(m[2]);
    }
  });
  const blockId = /\s\^([A-Za-z0-9-]+)\s*$/.exec(q.prompt);
  if (blockId) q.prompt = q.prompt.slice(0, blockId.index).trim();
  if (!q.prompt) return null;
  q.id = kv.id || blockId?.[1] || "";
  if (kv.order) q.order = Math.min(3, Math.max(1, Number(kv.order) || 1));
  if (QUESTION_TYPES.includes(kv.type)) q.type = kv.type;
  if (kv.page) q.sourcePage = Number(kv.page) || q.sourcePage;
  q.correct = kv.correct && LETTERS.includes(kv.correct) ? kv.correct : null;
  q.box = Math.min(MAX_BOX, Math.max(0, Number(kv.box) || 0));
  q.right = Number(kv.right) || 0;
  q.wrong = Number(kv.wrong) || 0;
  q.last = kv.last || "";
  q.due = kv.due || "";
  q.added = kv.added || "";
  if (q.type === "flashcard") {
    q.choices = [];
    if (!q.answer || q.answer === "(no answer given)") q.type = "short";
  } else if (q.type !== "short" && (!q.correct || q.choices.length < 2)) q.type = "short";
  if (q.type === "short" || q.type === "flashcard") q.correct = null;
  return q;
}

/** Reads a study file written by serializeDeck, tolerating edits made in Obsidian. */
export function parseDeck(text, { pdfName = "", pageCount = 0 } = {}) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const titleMatch = /^#\s+(.+?)\s*$/m.exec(body);
  const deck = createDeck({ pdfName: pdfName || `${(titleMatch?.[1] || "Lecture").replace(/\s+-\s+Study$/i, "")}.pdf`, pageCount });
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(meta.date || ""))) deck.created = meta.date;
  deck.course = typeof meta.course === "string" ? meta.course : "";
  deck.pageCount = Number(pageCount) || Number(meta.pages) || 0;
  deck.covered = parsePageRanges(meta.covered);
  deck.updated = typeof meta.updated === "string" ? meta.updated : "";
  const lecture = linkFromValue(meta.lecture);
  const hub = linkFromValue(meta.hub);
  const headerLine = body.split("\n").find((l) => /^Lecture:\s/.test(l)) || "";
  const notesPart = /Notes:\s*(.*)$/.exec(headerLine);
  deck.links = { lecture: lecture || null, hub: hub || null, notes: notesPart ? parseLinks(notesPart[1]) : [] };
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  deck.extraTags = tags.filter((t) => t !== "type/study-log" && t !== "flashcards" && !/^source\//.test(t));
  deck.extraFrontmatter = splitFmBlocks(fm)
    .filter((b) => !KNOWN_FM.has(b.key))
    .map((b) => b.lines.join("\n"))
    .join("\n");

  const qs = sectionBody(body, "Questions");
  const blocks = qs.split(/^(?=###\s)/m).filter((b) => /^###\s/.test(b));
  // Explicit ids are claimed first: a hand-added block above Q2 must not take "q2" and push the
  // real Q2 (and its answer history) onto a new id.
  const parsed = blocks.map(parseQuestionBlock).filter(Boolean);
  const used = new Set();
  const needsId = [];
  for (const q of parsed) {
    if (q.id && !used.has(q.id)) used.add(q.id);
    else needsId.push(q);
  }
  for (const q of needsId) {
    q.id = nextId({ questions: [...used].map((id) => ({ id })) });
    used.add(q.id);
  }
  deck.questions.push(...parsed);
  deck.sessions = sectionBody(body, "Sessions")
    .split("\n")
    .map((l) => /^\s*[-*]\s+(.*)$/.exec(l)?.[1]?.trim())
    .filter((l) => l && l !== "(none yet)");
  return deck;
}

/**
 * Three-way merge after the file changed on disk: `base` is what we last read, `mine` has our
 * unsaved answers, `theirs` is the file now. Obsidian deletions and edits win; answer counts
 * keep the higher value and the latest review date.
 */
export function mergeDecks(base, mine, theirs) {
  const baseIds = new Set((base?.questions || []).map((q) => q.id));
  const theirMap = new Map(theirs.questions.map((q) => [q.id, q]));
  const merged = { ...theirs, questions: [], session: mine.session, links: mine.links || theirs.links, course: mine.course || theirs.course };
  // Two copies that each added a new question under the same id (e.g. the file's embedded deck
  // and a study file written elsewhere) hold different questions: keep both.
  const clashes = new Set();
  for (const t of theirs.questions) {
    const m = mine.questions.find((q) => q.id === t.id);
    if (m && !baseIds.has(t.id) && !nearDuplicate(m.prompt, t.prompt)) clashes.add(m);
    if (!m || clashes.has(m)) {
      merged.questions.push(t);
      continue;
    }
    const newer = (m.last || "") >= (t.last || "") ? m : t;
    merged.questions.push({
      ...t,
      right: Math.max(m.right, t.right),
      wrong: Math.max(m.wrong, t.wrong),
      box: newer.box,
      last: newer.last,
      due: newer.due,
      related: t.related?.length ? t.related : m.related,
    });
  }
  for (const m of mine.questions) {
    const isNew = (!theirMap.has(m.id) && !baseIds.has(m.id)) || clashes.has(m);
    if (!isNew || merged.questions.some((q) => nearDuplicate(q.prompt, m.prompt))) continue;
    const clash = merged.questions.some((q) => q.id === m.id);
    merged.questions.push(clash ? { ...m, id: nextId(merged) } : m);
  }
  merged.covered = [...new Set([...theirs.covered, ...mine.covered])].sort((a, b) => a - b);
  merged.sessions = [...theirs.sessions];
  for (const l of mine.sessions) if (!merged.sessions.includes(l)) merged.sessions.push(l);
  return merged;
}
