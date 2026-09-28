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

export function splitSentences(text) {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return [];
  return cleaned
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20 || /[.!?]$/.test(s));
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
        .map((p, i) => ({ page: Number(p?.page) || i + 1, text: normalizeWhitespace(p?.text) }))
        .filter((p) => p.text)
    : [];
  if (list.length) return list;
  const text = normalizeWhitespace(fallbackText);
  return text ? [{ page: 1, text }] : [];
}

export function pagesToText(pages) {
  return pages.map((p) => p.text).join(" ");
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
