/**
 * Goal-guided task harness: guide parsing/matching, controller loop, MCP host, CLAUDE.md writer.
 * Run: node tests/guide-core-tests.mjs
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";
import { parseGuide, matchGuide, keywordQueries, createRun, advance, driveWithEngine, extractJson } from "../js/core/guideCore.js";

const requireCjs = createRequire(import.meta.url);
const host = requireCjs("../electron/guideHost.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("guide-core");

const BLOCKS = [
  { id: "blk-1", path: "Vault/Cardio.md", page: 3, text: "The sinoatrial node is the heart's natural pacemaker and sets the resting rate." },
  { id: "blk-2", path: "Vault/Cardio.md", page: 4, text: "Atrioventricular node delays the impulse so the atria can finish contracting." },
];
const mkSearch = (blocks = BLOCKS, calls = []) => async (q) => {
  calls.push(q);
  return /pacemaker|sinoatrial|node|heart/i.test(q) ? blocks : [];
};
const scripted = (replies) => {
  let i = 0;
  return { chat: async () => replies[Math.min(i++, replies.length - 1)], get used() { return i; } };
};
const good = JSON.stringify({ found: true, answer: "The sinoatrial node.", citations: [{ id: "B1", quote: "natural pacemaker and sets the resting rate" }] });
const guide = () => parseGuide(fs.readFileSync(path.join(host.STARTER_GUIDES, "answer-from-notes.md"), "utf8"), "guides-starter/answer-from-notes.md", { status: "approved" });

test("starter guide parses and matches goals", () => {
  const g = guide();
  assertEq(g.id, "answer-from-notes");
  assert(g.triggers.includes("what is") && g.pipeline.length > 0);
  assertEq(matchGuide([g], "what is the pacemaker of the heart, from my notes").guide.id, "answer-from-notes");
  assertEq(matchGuide([g], "rotate this pdf").guide, null);
  assertEq(matchGuide([{ ...g, status: "proposed" }], "what is x").guide, null, "proposed guides never match");
  assertEq(parseGuide("---\nid: r\nkind: rule\n---\nx", "r.md"), null);
});

test("keyword queries are mechanical and bounded", () => {
  const q = keywordQueries("What is the natural pacemaker of the heart?");
  assertEq(q[0], "What is the natural pacemaker of the heart?");
  assert(q.includes("natural pacemaker heart"), q.join("|"));
  assert(q.length <= 6);
});

test("happy path: one model call, citation mapped to real path/page", async () => {
  const run = createRun({ guide: guide(), goal: "what is the pacemaker", tier: "small" });
  const r = await driveWithEngine({ run, engine: scripted([good]), deps: { search: mkSearch() } });
  assertEq(r.status, "done");
  assertEq(r.result.found, true);
  assertEq(r.result.rounds, 1);
  assertEq(r.result.citations[0].path, "Vault/Cardio.md");
  assertEq(r.result.citations[0].page, 3);
});

test("invented quote is caught, model gets the exact problem, second try passes", async () => {
  const bad = JSON.stringify({ found: true, answer: "x", citations: [{ id: "B1", quote: "this sentence is not in the notes at all" }] });
  const prompts = [];
  const eng = { n: 0, chat: async ({ user }) => { prompts.push(user); return eng.n++ === 0 ? bad : good; } };
  const run = createRun({ guide: guide(), goal: "pacemaker", tier: "small" });
  const r = await driveWithEngine({ run, engine: eng, deps: { search: mkSearch() } });
  assertEq(r.status, "done");
  assertEq(r.result.rounds, 2);
  assert(/rejected/.test(prompts[1]) && /not found word for word/.test(prompts[1]), prompts[1]);
});

test("unparseable reply is retried, then round cap fails honestly with unmet", async () => {
  const run = createRun({ guide: { ...guide(), maxRounds: 3 }, goal: "pacemaker", tier: "small" });
  const r = await driveWithEngine({ run, engine: scripted(["I think it's the SA node!"]), deps: { search: mkSearch() } });
  assertEq(r.status, "failed");
  assertEq(r.result.found, false);
  assertEq(run.rounds, 3);
  assert(r.result.unmet.length > 0 && r.result.best.length > 0);
});

test("nothing found: model expands queries once, then answers 'not in your notes'", async () => {
  const calls = [];
  const eng = scripted([JSON.stringify({ queries: ["cardiac conduction", "paris landmarks"] })]);
  const run = createRun({ guide: guide(), goal: "capital of france", tier: "small" });
  const r = await driveWithEngine({ run, engine: eng, deps: { search: mkSearch(BLOCKS, calls) } });
  assertEq(r.status, "done");
  assertEq(r.result.found, false);
  assert(/Not in your notes/.test(r.result.answer));
  assert(calls.includes("cardiac conduction"), "expanded queries were searched");
});

test("model says found:false after evidence: one re-search, then not-in-notes", async () => {
  const no = JSON.stringify({ found: false, answer: "", citations: [] });
  const exp = JSON.stringify({ queries: ["conduction system"] });
  const run = createRun({ guide: guide(), goal: "pacemaker", tier: "small" });
  const r = await driveWithEngine({ run, engine: scripted([no, exp, no]), deps: { search: mkSearch() } });
  assertEq(r.status, "done");
  assertEq(r.result.found, false);
  assertEq(run.rounds, 3);
});

test("retrieval is cached across rounds", async () => {
  const calls = [];
  const bad = JSON.stringify({ found: true, answer: "x", citations: [{ id: "B9", quote: "nope nope nope nope" }] });
  const run = createRun({ guide: guide(), goal: "pacemaker", tier: "small" });
  await driveWithEngine({ run, engine: scripted([bad, bad, good]), deps: { search: mkSearch(BLOCKS, calls) } });
  assertEq(new Set(calls).size, calls.length, "no query searched twice");
});

test("small tier trims evidence", async () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, path: "n.md", page: i, text: `pacemaker passage number ${i} ` + "x".repeat(800) }));
  const run = createRun({ guide: guide(), goal: "pacemaker", tier: "small" });
  const s = await advance(run, undefined, { search: async () => many });
  assertEq(s.status, "need_model");
  assert(run.shown.length <= 5);
  assert(s.prompt.user.length < 5000);
});

test("extractJson handles fences and chatter", () => {
  assertEq(extractJson('Sure!\n```json\n{"a":1}\n```').a, 1);
  assertEq(extractJson('here {"a":2} done').a, 2);
  assertEq(extractJson("nope"), null);
});

test("host: begin_task small tier returns rules + first step; task_step finishes; log written", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "guide-host-"));
  const vault = path.join(tmp, "V");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  const deps = { search: mkSearch() };
  const out = await host.beginTask({ vault, goal: "what is the pacemaker, from my notes", tier: "small" }, deps);
  assertEq(out.guide.id, "answer-from-notes");
  assert(out.rules.length >= 1 && out.rules_version);
  assertEq(out.step.status, "need_model");
  const fin = await host.taskStep({ taskId: out.task_id, output: good }, deps);
  assertEq(fin.step.status, "done");
  const log = fs.readFileSync(path.join(vault, ".kula", "guide-runs", `${out.task_id}.jsonl`), "utf8").trim().split("\n").map(JSON.parse);
  assertEq(log[0].ev, "begin");
  assert(log.some((e) => e.ev === "search") && log.some((e) => e.ev === "done"));
  const end = await host.endTask({ taskId: out.task_id, summary: "ok" });
  assertEq(end.status, "done");
  assertEq((await host.taskStep({ taskId: out.task_id, output: "" }, deps)).error, "unknown_task");
});

test("host: large tier gets the checklist only; no match says so; vault guide overrides starter", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "guide-host-"));
  const vault = path.join(tmp, "V");
  fs.mkdirSync(path.join(vault, "Rules"), { recursive: true });
  const deps = { search: mkSearch() };
  const big = await host.beginTask({ vault, goal: "explain the pacemaker" }, deps);
  assert(big.guide.steps.includes("find_evidence") && !big.step);
  const none = await host.beginTask({ vault, goal: "rotate my pdf" }, deps);
  assertEq(none.guide, null);
  fs.writeFileSync(path.join(vault, "Rules", "answer-from-notes.md"), "---\nid: answer-from-notes\nkind: guide\nstatus: approved\ntriggers: [pacemaker]\nmax_rounds: 2\n---\nMy own steps.");
  const mine = await host.beginTask({ vault, goal: "pacemaker" }, deps);
  assertEq(mine.guide.steps, "My own steps.");
  fs.writeFileSync(path.join(vault, "Rules", "answer-from-notes.md"), "---\nid: answer-from-notes\nkind: guide\nstatus: proposed\ntriggers: [pacemaker]\n---\nUnapproved.");
  assertEq((await host.beginTask({ vault, goal: "pacemaker" }, deps)).guide, null, "a proposed override switches the guide off until approved");
});

test("CLAUDE.md / AGENTS.md writer is idempotent and keeps the user's own text", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "guide-md-"));
  fs.writeFileSync(path.join(dir, "CLAUDE.md"), "# Mine\nKeep me.\n");
  assertEq(host.writeAgentInstructions(dir).length, 2);
  const a = fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8");
  assert(a.startsWith("# Mine\nKeep me.") && a.includes("begin_task"));
  assertEq(host.writeAgentInstructions(dir).length, 0);
  assertEq(fs.readFileSync(path.join(dir, "CLAUDE.md"), "utf8"), a);
});

finish();
