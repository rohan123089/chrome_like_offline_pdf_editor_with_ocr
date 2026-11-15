/**
 * Context-aware Ask (AI Dock Phase 2 / S5). Retrieve → answer with citations →
 * verify quotes against the cited blocks. Pluggable `search` (default: vault retrieve).
 */

import { inputBudget, formatSegments, pickPassages } from "./aiPrompts.js";

const MAX_ROUNDS = 3;

export const ASK_PROMPTS = {
  keywords: `List 4 to 6 short search queries that would find the answer in lecture notes or a PDF.
Reply JSON only: {"queries":["..."]}`,
  answer: `Answer using ONLY the evidence blocks. Reply JSON only:
{"found":true|false,"answer":"...","citations":[{"id":"block id","page":1,"quote":"exact words from that block"}]}
Every quote must be copied verbatim from its block. If the blocks aren't enough, {"found":false,"answer":"","citations":[]}.`,
  retry: `Previous quotes were not found in the cited blocks. Try again with different quotes, or found:false.
Reply the same JSON shape. Avoid these failed quotes:`,
};

function extractJsonObject(raw) {
  const text = String(raw || "").trim();
  try {
    return JSON.parse(text);
  } catch {
    /* fall through */
  }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1]);
    } catch {
      /* fall through */
    }
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      /* fall through */
    }
  }
  return null;
}

/** Normalize whitespace for quote checks. */
export function normalizeQuote(s) {
  return String(s || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** True when `quote` appears in `blockText` (whitespace-tolerant). */
export function quoteInBlock(quote, blockText) {
  const q = normalizeQuote(quote);
  if (q.length < 8) return false;
  return normalizeQuote(blockText).includes(q);
}

export function verifyCitations(citations, blocksById) {
  const ok = [];
  const bad = [];
  for (const c of citations || []) {
    const block = blocksById.get(String(c.id || "")) || [...blocksById.values()].find((b) => Number(b.page) === Number(c.page));
    if (block && quoteInBlock(c.quote, block.text)) ok.push({ ...c, path: block.path, page: block.page || c.page });
    else bad.push(c);
  }
  return { ok, bad };
}

function formatEvidence(blocks) {
  return blocks
    .map((b, i) => {
      const tag = b.id || `B${i + 1}`;
      const where = [b.path && b.path.split(/[/\\]/).pop(), b.page != null ? `p. ${b.page}` : null, b.heading].filter(Boolean).join(" · ");
      return `[${tag}${where ? ` · ${where}` : ""}]\n${b.text}`;
    })
    .join("\n\n");
}

/**
 * @param {{
 *   question: string,
 *   engine: { chat: Function, contextTokens?: number },
 *   search: (query: string) => Promise<Array<{id?, path?, page?, text, heading?}>>,
 *   pages?: Array<{page:number, text:string}>,
 *   signal?: AbortSignal,
 *   onStep?: (s: {step:string, detail?:string}) => void,
 *   onToken?: Function,
 * }} opts
 */
export async function askWithSearch(opts) {
  const { question, engine, search, pages = null, signal, onStep, onToken } = opts;
  const q = String(question || "").trim();
  if (!q) return { found: false, answer: "", citations: [], rounds: 0, tried: [] };

  const budget = inputBudget(engine.contextTokens || 4096, 700);
  if (pages?.length) {
    const chars = pages.reduce((n, p) => n + String(p.text || "").length, 0);
    if (chars / 4 < budget) {
      onStep?.({ step: "whole-text", detail: "Document fits the model budget" });
      const picked = pickPassages(q, pages, budget);
      const text = await engine.chat({
        system: "Answer from the document. Cite page numbers. Be concise.",
        user: `Document excerpts:\n${picked.text}\n\nQuestion: ${q}`,
        onToken,
        signal,
      });
      return { found: true, answer: text, citations: [], rounds: 0, tried: [], note: "whole-text" };
    }
  }

  const tried = [];
  let queries = [q];
  try {
    onStep?.({ step: "keywords" });
    const raw = await engine.chat({ system: ASK_PROMPTS.keywords, user: q, signal });
    const obj = extractJsonObject(raw);
    if (Array.isArray(obj?.queries) && obj.queries.length) {
      queries = [...new Set([q, ...obj.queries.map(String)])].slice(0, 8);
    }
  } catch {
    /* keep question-only */
  }

  let blocks = [];
  for (const query of queries) {
    tried.push(query);
    onStep?.({ step: "search", detail: query });
    try {
      const hits = await search(query);
      for (const h of hits || []) {
        if (!blocks.some((b) => (b.id && b.id === h.id) || (b.path === h.path && b.page === h.page && b.text === h.text))) {
          blocks.push(h);
        }
      }
    } catch {
      /* search source failed for this query */
    }
    if (blocks.length >= 8) break;
  }
  blocks = blocks.slice(0, 8);

  if (!blocks.length && pages?.length) {
    onStep?.({ step: "fallback-passages" });
    const picked = pickPassages(q, pages, budget);
    blocks = (picked.segments || []).map((s, i) => ({
      id: `pass-${s.page || i}`,
      page: s.page,
      text: formatSegments([s]),
      path: "",
    }));
  }

  if (!blocks.length) {
    return { found: false, answer: "No matching passages in the vault index yet.", citations: [], rounds: 0, tried };
  }

  const byId = new Map(blocks.map((b, i) => [String(b.id || `B${i + 1}`), { ...b, id: String(b.id || `B${i + 1}`) }]));
  const evidence = formatEvidence([...byId.values()]);
  let failedQuotes = [];

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    onStep?.({ step: "answer", detail: `round ${round}` });
    const system = failedQuotes.length
      ? `${ASK_PROMPTS.answer}\n${ASK_PROMPTS.retry}\n${failedQuotes.map((q) => `- ${q}`).join("\n")}`
      : ASK_PROMPTS.answer;
    let raw;
    try {
      raw = await engine.chat({
        system,
        user: `Evidence:\n${evidence}\n\nQuestion: ${q}`,
        onToken: round === MAX_ROUNDS ? onToken : undefined,
        signal,
      });
    } catch (err) {
      onStep?.({ step: "engine-fallback", detail: String(err?.message || err) });
      return {
        found: true,
        answer: evidence.slice(0, 2000),
        citations: [...byId.values()].slice(0, 3).map((b) => ({ id: b.id, page: b.page, quote: String(b.text).slice(0, 80) })),
        rounds: round,
        tried,
        note: "engine-fallback",
      };
    }
    const obj = extractJsonObject(raw);
    if (!obj) {
      failedQuotes.push("(unparseable reply)");
      continue;
    }
    if (obj.found === false) {
      return { found: false, answer: String(obj.answer || "Not found in the indexed notes."), citations: [], rounds: round, tried };
    }
    const { ok, bad } = verifyCitations(obj.citations || [], byId);
    if (bad.length && round < MAX_ROUNDS) {
      failedQuotes = bad.map((c) => c.quote).filter(Boolean);
      continue;
    }
    if (!ok.length && bad.length) {
      return {
        found: false,
        answer: "Could not verify citations against the source blocks.",
        citations: [],
        rounds: round,
        tried,
        best: [...byId.values()].slice(0, 3),
      };
    }
    return {
      found: true,
      answer: String(obj.answer || "").trim(),
      citations: ok,
      rounds: round,
      tried,
    };
  }

  return { found: false, answer: "Not found after several tries.", citations: [], rounds: MAX_ROUNDS, tried };
}
