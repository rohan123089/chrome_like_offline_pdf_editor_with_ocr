export const STOPWORDS = new Set(
  `a an the and or but if in on at to for of as is are was were be been being this that these those it its with from by into about over after before between under again further then once here there when where why how all any both each few more most other some such no nor not only own same so than too very can will just should now you your we our they their he she him her what which who whom`.split(
    /\s+/,
  ),
);

export function normalizeWhitespace(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Collapse runs of spaces but keep line breaks (one per line), which mark slide bullets and headings. */
export function normalizeLines(text) {
  return String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[\s]*/g, "\n")
    .trim();
}

const BULLET_RE = /^(?:[•▪◦‣●○■□➢➤►▸·*–—-]|\(?\d{1,3}[.)]|\(?[a-z][.)])\s+/i;
const INLINE_BULLET_RE = /\s+(?=[•▪◦‣●○■□➢➤►▸]\s)/;

/**
 * Lines of `text` with bullet markers stripped. Wrapped prose lines (no closing punctuation,
 * next line starts lowercase) are joined back so a paragraph doesn't turn into fragments.
 * @returns {Array<{ text: string, bullet: boolean }>}
 */
export function splitLines(text) {
  const raw = String(text || "").replace(/\r\n?/g, "\n");
  const out = [];
  for (const piece of raw.split("\n").flatMap((l) => l.split(INLINE_BULLET_RE))) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const bullet = BULLET_RE.test(trimmed);
    const body = normalizeWhitespace(bullet ? trimmed.replace(BULLET_RE, "") : trimmed);
    if (!body) continue;
    const prev = out[out.length - 1];
    const continues = prev && !bullet && /^[a-z(]/.test(body) && !/[.!?:;]$/.test(prev.text);
    if (continues) prev.text = `${prev.text} ${body}`;
    else out.push({ text: body, bullet });
  }
  return out;
}

/**
 * Sentences, splitting on line breaks and bullets *before* sentence punctuation, so a slide of
 * bullet points yields one item per bullet instead of one giant run-on "sentence".
 */
export function splitSentences(text) {
  if (!String(text || "").trim()) return [];
  const out = [];
  for (const line of splitLines(text)) {
    for (const s of line.text.split(/(?<=[.!?])\s+/)) {
      const t = s.trim();
      if (t.length > 20 || (/[.!?]$/.test(t) && t.length > 3)) out.push(t);
    }
  }
  return out;
}

export function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

/** Rough token estimate for prompt budgeting (~4 characters per token for English). */
export function estimateTokens(text) {
  return Math.ceil(String(text || "").length / 4);
}

/**
 * Okapi BM25 ranking.
 * @param {string} query
 * @param {string[]} docs
 * @returns {Array<{ index: number, score: number }>} descending by score, zero scores dropped
 */
export function bm25Rank(query, docs, { k1 = 1.5, b = 0.75 } = {}) {
  const qTokens = [...new Set(tokenize(query))];
  if (!qTokens.length || !docs.length) return [];
  const docTokens = docs.map((d) => tokenize(d));
  const avgLen = docTokens.reduce((n, t) => n + t.length, 0) / docTokens.length || 1;
  const df = new Map();
  for (const tokens of docTokens) {
    for (const t of new Set(tokens)) df.set(t, (df.get(t) || 0) + 1);
  }
  const n = docs.length;
  const scored = docTokens.map((tokens, index) => {
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    let score = 0;
    for (const q of qTokens) {
      const f = tf.get(q) || 0;
      if (!f) continue;
      const idf = Math.log(1 + (n - (df.get(q) || 0) + 0.5) / ((df.get(q) || 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * tokens.length) / avgLen)));
    }
    return { index, score };
  });
  return scored.filter((s) => s.score > 0).sort((a, c) => c.score - a.score || a.index - c.index);
}

/** Normalize loose page input into `[{ page, text }]` with whitespace collapsed. */
export function normalizePages(pages, fallbackText = "") {
  const list = Array.isArray(pages)
    ? pages
        .map((p, i) => ({ page: Number(p?.page) || i + 1, text: normalizeLines(p?.text) }))
        .filter((p) => p.text)
    : [];
  if (list.length) return list;
  const text = normalizeLines(fallbackText);
  return text ? [{ page: 1, text }] : [];
}

export function pagesToText(pages) {
  return pages.map((p) => p.text).join("\n\n");
}

function looseNormalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** True when `quote` appears in `haystack`, ignoring case, punctuation, and spacing. */
export function quoteAppearsIn(quote, haystack) {
  const q = looseNormalize(quote);
  if (q.length < 8) return false;
  return looseNormalize(haystack).includes(q);
}

/** Page number whose text contains `quote`, preferring `preferredPage`; null when not found. */
export function locateQuotePage(quote, pages, preferredPage = null) {
  if (!quote) return null;
  const preferred = pages.find((p) => p.page === preferredPage);
  if (preferred && quoteAppearsIn(quote, preferred.text)) return preferred.page;
  const hit = pages.find((p) => quoteAppearsIn(quote, p.text));
  return hit ? hit.page : null;
}
