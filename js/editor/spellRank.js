/**
 * Spelling corrections that know your subject.
 *
 * Candidates come from the system spellchecker's suggestions *and* the words used in your own
 * lecture PDFs (OCR included) and notes ("your vocabulary", from the Home text index). They're
 * ranked by a typo-aware distance (swapped letters, a neighbouring key, a doubled or dropped
 * double letter, or one vowel for another cost less than an arbitrary change) plus how often the
 * word appears in your material. A correction is "confident" only when one candidate is close
 * and clearly ahead of the next.
 */

/** () => Map<word, { pdf, md }> | null. Set by the app; empty in windows without Home. */
let vocabularyProvider = () => null;

export function setVocabularyProvider(fn) {
  vocabularyProvider = typeof fn === "function" ? fn : () => null;
}

function vocabulary() {
  try {
    const v = vocabularyProvider();
    return v instanceof Map ? v : null;
  } catch {
    return null;
  }
}

/**
 * Trusted as a real word: in two lecture PDFs, a PDF and a note, or four notes.
 * One-off OCR misreads and a typo you made once in a note don't count.
 */
export function isVocabWord(entry) {
  if (!entry) return false;
  return entry.pdf >= 2 || (entry.pdf >= 1 && entry.md >= 1) || entry.md >= 4;
}

/** The word is in your trusted vocabulary. */
export function knownInVocabulary(word, vocab = vocabulary()) {
  if (!vocab) return false;
  const w = String(word || "").toLowerCase();
  if (isVocabWord(vocab.get(w))) return true;
  // An ending on a known word ("nephrons", "receptors").
  for (const end of ["s", "es", "ed", "ing", "al", "ly"]) {
    if (w.length > end.length + 3 && w.endsWith(end) && isVocabWord(vocab.get(w.slice(0, -end.length)))) return true;
  }
  return false;
}

/* ---------- typo distance ---------- */

const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const KEY_POS = new Map();
ROWS.forEach((row, r) => [...row].forEach((ch, c) => KEY_POS.set(ch, [r, c + r * 0.5])));
const VOWELS = new Set(["a", "e", "i", "o", "u", "y"]);

function adjacentKeys(a, b) {
  const p = KEY_POS.get(a);
  const q = KEY_POS.get(b);
  if (!p || !q) return false;
  return Math.abs(p[0] - q[0]) <= 1 && Math.abs(p[1] - q[1]) <= 1;
}

function subCost(a, b) {
  if (a === b) return 0;
  if (adjacentKeys(a, b)) return 0.6;
  if (VOWELS.has(a) && VOWELS.has(b)) return 0.7;
  if ((a === "c" && (b === "k" || b === "s")) || (b === "c" && (a === "k" || a === "s"))) return 0.75;
  return 1;
}

/**
 * Weighted optimal-string-alignment distance from typed `a` to word `b` (both lowercase),
 * or `max + 1` once it can't come in under `max`.
 */
export function typoCost(a, b, max = 2) {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > max * 2) return max + 1;
  let prev2 = null;
  let prev = new Array(n + 1);
  prev[0] = 0;
  for (let j = 1; j <= n; j += 1) prev[j] = prev[j - 1] + (j > 1 && b[j - 1] === b[j - 2] ? 0.5 : 1);
  for (let i = 1; i <= m; i += 1) {
    const cur = new Array(n + 1);
    // An extra letter typed: cheaper when it doubles the one before ("occured" ← "occurred" reversed).
    cur[0] = prev[0] + (i > 1 && a[i - 1] === a[i - 2] ? 0.5 : 0.9);
    let rowMin = cur[0];
    for (let j = 1; j <= n; j += 1) {
      const extra = i > 1 && a[i - 1] === a[i - 2] ? 0.5 : 0.9;
      const missing = j > 1 && b[j - 1] === b[j - 2] ? 0.5 : 1;
      let v = Math.min(prev[j] + extra, cur[j - 1] + missing, prev[j - 1] + subCost(a[i - 1], b[j - 1]));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 0.6);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n];
}

/** How far a word may be from what was typed and still be offered as its correction. */
export function typoLimit(length) {
  if (length < 4) return 0;
  if (length <= 5) return 1.0;
  if (length <= 8) return 1.5;
  return 2.0;
}

/* ---------- candidates ---------- */

const bucketCache = new WeakMap();

/** Trusted vocabulary words grouped by length, built once per vocabulary map. */
function buckets(vocab) {
  let b = bucketCache.get(vocab);
  if (b) return b;
  b = new Map();
  for (const [word, entry] of vocab) {
    if (!isVocabWord(entry)) continue;
    let list = b.get(word.length);
    if (!list) b.set(word.length, (list = []));
    list.push(word);
  }
  bucketCache.set(vocab, b);
  return b;
}

function vocabWeight(entry) {
  return entry ? Math.log2(1 + entry.pdf * 2 + entry.md) : 0;
}

/**
 * Corrections for a typed word, best first: `{ word, cost, score, from }`.
 * @param {string} typed
 * @param {{ system?: string[], extra?: string[], vocab?: Map<string, {pdf:number, md:number}> | null }} [opts]
 */
export function rankCorrections(typed, { system = [], extra = [], vocab = vocabulary() } = {}) {
  const word = String(typed || "").toLowerCase();
  const limit = typoLimit(word.length);
  if (!limit) return [];
  const found = new Map();
  const consider = (cand, from, sysRank = -1) => {
    const c = String(cand || "").toLowerCase().trim();
    if (!c || c === word) return;
    const cost = typoCost(word, c, limit);
    if (cost > limit) return;
    const entry = vocab?.get(c);
    let score = -cost * 2.2 + vocabWeight(entry) * 0.35;
    if (sysRank >= 0) score += [1, 0.6, 0.4][sysRank] ?? 0.2;
    if (c[0] !== word[0]) score -= 0.8;
    const prev = found.get(c);
    if (!prev || score > prev.score) found.set(c, { word: c, cost, score, from: prev && prev.from !== from ? "both" : from });
    else if (prev.from !== from) prev.from = "both";
  };
  system.forEach((s, i) => consider(s, "system", i));
  extra.forEach((s) => consider(s, "list"));
  if (vocab) {
    const b = buckets(vocab);
    const span = word.length <= 5 ? 1 : 2;
    for (let len = word.length - span; len <= word.length + span; len += 1) {
      for (const c of b.get(len) || []) consider(c, "vocab");
    }
  }
  return [...found.values()].sort((x, y) => y.score - x.score || x.cost - y.cost || x.word.localeCompare(y.word));
}

const INFLECTIONS = /^(s|es|ed|d|ing|al|ic|ly|er|ers|ism|ity|ous|ive|ase|ases)$/;

/**
 * The single correction to apply without asking, or "".
 * Needs a close candidate that is clearly ahead of the next one. Capitalized words (names,
 * eponyms) need an even closer match from your own vocabulary or the system's top pick.
 */
export function confidentCorrection(typed, opts = {}) {
  const ranked = rankCorrections(typed, opts);
  const best = ranked[0];
  if (!best) return "";
  const second = ranked[1];
  if (second && best.score - second.score < 0.9) return "";
  const capital = /^[A-Z]/.test(String(typed));
  if (capital && best.cost > 1) return "";
  // "renins", "nephrons", "glomerularly": a known word plus an ending is probably meant.
  const lower = String(typed).toLowerCase();
  if (lower.startsWith(best.word) && INFLECTIONS.test(lower.slice(best.word.length))) return "";
  if (best.word.includes(" ") && best.from !== "list") return "";
  return best.word;
}
