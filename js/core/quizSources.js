import { grade, isDue, statusOf } from "./studyDeck.js";
import { describeParse, findRefs, parseQuizNote, resolveTitleList } from "./mdQuiz.js";

/**
 * Where Study's questions come from. A selection is a list of sources:
 *   deck     the AI-made deck saved next to the lecture PDF (Study's original behaviour)
 *   note     one Markdown note with practice questions / a Study Journey stop / flashcards
 *   folder   every note under a folder
 *   current  whatever is on screen right now (follows tab switches, or pinned to one file)
 * Notes are only read, never written. Progress for note questions is kept in browser storage,
 * keyed by a hash of the question, so editing the note elsewhere doesn't reset it.
 */

const SEL_PREFIX = "pdfEditor.quiz.sources.";
const LAST_KEY = "pdfEditor.quiz.sources.last";
const SETS_KEY = "pdfEditor.quiz.sets";
const PROGRESS_KEY = "pdfEditor.quiz.progress";
const MAX_FOLDER_NOTES = 200;

export const SOURCE_KINDS = ["deck", "note", "folder", "current"];

function safeJson(storage, key, fallback) {
  try {
    const raw = storage?.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function safeStore(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or quota: the quiz still works, it just won't remember */
  }
}

/** Stable text for a note a source points at: a pinned-folder file or an absolute path. */
export function entryKey(entry) {
  if (!entry) return "";
  if (entry.path) return `p:${String(entry.path).replace(/\//g, "\\").toLowerCase()}`;
  return `r:${entry.rootId || ""}:${String(entry.rel || "").toLowerCase()}`;
}

export function baseOf(name) {
  return String(name || "").replace(/^.*[\\/]/, "").replace(/\.md$/i, "");
}

export function makeSource({ kind, entry = null, label = "", follow = true, enabled = true } = {}) {
  if (!SOURCE_KINDS.includes(kind)) throw new Error(`Unknown question source: ${kind}`);
  const id = kind === "deck" ? "deck" : kind === "current" ? "current" : `${kind}:${entryKey(entry)}`;
  const src = { id, kind, label: label || (entry ? baseOf(entry.rel || entry.path) : kind === "current" ? "Current screen" : "Lecture deck"), enabled };
  if (entry) src.entry = { ...entry };
  if (kind === "current") src.follow = follow !== false;
  return src;
}

/** Adds or replaces a source (same id), keeping the order. */
export function withSource(list, source) {
  const at = list.findIndex((s) => s.id === source.id);
  if (at < 0) return [...list, source];
  const next = list.slice();
  next[at] = { ...next[at], ...source };
  return next;
}

export function withoutSource(list, id) {
  return list.filter((s) => s.id !== id);
}

export function toggleSource(list, id) {
  return list.map((s) => {
    if (s.id !== id) return s;
    const { autoOff, ...rest } = s; // a manual choice always wins over the automatic "no questions" switch-off
    return { ...rest, enabled: !s.enabled };
  });
}

/**
 * One entry per real note. Overlapping pins or a saved set can list the same practice note twice
 * under different root ids; keep the shorter path and merge enabled flags.
 */
export function dedupeSources(list) {
  const out = [];
  const seenId = new Set();
  const noteAt = new Map();
  for (const s of Array.isArray(list) ? list : []) {
    if (!s?.id || !SOURCE_KINDS.includes(s.kind)) continue;
    if (seenId.has(s.id)) continue;
    if (s.kind === "note") {
      const name = baseOf(s.label || s.entry?.rel || s.entry?.path || "").toLowerCase();
      const rel = String(s.entry?.rel || s.entry?.path || "")
        .replace(/\\/g, "/")
        .toLowerCase();
      const key = name || `r:${rel}`;
      const prev = noteAt.get(key);
      if (prev != null) {
        const keep = out[prev];
        const keepRel = String(keep.entry?.rel || keep.entry?.path || "").replace(/\\/g, "/");
        const shorter = rel && (!keepRel || rel.length < keepRel.length);
        out[prev] = {
          ...keep,
          enabled: keep.enabled !== false || s.enabled !== false,
          entry: shorter ? { ...s.entry } : keep.entry,
          label: keep.label || s.label,
        };
        continue;
      }
      noteAt.set(key, out.length);
    } else if (s.kind === "deck" || s.kind === "current") {
      const at = out.findIndex((x) => x.kind === s.kind);
      if (at >= 0) {
        out[at] = { ...out[at], ...s };
        continue;
      }
    }
    seenId.add(s.id);
    out.push({ ...s, entry: s.entry ? { ...s.entry } : undefined });
  }
  return out;
}

/** Chip text for the From bar: “Stop 4”, not the whole long title. */
export function shortSourceLabel(source, full = "") {
  const text = String(full || source?.label || "").trim();
  if (source?.kind === "current") return text || "Current screen";
  if (source?.kind === "deck") return "Lecture deck";
  if (source?.kind === "folder") return text.endsWith("/") ? text : `${text} /`;
  const stop = /\bStop\s+(\d+)\b/i.exec(text);
  if (stop) return `Stop ${stop[1]}`;
  const parts = text.split(/\s*[—–]\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2 && parts[1].length <= 36) return parts[1];
  if (text.length <= 28) return text;
  return `${text.slice(0, 24).trim()}…`;
}

// ---------- remembering the selection ----------

/** `pdf:<docKey>`, `note:<entry key>` or "none": the context a selection is remembered for. */
export function contextKey({ pdfKey = "", noteKey = "" } = {}) {
  if (pdfKey) return `pdf:${pdfKey}`;
  if (noteKey) return `note:${noteKey}`;
  return "none";
}

/**
 * `alt` is an older key for the same context (looked up when `ctx` has nothing yet); `allowLast: false`
 * stops a context with no memory of its own from inheriting whatever was used last somewhere else.
 */
export function loadSelection(storage, ctx, { alt = "", allowLast = true } = {}) {
  let own = safeJson(storage, SEL_PREFIX + ctx, null);
  if (!Array.isArray(own) && alt && alt !== ctx) own = safeJson(storage, SEL_PREFIX + alt, null);
  const list = Array.isArray(own) ? own : allowLast ? safeJson(storage, LAST_KEY, null) : null;
  return Array.isArray(list) ? dedupeSources(list.filter((s) => s && SOURCE_KINDS.includes(s.kind) && s.id)) : null;
}

export function saveSelection(storage, ctx, sources) {
  const clean = dedupeSources(sources);
  safeStore(storage, SEL_PREFIX + ctx, clean);
  safeStore(storage, LAST_KEY, clean);
}

/** What a context starts with before the user chooses: the deck for a PDF, else what's on screen. */
export function defaultSelection({ hasPdf = false, screenKind = "none" } = {}) {
  if (hasPdf) return [makeSource({ kind: "deck" })];
  if (screenKind === "note" || screenKind === "pdf") return [makeSource({ kind: "current" })];
  return [];
}

export function listSets(storage) {
  const sets = safeJson(storage, SETS_KEY, []);
  return Array.isArray(sets) ? sets.filter((s) => s && s.name && Array.isArray(s.sources)) : [];
}

export function saveSet(storage, name, sources) {
  const clean = String(name || "").trim().slice(0, 80);
  if (!clean) return listSets(storage);
  // A saved set keeps what to pull from, not what is on screen at that moment.
  const keep = dedupeSources(sources.filter((s) => s.kind !== "current").map((s) => ({ ...s, enabled: true })));
  const sets = listSets(storage).filter((s) => s.name.toLowerCase() !== clean.toLowerCase());
  sets.push({ name: clean, sources: keep });
  safeStore(storage, SETS_KEY, sets);
  return sets;
}

export function deleteSet(storage, name) {
  const sets = listSets(storage).filter((s) => s.name.toLowerCase() !== String(name || "").toLowerCase());
  safeStore(storage, SETS_KEY, sets);
  return sets;
}

// ---------- progress ----------

export function loadProgress(storage) {
  const p = safeJson(storage, PROGRESS_KEY, {});
  return p && typeof p === "object" && !Array.isArray(p) ? p : {};
}

/** Progress is kept per note + question; older saves used the question text alone, so reads fall back to that. */
export function progressKey(q) {
  return q?.from === "note" && q.uid ? q.uid : q?.key || "";
}

function recordOf(q) {
  return { box: q.box, right: q.right, wrong: q.wrong, last: q.last, due: q.due };
}

export function saveQuestionProgress(storage, q) {
  const key = progressKey(q);
  if (!key) return;
  const all = loadProgress(storage);
  all[key] = recordOf(q);
  safeStore(storage, PROGRESS_KEY, all);
}

function richerRecord(a, b) {
  if (!a || !b) return a || b;
  const n = (r) => (Number(r.right) || 0) + (Number(r.wrong) || 0);
  if (n(a) !== n(b)) return n(a) > n(b) ? a : b;
  return String(b.last || "") > String(a.last || "") ? b : a;
}

export function applyProgress(q, rec) {
  if (!rec) return q;
  q.box = Math.max(0, Math.min(5, Number(rec.box) || 0));
  q.right = Number(rec.right) || 0;
  q.wrong = Number(rec.wrong) || 0;
  q.last = rec.last || "";
  q.due = rec.due || "";
  return q;
}

/**
 * A question Study thinks is new, but the Practice Map's answer log has answers for: take them over
 * (counts, last answer) so it is not asked as new again. Due today, so it comes back for review.
 * Never touches a question Study already has progress for.
 */
export function applyMapLog(q, rec, now = new Date()) {
  if (!rec || q.box || q.right || q.wrong) return false;
  const right = Number(rec.right) || 0;
  const wrong = Number(rec.wrong) || 0;
  if (right + wrong <= 0) return false;
  q.right = right;
  q.wrong = wrong;
  q.box = rec.ok ? 2 : 1;
  const d = rec.t ? new Date(rec.t) : now;
  const ymd = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  q.last = ymd(d);
  q.due = ymd(now);
  return true;
}

/** Answers a note question: same boxes and dates as the deck (Leitner), nothing written to the note. */
export function gradeNoteQuestion(q, correct, now = new Date()) {
  const mini = { questions: [q], session: null, sessions: [] };
  grade(mini, q.id, correct, now);
  return q;
}

// ---------- picking cards ----------

export function pickFrom(list, mode = "due", { now = new Date(), exclude = new Set() } = {}) {
  const pool = list.filter((q) => !exclude.has(q.uid));
  let out;
  if (mode === "new") out = pool.filter((q) => !q.box);
  else if (mode === "missed") out = pool.filter((q) => q.box === 1);
  else if (mode === "all") out = pool;
  else out = pool.filter((q) => isDue(q, now));
  return out.slice().sort((a, b) => a.box - b.box || String(a.due).localeCompare(String(b.due)) || a.ord - b.ord)[0] || null;
}

export function statsOf(list, now = new Date()) {
  const out = { total: list.length, new: 0, missed: 0, learning: 0, mastered: 0, due: 0 };
  for (const q of list) {
    out[statusOf(q)] += 1;
    if (isDue(q, now)) out.due += 1;
  }
  return out;
}

// ---------- collecting ----------

function blankQuestion() {
  return { id: "", order: 1, box: 0, right: 0, wrong: 0, last: "", due: "", added: "", sourcePage: null, sourceText: "", related: [] };
}

/** A parsed note question as a practice card (deck-shaped, plus what the quiz view shows). */
export function toCard(parsed, { source, note, ord, progress = {} }) {
  const q = {
    ...blankQuestion(),
    id: `n${ord}`,
    uid: `${note.key}#${parsed.key}`,
    altUid: note.altKey ? `${note.altKey}#${parsed.key}` : "",
    key: parsed.key,
    ord,
    noteN: String(parsed.n ?? ""),
    order: parsed.order || 1,
    hasOrder: Boolean(parsed.order),
    type: parsed.type,
    prompt: parsed.prompt,
    answer: parsed.answer,
    choices: parsed.choices,
    correct: parsed.correct,
    from: "note",
    sourceId: source.id,
    sourceTitle: note.title,
    noteName: note.name,
    noteEntry: note.entry,
    noteText: note.entry ? "" : note.text || "",
    label: parsed.label,
    group: parsed.group,
    stepTitle: parsed.stepTitle,
    explanation: parsed.explanation,
    parts: parsed.parts,
    lookBack: parsed.lookBack,
    refs: parsed.refs,
    related: [],
    line: parsed.line,
  };
  // The same note can be reached by pinned-folder path or absolute path (Study Journey vs Practice Map).
  // If both routes saved progress, keep whichever has more answers (ties: the more recent one).
  const alt = note.altKey ? progress[`${note.altKey}#${parsed.key}`] : undefined;
  return applyProgress(q, richerRecord(progress[q.uid], alt) ?? progress[parsed.key]);
}

async function resolveRefs(parsed, note, env) {
  const exists = async (title) => Boolean(await env.findNote?.(title, note.entry).catch(() => null));
  // Plain-text titles are re-split against real note names (titles can contain commas).
  const out = (parsed.refs || []).filter((ref) => !(ref.plain && parsed.titleRaw));
  if (parsed.titleRaw) {
    for (const { title, found } of await resolveTitleList(parsed.titleRaw, exists)) {
      const entry = found ? await env.findNote?.(title, note.entry).catch(() => null) : null;
      out.push({ kind: "wiki", target: title, subpath: "", label: title, plain: true, entry: entry || null, missing: !entry });
    }
  }
  return out;
}

async function readAndParse(entry, env, nameHint = "") {
  const read = await env.readNote(entry);
  const name = read.name || nameHint || baseOf(entry.rel || entry.path);
  const text = read.text || "";
  const parsed = parseQuizNote(text, { path: entryKey(entry), name });
  const note = { entry: read.entry || entry, key: entryKey(read.entry || entry), name, title: parsed.title || baseOf(name) };
  const altEntry = env.altEntry?.(read.entry || entry);
  if (altEntry && entryKey(altEntry) !== note.key) note.altKey = entryKey(altEntry);
  for (const q of parsed.questions) q.refs = await resolveRefs(q, note, env);
  return { parsed, note, text };
}

/** Titles a note points at ([[links]] and Related), for "go one note deeper" when it has no questions of its own. */
export function linkTargetsFromNote(text, parsed = null) {
  const out = [];
  const seen = new Set();
  const add = (raw) => {
    const title = String(raw || "")
      .replace(/\.md$/i, "")
      .trim();
    if (!title) return;
    const key = title.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(title);
  };
  for (const r of parsed?.related || []) if (r.target) add(r.target);
  for (const r of findRefs(text || "")) if (r.kind === "wiki" && r.target) add(r.target);
  return out;
}

/**
 * Reads every enabled source into one pool of practice cards.
 * @param {{
 *   sources: object[],
 *   env: {
 *     readNote: (entry: object) => Promise<{ text: string, name?: string, entry?: object }>,
 *     folderNotes?: (entry: object) => Promise<object[]>|object[],
 *     findNote?: (title: string, from?: object) => Promise<object|null>,
 *     screen?: () => ({ kind: "note"|"pdf"|"none", entry?: object, name?: string, text?: string }),
 *   },
 *   deckQuestions?: () => object[],
 *   progress?: object,
 * }} opts
 * @returns {Promise<{ pool: object[], reports: object[] }>}
 */
export async function collect({ sources, env, deckQuestions = () => [], progress = {} }) {
  const pool = [];
  const reports = [];
  let ord = 0;
  const addNote = (source, parsed, note, report) => {
    report.count += parsed.questions.length;
    report.kind = report.kind || parsed.kind;
    report.warnings.push(...parsed.warnings.map((w) => `${note.name}: ${w}`));
    report.notes.push({ name: note.name, title: note.title, count: parsed.questions.length, description: describeParse(parsed), related: parsed.related, profile: parsed.profile || null });
    for (const q of parsed.questions) pool.push(toCard(q, { source, note, ord: (ord += 1), progress }));
  };

  for (const source of sources) {
    const report = { source, count: 0, kind: "", warnings: [], notes: [], error: "", note: "" };
    reports.push(report);
    if (!source.enabled) continue;
    try {
      if (source.kind === "deck") {
        // The deck's own question objects are graded in place, so the pool holds the objects themselves.
        for (const q of deckQuestions()) {
          ord += 1;
          pool.push(Object.assign(q, { uid: `deck#${q.id}`, ord, from: "deck", sourceId: source.id, sourceTitle: "Lecture deck" }));
          report.count += 1;
        }
      } else if (source.kind === "note") {
        const { parsed, note, text } = await readAndParse(source.entry, env, source.label);
        addNote(source, parsed, note, report);
        if (!parsed.questions.length) report.linkedTitles = linkTargetsFromNote(text, parsed);
      } else if (source.kind === "folder") {
        const entries = (await env.folderNotes?.(source.entry)) || [];
        for (const entry of entries.slice(0, MAX_FOLDER_NOTES)) {
          try {
            const { parsed, note } = await readAndParse(entry, env);
            if (parsed.questions.length) addNote(source, parsed, note, report);
          } catch (error) {
            report.warnings.push(`${entry.rel || entry.path}: ${error?.message || error}`);
          }
        }
        if (entries.length > MAX_FOLDER_NOTES) report.warnings.push(`Only the first ${MAX_FOLDER_NOTES} notes were read.`);
      } else if (source.kind === "current") {
        const screen = (await env.screen?.()) || { kind: "none" };
        report.note = screen.name || "";
        if (screen.kind === "note" && screen.entry) {
          const { parsed, note, text } = await readAndParse(screen.entry, { ...env, readNote: async (e) => ({ text: screen.text ?? (await env.readNote(e)).text, name: screen.name, entry: screen.entry }) }, screen.name);
          addNote(source, parsed, note, report);
          if (!parsed.questions.length) report.linkedTitles = linkTargetsFromNote(text, parsed);
        } else if (screen.kind === "note" || screen.kind === "pdf") {
          const note = { entry: screen.entry || null, key: `screen:${screen.name || ""}`, name: screen.name || "Current screen", title: screen.name || "Current screen", text: screen.text || "" };
          const text = screen.text || "";
          const parsed = parseQuizNote(text, { path: note.key, name: note.name });
          addNote(source, parsed, note, report);
          if (!parsed.questions.length) report.linkedTitles = linkTargetsFromNote(text, parsed);
        } else report.error = "Nothing to quiz on screen.";
      }
    } catch (error) {
      report.error = error?.message || String(error);
    }
    if (!report.error && !report.count && source.kind !== "deck") report.error = source.kind === "current" ? "No questions found on screen." : "No questions found.";
  }
  return { pool, reports };
}

/** For pickers: how many questions would this note give? Never throws. */
export async function previewNote(entry, env) {
  try {
    const { parsed } = await readAndParse(entry, { ...env, findNote: null });
    return { count: parsed.questions.length, description: describeParse(parsed), kind: parsed.kind, title: parsed.title };
  } catch (error) {
    return { count: 0, description: error?.message || "Couldn't read this note", kind: "none", title: "" };
  }
}

