/**
 * Cross-references for recorder notes (no DOM): finds the terms in the notes that Rohan's own
 * material knows about and links each to the best place for it, judged from context.
 *
 * Providers answer `search(term, ctx) -> [{ kind, target, page, title, snippet, match, path, score }]`:
 *   openPdf     pages of the PDF the lecture followed (its text plus shared OCR)
 *   homeIndex   other PDFs and .md notes in pinned Home folders (Home's text index)
 *   vaultTitles exact note titles and aliases from the vault dictionary
 *   database    placeholder for the upcoming database
 *
 * Ranking, highest first: a vault note's exact title or alias; the open PDF's page that was on
 * screen; its other pages; files in the anchor's folder or course; everything else. Match quality
 * (title over heading over body) and the provider's own score break ties inside a tier. When the
 * top two are close, an optional `choose` (one small model call) picks one or neither. Links only
 * ever point at a candidate a provider returned.
 */
import { courseFromPath } from "./recorderAnchor.js";
import { slideTitle } from "./studyMap.js";

export const MAX_PER_SECTION = 3;
const MAX_CONCEPTS = 60;
const CLOSE = 6;
const MAX_CHOICES = 8;
const SNIPPET_MAX = 140;

const TIER = { vaultTitle: 100, vaultAlias: 90, onScreen: 80, openPdf: 60, near: 45, rest: 30 };
const QUALITY = { title: 10, alias: 8, heading: 6, body: 0 };

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function termRe(term, flags = "i") {
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRe(term).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}_-])`, `${flags}u`);
}

function snippetAround(text, at, len) {
  const flat = String(text || "");
  const from = Math.max(0, at - 60);
  const to = Math.min(flat.length, at + len + 70);
  const s = flat.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${s}${to < flat.length ? "…" : ""}`.slice(0, SNIPPET_MAX + 2);
}

function dirOf(p) {
  return String(p || "").replace(/\\/g, "/").replace(/\/[^/]*$/, "").toLowerCase();
}

// ---------- providers ----------

/** Pages of the open PDF `[{ page, text }]`. */
export function openPdfProvider({ pdfName = "", pdfPath = "", pages = [] } = {}) {
  return {
    id: "openPdf",
    async search(term) {
      if (!pdfName) return [];
      const out = [];
      const re = termRe(term);
      const all = termRe(term, "gi");
      for (const p of pages) {
        const text = String(p.text || "");
        const m = re.exec(text);
        if (!m) continue;
        out.push({
          kind: "pdf",
          target: pdfName,
          page: p.page,
          title: `${pdfName.replace(/\.pdf$/i, "")} p. ${p.page}`,
          snippet: snippetAround(text, m.index, m[0].length),
          match: re.test(slideTitle(text)) ? "heading" : "body",
          path: pdfPath,
          openPdf: true,
          score: (text.match(all) || []).length,
        });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, 12);
    },
  };
}

/**
 * Home's text index. `search(term)` resolves like `searchText()`; `pathFor(result)` gives the
 * file's absolute path when known. The open PDF (`skipName`) is left to `openPdfProvider`.
 */
export function homeIndexProvider({ search, pathFor = null, skipName = "" } = {}) {
  return {
    id: "homeIndex",
    async search(term) {
      const res = await Promise.resolve(search?.(term)).catch(() => null);
      const out = [];
      for (const r of res?.results || []) {
        if (skipName && String(r.name).toLowerCase() === skipName.toLowerCase()) continue;
        const hit = r.hits?.[0];
        const snippet = (hit?.segments || []).map((s) => s.text).join("").replace(/\s+/g, " ").trim().slice(0, SNIPPET_MAX);
        const base = String(r.name || "").replace(/\.(md|markdown|pdf)$/i, "");
        const match = termRe(term).test(base) ? "title" : "body";
        const path = pathFor?.(r) || r.rel || "";
        if (r.kind === "pdf") out.push({ kind: "pdf", target: r.name, page: hit?.page || 0, title: hit?.page ? `${base} p. ${hit.page}` : base, snippet, match, path, score: Number(r.score) || 0 });
        else out.push({ kind: "note", target: base, page: 0, title: base, snippet, match, path, score: Number(r.score) || 0 });
      }
      return out.slice(0, 8);
    },
  };
}

/** Vault dictionary titles `[{ title, aliases, path }]`: exact title or alias matches only. */
export function vaultTitlesProvider(titles = []) {
  const map = new Map();
  for (const t of titles) if (t?.title) map.set(t.title.toLowerCase(), { title: t.title, path: t.path || "", match: "title" });
  for (const t of titles) {
    for (const a of t?.aliases || []) {
      const key = String(a).toLowerCase();
      if (key && !map.has(key)) map.set(key, { title: t.title, path: t.path || "", match: "alias" });
    }
  }
  return {
    id: "vaultTitles",
    async search(term) {
      const hit = map.get(String(term).toLowerCase());
      if (!hit) return [];
      return [{ kind: "vault", target: hit.title, page: 0, title: hit.title, snippet: hit.match === "alias" ? `(${term} is an alias of ${hit.title})` : "", match: hit.match, path: hit.path, score: 0 }];
    },
  };
}

/** Placeholder until the database has an API (its contract goes in a _Shared note first). */
export const databaseProvider = { id: "database", async search() { return []; } };

// ---------- ranking ----------

function inRange(page, range) {
  return Boolean(range && page >= range[0] && page <= range[1]);
}

/** Context score of one candidate. ctx: { pdfName, sectionPages, anchorPath, course } */
export function scoreCandidate(c, ctx = {}) {
  let tier;
  const isOpenPdf = c.openPdf || (c.kind === "pdf" && ctx.pdfName && String(c.target).toLowerCase() === ctx.pdfName.toLowerCase());
  if (c.kind === "vault") tier = c.match === "alias" ? TIER.vaultAlias : TIER.vaultTitle;
  else if (isOpenPdf) tier = inRange(c.page, ctx.sectionPages) ? TIER.onScreen : TIER.openPdf;
  else if ((ctx.anchorPath && c.path && dirOf(c.path) === dirOf(ctx.anchorPath)) || (ctx.course && courseFromPath(c.path) === ctx.course)) tier = TIER.near;
  else tier = TIER.rest;
  return tier + (QUALITY[c.match] || 0) + Math.min(5, Math.log2(1 + Math.max(0, Number(c.score) || 0)));
}

export function rankCandidates(cands, ctx = {}) {
  return cands.map((c) => ({ ...c, rank: scoreCandidate(c, ctx) })).sort((a, b) => b.rank - a.rank);
}

function candKey(c) {
  return `${c.kind === "vault" || c.kind === "note" ? "note" : c.kind}|${String(c.target).toLowerCase()}|${c.page || 0}`;
}

/** Same file found by two providers: keep the vault entry (it carries the title/alias signal). */
function dedupe(cands) {
  const out = new Map();
  for (const c of cands) {
    const key = candKey(c);
    const prev = out.get(key);
    if (!prev || (c.kind === "vault" && prev.kind !== "vault")) out.set(key, c);
  }
  return [...out.values()];
}

// ---------- links ----------

function pdfLabel(c, ctx) {
  const same = ctx.pdfName && String(c.target).toLowerCase() === ctx.pdfName.toLowerCase();
  return c.page ? (same ? `p. ${c.page}` : `${String(c.target).replace(/\.pdf$/i, "")} p. ${c.page}`) : String(c.target).replace(/\.pdf$/i, "");
}

/** The inline replacement for `mention`. */
export function inlineLink(c, mention, ctx = {}) {
  if (c.kind === "pdf") return `${mention} ([[${c.target}${c.page ? `#page=${c.page}` : ""}|${pdfLabel(c, ctx)}]])`;
  return mention === c.target ? `[[${c.target}]]` : `[[${c.target}|${mention}]]`;
}

function relatedLink(c, ctx) {
  if (c.kind === "pdf") return `[[${c.target}${c.page ? `#page=${c.page}` : ""}|${pdfLabel(c, { ...ctx, pdfName: "" })}]]`;
  return `[[${c.target}]]`;
}

function frontmatterLink(c) {
  return c.kind === "pdf" ? `[[${c.target}${c.page ? `#page=${c.page}` : ""}]]` : `[[${c.target}]]`;
}

const PROTECTED = /\[\[[^\]]*\]\]|`[^`]*`|\]\([^)]*\)|https?:\/\/\S+/g;

/** First match of `term` in `line` outside existing links and code: { index, text } or null. */
function findMention(line, term) {
  const guarded = [];
  for (const m of line.matchAll(PROTECTED)) guarded.push([m.index, m.index + m[0].length]);
  const re = termRe(term, "gi");
  for (const m of line.matchAll(re)) {
    const a = m.index;
    const b = a + m[0].length;
    if (!guarded.some(([x, y]) => a < y && b > x)) return { index: a, text: m[0] };
  }
  return null;
}

function splitSections(notes) {
  const lines = String(notes || "").replace(/\r\n?/g, "\n").split("\n");
  const sections = [];
  let current = { start: 0, pages: null, lines: [] };
  sections.push(current);
  lines.forEach((line, i) => {
    if (/^##\s/.test(line)) {
      const m = /#page=(\d+)\|pp?\. (\d+)(?:-(\d+))?\]\]/.exec(line);
      current = { start: i, pages: m ? [Number(m[2]), Number(m[3] || m[2])] : null, lines: [] };
      sections.push(current);
    }
    current.lines.push(i);
  });
  return { lines, sections };
}

/** Terms (strings or { term, kind }) that occur in the editable lines, at most MAX_CONCEPTS. */
function presentTerms(terms, text) {
  const words = new Set(String(text).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || []);
  const out = new Map();
  for (const t of terms) {
    const term = String(t?.term ?? t ?? "").trim();
    if (term.length < 4 || out.has(term.toLowerCase())) continue;
    const first = term.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/u)?.[0];
    if (!first || !words.has(first)) continue;
    if (!termRe(term).test(text)) continue;
    out.set(term.toLowerCase(), { term, kind: t?.kind || "slide" });
    if (out.size >= MAX_CONCEPTS) break;
  }
  return [...out.values()];
}

/**
 * Link the notes. `terms` in priority order (vault titles first); `editable(line)` limits which
 * lines may change (Enhance: only the lines the recording added, never Rohan's own).
 * @param {{ notes: string, terms: (string|{ term: string, kind?: string })[], providers: object[],
 *   ctx?: { pdfName?: string, anchorPath?: string, course?: string },
 *   choose?: (q: { term: string, sentence: string, a: object, b: object }) => Promise<0|1|null>,
 *   editable?: (line: string) => boolean }} opts
 * @returns {Promise<{ text: string, related: string[], links: number }>}
 */
export async function findLinks({ notes, terms = [], providers = [], ctx = {}, choose = null, editable = null }) {
  const { lines, sections } = splitSections(notes);
  const canEdit = (line) => !/^#{1,6}\s/.test(line) && (!editable || editable(line));
  const editableText = lines.filter(canEdit).join("\n");
  const concepts = presentTerms(terms, editableText);
  if (!concepts.length) return { text: String(notes || ""), related: [], links: 0 };

  for (const c of concepts) {
    const found = await Promise.all(providers.map((p) => Promise.resolve(p.search(c.term, ctx)).catch(() => [])));
    c.cands = dedupe(found.flat().filter(Boolean));
    // Rarer terms (fewer places mention them) say more about where a sentence belongs.
    c.rarity = 1 / (1 + Math.log2(1 + c.cands.length));
  }

  const related = new Map();
  let choices = 0;
  let links = 0;
  for (const sec of sections) {
    const sectionCtx = { ...ctx, sectionPages: sec.pages };
    const mentions = [];
    for (const c of concepts) {
      if (!c.cands.length) continue;
      for (const i of sec.lines) {
        if (!canEdit(lines[i])) continue;
        const m = findMention(lines[i], c.term);
        if (!m) continue;
        const ranked = rankCandidates(c.cands, sectionCtx);
        mentions.push({ c, i, ranked, priority: ranked[0].rank * (0.5 + c.rarity) });
        break;
      }
    }
    mentions.sort((a, b) => b.priority - a.priority);
    let used = 0;
    const takenTargets = new Set();
    for (const m of mentions) {
      if (used >= MAX_PER_SECTION) break;
      let pick = m.ranked[0];
      const second = m.ranked[1];
      if (second && pick.rank - second.rank < CLOSE && choose && choices < MAX_CHOICES) {
        choices += 1;
        const which = await Promise.resolve(choose({ term: m.c.term, sentence: lines[m.i], a: pick, b: second })).catch(() => 0);
        if (which === null) continue;
        if (which === 1) pick = second;
      }
      // The section heading already links a one-page section; repeating it adds nothing.
      if (pick.openPdf && sec.pages && sec.pages[0] === sec.pages[1] && pick.page === sec.pages[0]) continue;
      const key = candKey(pick);
      if (takenTargets.has(key)) continue;
      const mention = findMention(lines[m.i], m.c.term);
      if (!mention) continue;
      lines[m.i] = `${lines[m.i].slice(0, mention.index)}${inlineLink(pick, mention.text, ctx)}${lines[m.i].slice(mention.index + mention.text.length)}`;
      takenTargets.add(key);
      used += 1;
      links += 1;
      if (!related.has(key)) related.set(key, { link: relatedLink(pick, ctx), fm: frontmatterLink(pick), snippet: pick.snippet });
    }
  }

  let text = lines.join("\n").replace(/\s+$/, "");
  if (related.size) {
    const items = [...related.values()].map((r) => `- ${r.link}${r.snippet ? `: ${r.snippet.replace(/\s+/g, " ").trim()}` : ""}`);
    text += `\n\n## Related\n\n${items.join("\n")}`;
  }
  return { text, related: [...new Set([...related.values()].map((r) => r.fm))], links };
}

/** One small model call: "A", "B" or "NONE" → 0, 1 or null. */
export function choosePrompt({ term, sentence, a, b }) {
  return {
    system: "You pick the better link for a term in study notes. Reply with only A, B, or NONE (when neither is about the term as used in the sentence).",
    user: `Term: ${term}\nSentence: ${String(sentence).slice(0, 400)}\nA: ${a.title}: ${a.snippet || "(no excerpt)"}\nB: ${b.title}: ${b.snippet || "(no excerpt)"}`,
  };
}

export function parseChoice(reply) {
  const t = String(reply || "").trim().toUpperCase();
  if (/^NONE\b/.test(t)) return null;
  if (/^B\b/.test(t)) return 1;
  return 0;
}
