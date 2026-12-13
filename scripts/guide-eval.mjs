#!/usr/bin/env node
/**
 * Does the guide loop lift a small local model? Runs the same questions three ways and scores them in code.
 *
 *   node scripts/guide-eval.mjs make  --vault <vault> [--n 20] [--model qwen3:4b]   write eval/questions.json
 *   node scripts/guide-eval.mjs run   --vault <vault> [--model qwen3:4b] [--large claude-sonnet-5-5]
 *
 * Modes: alone (one prompt with the top passages, no checks), loop (Kula's controller), large (Anthropic API,
 * only if ANTHROPIC_API_KEY is set). Retrieval here is a plain keyword (BM25) search over the vault's .md files so
 * the script runs without the app; it is the same for all three modes, so the comparison is fair.
 * Questions: `make` has the model write a question from a random passage (that passage is the expected source),
 * plus unanswerable questions that must get "not in your notes". Edit eval/questions.json freely.
 * Scores: source = cited the expected note; verified = every citation quote is word for word in the evidence;
 * unanswerable = said "not in your notes" instead of inventing. A wrong-but-verified answer still counts as verified,
 * so read the printed answers too.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRun, driveWithEngine, extractJson, parseGuide } from "../js/core/guideCore.js";
import { verifyCitations } from "../js/core/askSearch.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QFILE = path.join(ROOT, "eval", "questions.json");
const SKIP = /^(\.|_Quarantine|Rules|Destinations|node_modules|Attachments)/i;

export function loadBlocks(vault) {
  const blocks = [];
  const walk = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.test(e.name)) continue;
      const abs = path.join(dir, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(abs, r);
      else if (/\.md$/i.test(e.name)) {
        let cur = "";
        let n = 0;
        const flush = () => {
          if (cur.trim().length > 80) blocks.push({ id: `${r}#${n++}`, path: r, page: "", text: cur.trim().slice(0, 1200) });
          cur = "";
        };
        for (const para of fs.readFileSync(abs, "utf8").replace(/^---[\s\S]*?\n---\n/, "").split(/\n\s*\n/)) {
          if (cur.length + para.length > 900) flush();
          cur += (cur ? "\n\n" : "") + para;
        }
        flush();
      }
    }
  };
  walk(vault, "");
  return blocks;
}

const STOP = new Set("the and for are was were that this with from have has had not but you your can will its into than then what which who how why when where does did about also been being their there they them these those such over under between each other more most some any all one two out off only own same too very just may might must should would could".split(" "));
const tok = (s) => (String(s).toLowerCase().match(/[a-z0-9][a-z0-9'-]{2,}/g) || []).filter((w) => !STOP.has(w));

export function makeSearch(blocks, limit = 8) {
  const docs = blocks.map((b) => tok(b.text));
  const df = new Map();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  const avg = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  const N = docs.length;
  return async (query) => {
    const q = [...new Set(tok(query))];
    const scored = [];
    docs.forEach((d, i) => {
      const tf = new Map();
      for (const w of d) tf.set(w, (tf.get(w) || 0) + 1);
      let s = 0;
      for (const w of q) {
        const f = tf.get(w);
        if (!f) continue;
        const idf = Math.log(1 + (N - df.get(w) + 0.5) / (df.get(w) + 0.5));
        s += (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.length) / avg));
      }
      if (s > 0) scored.push([s, i]);
    });
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, limit).map(([, i]) => blocks[i]);
  };
}

export function ollamaEngine(model, base = "http://127.0.0.1:11434") {
  return {
    model,
    async chat({ system, user, json, temperature = 0.1 }) {
      const res = await fetch(`${base}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          think: false,
          keep_alive: "15m",
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          options: { num_ctx: 4096, temperature },
          ...(json ? { format: "json" } : {}),
        }),
      });
      if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return (await res.json()).message?.content || "";
    },
  };
}

export function claudeEngine(model, key) {
  return {
    model,
    async chat({ system, user, temperature = 0.1 }) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model, max_tokens: 1024, temperature, system, messages: [{ role: "user", content: user }] }),
      });
      if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return (await res.json()).content?.map((c) => c.text || "").join("") || "";
    },
  };
}

/** Score one result against a question. */
export function score(q, res) {
  const cites = res.citations || [];
  const notIn = !res.found;
  if (!q.answerable) return { ok: notIn, source: null, verified: null, abstained: notIn };
  const source = cites.some((c) => String(c.path) === q.source);
  return { ok: Boolean(res.found && source && res.verified !== false), source, verified: res.verified, abstained: notIn };
}

async function runAlone(q, engine, search) {
  const blocks = (await search(q.question)).slice(0, 5).map((b, i) => ({ ...b, tag: `B${i + 1}` }));
  const ev = blocks.map((b) => `[${b.tag} · ${b.path}]\n${b.text.slice(0, 900)}`).join("\n\n");
  const raw = await engine.chat({
    system: `Answer the question using the evidence blocks. Reply with JSON only: {"found": true, "answer": "...", "citations": [{"id": "B1", "quote": "exact words from the block"}]} or {"found": false, "answer": "", "citations": []} if the blocks do not answer it.`,
    user: `Evidence:\n${ev}\n\nQuestion: ${q.question}`,
    json: true,
  });
  const obj = extractJson(raw);
  if (!obj || typeof obj.found !== "boolean") return { found: false, answer: "(unparseable reply)", citations: [], verified: false, rounds: 1 };
  const byTag = new Map(blocks.map((b) => [b.tag, b]));
  const { ok, bad } = verifyCitations(obj.citations || [], byTag);
  const cites = (obj.citations || []).map((c) => ({ path: byTag.get(String(c.id))?.path, quote: c.quote }));
  return { found: obj.found, answer: String(obj.answer || ""), citations: cites, verified: obj.found ? ok.length > 0 && bad.length === 0 : null, rounds: 1 };
}

async function runLoop(q, engine, search, guide, tier) {
  const run = createRun({ guide, goal: q.question, tier });
  const r = await driveWithEngine({ run, engine, deps: { search } });
  return { found: r.result.found, answer: r.result.answer, citations: r.result.citations, verified: r.result.found ? true : null, rounds: r.result.rounds, failed: r.status === "failed" };
}

async function makeQuestions({ vault, n, engine }) {
  const blocks = loadBlocks(vault).filter((b) => b.text.length > 250);
  const rnd = (() => { let s = 7; return () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296); })();
  const picked = new Map();
  while (picked.size < Math.min(n, blocks.length)) { const b = blocks[Math.floor(rnd() * blocks.length)]; picked.set(b.path, b); }
  const out = [];
  for (const b of picked.values()) {
    const raw = await engine.chat({
      system: `Write one specific study question that is answered by the passage. Do not mention "the passage". Reply with JSON only: {"question": "..."}`,
      user: b.text,
      json: true,
    });
    const qq = extractJson(raw)?.question;
    if (qq) out.push({ question: String(qq), answerable: true, source: b.path });
  }
  for (const question of ["What is the capital of Australia's smallest state by area?", "Who won the 1987 Wimbledon men's singles final?", "What is the boiling point of mercury in Kelvin?", "How many moons does Neptune have according to the latest census?"]) out.push({ question, answerable: false });
  fs.mkdirSync(path.dirname(QFILE), { recursive: true });
  fs.writeFileSync(QFILE, JSON.stringify(out, null, 2));
  console.log(`Wrote ${out.length} questions to ${QFILE} (${out.filter((x) => x.answerable).length} answerable). Edit them if any look wrong, then run.`);
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
  const vault = opt("vault", "");
  if (!["make", "run"].includes(cmd) || !vault || !fs.existsSync(vault)) {
    console.log("Usage:\n  node scripts/guide-eval.mjs make --vault <vault> [--n 20] [--model qwen3:4b]\n  node scripts/guide-eval.mjs run  --vault <vault> [--model qwen3:4b] [--large claude-sonnet-5-5]");
    process.exit(1);
  }
  const model = opt("model", "qwen3:4b");
  const small = ollamaEngine(model);
  if (cmd === "make") return makeQuestions({ vault, n: Number(opt("n", 20)), engine: small });

  const questions = JSON.parse(fs.readFileSync(QFILE, "utf8"));
  const blocks = loadBlocks(vault);
  const search = makeSearch(blocks);
  const guide = parseGuide(fs.readFileSync(path.join(ROOT, "agent", "guides-starter", "answer-from-notes.md"), "utf8"), "answer-from-notes.md", { status: "approved" });
  const key = process.env.ANTHROPIC_API_KEY;
  const modes = [
    ["small alone", (q) => runAlone(q, small, search)],
    ["small + loop", (q) => runLoop(q, small, search, guide, "small")],
    ...(key ? [[`large (${opt("large", "claude-sonnet-5-5")}) alone`, (q) => runAlone(q, claudeEngine(opt("large", "claude-sonnet-5-5"), key), search)]] : []),
  ];
  console.log(`${blocks.length} passages, ${questions.length} questions, small model ${model}${key ? "" : " (set ANTHROPIC_API_KEY to add the large model)"}\n`);
  const report = [];
  for (const [name, fn] of modes) {
    let ok = 0, ans = 0, ansOk = 0, un = 0, unOk = 0, verified = 0, rounds = 0, ms = Date.now();
    const rows = [];
    for (const q of questions) {
      let res;
      try { res = await fn(q); } catch (e) { res = { found: false, answer: `(error: ${e.message})`, citations: [], verified: false, rounds: 0 }; }
      const s = score(q, res);
      rounds += res.rounds || 0;
      if (q.answerable) { ans++; if (s.ok) ansOk++; if (res.verified) verified++; } else { un++; if (s.ok) unOk++; }
      rows.push({ question: q.question, expected: q.source || "(not in notes)", ok: s.ok, found: res.found, answer: String(res.answer).slice(0, 200), cited: (res.citations || []).map((c) => c.path) });
    }
    ms = Date.now() - ms;
    report.push({ mode: name, answerableCorrectSource: `${ansOk}/${ans}`, quotesVerified: `${verified}/${ans}`, abstainedOnUnanswerable: `${unOk}/${un}`, modelCalls: rounds, seconds: Math.round(ms / 1000), rows });
    console.log(`${name.padEnd(34)} right source ${ansOk}/${ans} · verified quotes ${verified}/${ans} · said "not in notes" correctly ${unOk}/${un} · ${rounds} model calls · ${Math.round(ms / 1000)}s`);
  }
  const out = path.join(ROOT, "eval", `results-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`\nPer-question answers: ${out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
