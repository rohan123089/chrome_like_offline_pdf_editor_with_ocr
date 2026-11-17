/**
 * Spelling, autocorrect and grammar suggestions for notes. Nothing here rewrites text on its own:
 * autocorrect returns a replacement for the word just typed, and the other checks return ranges
 * the editor can underline. A grammar fix is applied only when its `text` occurs exactly once.
 * Spelling corrections are ranked in spellRank.js, using your own vocabulary as well.
 */

import { confidentCorrection, knownInVocabulary, rankCorrections, typoCost } from "./spellRank.js";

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
Do not rewrite the paragraph. Notes are often terse on purpose: fragments, arrows and lists are fine.
Reply with JSON only: {"fixes":[{"text":"exact words copied from the paragraph","fix":"the replacement","why":"a few words","sure":"high"}]}
text is 2 to 12 words, copied exactly, including punctuation and any * or # characters.
fix changes as few words as possible. sure is "high" only when a teacher would mark it wrong.
Use {"fixes":[]} when the paragraph is fine or you are unsure.`;

export const GRAMMAR_SCHEMA = {
  type: "object",
  properties: {
    fixes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          fix: { type: "string" },
          why: { type: "string" },
          sure: { type: "string", enum: ["high", "medium", "low"] },
        },
        required: ["text", "fix", "sure"],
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
  if (lower.length < 4 || lower.length > 30) return "";
  if (isUserWord(lower)) return "";
  const known = api?.knownWords?.([word]);
  if (known?.[0] === true) return "";
  const vocab = api?.vocabulary === undefined ? undefined : api.vocabulary;
  if (knownInVocabulary(word, vocab)) return "";
  const system = (api?.suggestions?.(word) || []).map(String);
  // Without the system spellchecker, only your own vocabulary and common words can vouch for a fix.
  const pick = confidentCorrection(word, { system, extra: [...COMMON_TARGETS], vocab });
  if (!pick) return "";
  // Without any dictionary opinion (browser), stick to common words and your vocabulary.
  if (known == null && !COMMON_TARGETS.has(pick) && !knownInVocabulary(pick, vocab)) return "";
  return matchCase(word, pick);
}

/** In the personal dictionary ("Add word"). */
function isUserWord(lower) {
  return listUserDictionary().some((w) => w.toLowerCase() === lower);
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
      .map((item) => ({
        text: item.text,
        fix: item.fix,
        why: typeof item.why === "string" ? item.why : "",
        sure: typeof item.sure === "string" ? item.sure.toLowerCase() : "",
      }));
  } catch {
    return [];
  }
}

/** Swaps that look like spelling but are grammar (the model is right to suggest these). */
const GRAMMAR_PAIRS = new Set(
  "their there they're its it's your you're then than affect effect to too were where we're whose who's lose loose a an is are was were has have does do"
    .split(" "),
);

/**
 * Keep a model grammar suggestion only when it is a real, small correction:
 * - the model said it was sure ("high"; a missing answer counts as unsure);
 * - it changes at most 3 words and no more than half of the phrase (not a rewrite);
 * - it isn't a one-word spelling change (the spellchecker handles those, with your vocabulary);
 * - it doesn't drop or change a word from your own lecture PDFs and notes (medical terms).
 */
export function trustworthyGrammarFix(text, replacement, sure = "high", vocab) {
  if (sure !== "high") return false;
  const before = String(text).trim().split(/\s+/);
  const after = String(replacement).trim().split(/\s+/);
  const changed = changedWords(text, replacement);
  if (!changed || changed > 3 || changed > Math.ceil(before.length / 2)) return false;
  const norm = (w) => w.toLowerCase().replace(/[^a-z'-]/g, "");
  const kept = new Set(after.map(norm));
  const removed = before.map(norm).filter((w) => w && !kept.has(w));
  const added = after.map(norm).filter((w) => w && !before.map(norm).includes(w));
  if (removed.length === 1 && added.length === 1) {
    const [a, b] = [removed[0], added[0]];
    if (!GRAMMAR_PAIRS.has(a) && !GRAMMAR_PAIRS.has(b) && a.length >= 4 && typoCost(a, b, 2) <= 1.5) return false;
  }
  if (removed.some((w) => w.length >= 4 && knownInVocabulary(w, vocab))) return false;
  return true;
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
    if (!trustworthyGrammarFix(text, replacement, fix.sure)) continue;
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

/* ---------- auto-fix ---------- */

export const AUTO_FIX_PREF_KEY = "chromeLikePdf.proof.autoFix";

/** Auto-fix is on unless turned off. */
export function autoFixEnabled() {
  try {
    return globalThis.localStorage?.getItem(AUTO_FIX_PREF_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setAutoFixEnabled(on) {
  try {
    globalThis.localStorage?.setItem(AUTO_FIX_PREF_KEY, on ? "on" : "off");
  } catch {
    /* storage blocked: stays on for this session */
  }
}

/** Doubled words that are often right ("had had", "that that"): left underlined, never auto-fixed. */
const OK_DOUBLES = new Set(["had", "that", "is", "do", "very", "really", "so", "no", "bye", "ha", "knock"]);

/** How many words differ between two short phrases (a cheap word-level diff from both ends). */
function changedWords(a, b) {
  const x = String(a).trim().split(/\s+/);
  const y = String(b).trim().split(/\s+/);
  let head = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head += 1;
  let tail = 0;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail += 1;
  return Math.max(x.length - head - tail, y.length - head - tail);
}

/**
 * The underlines that are safe to fix without asking, as edits on `doc`. Confident fixes only:
 * - spelling with a known replacement (the typo list, or common-word autocorrect);
 * - a repeated word (except ones that are often meant, like "had had");
 * - a capital for a new sentence;
 * - a model grammar fix that changes at most two words.
 * A word that is merely unknown to the dictionary (medical terms) is never replaced.
 * Skipped: anything touching the caret, outside `touched` ranges (text edited this session),
 * or whose `original→replacement` the user already reverted (a Set of keys, or a
 * `(key, from, to) => boolean` for reverts that only cover one spot).
 * @param {{ from: number, to: number, kind: string, suggestions: string[], why?: string }[]} issues
 * @param {{ doc: string, caret?: number, touched?: [number, number][], reverted?: Set<string> | ((key: string, from: number, to: number) => boolean), api?: object }} ctx
 * @returns {{ from: number, to: number, insert: string, original: string, why: string, kind: string }[]}
 */
export function autoFixCandidates(issues, { doc, caret = -1, touched = null, reverted = null, api } = {}) {
  const src = String(doc || "");
  const out = [];
  for (const issue of issues || []) {
    const { from, to } = issue;
    if (!(from < to) || to > src.length) continue;
    if (caret >= from && caret <= to) continue;
    if (touched && !touched.some(([a, b]) => from < b && to > a)) continue;
    const original = src.slice(from, to);
    let insert = "";
    if (issue.kind === "spell") {
      insert = String(issue.suggestions?.[0] || "") || chooseAutocorrect(original, api);
    } else if (issue.why === "Repeated word") {
      if (OK_DOUBLES.has(String(issue.suggestions?.[0] || "").toLowerCase())) continue;
      insert = String(issue.suggestions?.[0] || "");
    } else if (issue.why === "Capitalize the new sentence") {
      insert = String(issue.suggestions?.[0] || "");
    } else if (issue.kind === "grammar" && issue.suggestions?.length === 1) {
      const fix = String(issue.suggestions[0] || "");
      if (changedWords(original, fix) <= 2) insert = fix;
    }
    if (!insert || insert === original) continue;
    const key = `${original}→${insert}`;
    if (typeof reverted === "function" ? reverted(key, from, to) : reverted?.has(key)) continue;
    if (out.some((e) => e.from < to && e.to > from)) continue;
    out.push({ from, to, insert, original, why: issue.why || (issue.kind === "spell" ? "Spelling" : "Grammar"), kind: issue.kind });
  }
  return out.sort((a, b) => a.from - b.from);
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
/**
 * Right-click suggestions for a misspelled word: the typo-aware ranking (your vocabulary and the
 * system's ideas together) first, then any other system suggestions. Case follows what was typed.
 */
export function spellingSuggestions(word, api, limit = 6) {
  const system = (api?.suggestions?.(word) || []).map(String);
  const vocab = api?.vocabulary === undefined ? undefined : api.vocabulary;
  const out = [];
  const add = (s) => {
    const v = matchCase(word, s);
    if (v && v !== word && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
  };
  for (const r of rankCorrections(word, { system, vocab })) add(r.word);
  for (const s of system) add(s);
  return out.slice(0, limit);
}

/** Your vocabulary (lecture PDFs and notes) vouches for this word. */
export function knownByVocabulary(word, api) {
  return knownInVocabulary(word, api?.vocabulary === undefined ? undefined : api.vocabulary);
}

export function systemProofApi() {
  const api = globalThis.electronAPI;
  return {
    knownWords: (words) => (typeof api?.knownWords === "function" ? api.knownWords(words) : null),
    suggestions: (word) => (typeof api?.wordSuggestions === "function" ? api.wordSuggestions(word) : []),
  };
}
