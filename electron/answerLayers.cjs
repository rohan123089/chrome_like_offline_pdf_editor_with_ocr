/**
 * Layered answers for small local models. Most questions don't need a model to FIND things:
 *
 *   Layer 0  classify(text)      plain rules: locate a file/note, explain something, or "other" (the tool loop).
 *   Layer 1  retrieve*()         search by file name / date / full text / indexed paragraphs, through Kula's own tools.
 *   Layer 2  composePrompt()     the model only writes the answer from the retrieved excerpts, and cites them.
 *   Layer 3  fallback            nothing relevant in the vault: say so, then answer from the model's own knowledge, labelled.
 *
 * Electron-free and model-free so it can be tested; agentHost.cjs wires the model in.
 * `broker` is { list(), invoke(name, args) → { text, isError } } (the same one the Ollama tool loop uses).
 */
"use strict";

const STOP = new Set(
  "a an the my me i is are was were be been do does did can could should would will of on in at to for from with about and or but if then than that this these those it its what whats who how why when where which whom there their them they we you your our us any some all most more less much many very just please tell show find get give want need looking look know latest newest recent last note notes file files pdf pdfs doc docs document documents copy version folder explain define describe mean means meaning difference between vs versus".split(" "),
);

const EDIT_WORDS = /\b(write|create|make|edit|rewrite|add|append|insert|rename|move|delete|remove|fix|link|highlight|annotate|organi[sz]e|merge|split|replace|update|tidy|clean up|summari[sz]e my|turn (this|it) into)\b/i;

function clean(text) {
  return String(text || "").replace(/\s+/g, " ").trim().replace(/[?.!]+$/, "");
}

/** Search words: lower-case, no filler words, no duplicates. */
function searchTerms(text) {
  const out = [];
  for (const w of clean(text).toLowerCase().split(/[^a-z0-9À-ɏ+\-']+/)) {
    const t = w.replace(/^['-]+|['-]+$/g, "");
    if (t.length < 2 || STOP.has(t) || out.includes(t)) continue;
    out.push(t);
  }
  return out;
}

/**
 * @returns {{ intent: "locate"|"explain"|"other", topic: string, recent: boolean, open: boolean, kind: "all"|"notes"|"pdfs", reason: string }}
 */
function classify(input) {
  const raw = clean(input);
  const q = raw.toLowerCase();
  const none = (reason) => ({ intent: "other", topic: raw, recent: false, open: false, kind: "all", reason });
  if (!q || q.startsWith("/")) return none("empty");
  if (EDIT_WORDS.test(q) && !/^(where|find|what|who|why|how|do i have|i'?m looking)/.test(q)) return none("edit");
  if (q.length > 280 || /\n/.test(String(input || "").trim())) return none("long");

  const recent = /\b(most recent|latest|newest|last|recent(ly)?)\b/.test(q);
  const kind = /\bpdfs?\b/.test(q) ? "pdfs" : /\b(notes?|markdown)\b/.test(q) ? "notes" : "all";
  const open = /^(open|pull up|bring up|go to|jump to)\b/.test(q);
  const locate = (topic, extra = {}) => ({ intent: "locate", topic: topic || raw, recent, open, kind, reason: "locate", ...extra });

  let m;
  if ((m = /^where(?:'s| is| are| did i (?:put|save|keep)| do i (?:keep|have))\s+(.+)$/.exec(q))) {
    // "where is the SA node located" is a knowledge question, not a file question: decided later by whether a file matches.
    return locate(m[1]);
  }
  if ((m = /^(?:find|show|open|pull up|bring up|get|locate|search for|look for|look up)\s+(?:me\s+)?(.+)$/.exec(q))) return locate(m[1]);
  if ((m = /^(?:i'?m|i am|im)\s+looking for\s+(.+)$/.exec(q))) return locate(m[1]);
  if ((m = /^(?:do|did) i (?:have|own|keep)\s+(?:an?\s+|any\s+)?(.+)$/.exec(q))) return locate(m[1]);
  if ((m = /^(?:which|what)\s+(?:of my\s+)?(?:notes?|files?|pdfs?|documents?)\s+(?:is|are|talks?|cover|covers|mention|mentions|has|have)?\s*(?:about|on|for)?\s*(.+)$/.exec(q))) return locate(m[1]);

  if ((m = /^(?:what|who)(?:'s| is| are| was| were| does| do)\s+(.+)$/.exec(q))) return { intent: "explain", topic: m[1], recent: false, open: false, kind: "all", reason: "what-is" };
  if ((m = /^(?:explain|define|describe|tell me about|teach me|summari[sz]e|give me (?:a|an) (?:summary|overview|explanation) of|overview of)\s+(.+)$/.exec(q))) return { intent: "explain", topic: m[1], recent: false, open: false, kind: "all", reason: "explain" };
  if (/^(?:why|how|when|can|could|does|do|is|are|should|would)\b/.test(q) || raw.endsWith("?")) return { intent: "explain", topic: raw, recent: false, open: false, kind: "all", reason: "question" };
  return none("unclear");
}

// ---------- tool output helpers ----------

function parseJson(text) {
  try {
    return JSON.parse(String(text || ""));
  } catch {
    return null;
  }
}

async function call(broker, name, args) {
  try {
    const out = await broker.invoke(name, args);
    if (out?.isError) return { ok: false, error: String(out.text || "").slice(0, 200), data: null };
    return { ok: true, data: parseJson(out?.text), raw: String(out?.text || "") };
  } catch (error) {
    return { ok: false, error: error?.message || String(error), data: null };
  }
}

const base = (p) => String(p || "").split(/[\\/]/).pop();
const ext = (p) => (/\.([a-z0-9]+)$/i.exec(String(p || "")) || [])[1]?.toLowerCase() || "";
const dateOf = (ms) => (ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");

// ---------- layer 1: files ----------

/**
 * Files and notes about a topic. Name matches come first; notes whose text matches are added.
 * Resolves { files: [{ path, name, folder, mtimeMs, snippet?, how }], tried: [...] }.
 */
async function retrieveFiles(broker, { topic, kind = "all", recent = false, limit = 8 }) {
  const terms = searchTerms(topic);
  const tried = [];
  const byPath = new Map();
  const add = (f, how) => {
    const key = String(f.path || "").toLowerCase();
    if (!key) return;
    const old = byPath.get(key);
    if (old) {
      old.how = old.how.includes(how) ? old.how : `${old.how}+${how}`;
      if (f.snippet && !old.snippet) old.snippet = f.snippet;
      if (f.mtimeMs && !old.mtimeMs) old.mtimeMs = f.mtimeMs;
      return;
    }
    byPath.set(key, { path: f.path, name: f.name || base(f.path), folder: f.folder || "", mtimeMs: f.mtimeMs || 0, snippet: f.snippet || "", how });
  };
  const queries = [terms.join(" "), ...(terms.length > 1 ? terms.slice().sort((a, b) => b.length - a.length).slice(0, 2) : [])].filter(Boolean);
  for (const q of [...new Set(queries)]) {
    const r = await call(broker, "md_find_files", { query: q, kind, limit: 20 });
    tried.push(`file names matching “${q}”`);
    for (const f of r.data?.files || []) add(f, "name");
    if (byPath.size >= 3) break;
  }
  if (kind !== "pdfs" && terms.length) {
    const r = await call(broker, "md_search", { query: terms.join(" "), limit: 8 });
    tried.push(`note text for “${terms.join(" ")}”`);
    for (const n of r.data?.notes || []) add({ path: n.path, name: base(n.path), mtimeMs: n.mtimeMs, snippet: (n.lines || [])[0] || "" }, "text");
  }
  const files = [...byPath.values()];
  if (recent) files.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
  else files.sort((a, b) => Number(b.how.includes("name")) - Number(a.how.includes("name")));
  return { files: files.slice(0, limit), tried };
}

/** The answer to "where is…" / "find a note on…" with no model involved. */
function formatFiles({ files, topic, recent }) {
  if (!files.length) return "";
  const line = (f) => `• ${f.name}${f.mtimeMs ? ` · changed ${dateOf(f.mtimeMs)}` : ""}\n  ${f.path}${f.snippet ? `\n  “${f.snippet.slice(0, 160)}”` : ""}`;
  const [first, ...rest] = files;
  const head = recent
    ? `Your most recent match for “${clean(topic)}” is ${first.name}${first.mtimeMs ? `, last changed ${dateOf(first.mtimeMs)}` : ""}.`
    : files.length === 1
      ? `Found one match for “${clean(topic)}”.`
      : `Found ${files.length} matches for “${clean(topic)}”, best first.`;
  return `${head}\n\n${line(first)}${rest.length ? `\n\nOthers:\n${rest.slice(0, 5).map(line).join("\n")}` : ""}`;
}

// ---------- layer 1: passages ----------

const hasTerm = (text, terms) => {
  const low = String(text || "").toLowerCase();
  return terms.filter((t) => low.includes(t.length > 6 ? t.slice(0, t.length - 1) : t));
};

/**
 * The passages that explain a topic. Prefers the vault index (ranked paragraphs with page numbers), then note text.
 * Resolves { passages: [{ n, path, page, heading, text }], tried }. Only passages that mention the topic are kept.
 */
async function retrievePassages(broker, { topic, limit = 5, maxChars = 700 }) {
  const terms = searchTerms(topic);
  const tried = [];
  if (!terms.length) return { passages: [], tried, terms };
  const found = [];
  const seen = new Set();
  const push = (p) => {
    const text = String(p.text || "").replace(/\s+/g, " ").trim();
    if (text.length < 20) return;
    const key = `${String(p.path).toLowerCase()}|${text.slice(0, 60)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const hits = hasTerm(`${text} ${p.heading || ""} ${base(p.path)}`, terms);
    if (!hits.length) return;
    found.push({ path: p.path, page: p.page || 0, heading: p.heading || "", text: text.slice(0, maxChars), hits: hits.length });
  };
  const ev = await call(broker, "find_evidence", { query: terms.join(" "), limit: 8 });
  tried.push("indexed paragraphs");
  for (const b of ev.data?.blocks || ev.data?.hits || []) push(b);
  if (found.length < 2) {
    // No index (or too little in it): find the notes by name and text, then read the relevant paragraphs from them.
    const cand = [];
    const addCand = (p) => {
      if (/\.(md|markdown|txt)$/i.test(String(p || "")) && !cand.some((c) => c.toLowerCase() === String(p).toLowerCase())) cand.push(p);
    };
    const longest = terms.slice().sort((a, b) => b.length - a.length);
    for (const q of [...new Set([terms.join(" "), longest[0], longest[1]].filter(Boolean))]) {
      const r = await call(broker, "md_search", { query: q, limit: 5 });
      tried.push("note text");
      for (const n of r.data?.notes || []) addCand(n.path);
      if (cand.length >= 4) break;
    }
    const nm = await call(broker, "md_find_files", { query: longest[0], kind: "notes", limit: 5 });
    tried.push("note names");
    for (const f of nm.data?.files || []) addCand(f.path);
    for (const abs of cand.slice(0, 4)) {
      const doc = await call(broker, "md_read", { path: abs });
      const body = String(doc.data?.text || "").replace(/^---\n[\s\S]*?\n---\n/, "");
      if (!body.trim()) continue;
      if (body.length <= 1400) {
        push({ path: abs, text: body, heading: "" });
        continue;
      }
      let heading = "";
      const paras = [];
      for (const chunk of body.split(/\n\s*\n|\n(?=#{1,6} )/)) {
        const h = /^#{1,6}\s+(.+)$/m.exec(chunk.split("\n")[0] || "");
        if (h) heading = h[1].trim();
        const hits = hasTerm(`${chunk} ${heading}`, terms).length;
        if (hits) paras.push({ chunk, heading, hits });
      }
      paras.sort((a, b) => b.hits - a.hits);
      for (const p of paras.slice(0, 2)) push({ path: abs, text: p.chunk, heading: p.heading });
    }
  }
  found.sort((a, b) => b.hits - a.hits);
  const passages = found.slice(0, limit).map((p, i) => ({ ...p, n: i + 1 }));
  // Relevant enough? Most search words should appear somewhere in what was found.
  const covered = new Set(passages.flatMap((p) => hasTerm(`${p.text} ${p.heading} ${base(p.path)}`, terms)));
  const relevant = passages.length > 0 && covered.size >= Math.max(1, Math.ceil(terms.length / (terms.length > 3 ? 3 : 2)));
  return { passages: relevant ? passages : [], tried, terms };
}

// ---------- layers 2 and 3: prompts for the model ----------

function composePrompt({ question, passages }) {
  const excerpts = passages.map((p) => `[${p.n}] ${base(p.path)}${p.page ? ` p.${p.page}` : ""}${p.heading ? ` — ${p.heading}` : ""}\n${p.text}`).join("\n\n");
  return {
    system:
      "You answer a question using ONLY the numbered excerpts from the user's own notes. Cite the excerpt numbers like [1]. If the excerpts don't answer it, say what is missing. Be brief: at most 6 sentences. Plain words.",
    user: `Excerpts:\n${excerpts}\n\nQuestion: ${clean(question)}`,
  };
}

function ownKnowledgePrompt({ question }) {
  return {
    system: "Answer from general knowledge. The user's notes are NOT part of this answer, so never say you read their notes. Be brief: at most 6 sentences. Plain words.",
    user: clean(question),
  };
}

function sourcesLine(passages) {
  const seen = new Set();
  const lines = [];
  for (const p of passages) {
    const key = `${p.path}|${p.page}`;
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(`[${p.n}] ${p.path}${p.page ? ` p.${p.page}` : ""}`);
  }
  return `\n\nSources:\n${lines.join("\n")}`;
}

module.exports = { classify, searchTerms, retrieveFiles, retrievePassages, formatFiles, composePrompt, ownKnowledgePrompt, sourcesLine, dateOf };
