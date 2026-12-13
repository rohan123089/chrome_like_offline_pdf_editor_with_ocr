/**
 * Goal-guided tasks for MCP clients (and the in-app harness): loads guides, picks one for a goal,
 * runs the shared controller in js/core/guideCore.js, logs every round, writes CLAUDE.md/AGENTS.md.
 * Guides: agent/guides-starter/*.md plus vault Rules/*.md with `kind: guide` (same slug replaces a starter).
 */
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const rs = require("./rulesStore.cjs");

const CORE_URL = pathToFileURL(path.join(__dirname, "..", "js", "core", "guideCore.js")).href;
const STARTER_GUIDES = path.join(__dirname, "..", "agent", "guides-starter");
const STARTER_RULES = path.join(__dirname, "..", "agent", "rules-starter");
const RUN_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_RUNS = 50;

let coreMod = null;
async function core() {
  if (!coreMod) coreMod = await import(CORE_URL);
  return coreMod;
}

/** @type {Map<string, {run:any, vault:string, started:number, logFile:string}>} */
const runs = new Map();

function prune(now = Date.now()) {
  for (const [id, r] of runs) if (now - r.started > RUN_TTL_MS) runs.delete(id);
  while (runs.size > MAX_RUNS) runs.delete(runs.keys().next().value);
}

async function loadGuides(vaultRoot) {
  const c = await core();
  const out = new Map();
  if (fs.existsSync(STARTER_GUIDES)) {
    for (const f of fs.readdirSync(STARTER_GUIDES).filter((n) => n.endsWith(".md")).sort()) {
      const g = c.parseGuide(fs.readFileSync(path.join(STARTER_GUIDES, f), "utf8"), `guides-starter/${f}`, { status: "approved", source: "starter" });
      if (g) out.set(g.id, g);
    }
  }
  const dir = vaultRoot ? path.join(vaultRoot, rs.RULES_DIR) : "";
  if (dir && fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".md")).sort()) {
      const g = c.parseGuide(fs.readFileSync(path.join(dir, f), "utf8"), `${rs.RULES_DIR}/${f}`);
      if (g) out.set(g.id, g);
    }
  }
  return [...out.values()];
}

function appendLog(logFile, entry) {
  if (!logFile) return;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, JSON.stringify(entry) + "\n");
  } catch {
    /* logging must never break a task */
  }
}

/** Approved rules that apply to every task (same set rules_list returns with no filter). */
async function rulesFor(vaultRoot) {
  const rules = await rs.loadRules(vaultRoot, { starterDir: STARTER_RULES });
  const matched = rules.filter((r) => r.status === "approved" && (!r.kind || r.kind === "rule"));
  return { rulesVersion: rs.rulesVersion(matched), rules: matched.map((r) => ({ id: r.id, title: r.title, body: r.body.slice(0, 1200) })) };
}

/**
 * @param {{vault:string, goal:string, question?:string, tier?:string}} o
 * @param {{search:(q:string)=>Promise<any[]>}} deps
 */
async function beginTask(o, deps) {
  const c = await core();
  prune();
  const tier = c.normalizeTier(o.tier);
  const goal = String(o.goal || "").trim();
  const guides = await loadGuides(o.vault);
  const { guide, others } = c.matchGuide(guides, goal);
  const { rulesVersion, rules } = await rulesFor(o.vault);
  const base = { rules_version: rulesVersion, rules, tier };
  if (!guide) {
    return {
      ...base,
      guide: null,
      next: `No guide matches this goal yet. Follow the rules above. Available guides: ${guides.filter((g) => g.status === "approved").map((g) => g.id).join(", ") || "none"}. When you finish, call end_task with a short summary; if a guide would have helped, propose one with rules_propose (kind: guide).`,
    };
  }
  const run = c.createRun({ guide, goal, question: o.question || goal, tier });
  const logFile = o.vault ? path.join(o.vault, ".kula", "guide-runs", `${run.taskId}.jsonl`) : "";
  const entry = { run, vault: o.vault, started: Date.now(), logFile };
  runs.set(run.taskId, entry);
  appendLog(logFile, { t: Date.now(), task: run.taskId, ev: "begin", guide: guide.id, tier, goal, rules_version: rulesVersion });
  const out = { ...base, task_id: run.taskId, guide: c.guideBriefing(guide, { tier }), other_guides: others };
  if (tier === "large") {
    out.next = `Follow the steps above with the listed tools. When done, call end_task with task_id and a short summary. (Kula checks nothing for you at this tier; check your own quotes.)`;
    return out;
  }
  const step = await c.advance(run, undefined, { search: deps.search, log: (e) => appendLog(logFile, e) });
  out.mode = "controller";
  out.step = step;
  out.next = nextText(step);
  return out;
}

function nextText(step) {
  if (step.status === "need_model") return `Do this step now: answer the prompt in step.prompt, then call task_step with task_id and your raw reply as output. Round ${step.round} of ${step.max_rounds}.`;
  if (step.status === "done") return "Done. Give the user result.answer with its citations, then call end_task.";
  return "The checks did not pass within the round limit. Tell the user what is unmet (result.unmet), show result.best, and call end_task.";
}

async function taskStep({ taskId, output }, deps) {
  const c = await core();
  const r = runs.get(String(taskId || ""));
  if (!r) return { error: "unknown_task", message: "No running controller task with that id (it may have expired). Call begin_task again." };
  const step = await c.advance(r.run, String(output ?? ""), { search: deps.search, log: (e) => appendLog(r.logFile, e) });
  return { task_id: r.run.taskId, step, next: nextText(step) };
}

async function endTask({ taskId, summary }) {
  const r = runs.get(String(taskId || ""));
  if (r) {
    appendLog(r.logFile, { t: Date.now(), task: r.run.taskId, ev: "end", status: r.run.status, rounds: r.run.rounds, summary: String(summary || "").slice(0, 1000) });
    runs.delete(r.run.taskId);
    return { ok: true, status: r.run.status, rounds: r.run.rounds, next: "Task closed." };
  }
  return { ok: true, status: "unknown", next: "No controller state for that id (large-tier tasks keep none). Task closed." };
}

const MARK_START = "<!-- kula-guides:start -->";
const MARK_END = "<!-- kula-guides:end -->";
const INSTRUCTION_BODY = `${MARK_START}
## Working with Kula

This folder is a Kula vault. Kula's MCP server gives you tools for it.

1. Before you start a task, call \`begin_task\` with the user's goal (for example "answer a question from my notes", "make practice questions").
2. Follow the rules and the guide it returns. If it returns \`step\`, do only that step and send your reply with \`task_step\`.
3. Cite the user's notes for every claim. If the notes do not have the answer, say so.
4. When done, call \`end_task\` with a short summary.
5. If you hit a snag a rule would have prevented, propose it with \`rules_propose\`. The user approves it in Kula.
${MARK_END}
`;

/** Write/refresh the Kula block in CLAUDE.md and AGENTS.md of a folder; the rest of the file is left alone. */
function writeAgentInstructions(folder) {
  const written = [];
  for (const name of ["CLAUDE.md", "AGENTS.md"]) {
    const file = path.join(folder, name);
    let cur = "";
    try {
      cur = fs.readFileSync(file, "utf8");
    } catch {
      /* new file */
    }
    const a = cur.indexOf(MARK_START);
    const b = cur.indexOf(MARK_END);
    let next;
    if (a >= 0 && b > a) next = cur.slice(0, a) + INSTRUCTION_BODY.trimEnd() + cur.slice(b + MARK_END.length);
    else next = cur ? cur.replace(/\s*$/, "\n\n") + INSTRUCTION_BODY : INSTRUCTION_BODY;
    if (next !== cur) {
      fs.writeFileSync(file, next, "utf8");
      written.push(name);
    }
  }
  return written;
}

module.exports = { beginTask, taskStep, endTask, loadGuides, writeAgentInstructions, runs, STARTER_GUIDES };
