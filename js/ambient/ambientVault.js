/**
 * Where the background motion chips come from besides PDF highlights: highlighted text in the open
 * note, practice-question notes, topics missed in the question bank, and concept notes. Everything
 * here only reads; it never writes to a note, and nothing leaves the device.
 *
 * Chip shape (all kinds): { kind, text, title, body?, answer?, src, path?, line?, page?, id? }
 *   kind: "highlight" | "question" | "missed" | "concept" | "mine"
 */

const MAX_TEXT = 140;
const MAX_ANSWER = 260;

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Strip the Markdown a person doesn't want to read on a small card. */
export function plain(md) {
  return String(md ?? "")
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|==|~~|`)/g, "")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_]/g, "$1$2")
    .replace(/^>\s?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** `==highlighted==` passages in a note: [{ text, line }] (line is 1-based, counted in the file). */
export function extractNoteHighlights(text, { limit = 30 } = {}) {
  const out = [];
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  let inFence = false;
  let inFront = lines[0] === "---";
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    const line = lines[i];
    if (inFront) {
      if (i > 0 && line === "---") inFront = false;
      continue;
    }
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    for (const m of line.matchAll(/==([^=\n][^\n]*?)==/g)) {
      const t = plain(m[1]);
      if (t.length >= 3) out.push({ kind: "highlight", text: clip(t, MAX_TEXT), title: clip(t, MAX_TEXT), line: i + 1 });
      if (out.length >= limit) break;
    }
  }
  return out;
}

/**
 * A practice-question note: `## Questions` (numbered, options as "- A. …") and `## Answer key`
 * (`### N. Correct: X — answer`, then an explanation). Returns chips with a stem, the options and a
 * hidden answer; questions without a key entry are skipped.
 */
export function parsePracticeQuestions(md, path = "", { limit = 40 } = {}) {
  const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
  const qStart = lines.findIndex((l) => /^##\s+Questions\b/i.test(l));
  const kStart = lines.findIndex((l) => /^##\s+Answer key\b/i.test(l));
  if (qStart < 0 || kStart < 0 || kStart < qStart) return [];
  const topic = (path.split(/[\\/]/).pop() || "").replace(/\.md$/i, "").replace(/^.*?(Practice Questions?\s*[—–-]\s*)/i, "");

  const answers = new Map();
  for (let i = kStart + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) break;
    const h = /^###\s+(\d+)\.\s+Correct:\s*([A-H])\s*[—–-]\s*(.*)$/.exec(lines[i]);
    if (!h) continue;
    let explain = "";
    let fallback = "";
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s/.test(lines[j]); j++) {
      const t = plain(lines[j]);
      if (!t || /^[-*]\s/.test(lines[j]) || /^(Why the distractors|Look back|Links)/i.test(t)) continue;
      const chain = /^Chain\s*[—–:-]\s*(.+)$/i.exec(t);
      if (chain) {
        explain = chain[1];
        break;
      }
      if (!fallback) fallback = t.replace(/^Trace:\s*/i, "");
    }
    explain = explain || fallback;
    answers.set(Number(h[1]), { letter: h[2], text: plain(h[3]), explain });
  }

  const out = [];
  for (let i = qStart + 1; i < kStart && out.length < limit; i++) {
    const q = /^(\d+)\.\s+(.+)$/.exec(lines[i]);
    if (!q) continue;
    const n = Number(q[1]);
    const ans = answers.get(n);
    if (!ans) continue;
    let stem = q[2];
    const options = [];
    let j = i + 1;
    for (; j < kStart; j++) {
      if (/^\d+\.\s/.test(lines[j])) break;
      const o = /^\s*[-*]\s+([A-H])[.)]\s+(.*)$/.exec(lines[j]);
      if (o) options.push(`${o[1]}. ${plain(o[2])}`);
      else if (lines[j].trim() && !options.length) stem += ` ${lines[j].trim()}`;
    }
    const answer = `${ans.letter}. ${ans.text}${ans.explain ? ` — ${clip(ans.explain, MAX_ANSWER)}` : ""}`;
    out.push({
      kind: "question",
      text: "Quick question",
      title: clip(plain(stem), 320),
      body: options.join("\n"),
      answer,
      src: topic ? `Practice question · ${clip(topic, 48)}` : "Practice question",
      path,
      line: i + 1,
    });
    i = j - 1;
  }
  return out;
}

/**
 * Topics missed in the question bank. The tracker keeps no question text (by design), only labels and
 * keywords, so a missed chip names the topic and opens the note it is linked to.
 * @param {{ records?: object[] }} captures captures.json
 * @param {{ blocks?: Record<string, { n?: string }> }} ledger ledger.json
 * @param {string} root folder that holds the vault's "Medical School" folder
 */
export function missedTopics(captures, ledger, root = "", { limit = 40 } = {}) {
  const seen = new Set();
  const out = [];
  const recs = Array.isArray(captures?.records) ? [...captures.records].sort((a, b) => (b.ts || 0) - (a.ts || 0)) : [];
  for (const r of recs) {
    if (r?.correct !== false) continue;
    const topic = clip(r.keywords?.[0] || r.labels?.[0] || "", 60);
    if (!topic || seen.has(topic.toLowerCase())) continue;
    seen.add(topic.toLowerCase());
    let rel = "";
    for (const b of r.blocks || []) {
      const n = ledger?.blocks?.[b]?.n;
      if (n) {
        rel = n;
        break;
      }
    }
    out.push({
      kind: "missed",
      text: topic,
      title: topic,
      body: "You missed a question on this topic. Open the note to look at it again.",
      src: "Missed question",
      path: rel && root ? `${root}/${rel}` : "",
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** A concept note from its path alone ("Medical School/Topics/Pharmacology/Prazosin — The Prototype….md"). */
export function conceptFromPath(fullPath) {
  const name = String(fullPath).split(/[\\/]/).pop() || "";
  const title = name.replace(/\.md$/i, "");
  if (!title || title.startsWith("_")) return null;
  const short = title.split(/\s+[—–]\s+/)[0] || title;
  return { kind: "concept", text: clip(short, 40), title: clip(title, 120), body: "", src: "Concept note", path: fullPath };
}

/** First sentence-like line of a note body, for a concept card. */
export function firstDefinition(md) {
  const body = String(md ?? "").replace(/\r\n?/g, "\n").replace(/^---\n[\s\S]*?\n---\n?/, "");
  for (const raw of body.split("\n")) {
    const t = plain(raw);
    if (t.length > 30 && !/^#/.test(raw) && !/^[-*|]/.test(raw.trim())) return clip(t, 300);
  }
  return "";
}

/** A question written by hand: { q, a } becomes a quiz chip. */
export function customQuestionChip({ q, a }, i = 0) {
  const stem = clip(q, 320);
  const answer = clip(a, MAX_ANSWER);
  if (!stem || !answer) return null;
  return { kind: "mine", text: "Quick question", title: stem, body: "", answer, src: "Your question", id: `mine-${i}` };
}

const safeJson = (t) => {
  try {
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
};

const flatFiles = (node, out = []) => {
  for (const f of node?.files || []) out.push(f.rel);
  for (const d of node?.dirs || []) flatFiles(d, out);
  return out;
};

/**
 * Read the vault pools. `api` = { roots: [{ path }], scan(path), read(path, maxBytes) } (all async).
 * Nothing throws: a folder that is not there just adds nothing.
 */
export async function loadVaultPools(api, { maxNoteFiles = 6, maxConcepts = 60, isStale = () => false } = {}) {
  const questions = [];
  const missed = [];
  const concepts = [];
  const topicFiles = [];
  const practiceFiles = [];
  for (const r of api.roots || []) {
    const base = String(r.path || "").replace(/[\\/]+$/, "");
    if (!base) continue;
    const med = /Medical School$/i.test(base) ? base : `${base}/Medical School`;
    const root = med.replace(/\/Medical School$/i, "");

    try {
      const scan = await api.scan(`${med}/Practice Questions`);
      const files = flatFiles(scan?.tree).filter((rel) => /\.md$/i.test(rel) && !/(^|\/)_|Index\.md$|Rules\.md$/i.test(rel));
      for (const rel of files) practiceFiles.push(`${med}/Practice Questions/${rel}`);
      for (const rel of [...files].sort(() => Math.random() - 0.5).slice(0, maxNoteFiles)) {
        if (isStale()) return null;
        const file = `${med}/Practice Questions/${rel}`;
        const read = await api.read(file, 400000).catch(() => null);
        if (read?.text) questions.push(...parsePracticeQuestions(read.text, file, { limit: 8 }));
      }
    } catch {
      /* no practice questions here */
    }

    try {
      const [cap, led] = await Promise.all([
        api.read(`${med}/First Aid Tracker/captures.json`, 4000000).catch(() => null),
        api.read(`${med}/First Aid Tracker/ledger.json`, 4000000).catch(() => null),
      ]);
      const captures = safeJson(cap?.text);
      const ledger = safeJson(led?.text);
      if (captures) missed.push(...missedTopics(captures, ledger, root));
    } catch {
      /* tracker not set up */
    }

    try {
      const scan = await api.scan(`${med}/Topics`);
      const files = flatFiles(scan?.tree).filter((rel) => /\.md$/i.test(rel));
      for (const rel of files) topicFiles.push(`${med}/Topics/${rel}`);
      for (const rel of [...files].sort(() => Math.random() - 0.5).slice(0, maxConcepts)) {
        const c = conceptFromPath(`${med}/Topics/${rel}`);
        if (c) concepts.push(c);
      }
    } catch {
      /* no topics here */
    }
  }
  return { questions, missed, concepts, topicFiles, practiceFiles };
}

const STOP = new Set(["the", "and", "of", "in", "a", "an", "to", "for", "with", "deficiency", "disease", "syndrome", "drug", "drugs"]);
const words = (s) => String(s).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
const nameOf = (f) => (String(f).split(/[\\/]/).pop() || "").replace(/\.md$/i, "");

/** Best files for a topic by how many of its words appear in the file name. */
function bestFiles(topic, files, max = 2) {
  const tw = words(topic);
  if (!tw.length) return [];
  return files
    .map((f) => {
      const n = nameOf(f).toLowerCase();
      return { f, score: tw.filter((w) => n.includes(w)).length };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || nameOf(a.f).length - nameOf(b.f).length)
    .slice(0, max)
    .map((x) => x.f);
}

/**
 * Make a missed-topic chip useful: find the concept note and a practice question on the same topic.
 * Fills `body` (what it is), `path` (note to open) and, when a question exists, turns the card into
 * a quiz with a hidden answer. Reads at most three small files, only when the card is opened.
 * Returns true when it found anything.
 */
export async function enrichMissed(p, api, pools) {
  if (!p || p.enriched || !pools) return false;
  p.enriched = true;
  let found = false;
  const [concept] = bestFiles(p.text, pools.topicFiles || [], 1);
  if (concept) {
    const t = await api.read(concept, 60000).catch(() => null);
    const line = firstDefinition(t?.text);
    if (line) p.body = line;
    p.path = concept;
    p.src = "Missed question · from your notes";
    found = true;
  }
  const tw = words(p.text);
  for (const file of bestFiles(p.text, pools.practiceFiles || [], 2)) {
    const t = await api.read(file, 400000).catch(() => null);
    const qs = t?.text ? parsePracticeQuestions(t.text, file, { limit: 40 }) : [];
    const q = qs.find((x) => tw.some((w) => `${x.title} ${x.answer}`.toLowerCase().includes(w))) || qs[0];
    if (q) {
      p.title = q.title;
      p.body = q.body;
      p.answer = q.answer;
      p.explain = p.explain || "";
      if (!p.path) p.path = file;
      p.src = `Missed topic · ${p.text}`;
      found = true;
      break;
    }
  }
  if (!found) p.body = "No note on this topic was found in your folders. Add one, or write your own question in Options.";
  return found;
}
