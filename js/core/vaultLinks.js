/**
 * Links from a lecture's study file into the Obsidian vault around it: the course hub, lecture
 * notes, and per-question topic notes. Works on the raw note heads from `vault-notes`; never
 * writes to any note.
 */

import { splitFrontmatter, parseFrontmatter, stripInlineMarkdown } from "../home/homeModel.js";
import { bm25Rank, tokenize, STOPWORDS } from "./aiText.js";
import { extractLinks, extractTags, noteAliases, stripHidden } from "./obsidianMarkdown.js";

/** Frontmatter types that can be linked from a study file (the vault's own standard). */
export const LINK_TYPES = new Set(["topic-note", "class-note", "class-readme", "practice-questions", "moc", "shared-aspect"]);
const TOPIC_TYPES = new Set(["topic-note", "class-note", "practice-questions", "moc", "shared-aspect"]);
/** Minimum BM25 score for Quick (no AI) to attach a topic link on its own. */
export const QUICK_LINK_MIN_SCORE = 4;
const HUB_BOOST = 1.25;

function baseOf(rel) {
  return String(rel || "").slice(String(rel || "").lastIndexOf("/") + 1);
}

function dirOf(rel) {
  const s = String(rel || "");
  return s.includes("/") ? s.slice(0, s.lastIndexOf("/")) : "";
}

function summaryOf(body) {
  const lines = stripHidden(body)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l) && !/^[-*_]{3,}$/.test(l) && !/^\|/.test(l))
    .map((l) => stripInlineMarkdown(l.replace(/^>\s*(\[![^\]]*\][+-]?\s*)?/, "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")));
  return lines.join(" ").replace(/\s+/g, " ").slice(0, 600);
}

/** One note head → what linking needs. */
export function parseVaultNote(rel, head) {
  const { fm, body } = splitFrontmatter(head);
  const meta = parseFrontmatter(fm);
  const name = baseOf(rel).replace(/\.md$/i, "");
  const h1 = /^#\s+(.+?)\s*$/m.exec(stripHidden(body));
  return {
    path: rel,
    name,
    dir: dirOf(rel),
    title: String((typeof meta.title === "string" && meta.title) || h1?.[1] || name).trim(),
    type: String(typeof meta.type === "string" ? meta.type : "").toLowerCase(),
    course: typeof meta.course === "string" ? meta.course : "",
    tags: extractTags(head),
    aliases: noteAliases(meta),
    summary: summaryOf(body),
    links: extractLinks(head).map((l) => l.target.toLowerCase()).filter(Boolean),
  };
}

function isStudyLog(note) {
  return note.type === "study-log" || /\s-\sStudy$/i.test(note.name);
}

/** raw = { vaultRoot, pdfRel, notes: [{ rel, head }] } from the vault-notes IPC (or the Home folder scan). */
export function buildVaultIndex(raw) {
  const pdfRel = String(raw?.pdfRel || "");
  return {
    vaultRoot: raw?.vaultRoot || "",
    pdfRel,
    pdfName: baseOf(pdfRel),
    pdfBase: baseOf(pdfRel).replace(/\.pdf$/i, ""),
    pdfDir: dirOf(pdfRel),
    notes: (raw?.notes || []).map((n) => parseVaultNote(n.rel, n.head || "")).filter((n) => !isStudyLog(n)),
    truncated: Boolean(raw?.truncated),
  };
}

/** Display name for a link: the part of a long title before " - " / " — ", else the title. */
export function noteLabel(note) {
  const t = note.title || note.name;
  if (note.type === "class-readme") return note.course || baseOf(note.dir) || t;
  const cut = t.split(/\s[—–-]\s/)[0].trim();
  return t.length > 40 && cut.length >= 3 ? cut : t;
}

export function toLink(note) {
  return { path: note.path, label: noteLabel(note) };
}

/** Nearest ancestor folder's README.md with `type: class-readme`. */
export function findCourseHub(index) {
  let dir = index.pdfDir;
  for (;;) {
    const hub = index.notes.find((n) => n.dir === dir && n.type === "class-readme" && /^readme$/i.test(n.name))
      || index.notes.find((n) => n.dir === dir && n.type === "class-readme");
    if (hub) return hub;
    if (!dir) return null;
    dir = dirOf(dir);
  }
}

function linksToPdf(note, index) {
  const name = index.pdfName.toLowerCase();
  const base = index.pdfBase.toLowerCase();
  const rel = index.pdfRel.toLowerCase();
  return note.links.some((t) => t === name || t === base || t === rel || t.endsWith(`/${name}`));
}

const NAME_FILLER = new Set(["summary", "notes", "note", "lecture", "study", "review", "outline", "slides"]);

function nameWords(s) {
  return String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !NAME_FILLER.has(w));
}

/** "19-26 Adrenal Diseases summary" belongs to "19-26 Adrenal Diseases Dr Taormina.pdf". */
function sharesLectureName(noteName, pdfBase) {
  const words = nameWords(noteName);
  const pdfWords = new Set(nameWords(pdfBase));
  if (!words.length || !pdfWords.size) return false;
  const hits = words.filter((w) => pdfWords.has(w)).length;
  return hits >= Math.min(2, pdfWords.size) && hits / words.length >= 0.6;
}

/** Lecture-level links for the study file header: PDF, course hub, lecture notes. */
export function lectureLinks(index) {
  const hub = findCourseHub(index);
  const notes = index.notes.filter((n) => {
    if (n === hub || n.type === "class-readme") return false;
    if (linksToPdf(n, index)) return true;
    return n.dir === index.pdfDir && sharesLectureName(n.name, index.pdfBase);
  });
  return {
    lecture: { path: index.pdfRel || index.pdfName, label: index.pdfBase },
    hub: hub ? toLink(hub) : null,
    course: hub?.course || "",
    notes: notes.slice(0, 6).map(toLink),
  };
}

function topicCandidates(index) {
  return index.notes.filter((n) => TOPIC_TYPES.has(n.type) || (n.dir === index.pdfDir && !n.type));
}

function noteDoc(n) {
  return [n.title, n.title, n.name, ...n.aliases, ...n.aliases, ...n.tags.map((t) => t.replace(/[/_-]/g, " ")), n.summary].join(" ");
}

function hubBoost(note, hub) {
  if (!hub) return 1;
  const course = (hub.course || "").toLowerCase();
  const hubPath = hub.path.replace(/\.md$/i, "").toLowerCase();
  const linked = note.links.some((t) => t === hubPath || t === hub.path.toLowerCase());
  const tagged = course && (note.course.toLowerCase() === course || note.tags.some((t) => t.toLowerCase() === `source/${course}` || t.toLowerCase() === course));
  return linked || tagged ? HUB_BOOST : 1;
}

function rank(index, query, limit) {
  const cands = topicCandidates(index);
  if (!cands.length) return [];
  const hub = findCourseHub(index);
  return bm25Rank(query, cands.map(noteDoc))
    .map((r) => ({ note: cands[r.index], score: r.score * hubBoost(cands[r.index], hub) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Frequent content words of the pages, as a BM25 query for the whole lecture. */
function keyTerms(text, max = 60) {
  const tf = new Map();
  for (const t of tokenize(text)) if (!STOPWORDS.has(t) && !/^\d+$/.test(t)) tf.set(t, (tf.get(t) || 0) + 1);
  return [...tf.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([t]) => t).join(" ");
}

/** Topic notes that match the pages being quizzed; their titles go into the AI prompt. */
export function lectureShortlist(index, pagesText, limit = 15) {
  return rank(index, keyTerms(pagesText), limit).map((r) => r.note);
}

/** Top topic notes for one question (prompt + answer + source quote). */
export function questionShortlist(index, q, limit = 12) {
  return rank(index, [q.prompt, q.answer, q.sourceText].filter(Boolean).join(" "), limit);
}

/** Quick engine: link the single best note, only when it matches strongly. */
export function quickRelated(index, q) {
  const top = questionShortlist(index, q, 1)[0];
  return top && top.score >= QUICK_LINK_MIN_SCORE ? [toLink(top.note)] : [];
}

/** Maps titles the AI chose back to shortlisted notes; anything not on the shortlist is dropped. */
export function resolveRelatedTitles(titles, shortlist) {
  const byKey = new Map();
  for (const n of shortlist) {
    for (const k of [n.title, n.name, ...n.aliases]) if (k && !byKey.has(k.toLowerCase())) byKey.set(k.toLowerCase(), n);
  }
  const out = [];
  for (const t of titles || []) {
    const n = byKey.get(String(t || "").trim().toLowerCase());
    if (n && !out.some((o) => o.path === n.path)) out.push(toLink(n));
    if (out.length >= 2) break;
  }
  return out;
}

/** Note for a wikilink target (name, alias or vault path), closest to `fromDir` when names repeat. */
export function resolveInIndex(index, target, fromDir = "") {
  const t = String(target || "").trim().replace(/\.md$/i, "").toLowerCase();
  if (!t) return null;
  const all = index.notes;
  const byPath = all.filter((n) => n.path.replace(/\.md$/i, "").toLowerCase() === t || n.path.replace(/\.md$/i, "").toLowerCase().endsWith(`/${t}`));
  const pool = byPath.length ? byPath : all.filter((n) => n.name.toLowerCase() === baseOf(t) || n.aliases.some((a) => a.toLowerCase() === t));
  if (!pool.length) return null;
  const shared = (n) => {
    const a = n.dir.split("/");
    const b = String(fromDir).split("/");
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return i;
  };
  return pool.sort((a, b) => shared(b) - shared(a) || a.path.length - b.path.length)[0];
}
