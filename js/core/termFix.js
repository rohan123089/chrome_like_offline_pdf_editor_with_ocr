/**
 * Term spelling fixes for recorder transcripts. Only respells words as the slides or the vault
 * dictionary spell them; never adds, removes or rewords anything else, and every fix is counted
 * (frontmatter `term-fixes:`).
 *
 * - Deterministic: transcript words (6+ letters, not everyday English, not already a known term)
 *   and joined word pairs ("hyper pigmentation") are matched against the vocabulary. A match needs
 *   the same first letter and either a normalized edit distance of 0.25 or less, or a long shared
 *   start (6+ letters and 70% of the term) with distance up to 0.45: Whisper tends to garble the
 *   ends of unfamiliar words ("glomerulazum" for "glomerulosa"), which plain distance misses.
 *   The PDF's spelling wins ties over the dictionary's; a tie between two different words is skipped.
 *   Real words are left alone: forms of the same term ("aldosteronism" / "aldosterone",
 *   "cortisone" / "cortisol" share a stem and differ by known endings), and any word the system
 *   spellchecker knows (`isKnown`).
 * - Optional LLM pass: the model lists { from, to } pairs; only those whose `to` is in the PDF text
 *   or the dictionary, and whose `from` is in the transcript, are applied.
 */
import { STOPWORDS } from "./aiText.js";
import { COMMON_WORDS } from "./transcriptDoc.js";

const MIN_LEN = 6;
const WORD_RE = /[A-Za-z][A-Za-z'-]*[A-Za-z]|[A-Za-z]/g;

export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

function isEveryday(lower) {
  return STOPWORDS.has(lower) || COMMON_WORDS.has(lower);
}

/**
 * Known spellings: every 6+ letter word of the PDF's text (source "pdf") and single-word
 * dictionary terms and "My words" (source "dict"), keyed by lowercase.
 * @returns {Map<string, { word: string, source: "pdf"|"dict", n: number }>}
 */
export function buildVocabulary({ pages = [], dictTerms = [], myWords = [] } = {}) {
  const vocab = new Map();
  const add = (word, source) => {
    const clean = String(word || "").replace(/'s$/i, "").replace(/^[-']+|[-']+$/g, "");
    const lower = clean.toLowerCase();
    if (clean.length < MIN_LEN || /\s/.test(clean) || isEveryday(lower)) return;
    const e = vocab.get(lower);
    if (!e) vocab.set(lower, { word: clean, source, n: 1 });
    else {
      e.n += 1;
      if (source === "pdf" && e.source !== "pdf") Object.assign(e, { source, word: clean });
      // Lowercase anywhere means it's not a proper noun.
      else if (clean === lower) e.word = clean;
    }
  };
  for (const p of pages || []) for (const w of String(p?.text || "").match(WORD_RE) || []) add(w, "pdf");
  for (const t of dictTerms || []) add(typeof t === "string" ? t : t?.term, "dict");
  for (const w of myWords || []) add(w, "dict");
  return vocab;
}

function sharedPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

const ENDINGS = new Set(
  "|s|es|e|a|ae|i|y|ies|ic|ics|ia|ias|ism|ist|al|ally|ed|ing|one|ones|ol|ous|ity|ate|ates|ase|in|ine|ar|ary|um|us|oma|omas|itis|osis|oses|emia|emic|ide|ides|ne|l|er|ers|or|ors|ion|ions|ive|ent|ence|ance|ant".split("|"),
);

/** Two forms of one stem: "aldosteronism" / "aldosterone", "cortisone" / "cortisol", "kinase" / "kinases". */
export function sameStem(a, b) {
  for (let k = sharedPrefix(a, b); k >= 5; k--) if (ENDINGS.has(a.slice(k)) && ENDINGS.has(b.slice(k))) return true;
  return false;
}

/** The vocabulary entry `lower` should be respelled as, or null. */
export function matchTerm(lower, vocab, { strictOnly = false } = {}) {
  if (lower.length < MIN_LEN || vocab.has(lower) || isEveryday(lower)) return null;
  let best = null;
  let bestScore = Infinity;
  let tie = false;
  for (const [key, e] of vocab) {
    if (key[0] !== lower[0] || Math.abs(key.length - lower.length) > Math.max(3, Math.ceil(0.45 * Math.max(key.length, lower.length)))) continue;
    const d = editDistance(lower, key) / Math.max(lower.length, key.length);
    const prefix = sharedPrefix(lower, key);
    const ok = d <= 0.25 || (!strictOnly && prefix >= 6 && prefix >= 0.7 * key.length && d <= 0.45);
    if (!ok || sameStem(lower, key)) continue;
    const score = d - (e.source === "pdf" ? 0.001 : 0);
    if (score < bestScore - 1e-9) {
      best = e;
      bestScore = score;
      tie = false;
    } else if (Math.abs(score - bestScore) <= 1e-9 && e.word.toLowerCase() !== best.word.toLowerCase()) tie = true;
  }
  return tie ? null : best;
}

function withCase(original, word) {
  if (word !== word.toLowerCase()) return word;
  return /^[A-Z]/.test(original) ? word[0].toUpperCase() + word.slice(1) : word;
}

/**
 * Respells terms in each entry's text. Returns new entries (same order and fields) and the fixes
 * made: [{ from, to, count }]; `count` is the total number of words changed.
 * @param {{ isKnown?: (word: string) => boolean }} opts isKnown: the spellchecker accepts the word as is
 */
export function fixTranscriptTerms(entries, vocab, { isKnown = null } = {}) {
  const cache = new Map();
  const lookup = (lower, strictOnly) => {
    const key = `${strictOnly ? 1 : 0}:${lower}`;
    if (!cache.has(key)) {
      const hit = matchTerm(lower, vocab, { strictOnly });
      cache.set(key, hit && !isKnown?.(lower) ? hit : null);
    }
    return cache.get(key);
  };
  const tally = new Map();
  const note = (from, to) => {
    const k = `${from}\u0000${to}`;
    const e = tally.get(k) || { from, to, count: 0 };
    e.count += 1;
    tally.set(k, e);
  };
  const out = (entries || []).map((entry) => {
    const text = String(entry.text || "");
    const words = [...text.matchAll(WORD_RE)].map((m) => ({ w: m[0], start: m.index, end: m.index + m[0].length }));
    let result = "";
    let at = 0;
    for (let i = 0; i < words.length; i++) {
      const cur = words[i];
      const next = words[i + 1];
      // "hyper pigmentation" → "hyperpigmentation" when the slides spell it as one word.
      if (next && /^\s+$/.test(text.slice(cur.end, next.start))) {
        const a = cur.w.toLowerCase();
        const b = next.w.toLowerCase();
        const joined = a + b;
        if (!(isEveryday(a) && isEveryday(b)) && joined.length >= MIN_LEN && !vocab.has(a) && !vocab.has(b)) {
          const hit = vocab.get(joined) || lookup(joined, true);
          if (hit) {
            const to = withCase(cur.w, hit.word);
            result += text.slice(at, cur.start) + to;
            at = next.end;
            note(`${cur.w} ${next.w}`, to);
            i += 1;
            continue;
          }
        }
      }
      const hit = /^[A-Za-z]+$/.test(cur.w) ? lookup(cur.w.toLowerCase(), false) : null;
      if (hit && hit.word.toLowerCase() !== cur.w.toLowerCase()) {
        const to = withCase(cur.w, hit.word);
        result += text.slice(at, cur.start) + to;
        at = cur.end;
        note(cur.w, to);
      }
    }
    result += text.slice(at);
    return result === text ? entry : { ...entry, text: result };
  });
  const fixes = [...tally.values()];
  return { entries: out, fixes, count: fixes.reduce((n, f) => n + f.count, 0) };
}

// ---------- optional LLM pass ----------

const LLM_TEXT_MAX = 12000;
const LLM_TERMS_MAX = 1500;

export function termFixPrompt({ transcript, terms }) {
  return {
    system: [
      "You check the spelling of technical terms in a speech-to-text transcript.",
      "Find words or short phrases in the transcript that are misheard versions of a term in the term list.",
      'Reply with only a JSON array like [{"from": "glomerulazum", "to": "glomerulosa"}]. "from" is copied exactly from the transcript; "to" is copied exactly from the term list.',
      "Do not fix grammar, punctuation or anything that isn't a term from the list. Reply [] if nothing needs fixing.",
    ].join("\n"),
    user: `Term list:\n${terms.join(", ").slice(0, LLM_TERMS_MAX)}\n\nTranscript:\n${String(transcript).slice(0, LLM_TEXT_MAX)}`,
  };
}

/** [{ from, to }] from the model's reply (the first JSON array in it), or []. */
export function parseTermFixes(reply) {
  const text = String(reply || "");
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  try {
    const arr = JSON.parse(text.slice(start, end + 1));
    return (Array.isArray(arr) ? arr : [])
      .filter((x) => x && typeof x.from === "string" && typeof x.to === "string")
      .map((x) => ({ from: x.from.trim(), to: x.to.trim() }))
      .filter((x) => x.from.length >= 3 && x.to && x.from.toLowerCase() !== x.to.toLowerCase());
  } catch {
    return [];
  }
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Applies model-suggested fixes, keeping only those whose `to` is a known spelling: in the PDF's
 * text (`pdfText`) or among `dictTerms`. Whole-word, case-insensitive matches of `from`.
 */
export function applyTermFixes(entries, fixes, { pdfText = "", dictTerms = [] } = {}) {
  const pdf = String(pdfText || "").toLowerCase();
  const dict = new Set((dictTerms || []).map((t) => String(typeof t === "string" ? t : t?.term || "").toLowerCase()).filter(Boolean));
  const allowed = (fixes || []).filter((f) => {
    const to = f.to.toLowerCase();
    return dict.has(to) || (pdf && new RegExp(`(^|[^a-z])${escapeRe(to)}($|[^a-z])`).test(pdf));
  });
  let count = 0;
  const applied = [];
  let out = entries || [];
  for (const f of allowed) {
    const re = new RegExp(`(?<![A-Za-z])${escapeRe(f.from)}(?![A-Za-z])`, "gi");
    let n = 0;
    out = out.map((e) => {
      const text = String(e.text || "").replace(re, (m) => {
        n += 1;
        return withCase(m, f.to);
      });
      return text === e.text ? e : { ...e, text };
    });
    if (n) {
      count += n;
      applied.push({ ...f, count: n });
    }
  }
  return { entries: out, fixes: applied, count };
}
