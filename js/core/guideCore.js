/**
 * Goal-guided task harness core. Pure ESM, no Electron and no fs, so MCP (Node main) and the
 * in-app harness run the same code.
 *
 * A guide is a Markdown file with frontmatter (id, title, kind: guide, triggers, tools, pipeline,
 * max_rounds). The body is the human/large-model checklist. `pipeline` names built-in stages;
 * the controller below runs them. Kula does the mechanical work (keyword queries, retrieval,
 * citation checks); the model only gets small, prepared steps and its output is checked in code.
 *
 * Flow for "answer a question from my notes":
 *   retrieve (code) -> answer (model) -> check (code) -> [retry | expand queries (model) -> retrieve] -> done
 * Every model call counts as a round; `max_rounds` caps the loop, and a failed run returns the best
 * evidence plus what is still unmet instead of pretending to succeed.
 */

import { parseFrontmatter, splitFrontmatter } from "../home/homeModel.js";
import { verifyCitations } from "./askSearch.js";

export const TIERS = ["small", "medium", "large"];

const TIER_LIMITS = {
  small: { maxBlocks: 5, evidenceChars: 3500, blockChars: 900 },
  medium: { maxBlocks: 6, evidenceChars: 6000, blockChars: 1400 },
  large: { maxBlocks: 8, evidenceChars: 12000, blockChars: 2500 },
};

export function normalizeTier(t) {
  const v = String(t || "").toLowerCase();
  return TIERS.includes(v) ? v : "large";
}

const list = (v) => (Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : []);

/** @returns {null | {id,title,status,source,triggers,tools,pipeline,maxRounds,body,path}} */
export function parseGuide(text, relPath = "", defaults = {}) {
  const { fm, body } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  if (String(meta.kind || "").toLowerCase() !== "guide") return null;
  const stem = String(relPath).replace(/^.*[\\/]/, "").replace(/\.md$/i, "");
  const id = String(meta.id || stem).trim();
  if (!id) return null;
  const rounds = Number(meta.max_rounds);
  return {
    id,
    title: String(meta.title || id).trim(),
    status: String(defaults.status || meta.status || "proposed").toLowerCase(),
    source: String(defaults.source || meta.source || "human").toLowerCase(),
    triggers: list(meta.triggers).map((t) => t.toLowerCase().trim()).filter(Boolean),
    tools: list(meta.tools),
    small_tools: list(meta.small_tools),
    pipeline: list(meta.pipeline),
    maxRounds: Number.isFinite(rounds) && rounds >= 1 ? Math.min(12, Math.floor(rounds)) : 6,
    body: body.trim(),
    path: String(relPath).replace(/\\/g, "/"),
  };
}

/** Best approved guide for a goal by trigger phrases (longer phrase = stronger). */
export function matchGuide(guides, goal) {
  const g = ` ${String(goal || "").toLowerCase().replace(/\s+/g, " ")} `;
  const scored = [];
  for (const guide of guides || []) {
    if (guide.status !== "approved") continue;
    let score = 0;
    for (const t of guide.triggers) {
      if (!t) continue;
      if (g.includes(/^\w/.test(t) ? ` ${t}` : t)) score += 1 + t.split(/\s+/).length;
    }
    if (score > 0) scored.push({ guide, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return { guide: scored[0]?.guide || null, others: scored.slice(1, 4).map((s) => s.guide.id) };
}

const STOP = new Set(
  "a an the and or of to in on for with from by at as is are was were be been being do does did what which who whom whose when where why how can could should would will shall may might must it its this that these those i me my we our you your they them their there here about into than then so not no yes tell explain describe give list define please show between versus vs".split(
    " ",
  ),
);

/** Mechanical search queries: the question, its keywords, and keyword pairs. No model. */
export function keywordQueries(question) {
  const q = String(question || "").trim();
  if (!q) return [];
  const words = (q.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) || []).filter((w) => w.length > 2 && !STOP.has(w));
  const uniq = [...new Set(words)];
  const out = [q];
  if (uniq.length) out.push(uniq.join(" "));
  for (let i = 0; i + 1 < uniq.length && out.length < 6; i++) out.push(`${uniq[i]} ${uniq[i + 1]}`);
  if (uniq.length > 2) for (const w of [...uniq].sort((a, b) => b.length - a.length).slice(0, 2)) if (!out.includes(w)) out.push(w);
  return [...new Set(out)].slice(0, 6);
}

export function extractJson(raw) {
  const text = String(raw || "").trim();
  const tries = [text];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) tries.push(fenced[1]);
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a >= 0 && b > a) tries.push(text.slice(a, b + 1));
  for (const t of tries) {
    try {
      const v = JSON.parse(t);
      if (v && typeof v === "object") return v;
    } catch {
      /* next */
    }
  }
  return null;
}

let seq = 0;
export function makeRunId(now = () => Date.now()) {
  const d = new Date(now());
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
  return `kula_task_${ymd}_${(now() % 1e6).toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * @param {{guide:any, goal:string, question?:string, tier?:string, taskId?:string, now?:()=>number}} o
 */
export function createRun(o) {
  const tier = normalizeTier(o.tier);
  return {
    taskId: o.taskId || makeRunId(o.now),
    guideId: o.guide.id,
    maxRounds: o.guide.maxRounds,
    tier,
    goal: String(o.goal || ""),
    question: String(o.question || o.goal || "").trim(),
    stage: "retrieve",
    pendingQueries: null,
    expanded: false,
    rounds: 0,
    tried: [],
    cache: new Map(),
    blocks: [],
    issues: [],
    status: "running",
    result: null,
    now: o.now || (() => Date.now()),
  };
}

function limitsFor(run) {
  return TIER_LIMITS[run.tier] || TIER_LIMITS.large;
}

const blockKey = (b) => (b.id ? `id:${b.id}` : `${b.path}|${b.page}|${String(b.text).slice(0, 60)}`);

async function retrieve(run, deps) {
  const queries = run.pendingQueries || keywordQueries(run.question);
  run.pendingQueries = null;
  const lim = limitsFor(run);
  for (const query of queries) {
    if (run.tried.includes(query)) continue;
    run.tried.push(query);
    let hits = run.cache.get(query);
    const cached = Boolean(hits);
    if (!hits) {
      try {
        hits = (await deps.search(query)) || [];
      } catch (e) {
        hits = [];
        deps.log?.({ t: run.now(), task: run.taskId, ev: "search_error", query, error: String(e?.message || e) });
      }
      run.cache.set(query, hits);
    }
    deps.log?.({ t: run.now(), task: run.taskId, ev: "search", query, hits: hits.length, cached });
    for (const h of hits) if (h && h.text && !run.blocks.some((b) => blockKey(b) === blockKey(h))) run.blocks.push(h);
  }
  // Tags B1.. are what the model sees and cites; ids and paths stay in code.
  let used = 0;
  const kept = [];
  for (const b of run.blocks) {
    if (kept.length >= lim.maxBlocks) break;
    const text = String(b.text).slice(0, lim.blockChars);
    if (used + text.length > lim.evidenceChars && kept.length) break;
    used += text.length;
    kept.push({ ...b, text, tag: `B${kept.length + 1}` });
  }
  run.shown = kept;
}

function evidenceText(run) {
  return (run.shown || [])
    .map((b) => {
      const where = [b.path && String(b.path).split(/[/\\]/).pop(), b.page != null && b.page !== "" ? `p. ${b.page}` : null, b.heading].filter(Boolean).join(" · ");
      return `[${b.tag}${where ? ` · ${where}` : ""}]\n${b.text}`;
    })
    .join("\n\n");
}

const ANSWER_SYSTEM = `Answer the question using ONLY the evidence blocks. Reply with JSON only:
{"found": true, "answer": "short answer", "citations": [{"id": "B1", "quote": "exact words copied from block B1"}]}
Every quote must be copied word for word from the block you cite. If the blocks do not contain the answer, reply {"found": false, "answer": "", "citations": []}.`;

const EXPAND_SYSTEM = `The first searches did not find the answer in the user's notes. Suggest 4 different short search queries (synonyms, related terms, the underlying topic). Reply with JSON only: {"queries": ["...", "..."]}`;

function answerPrompt(run, problem) {
  const user = `Evidence:\n${evidenceText(run)}\n\nQuestion: ${run.question}${problem ? `\n\nYour last reply was rejected: ${problem}\nFix exactly that and reply again in the same JSON shape.` : ""}`;
  return { system: ANSWER_SYSTEM, user, json: true };
}

function expandPrompt(run) {
  return { system: EXPAND_SYSTEM, user: `Question: ${run.question}\nAlready tried: ${run.tried.join(" | ")}`, json: true };
}

function finish(run, deps, result) {
  run.status = "done";
  run.result = { ...result, rounds: run.rounds, tried: run.tried.slice(), task_id: run.taskId };
  deps.log?.({ t: run.now(), task: run.taskId, ev: "done", found: Boolean(result.found), rounds: run.rounds });
  return { status: "done", result: run.result };
}

function fail(run, deps, unmet) {
  run.status = "failed";
  const best = (run.shown || []).slice(0, 3).map((b) => ({ id: b.id || b.tag, path: b.path, page: b.page, text: String(b.text).slice(0, 300) }));
  run.result = { found: false, answer: "", citations: [], unmet, best, rounds: run.rounds, tried: run.tried.slice(), task_id: run.taskId };
  deps.log?.({ t: run.now(), task: run.taskId, ev: "failed", unmet, rounds: run.rounds });
  return { status: "failed", result: run.result };
}

function needModel(run, deps, step, prompt) {
  if (run.rounds >= run.maxRounds) return fail(run, deps, run.issues.length ? run.issues.slice(-2) : ["round limit reached"]);
  run.rounds += 1;
  run.stage = step;
  deps.log?.({ t: run.now(), task: run.taskId, ev: "ask_model", step, round: run.rounds });
  return { status: "need_model", task_id: run.taskId, step, round: run.rounds, max_rounds: run.maxRounds, prompt };
}

/**
 * Move the run forward. First call: no input. After a need_model reply, call again with the model's raw output.
 * @param {*} run
 * @param {string|undefined} input
 * @param {{search:(q:string)=>Promise<any[]>, log?:(e:any)=>void}} deps
 */
export async function advance(run, input, deps) {
  if (run.status !== "running") return { status: run.status, result: run.result };
  if (run.stage === "retrieve") {
    await retrieve(run, deps);
    if (!(run.shown || []).length) {
      if (!run.expanded) return needModel(run, deps, "expand", expandPrompt(run));
      return finish(run, deps, { found: false, answer: "Not in your notes: no passage matched, even after trying other search terms." });
    }
    return needModel(run, deps, "answer", answerPrompt(run, ""));
  }

  if (run.stage === "expand") {
    const obj = extractJson(input);
    const qs = Array.isArray(obj?.queries) ? obj.queries.map((q) => String(q).trim()).filter(Boolean).slice(0, 6) : [];
    run.expanded = true;
    if (!qs.length) {
      run.issues.push("expand: reply was not JSON with a queries list");
      qs.push(...keywordQueries(run.question).slice(1));
    }
    run.pendingQueries = qs;
    run.stage = "retrieve";
    return advance(run, undefined, deps);
  }

  if (run.stage === "answer") {
    const obj = extractJson(input);
    if (!obj || typeof obj.found !== "boolean") return retry(run, deps, "the reply was not the required JSON ({found, answer, citations}).");
    if (obj.found === false) {
      if (!run.expanded) {
        deps.log?.({ t: run.now(), task: run.taskId, ev: "not_found_retry_search" });
        return needModel(run, deps, "expand", expandPrompt(run));
      }
      return finish(run, deps, { found: false, answer: "Not in your notes: the passages found do not answer this." });
    }
    const answer = String(obj.answer || "").trim();
    if (!answer) return retry(run, deps, "found was true but the answer was empty.");
    const cites = Array.isArray(obj.citations) ? obj.citations : [];
    if (!cites.length) return retry(run, deps, "no citations. Cite at least one block with a word-for-word quote.");
    const byTag = new Map(run.shown.map((b) => [b.tag, b]));
    const { ok, bad } = verifyCitations(cites, byTag);
    if (bad.length) {
      const list = bad.map((c) => `${c.id || "?"}: "${String(c.quote || "").slice(0, 60)}"`).join("; ");
      if (ok.length && run.rounds >= run.maxRounds - 1) {
        run.issues.push(`dropped unverified quotes: ${list}`);
      } else return retry(run, deps, `these quotes were not found word for word in the block cited: ${list}. Copy quotes exactly from the evidence, or cite another block.`);
    }
    if (!ok.length) return retry(run, deps, "no citation could be verified against the evidence.");
    return finish(run, deps, {
      found: true,
      answer,
      citations: ok.map((c) => {
        const b = byTag.get(String(c.id));
        return { id: b?.id || c.id, tag: c.id, path: b?.path || c.path, page: b?.page ?? c.page, quote: c.quote };
      }),
    });
  }
  return fail(run, deps, ["unknown stage"]);
}

function retry(run, deps, problem) {
  run.issues.push(problem);
  deps.log?.({ t: run.now(), task: run.taskId, ev: "check_failed", problem });
  return needModel(run, deps, "answer", answerPrompt(run, problem));
}

/**
 * In-app / local-model driver: Kula runs the loop, the engine only answers prepared steps.
 * @param {{run:any, engine:{chat:Function}, deps:any, signal?:AbortSignal, onStep?:Function}} o
 */
export async function driveWithEngine({ run, engine, deps, signal, onStep }) {
  let step = await advance(run, undefined, deps);
  while (step.status === "need_model") {
    if (signal?.aborted) throw new Error("aborted");
    onStep?.({ step: step.step, round: step.round });
    let raw = "";
    try {
      raw = await engine.chat({ system: step.prompt.system, user: step.prompt.user, json: step.prompt.json, signal, temperature: 0.1 });
    } catch (e) {
      run.issues.push(`model error: ${String(e?.message || e)}`);
      if (run.rounds >= run.maxRounds) return fail(run, deps, run.issues.slice(-2));
    }
    step = await advance(run, raw, deps);
  }
  return step;
}

/** Text a large model gets: the guide's own checklist, rules and tools (no enforced loop). */
export function guideBriefing(guide, { tier = "large" } = {}) {
  const tools = tier === "small" && guide.small_tools.length ? guide.small_tools : guide.tools;
  return { id: guide.id, title: guide.title, steps: guide.body, tools, max_rounds: guide.maxRounds };
}
