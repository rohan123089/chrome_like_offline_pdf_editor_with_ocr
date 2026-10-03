import {
  STOPWORDS,
  bm25Rank,
  locateQuotePage,
  normalizePages,
  normalizeWhitespace,
  splitLines,
  splitSentences,
  tokenize,
} from "../aiText.js";

function topKeywords(text, limit = 8) {
  const counts = new Map();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) || 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

function scoreSentence(sentence, docFreq) {
  const tokens = tokenize(sentence);
  if (!tokens.length) return 0;
  let score = 0;
  for (const token of tokens) score += docFreq.get(token) || 0;
  // Prefer mid-length informative sentences
  const len = sentence.length;
  const lengthBonus = len > 40 && len < 280 ? 1.15 : len >= 280 ? 0.85 : 0.95;
  return (score / tokens.length) * lengthBonus;
}

const TEXTRANK_MAX_NODES = 300;

/**
 * TextRank (Mihalcea & Tarau 2004): sentences are nodes, edges weigh shared words, and PageRank
 * finds the sentences the rest of the text keeps pointing back to. Returns one score per item.
 */
export function textRankScores(sentences, { damping = 0.85, iterations = 30 } = {}) {
  const n = sentences.length;
  if (n <= 2) return sentences.map(() => 1);
  const sets = sentences.map((s) => new Set(tokenize(s)));
  const weights = Array.from({ length: n }, () => new Float64Array(n));
  const outSum = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = sets[i];
      const b = sets[j];
      if (a.size < 2 || b.size < 2) continue;
      let shared = 0;
      for (const t of a) if (b.has(t)) shared++;
      if (!shared) continue;
      const w = shared / (Math.log(a.size) + Math.log(b.size));
      weights[i][j] = w;
      weights[j][i] = w;
      outSum[i] += w;
      outSum[j] += w;
    }
  }
  let scores = new Float64Array(n).fill(1);
  for (let iter = 0; iter < iterations; iter++) {
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < n; j++) {
        if (weights[j][i] && outSum[j]) sum += (weights[j][i] / outSum[j]) * scores[j];
      }
      next[i] = 1 - damping + damping * sum;
    }
    scores = next;
  }
  return Array.from(scores);
}

/** Key sentences (TextRank, pre-filtered by keyword frequency on long texts), in document order. */
export function rankSentences(text, maxSentences) {
  const cleaned = normalizeWhitespace(text);
  const sentences = splitSentences(text);
  if (!sentences.length) return [];
  const docFreq = new Map();
  for (const token of tokenize(cleaned)) docFreq.set(token, (docFreq.get(token) || 0) + 1);
  let candidates = sentences.map((sentence, index) => ({ sentence, index, freq: scoreSentence(sentence, docFreq) }));
  if (candidates.length > TEXTRANK_MAX_NODES) {
    candidates = candidates
      .sort((a, b) => b.freq - a.freq || a.index - b.index)
      .slice(0, TEXTRANK_MAX_NODES)
      .sort((a, b) => a.index - b.index);
  }
  const ranks = textRankScores(candidates.map((c) => c.sentence));
  return candidates
    .map((c, i) => {
      const len = c.sentence.length;
      const lengthBonus = len > 40 && len < 280 ? 1.15 : len >= 280 ? 0.85 : 0.95;
      return { ...c, score: ranks[i] * lengthBonus };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, Math.max(1, maxSentences))
    .sort((a, b) => a.index - b.index)
    .map((r) => r.sentence);
}

/** Extractive summary ranked by keyword frequency (offline, no LLM). */
export function summarizeText(text, maxSentences = 5) {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) {
    return {
      mode: "local-extractive",
      text: "No extractable text found. Run OCR on scanned pages, then try again.",
      empty: true,
    };
  }
  const sentences = splitSentences(text);
  if (!sentences.length) {
    return {
      mode: "local-extractive",
      text: cleaned.slice(0, 800),
      empty: false,
    };
  }
  const keywords = topKeywords(cleaned, 6)
    .map((k) => k.word)
    .join(", ");
  const body = rankSentences(text, maxSentences).join(" ");
  return {
    mode: "local-extractive",
    text: `Key terms: ${keywords || "(none)"}\n\nSummary:\n${body}`,
    empty: false,
    sentenceCount: sentences.length,
  };
}

export function explainSelection(text) {
  const snippet = normalizeWhitespace(text);
  if (!snippet) {
    return {
      mode: "local-analysis",
      text: "No text selected. Select text in the PDF (Highlight or Select tool with text layer), then Explain.",
      empty: true,
    };
  }
  const words = tokenize(snippet);
  const keywords = topKeywords(snippet, 8);
  const sentences = splitSentences(snippet);
  const approxReadingSec = Math.max(1, Math.round(words.length / 3.5));
  const lines = [
    `Length: ${snippet.length} characters · ~${words.length} content words · ${sentences.length || 1} sentence(s).`,
    `Approx. reading time: ~${approxReadingSec}s.`,
    keywords.length ? `Main terms: ${keywords.map((k) => `${k.word} (${k.count})`).join(", ")}.` : "Main terms: (sparse text).",
    "",
    "Plain reading of the selection:",
    snippet.length > 900 ? `${snippet.slice(0, 900)}…` : snippet,
  ];
  return { mode: "local-analysis", text: lines.join("\n"), empty: false };
}

/** Very small offline glossary for demo languages; otherwise asks for a real engine / browser Translator. */
const GLOSSARY = {
  es: {
    the: "el/la",
    and: "y",
    of: "de",
    to: "a",
    in: "en",
    for: "para",
    with: "con",
    is: "es",
    are: "son",
    this: "este/esta",
    that: "ese/esa",
    document: "documento",
    page: "página",
    contract: "contrato",
    payment: "pago",
    date: "fecha",
    name: "nombre",
    address: "dirección",
    please: "por favor",
    thank: "gracias",
    yes: "sí",
    no: "no",
  },
  fr: {
    the: "le/la",
    and: "et",
    of: "de",
    to: "à",
    in: "dans",
    for: "pour",
    with: "avec",
    is: "est",
    are: "sont",
    this: "ce/cette",
    document: "document",
    page: "page",
    contract: "contrat",
    payment: "paiement",
    date: "date",
    name: "nom",
    please: "s'il vous plaît",
    thank: "merci",
    yes: "oui",
    no: "non",
  },
  de: {
    the: "der/die/das",
    and: "und",
    of: "von",
    to: "zu",
    in: "in",
    for: "für",
    with: "mit",
    is: "ist",
    are: "sind",
    this: "dieser/diese",
    document: "Dokument",
    page: "Seite",
    contract: "Vertrag",
    payment: "Zahlung",
    date: "Datum",
    name: "Name",
    please: "bitte",
    thank: "danke",
    yes: "ja",
    no: "nein",
  },
};

function glossaryTranslate(text, targetLang) {
  const map = GLOSSARY[targetLang];
  if (!map) return null;
  return text.replace(/\b([A-Za-z']+)\b/g, (word) => {
    const key = word.toLowerCase();
    const hit = map[key];
    if (!hit) return word;
    if (word[0] === word[0].toUpperCase()) return hit.charAt(0).toUpperCase() + hit.slice(1);
    return hit;
  });
}

export async function translateSelection(text, targetLang = "es") {
  const snippet = normalizeWhitespace(text);
  const lang = String(targetLang || "es").toLowerCase().slice(0, 8);
  if (!snippet) {
    return {
      mode: "none",
      text: "No text selected. Select PDF text first, then Translate.",
      empty: true,
    };
  }

  // Chrome built-in Translator API when available (bounded — can hang in some hosts)
  if (typeof Translator !== "undefined") {
    try {
      const availability = await Promise.race([
        Translator.availability({ sourceLanguage: "en", targetLanguage: lang }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Translator.availability timeout")), 2500)),
      ]);
      if (availability === "available" || availability === "downloadable") {
        const translator = await Promise.race([
          Translator.create({ sourceLanguage: "en", targetLanguage: lang }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Translator.create timeout")), 2500)),
        ]);
        const translated = await Promise.race([
          translator.translate(snippet.slice(0, 4000)),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Translator.translate timeout")), 4000)),
        ]);
        return { mode: "browser-translator", text: translated, empty: false };
      }
    } catch {
      /* fall through to glossary / unavailable */
    }
  }

  const glossed = glossaryTranslate(snippet, lang);
  if (glossed) {
    return {
      mode: "local-glossary",
      text: `Local glossary translation (${lang}) — common words only; not a full translator.\n\n${glossed}`,
      empty: false,
    };
  }

  return {
    mode: "unavailable",
    text: `No offline translator for "${lang}". Choose Ollama or Online AI in AI settings for full translation.`,
    empty: false,
  };
}

export function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function shortenForPrompt(sentence, max = 220) {
  const s = normalizeWhitespace(sentence);
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

export function questionOrderLabel(order) {
  return order === 1 ? "1st order — recall / define" : order === 2 ? "2nd order — compare / explain" : "3rd order — apply / predict";
}

/** Plain-text rendering shared by every engine so the output box looks the same. */
export function formatQuestionsText(order, questions) {
  const body = questions
    .map((q, i) => {
      const lines = [`${i + 1}. ${q.type === "flashcard" ? "Flashcard: " : q.type === "truefalse" ? "True or false: " : ""}${q.prompt}`];
      if (q.type === "mcq" && Array.isArray(q.choices) && q.choices.length) {
        q.choices.forEach((c, ci) => lines.push(`   ${String.fromCharCode(65 + ci)}) ${c}`));
      }
      if (q.answer) lines.push(`   ${q.type === "flashcard" ? "Back" : "Answer"}: ${shortenForPrompt(q.answer, 220)}`);
      if (q.sourcePage) lines.push(`   (page ${q.sourcePage})`);
      return lines.join("\n");
    })
    .join("\n\n");
  return `Generated questions (${questionOrderLabel(order)}):\n\n${body}`;
}

function formatQuestionsOutput(order, questions) {
  if (!questions.length) {
    return {
      mode: "local-questions",
      text: "Not enough extractable text to build questions. Open a text PDF or run OCR, then try again.",
      empty: true,
      order,
      questions: [],
    };
  }
  return {
    mode: "local-questions",
    text: formatQuestionsText(order, questions),
    empty: false,
    order,
    questions,
  };
}

function makeQuestion(order, prompt, focus, support, pages) {
  const sourceText = support ? normalizeWhitespace(support) : "";
  return {
    order,
    type: "short",
    prompt,
    answer: sourceText,
    focus: focus || undefined,
    answerHint: sourceText || undefined,
    sourcePage: sourceText ? locateQuotePage(sourceText, pages) : null,
    sourceText,
  };
}

// ---------- question types ----------

export const QUESTION_MIXES = ["mixed", "mcq", "flashcard", "short", "truefalse"];
const TYPE_KEYS = ["mcq", "flashcard", "short", "truefalse"];
export const MAX_QUESTIONS = 30;

/** How many of each type to write: Mixed is ~40% multiple choice, ~40% flashcards, the rest short or true/false. */
export function typePlan(count, mix = "short") {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (mix === "mixed") {
    const mcq = Math.round(n * 0.4);
    const flashcard = Math.round(n * 0.4);
    const rest = Math.max(0, n - mcq - flashcard);
    const truefalse = Math.floor(rest / 2);
    return { mcq, flashcard, short: rest - truefalse, truefalse };
  }
  const plan = { mcq: 0, flashcard: 0, short: 0, truefalse: 0 };
  plan[TYPE_KEYS.includes(mix) ? mix : "short"] = n;
  return plan;
}

/** The exact type split for the next batch of `size`, taken from whichever types have the most left. */
export function batchPlan(remaining, size) {
  const left = { ...remaining };
  const out = { mcq: 0, flashcard: 0, short: 0, truefalse: 0 };
  for (let i = 0; i < size; i += 1) {
    const t = TYPE_KEYS.reduce((best, k) => ((left[k] || 0) > (left[best] || 0) ? k : best), TYPE_KEYS[0]);
    if (!(left[t] > 0)) break;
    left[t] -= 1;
    out[t] += 1;
  }
  return out;
}

/** Count one question of `type` against the plan; an over-delivered type is taken from the largest other. */
export function consumePlan(remaining, type) {
  if (remaining[type] > 0) {
    remaining[type] -= 1;
    return;
  }
  const k = TYPE_KEYS.reduce((best, t) => ((remaining[t] || 0) > (remaining[best] || 0) ? t : best), TYPE_KEYS[0]);
  if (remaining[k] > 0) remaining[k] -= 1;
}

const NOT_A_TERM = /^(?:this|that|these|those|it|its|they|there|here|he|she|we|you|i|which|what|when|where|how|why|each|all|some|most|many|one|another|such|both|either|neither|no|not|also|so|then|thus|however|because|if|but|and|or)\b/i;
const NOT_A_LABEL = /^(?:notes?|examples?|e\.g|i\.e|figure|fig|table|page|slide|source|see|ref|references?|summary|outline|agenda|objectives?|learning objectives?|goals?|questions?|answers?|q|a|step \d+|date|time|name)\b/i;
const DEF_VERB = /^(.{2,60}?)\s+(?:is|are|refers to|refer to|means|mean|is defined as|are defined as|describes|denotes)\s+(.{8,})$/i;

function cleanTerm(raw) {
  const t = normalizeWhitespace(String(raw || "").replace(/\s*\([^)]*\)?\s*/g, " "))
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/[\s:–—-]+$/, "")
    .replace(/^[“"'(]+|[”"')]+$/g, "");
  if (t.length < 2 || t.length > 60) return "";
  const words = t.split(/\s+/);
  if (words.length > 6 || NOT_A_TERM.test(t) || NOT_A_LABEL.test(t)) return "";
  if (!/[a-z]/i.test(t) || /[.!?]$/.test(t)) return "";
  if (STOPWORDS.has(words[words.length - 1].toLowerCase())) return "";
  return t;
}

function cleanDef(raw) {
  const d = normalizeWhitespace(raw).replace(/[.;,]+$/, "");
  return d.length >= 6 && d.length <= 240 && d.split(/\s+/).length >= 2 ? d : "";
}

/** "Angiotensin-converting enzyme (ACE)" → { term: "ACE", def: "Angiotensin-converting enzyme" }. */
function abbreviations(sentence) {
  const out = [];
  for (const m of sentence.matchAll(/\(([A-Z][A-Za-z0-9-]{1,9})\)/g)) {
    const abbr = m[1];
    const letters = abbr.replace(/[^A-Za-z]/g, "");
    if (letters.length < 2 || letters !== letters.toUpperCase() && letters.replace(/[a-z]/g, "").length < 2) continue;
    const before = sentence.slice(0, m.index).trim().split(/\s+/).slice(-(letters.length + 2));
    while (before.length && before[0][0]?.toLowerCase() !== letters[0].toLowerCase()) before.shift();
    if (!before.length || before.length > letters.length + 2) continue;
    const def = before.join(" ").replace(/[,;:]+$/, "");
    if (def.length > 3 && def.toLowerCase() !== abbr.toLowerCase()) out.push({ term: abbr, def });
  }
  return out;
}

/**
 * Term/definition pairs from slide-style text ("X: Y", "X – Y", "X is Y", "Long form (ABBR)"),
 * and headings with their bullet lists, each tagged with its page and the sentence it came from.
 */
export function extractStudyFacts(pages) {
  const defs = [];
  const groups = [];
  const seen = new Set();
  const addDef = (term, def, page, source, abbr = false) => {
    const t = cleanTerm(term);
    const d = cleanDef(def);
    if (!t || !d || tokenize(d).length < 2) return;
    const key = t.toLowerCase();
    if (seen.has(key) || d.toLowerCase().startsWith(key)) return;
    seen.add(key);
    defs.push({ term: t, def: d, page, source: normalizeWhitespace(source), abbr });
  };
  for (const p of pages) {
    const lines = splitLines(p.text);
    lines.forEach((line, i) => {
      for (const sentence of line.text.split(/(?<=[.!?])\s+/)) {
        let m;
        if ((m = /^([^:]{2,60}):\s+(.{6,})$/.exec(sentence))) addDef(m[1], m[2], p.page, sentence);
        else if ((m = /^(.{2,60}?)\s+[–—-]\s+(.{6,})$/.exec(sentence))) addDef(m[1], m[2], p.page, sentence);
        else if ((m = DEF_VERB.exec(sentence))) addDef(m[1], m[2], p.page, sentence);
        for (const a of abbreviations(sentence)) addDef(a.term, a.def, p.page, sentence, true);
      }
      if (line.bullet || line.text.length > 70 || /[.!?]$/.test(line.text) || NOT_A_LABEL.test(line.text)) return;
      const items = [];
      for (let j = i + 1; j < lines.length && lines[j].bullet && items.length < 6; j += 1) items.push(lines[j].text);
      if (items.length >= 2) groups.push({ heading: line.text.replace(/:$/, ""), items, page: p.page, source: items[0] });
    });
  }
  return { defs, groups };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The correct answer lands in a different spot from question to question, but the same spot every run. */
function placeAnswer(answer, wrong) {
  const choices = wrong.slice(0, 3);
  choices.splice(hashString(answer) % (choices.length + 1), 0, answer);
  return choices;
}

function lowerFirst(s) {
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}

function distractorsFor(fact, defs, keywords) {
  const pool = defs
    .filter((d) => d !== fact && !d.abbr && d.term.toLowerCase() !== fact.term.toLowerCase() && !fact.def.toLowerCase().includes(d.term.toLowerCase()))
    .sort((a, b) => Math.abs(a.page - fact.page) - Math.abs(b.page - fact.page))
    .map((d) => d.term);
  for (const k of keywords) {
    if (pool.length >= 3) break;
    if (k.toLowerCase() !== fact.term.toLowerCase() && !fact.def.toLowerCase().includes(k.toLowerCase()) && !pool.includes(k)) pool.push(k);
  }
  return [...new Set(pool)].slice(0, 3);
}

function quickMcq(fact, defs, keywords, order, pages) {
  const wrong = distractorsFor(fact, defs, keywords);
  if (wrong.length < 3) return null;
  return {
    order,
    type: "mcq",
    prompt: `Which term matches: “${fact.def}”?`,
    answer: fact.term,
    choices: placeAnswer(fact.term, wrong),
    sourcePage: locateQuotePage(fact.source, pages, fact.page) || fact.page,
    sourceText: fact.source,
  };
}

function quickCard(front, back, page, source, order, pages) {
  return {
    order,
    type: "flashcard",
    prompt: front,
    answer: back,
    sourcePage: locateQuotePage(source, pages, page) || page,
    sourceText: source,
  };
}

function quickTrueFalse(fact, other, index, order, pages) {
  const truthful = index % 2 === 0 || !other;
  return {
    order,
    type: "truefalse",
    prompt: `${fact.term}: ${lowerFirst(truthful ? fact.def : other.def)}.`,
    answer: truthful ? "True" : "False",
    sourcePage: locateQuotePage(fact.source, pages, fact.page) || fact.page,
    sourceText: fact.source,
  };
}

/** Quick (offline) questions following a type plan, filling any shortfall with the types that have material. */
function mixedQuestions(pages, sentences, { order, count, mix }) {
  const plan = typePlan(count, mix);
  const { defs, groups } = extractStudyFacts(pages);
  const keywords = topKeywords(pages.map((p) => p.text).join(" "), 24).map((k) => k.word);
  const terms = defs.filter((d) => !d.abbr);
  const mcqs = [];
  for (const d of terms) {
    const q = quickMcq(d, defs, keywords, order, pages);
    if (q) mcqs.push(q);
  }
  const cards = [
    ...defs.map((d) => quickCard(d.abbr ? `What does ${d.term} stand for?` : d.term, d.def, d.page, d.source, order, pages)),
    ...groups.map((g) => quickCard(g.heading, g.items.join("; "), g.page, g.source, order, pages)),
  ];
  const tfs = terms.map((d, i) => quickTrueFalse(d, terms.length > 1 ? terms[(i + 1) % terms.length] : null, i, order, pages));
  const shorts = shortQuestions(sentences, order, count, pages);
  const pools = { mcq: mcqs, flashcard: cards, truefalse: tfs, short: shorts };
  const fallback = { mcq: ["flashcard", "short"], flashcard: ["mcq", "short"], truefalse: ["mcq", "short"], short: ["flashcard", "mcq"] };
  const usedPrompts = new Set();
  const usedFacts = new Set();
  const take = (type) => {
    const pool = pools[type];
    while (pool.length) {
      const q = pool.shift();
      // One fact shouldn't appear as both the card and the multiple-choice question.
      const fact = q.type === "short" ? "" : (q.type === "mcq" ? q.answer : q.type === "flashcard" ? q.prompt : q.prompt.split(":")[0]).toLowerCase();
      if (usedPrompts.has(q.prompt) || (fact && usedFacts.has(fact) && pools.mcq.length + pools.flashcard.length > 0)) continue;
      usedPrompts.add(q.prompt);
      if (fact) usedFacts.add(fact);
      return q;
    }
    return null;
  };
  const out = [];
  for (const type of TYPE_KEYS) {
    for (let i = 0; i < plan[type]; i += 1) {
      const q = take(type) || fallback[type].map(take).find(Boolean) || null;
      if (q) out.push(q);
    }
  }
  const rank = { mcq: 0, flashcard: 1, truefalse: 2, short: 3 };
  return out.sort((a, b) => rank[a.type] - rank[b.type] || (a.sourcePage || 0) - (b.sourcePage || 0)).slice(0, count);
}

/**
 * Offline ordered study questions from document text.
 * @param {string} text
 * @param {{ order?: 1|2|3, count?: number, types?: string, pages?: Array<{page:number,text:string}> }} [options]
 *   - order 1: recall / definition from keywords + stems
 *   - order 2: compare / explain / mechanism from adjacent sentences
 *   - order 3: apply / predict / what-if from multi-sentence bundles
 *   - types: "short" (default), "mixed", "mcq", "flashcard", "truefalse"
 */
export function generateQuestions(text, options = {}) {
  const order = clampInt(options.order, 1, 3, 1);
  const count = clampInt(options.count, 1, MAX_QUESTIONS, 5);
  const mix = QUESTION_MIXES.includes(options.types) ? options.types : "short";
  const pages = normalizePages(options.pages, text);
  const corpus = pages.length ? pages.map((p) => p.text).join("\n\n") : String(text || "");
  if (!normalizeWhitespace(corpus)) {
    return {
      mode: "local-questions",
      text: "No extractable text found. Run OCR on scanned pages, then try again.",
      empty: true,
      order,
      questions: [],
    };
  }
  const sentences = splitSentences(corpus);
  const questions = mix === "short" ? shortQuestions(sentences, order, count, pages) : mixedQuestions(pages, sentences, { order, count, mix });
  return formatQuestionsOutput(order, questions.slice(0, count));
}

function shortQuestions(sentences, order, count, pages) {
  const cleaned = sentences.join(" ");
  const questions = [];

  if (order === 1) {
    const stems = [
      (kw) => `What is “${kw}”?`,
      (kw) => `Define “${kw}” in the context of this document.`,
      (kw) => `Recall: what does “${kw}” refer to here?`,
      (kw) => `In one sentence, explain what “${kw}” means.`,
    ];
    const keywords = topKeywords(cleaned, Math.max(count * 2, 8));
    for (const { word } of keywords) {
      if (questions.length >= count) break;
      const matching = sentences.filter((s) => tokenize(s).includes(word));
      const supporting = matching.find((s) => s.length > 40) || matching[0];
      questions.push(makeQuestion(1, stems[questions.length % stems.length](word), word, supporting, pages));
    }
    // Fallback: stem from sentences when keyword harvest is thin
    for (const sentence of sentences) {
      if (questions.length >= count) break;
      const kw = topKeywords(sentence, 1)[0]?.word;
      if (!kw || questions.some((q) => q.focus === kw)) continue;
      questions.push(makeQuestion(1, `According to the text, what is the key idea about “${kw}”?`, kw, sentence, pages));
    }
  } else if (order === 2) {
    const stems = [
      (a, b) => `Explain how these ideas connect:\n   A) ${a}\n   B) ${b}`,
      (a, b) => `Compare or contrast:\n   • ${a}\n   • ${b}`,
      (a, b) => `What mechanism or relationship links statement A to B?\n   A) ${a}\n   B) ${b}`,
    ];
    for (let i = 0; i < sentences.length - 1 && questions.length < count; i += 1) {
      const a = shortenForPrompt(sentences[i], 160);
      const b = shortenForPrompt(sentences[i + 1], 160);
      const aTokens = new Set(tokenize(sentences[i]));
      const bTokens = tokenize(sentences[i + 1]);
      const overlap = bTokens.filter((t) => aTokens.has(t)).length;
      // Prefer adjacent pairs that share terms or are both substantial
      if (overlap === 0 && (a.length < 40 || b.length < 40) && sentences.length > 4) {
        if (i % 2 === 1) continue;
      }
      const q = makeQuestion(
        2,
        stems[questions.length % stems.length](a, b),
        [...aTokens].slice(0, 3).join(", "),
        sentences[i],
        pages,
      );
      q.answer = `${sentences[i]} ${sentences[i + 1]}`;
      q.answerHint = q.answer;
      questions.push(q);
    }
  } else {
    const stems = [
      (bundle) => `Apply this passage to a new situation. What would change?\n   ${bundle}`,
      (bundle) => `What-if: if one assumption in this passage were false, what would you predict?\n   ${bundle}`,
      (bundle) => `Predict an outcome or next step based on this evidence:\n   ${bundle}`,
      (bundle) => `How would you use this information to solve a practical problem?\n   ${bundle}`,
    ];
    const maxStart = Math.max(0, sentences.length - 2);
    const step = maxStart + 1 > count ? Math.max(1, Math.floor((maxStart + 1) / count)) : 1;
    for (let i = 0; i <= maxStart && questions.length < count; i += step) {
      const chunk = sentences.slice(i, Math.min(i + 3, sentences.length));
      if (chunk.length < 2) break;
      const bundle = chunk.map((s) => shortenForPrompt(s, 120)).join(" ");
      const q = makeQuestion(
        3,
        stems[questions.length % stems.length](bundle),
        topKeywords(chunk.join(" "), 2)
          .map((k) => k.word)
          .join(", "),
        chunk[0],
        pages,
      );
      q.answer = chunk.join(" ");
      q.answerHint = q.answer;
      questions.push(q);
    }
  }

  return questions.slice(0, count);
}

/** BM25 retrieval Q&A over document text (offline). */
export function answerQuestionLocal(question, corpusText, options = {}) {
  const q = normalizeWhitespace(question);
  const corpus = normalizeWhitespace(corpusText);
  if (!q) {
    return { mode: "local-qa", text: "Type a question first.", empty: true };
  }
  if (!corpus) {
    return {
      mode: "local-qa",
      text: "No document text available. Open a PDF with a text layer or run OCR.",
      empty: true,
    };
  }
  if (!tokenize(q).length) {
    return { mode: "local-qa", text: "Could not parse the question into searchable terms.", empty: true };
  }
  const sentences = splitSentences(corpusText);
  const pages = normalizePages(options.pages, corpusText);
  const ranked = bm25Rank(q, sentences).slice(0, options.limit || 4);

  if (!ranked.length) {
    return {
      mode: "local-qa",
      text: `No strong matches for “${q}”. Try different keywords, or choose Ollama or Online AI in AI settings for deeper answers.`,
      empty: false,
    };
  }
  const answer = ranked
    .sort((a, b) => a.index - b.index)
    .map((r, i) => {
      const page = pages.length > 1 ? locateQuotePage(sentences[r.index], pages) : null;
      return `${i + 1}. ${sentences[r.index]}${page ? ` (page ${page})` : ""}`;
    })
    .join("\n\n");
  return {
    mode: "local-qa",
    text: `Question: ${q}\n\nRelevant passages:\n\n${answer}`,
    empty: false,
  };
}

/** Run one action with the Basic engine. */
export async function runBasicAction({ action, text, pages, question, targetLang, order, count, types }) {
  if (action === "summarize") return summarizeText(text, 5);
  if (action === "explain") return explainSelection(text);
  if (action === "translate") return translateSelection(text, targetLang);
  if (action === "ask") return answerQuestionLocal(question, text, { pages });
  if (action === "questions") {
    return generateQuestions(text, { order: clampInt(order, 1, 3, 1), count: clampInt(count, 1, MAX_QUESTIONS, 5), types, pages });
  }
  throw new Error(`Unknown AI action: ${action}`);
}
