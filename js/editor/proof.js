/**
 * Spelling, autocorrect and grammar suggestions for notes. Nothing here rewrites text on its own:
 * autocorrect returns a replacement for the word just typed, and the other checks return ranges
 * the editor can underline. A grammar fix is applied only when its `text` occurs exactly once.
 */

const WORD_RE = /[A-Za-z][A-Za-z']*/g;

/** Common typos replaced as soon as a space or punctuation mark follows them. */
export const AUTO_FIX = {
  teh: "the",
  hte: "the",
  adn: "and",
  taht: "that",
  waht: "what",
  wiht: "with",
  whcih: "which",
  wich: "which",
  thier: "their",
  tehm: "them",
  becuase: "because",
  becasue: "because",
  beacuse: "because",
  recieve: "receive",
  seperate: "separate",
  definately: "definitely",
  occuring: "occurring",
  occured: "occurred",
  untill: "until",
  alot: "a lot",
  dont: "don't",
  doesnt: "doesn't",
  didnt: "didn't",
  cant: "can't",
  wont: "won't",
  isnt: "isn't",
  arent: "aren't",
  wasnt: "wasn't",
  werent: "weren't",
  im: "I'm",
  ive: "I've",
  youre: "you're",
  theyre: "they're",
  thats: "that's",
  whats: "what's",
  realted: "related",
  diffrent: "different",
  importent: "important",
  enviroment: "environment",
  neccessary: "necessary",
  succesful: "successful",
  begining: "beginning",
  acheive: "achieve",
  freind: "friend",
  peice: "piece",
  calender: "calendar",
  symtom: "symptom",
  desease: "disease",
  diease: "disease",
  paitent: "patient",
  managment: "management",
  assesment: "assessment",
  experiance: "experience",
  knowlege: "knowledge",
  similiar: "similar",
  accross: "across",
  physican: "physician",
  mechansim: "mechanism",
  funtion: "function",
  inflamation: "inflammation",
  anotomy: "anatomy",
};

/** localStorage key for words added via “Add word” (and preferred spellings). */
export const USER_DICT_KEY = "chromeLikePdf.proof.userWords";
/** Legacy proof-editor key; migrated once into {@link USER_DICT_KEY}. */
const LEGACY_ADDED_KEY = "pdfEditor.spellAdded";

/** User-provided preferred spellings (lowercase key → preferred form); merged over {@link AUTO_FIX} at lookup time. */
let userAutoFix = Object.create(null);
let autoFixMerged = null;

/** Shallow merge of shipped {@link AUTO_FIX} and {@link loadUserDictionary} entries; does not mutate {@link AUTO_FIX}. */
export function getAutoFixMap() {
  if (!autoFixMerged) autoFixMerged = { ...AUTO_FIX, ...userAutoFix };
  return autoFixMerged;
}

/**
 * Replace the user dictionary layer. Each non-empty word maps `word.toLowerCase()` → `word`.
 * @param {string[]} words
 */
export function loadUserDictionary(words) {
  const next = Object.create(null);
  for (const raw of words || []) {
    const word = String(raw || "").trim();
    if (!word) continue;
    next[word.toLowerCase()] = word;
  }
  userAutoFix = next;
  autoFixMerged = null;
}

/** Parse a JSON string array of preferred words from storage; returns `[]` on bad input. */
export function userDictFromStorage(raw) {
  try {
    const value = JSON.parse(String(raw ?? "[]"));
    if (!Array.isArray(value)) return [];
    return value.filter((entry) => typeof entry === "string");
  } catch {
    return [];
  }
}

/** Current preferred words (preserves the casing last saved for each lowercase key). */
export function listUserDictionary() {
  return Object.values(userAutoFix);
}

/**
 * Persist words to {@link USER_DICT_KEY} and refresh the in-memory layer.
 * @param {string[]} words
 */
export function persistUserDictionary(words) {
  const list = [];
  const seen = new Set();
  for (const raw of words || []) {
    const word = String(raw || "").trim();
    if (!word) continue;
    const lower = word.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    list.push(word);
  }
  try {
    globalThis.localStorage?.setItem(USER_DICT_KEY, JSON.stringify(list));
  } catch {
    /* private mode / Node */
  }
  loadUserDictionary(list);
  return list;
}

/** Load from storage (merges legacy `pdfEditor.spellAdded` once). */
export function loadUserDictionaryFromStorage() {
  let words = [];
  try {
    words = userDictFromStorage(globalThis.localStorage?.getItem(USER_DICT_KEY));
  } catch {
    words = [];
  }
  if (!words.length) {
    try {
      words = userDictFromStorage(globalThis.localStorage?.getItem(LEGACY_ADDED_KEY));
      if (words.length) persistUserDictionary(words);
    } catch {
      words = [];
    }
  }
  loadUserDictionary(words);
  return words;
}

/** Add one preferred spelling (keeps existing entries). */
export function addUserDictionaryWord(word) {
  const next = String(word || "").trim();
  if (!next) return listUserDictionary();
  const lower = next.toLowerCase();
  const merged = listUserDictionary().filter((w) => w.toLowerCase() !== lower);
  merged.push(next);
  return persistUserDictionary(merged);
}

/** A system suggestion is autocorrected only when it is one of these everyday words. */
const COMMON_TARGETS = new Set([
  "the", "and", "that", "with", "which", "their", "there", "because", "until", "separate", "receive",
  "occurred", "occurring", "definitely", "before", "after", "about", "would", "could", "should",
  "from", "this", "have", "been", "were", "they", "them", "than", "then", "where", "when", "what",
  "your", "into", "over", "under", "between", "through", "during", "without", "within", "another",
]);

const NO_CAP = new Set(["e.g", "i.e", "vs", "etc", "fig", "cf", "ca", "dr", "mr", "mrs", "ms", "st", "jr", "sr"]);

export const GRAMMAR_PROMPT = `You proofread one paragraph of a student's notes.
Find clear grammar problems only: agreement, tense, a missing or extra word, a repeated word, or a phrase that is broken.
Do not comment on the spelling of a single word, on medical terms, on style, or on wording you merely prefer.
Do not rewrite the paragraph.
Reply with JSON only: {"fixes":[{"text":"exact words copied from the paragraph","fix":"the replacement","why":"a few words"}]}
text is 2 to 12 words, copied exactly, including punctuation and any * or # characters.
Use {"fixes":[]} when the paragraph is fine.`;

export const GRAMMAR_SCHEMA = {
  type: "object",
  properties: {
    fixes: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, fix: { type: "string" }, why: { type: "string" } },
        required: ["text", "fix"],
      },
    },
  },
  required: ["fixes"],
};

export function matchCase(original, replacement) {
  const repl = String(replacement || "");
  const word = String(original || "");
  if (!repl || !word) return repl;
  if (word === word.toUpperCase() && /[A-Z]/.test(word)) return repl.toUpperCase();
  if (word[0] !== word[0].toLowerCase()) return repl[0].toUpperCase() + repl.slice(1);
  return repl;
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let cur = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/**
 * The replacement for a just-finished word, or "".
 * @param {string} word
 * @param {{ knownWords?: (words: string[]) => (boolean[]|null), suggestions?: (word: string) => string[] }} [api]
 */
export function chooseAutocorrect(word, api) {
  const lower = String(word || "").toLowerCase();
  const autoFix = getAutoFixMap();
  if (autoFix[lower]) return matchCase(word, autoFix[lower]);
  if (word !== lower && word !== word[0].toUpperCase() + lower.slice(1)) return "";
  if (lower.length < 4 || lower.length > 18) return "";
  const known = api?.knownWords?.([word]);
  if (known?.[0] === true) return "";
  const suggestions = api?.suggestions?.(word) || [];
  const first = String(suggestions[0] || "");
  const target = first.toLowerCase();
  if (!COMMON_TARGETS.has(target) || target[0] !== lower[0]) return "";
  if (editDistance(lower, target) !== 1) return "";
  const second = String(suggestions[1] || "").toLowerCase();
  if (second && editDistance(lower, second) <= 1) return "";
  return matchCase(word, first);
}

/** Replacement for the word that ends at the end of `prefix` (the boundary character is not included). */
export function autocorrectWordBefore(prefix, api) {
  const m = /([A-Za-z][A-Za-z']*)$/.exec(String(prefix || ""));
  if (!m) return null;
  const insert = chooseAutocorrect(m[1], api);
  if (!insert || insert === m[1]) return null;
  return { from: prefix.length - m[1].length, to: prefix.length, insert };
}

function inlineProtected(line) {
  const ranges = [];
  const re = /`[^`\n]*`|\[\[[^\]]*\]\]|\$[^$\n]+\$|https?:\/\/\S+/g;
  for (const m of line.matchAll(re)) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}

function overlaps(ranges, from, to) {
  return ranges.some(([a, b]) => from < b && to > a);
}

/** Words the checker may look at, with absolute offsets. Code, links, math and URLs are left out. */
export function proofWords(text) {
  const src = String(text || "");
  const lines = src.split("\n");
  const words = [];
  let offset = 0;
  let fence = false;
  let front = src.startsWith("---\n") || src.startsWith("---\r");
  for (const line of lines) {
    const fenceLine = /^ {0,3}(`{3,}|~{3,})/.test(line);
    if (front) {
      if (offset > 0 && /^---\s*$/.test(line)) front = false;
    } else if (fenceLine) {
      fence = !fence;
    } else if (!fence) {
      const blocked = inlineProtected(line);
      for (const m of line.matchAll(WORD_RE)) {
        const from = offset + m.index;
        const to = from + m[0].length;
        if (!overlaps(blocked, m.index, m.index + m[0].length)) words.push({ word: m[0], from, to });
      }
    }
    offset += line.length + 1;
  }
  return words;
}

function pushIssue(issues, issue) {
  if (issues.some((e) => e.from < issue.to && e.to > issue.from)) return;
  issues.push(issue);
}

/**
 * Spelling, repeated-word and missing-capital ranges.
 * @param {string} text
 * @param {{ isMisspelled?: (word: string) => boolean, ignored?: Set<string>, added?: Set<string> }} [opts]
 * @returns {{ from: number, to: number, kind: "spell"|"grammar", suggestions: string[], why: string }[]}
 */
export function writingIssues(text, { isMisspelled, ignored, added } = {}) {
  const src = String(text || "");
  const issues = [];
  const words = proofWords(src);
  let prev = null;
  for (const w of words) {
    const lower = w.word.toLowerCase();
    if (prev && prev.word.toLowerCase() === lower && lower.length >= 2 && src.slice(prev.to, w.from).trim() === "") {
      pushIssue(issues, { from: prev.from, to: w.to, kind: "grammar", suggestions: [prev.word], why: "Repeated word" });
    }
    prev = w;
    if (ignored?.has(lower) || added?.has(lower)) continue;
    const auto = getAutoFixMap()[lower];
    if (auto) {
      const preferred = matchCase(w.word, auto);
      if (preferred === w.word) continue;
      pushIssue(issues, { from: w.from, to: w.to, kind: "spell", suggestions: [preferred], why: "Spelling" });
      continue;
    }
    if (w.word.length < 3) continue;
    if (w.word === w.word.toUpperCase() && w.word.length <= 6) continue;
    if (isMisspelled?.(w.word)) {
      pushIssue(issues, { from: w.from, to: w.to, kind: "spell", suggestions: [], why: "Spelling" });
    }
  }
  const wordAt = new Set(words.map((w) => w.from));
  for (const m of src.matchAll(/([.!?])(["'”’)\]]*)\s+([a-z][a-z'’-]+)/g)) {
    const from = m.index + m[0].length - m[3].length;
    const to = from + m[3].length;
    if (issues.some((e) => e.from < to && e.to > from)) continue;
    const before = src.slice(0, m.index);
    if (/\d$/.test(before)) continue;
    const prior = /([A-Za-z][A-Za-z.]*)\s*$/.exec(before)?.[1]?.replace(/\.$/, "").toLowerCase();
    if (prior && (prior.length === 1 || NO_CAP.has(prior))) continue;
    if (!wordAt.has(from)) continue;
    pushIssue(issues, {
      from,
      to,
      kind: "grammar",
      suggestions: [m[3][0].toUpperCase() + m[3].slice(1)],
      why: "Capitalize the new sentence",
    });
  }
  return issues;
}

/** The blank-line paragraph containing `pos`. Null inside a code fence. */
export function paragraphAt(text, pos) {
  const src = String(text || "");
  const at = Math.max(0, Math.min(src.length, pos));
  if (src.startsWith("---\n") || src.startsWith("---\r")) {
    const close = src.indexOf("\n---", 3);
    if (close > 0 && at <= close + 4) return null;
  }
  let fence = false;
  const lines = src.split("\n");
  let cursor = 0;
  let blockStart = 0;
  let blockEnd = src.length;
  let seen = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineEnd = cursor + line.length;
    const fenceLine = /^ {0,3}(`{3,}|~{3,})/.test(line);
    if (fenceLine) fence = !fence;
    if (!line.trim()) {
      if (seen && cursor > at) {
        blockEnd = cursor;
        break;
      }
      blockStart = lineEnd + 1;
    }
    if (at >= cursor && at <= lineEnd) {
      if (fence || fenceLine) return null;
      seen = true;
    }
    cursor = lineEnd + 1;
  }
  if (!seen) return null;
  const start = blockStart;
  const end = blockEnd;
  const body = src.slice(start, end).replace(/\s+$/, "");
  return { start, end: start + body.length, text: body };
}

/** `{fixes:[{text,fix,why}]}` from a model reply. */
export function parseGrammarFixes(raw) {
  const text = String(raw || "");
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  try {
    const obj = JSON.parse(text.slice(a, b + 1));
    const list = Array.isArray(obj?.fixes) ? obj.fixes : [];
    return list
      .filter((item) => item && typeof item.text === "string" && typeof item.fix === "string")
      .slice(0, 8)
      .map((item) => ({ text: item.text, fix: item.fix, why: typeof item.why === "string" ? item.why : "" }));
  } catch {
    return [];
  }
}

/** Grammar fixes whose `text` occurs exactly once in the paragraph, as offsets into that paragraph. */
export function placeGrammarFixes(paragraph, fixes) {
  const src = String(paragraph || "");
  const blocked = [];
  let fence = false;
  let offset = 0;
  for (const line of src.split("\n")) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) fence = !fence;
    else if (!fence) blocked.push(...inlineProtected(line).map(([a, b]) => [a + offset, b + offset]));
    offset += line.length + 1;
  }
  const out = [];
  for (const fix of fixes || []) {
    const text = String(fix.text || "");
    const replacement = String(fix.fix || "").trim();
    const words = text.trim().split(/\s+/);
    if (words.length < 2 || words.length > 12 || text.length > 140) continue;
    if (!replacement || replacement === text || replacement.length > 180) continue;
    const at = src.indexOf(text);
    if (at < 0 || src.indexOf(text, at + text.length) !== -1) continue;
    const to = at + text.length;
    if (overlaps(blocked, at, to) || out.some((e) => e.from < to && e.to > at)) continue;
    out.push({
      from: at,
      to,
      kind: "grammar",
      suggestions: [replacement],
      why: String(fix.why || "Grammar").replace(/\s+/g, " ").trim().slice(0, 80) || "Grammar",
    });
  }
  return out;
}

const BOUNDARY = /[\s.,;:!?)\]"']/;

/** For the plain-text editor: fix the word before the caret after a boundary character. */
export function autocorrectInput(textarea, api = systemProofApi()) {
  if (!textarea || textarea.readOnly) return false;
  const pos = textarea.selectionStart;
  if (pos == null || pos < 2 || textarea.selectionStart !== textarea.selectionEnd) return false;
  if (!BOUNDARY.test(textarea.value[pos - 1] || "")) return false;
  const fix = autocorrectWordBefore(textarea.value.slice(0, pos - 1), api);
  if (!fix) return false;
  const delta = fix.insert.length - (fix.to - fix.from);
  textarea.setRangeText(fix.insert, fix.from, fix.to, "end");
  textarea.setSelectionRange(pos + delta, pos + delta);
  return true;
}

/** Electron's spellchecker when this page has one, otherwise no opinion. */
export function systemProofApi() {
  const api = globalThis.electronAPI;
  return {
    knownWords: (words) => (typeof api?.knownWords === "function" ? api.knownWords(words) : null),
    suggestions: (word) => (typeof api?.wordSuggestions === "function" ? api.wordSuggestions(word) : []),
  };
}
