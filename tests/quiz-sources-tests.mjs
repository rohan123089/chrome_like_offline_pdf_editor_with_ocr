/**
 * Unit checks for where Study pulls questions from (js/core/quizSources.js): choosing sources,
 * "Current screen" (follow / pin), folders, saved sets, per-context memory, and progress that
 * survives changing sources.
 * Run: node tests/quiz-sources-tests.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyProgress,
  collect,
  contextKey,
  defaultSelection,
  deleteSet,
  entryKey,
  gradeNoteQuestion,
  dedupeSources,
  linkTargetsFromNote,
  listSets,
  loadProgress,
  loadSelection,
  makeSource,
  pickFrom,
  saveQuestionProgress,
  saveSelection,
  saveSet,
  shortSourceLabel,
  statsOf,
  toggleSource,
  toCard,
  applyMapLog,
  withSource,
  withoutSource,
} from "../js/core/quizSources.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => fs.readFileSync(path.join(here, "fixtures", "quiz", name), "utf8");

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
  pending.push(async () => {
    try {
      await fn();
      passed += 1;
      console.log(`  ok  ${name}`);
    } catch (error) {
      failed += 1;
      console.log(`  FAIL ${name}\n       ${error?.stack || error}`);
    }
  });
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), _m: m };
}

/** A tiny fake vault: rel path → text. */
function fakeEnv(files, { screen = { kind: "none" }, titles = {} } = {}) {
  const reads = [];
  return {
    reads,
    readNote: async (entry) => {
      reads.push(entry.rel);
      if (!(entry.rel in files)) throw new Error("File not found");
      return { text: files[entry.rel], name: entry.rel.replace(/^.*\//, ""), entry };
    },
    folderNotes: (entry) => Object.keys(files).filter((rel) => rel.startsWith(`${entry.rel}/`)).map((rel) => ({ rootId: entry.rootId, rel })),
    findNote: async (title) => (titles[title] ? { rootId: "r1", rel: titles[title] } : null),
    screen: () => (typeof screen === "function" ? screen() : screen),
  };
}

const SET3 = fixture("set3-practice.md");
const JOURNEY = fixture("journey-stop1.md");
const E = (rel) => ({ rootId: "r1", rel });

test("makeSource builds stable ids; withSource / toggle / remove keep order", () => {
  const a = makeSource({ kind: "note", entry: E("Exam 6/Set 3.md") });
  const b = makeSource({ kind: "folder", entry: E("Exam 6") });
  let list = withSource([], a);
  list = withSource(list, b);
  list = withSource(list, { ...a, label: "Renamed" });
  assert.deepEqual(list.map((s) => s.id), [a.id, b.id]);
  assert.equal(list[0].label, "Renamed");
  list = toggleSource(list, a.id);
  assert.equal(list[0].enabled, false);
  assert.deepEqual(withoutSource(list, a.id).map((s) => s.id), [b.id]);
  assert.throws(() => makeSource({ kind: "nope" }));
  assert.equal(makeSource({ kind: "deck" }).id, "deck");
  assert.equal(makeSource({ kind: "current" }).follow, true);
  assert.equal(entryKey({ path: "C:/v/A.md" }), entryKey({ path: "c:\\v\\a.md" }));
});

test("selection is remembered per context and falls back to the last one used", () => {
  const storage = memoryStorage();
  const pdfCtx = contextKey({ pdfKey: "doc1" });
  const noteCtx = contextKey({ noteKey: "p:x" });
  assert.equal(loadSelection(storage, pdfCtx), null);
  const mine = [makeSource({ kind: "note", entry: E("a.md") })];
  saveSelection(storage, pdfCtx, mine);
  assert.deepEqual(loadSelection(storage, pdfCtx).map((s) => s.id), mine.map((s) => s.id));
  assert.deepEqual(loadSelection(storage, noteCtx).map((s) => s.id), mine.map((s) => s.id), "last-used selection is the fallback");
  const other = [makeSource({ kind: "deck" })];
  saveSelection(storage, noteCtx, other);
  assert.equal(loadSelection(storage, pdfCtx)[0].kind, "note", "the first context keeps its own");
  assert.deepEqual(defaultSelection({ hasPdf: true }).map((s) => s.kind), ["deck"]);
  assert.deepEqual(defaultSelection({ hasPdf: false, screenKind: "note" }).map((s) => s.kind), ["current"]);
  assert.deepEqual(defaultSelection({}), []);
  assert.doesNotThrow(() => saveSelection(null, "x", []));
});

test("a lecture can skip the last-used fallback and read an older key", () => {
  const storage = memoryStorage();
  const old = contextKey({ pdfKey: "id|a.pdf" });
  const stable = contextKey({ pdfKey: "a.pdf" });
  saveSelection(storage, old, [makeSource({ kind: "note", entry: E("a.md") })]);
  assert.equal(loadSelection(storage, stable, { allowLast: false }), null, "no inheriting another lecture's notes");
  assert.equal(loadSelection(storage, stable, { alt: old, allowLast: false })[0].kind, "note", "older key is migrated");
});

test("progress is kept per note, with a fallback to the older per-question save", () => {
  const storage = memoryStorage();
  const a = { from: "note", uid: "n1#h", key: "h", box: 3, right: 1, wrong: 0, last: "", due: "" };
  saveQuestionProgress(storage, a);
  const all = loadProgress(storage);
  assert.ok(all["n1#h"] && !all.h, "saved under note + question");
  const parsed = { key: "h", type: "short", prompt: "p", answer: "a", choices: [], correct: "", label: "", group: null, stepTitle: "", explanation: "", parts: [], lookBack: "", refs: [], line: 1 };
  const card = (uid, prog) => toCard(parsed, { source: { id: "s" }, note: { key: uid, name: "x", title: "x", entry: null }, ord: 1, progress: prog });
  assert.equal(card("n1", all).box, 3);
  assert.equal(card("n2", all).box, 0, "an identical question in another note starts fresh");
  assert.equal(card("n2", { h: { box: 2 } }).box, 2, "older saves still apply");
});

test("progress made via a pinned folder shows up when the same note is opened by absolute path", () => {
  const parsed = { key: "h", type: "short", prompt: "p", answer: "a", choices: [], correct: "", label: "", group: null, stepTitle: "", explanation: "", parts: [], lookBack: "", refs: [], line: 1 };
  const prog = { "r:root1:a.md#h": { box: 2, right: 1, wrong: 0, last: "", due: "" } };
  const q = toCard(parsed, { source: { id: "s" }, note: { key: "p:c:\\v\\a.md", altKey: "r:root1:a.md", name: "a", title: "a", entry: null }, ord: 1, progress: prog });
  assert.equal(q.box, 2);
  // Both routes have progress: the one with more answers wins, so nothing already done is lost.
  const both = { ...prog, "p:c:\\v\\a.md#h": { box: 4, right: 5, wrong: 1, last: "", due: "" } };
  const q2 = toCard(parsed, { source: { id: "s" }, note: { key: "p:c:\\v\\a.md", altKey: "r:root1:a.md", name: "a", title: "a", entry: null }, ord: 1, progress: both });
  assert.equal(q2.box, 4);
});

test("map log answers fill in a question Study thinks is new, and never overwrite Study's own", () => {
  const now = new Date(2026, 11, 13);
  const fresh = () => ({ box: 0, right: 0, wrong: 0, last: "", due: "" });
  const q = fresh();
  assert.equal(applyMapLog(q, { right: 2, wrong: 1, t: Date.UTC(2026, 11, 10, 18), ok: 1 }, now), true);
  assert.equal(q.box, 2);
  assert.equal(q.right, 2);
  assert.equal(q.wrong, 1);
  assert.equal(q.due, "2026-12-13");
  const known = { ...fresh(), box: 3, right: 4 };
  assert.equal(applyMapLog(known, { right: 1, wrong: 0, t: 1, ok: 1 }, now), false);
  assert.equal(known.box, 3);
  assert.equal(applyMapLog(fresh(), null, now), false);
});

test("a manual toggle clears the automatic switch-off flag", () => {
  const list = toggleSource([{ id: "a", kind: "note", enabled: false, autoOff: true }], "a");
  assert.equal(list[0].enabled, true);
  assert.equal(list[0].autoOff, undefined);
});

test("saved sets round-trip, replace by name, and never store 'current'", () => {
  const storage = memoryStorage();
  const sources = [makeSource({ kind: "folder", entry: E("Exam 6") }), makeSource({ kind: "current" }), { ...makeSource({ kind: "note", entry: E("a.md") }), enabled: false }];
  saveSet(storage, "Exam 6 – all practice sets", sources);
  let sets = listSets(storage);
  assert.equal(sets.length, 1);
  assert.deepEqual(sets[0].sources.map((s) => s.kind), ["folder", "note"]);
  assert.ok(sets[0].sources.every((s) => s.enabled));
  saveSet(storage, "exam 6 – ALL practice sets", [makeSource({ kind: "deck" })]);
  sets = listSets(storage);
  assert.equal(sets.length, 1);
  assert.equal(sets[0].sources[0].kind, "deck");
  assert.equal(listSets(saveSet(storage, "  ", sources) && storage).length, 1, "blank names are ignored");
  assert.equal(deleteSet(storage, "EXAM 6 – all practice sets").length, 0);
});

test("a note source gives one card per question with explanations and look-back data", async () => {
  const env = fakeEnv({ "Exam 6/Set 3.md": SET3 }, { titles: { "B Cell Tolerance — Anergy Versus Deletion": "Notes/B Cell Tolerance — Anergy Versus Deletion.md" } });
  const src = makeSource({ kind: "note", entry: E("Exam 6/Set 3.md") });
  const { pool, reports } = await collect({ sources: [src], env });
  assert.equal(pool.length, 10);
  assert.equal(reports[0].count, 10);
  assert.equal(reports[0].error, "");
  const q1 = pool[0];
  assert.equal(q1.from, "note");
  assert.equal(q1.sourceId, src.id);
  assert.equal(q1.order, 3);
  assert.equal(q1.correct, "B");
  assert.equal(q1.refs[0].entry.rel, "Notes/B Cell Tolerance — Anergy Versus Deletion.md");
  assert.equal(q1.refs[0].missing, false);
  assert.match(q1.parts.distractors.A, /reversed/);
  // Titles that don't resolve stay visible and are flagged.
  assert.equal(pool[5].refs[0].missing, true);
  assert.equal(new Set(pool.map((q) => q.uid)).size, 10);
});

test("comma-containing reference titles are resolved against real note names", async () => {
  const env = fakeEnv(
    { "Set 3.md": SET3 },
    { titles: { "Regulatory Cells — Tregs, Bregs, IL-10 and TGF-β": "N/Regulatory.md", "Celiac Disease, Lost Regulation and Sex Bias": "N/Celiac.md" } },
  );
  const { pool } = await collect({ sources: [makeSource({ kind: "note", entry: E("Set 3.md") })], env });
  assert.deepEqual(pool[3].refs.map((r) => [r.target, r.entry?.rel]), [["Regulatory Cells — Tregs, Bregs, IL-10 and TGF-β", "N/Regulatory.md"]]);
  assert.deepEqual(pool[9].refs.map((r) => r.target), ["Celiac Disease, Lost Regulation and Sex Bias"]);
});

test("several sources merge into one pool and keep their source tag", async () => {
  const env = fakeEnv({ "Set 3.md": SET3, "Journey/STOP 1.md": JOURNEY, "Empty.md": "# nothing here" });
  const sources = [
    makeSource({ kind: "note", entry: E("Set 3.md") }),
    makeSource({ kind: "note", entry: E("Journey/STOP 1.md") }),
    makeSource({ kind: "note", entry: E("Empty.md") }),
  ];
  const { pool, reports } = await collect({ sources, env });
  assert.equal(pool.length, 12);
  assert.deepEqual(reports.map((r) => r.count), [10, 2, 0]);
  assert.equal(reports[2].error, "No questions found.");
  assert.equal(pool.filter((q) => q.sourceId === sources[1].id).length, 2);
  assert.deepEqual(pool.map((q) => q.ord), pool.map((_, i) => i + 1));
  assert.match(pool[10].group.stop, /^STOP 1/);
  assert.equal(pool[10].type, "short");
});

test("a disabled source is listed but contributes nothing; a missing file is reported, not thrown", async () => {
  const env = fakeEnv({ "a.md": SET3 });
  const off = { ...makeSource({ kind: "note", entry: E("a.md") }), enabled: false };
  const gone = makeSource({ kind: "note", entry: E("missing.md") });
  const { pool, reports } = await collect({ sources: [off, gone], env });
  assert.equal(pool.length, 0);
  assert.equal(reports[0].count, 0);
  assert.equal(reports[0].error, "");
  assert.match(reports[1].error, /not found/i);
  assert.deepEqual(env.reads, ["missing.md"], "disabled sources are not read");
});

test("a folder source reads every note under it and skips notes without questions", async () => {
  const env = fakeEnv({ "Exam 6/Set 3.md": SET3, "Exam 6/Journey.md": JOURNEY, "Exam 6/Index.md": "# Index\n\nLinks only.", "Other/Set.md": SET3 });
  const { pool, reports } = await collect({ sources: [makeSource({ kind: "folder", entry: E("Exam 6") })], env });
  assert.equal(pool.length, 12);
  assert.equal(reports[0].notes.length, 2);
  assert.ok(!env.reads.includes("Other/Set.md"));
});

test("Current screen: the shown note is used; Follow re-resolves when the screen changes", async () => {
  let screen = { kind: "note", entry: E("Set 3.md"), name: "Set 3.md", text: SET3 };
  const env = fakeEnv({}, { screen: () => screen });
  const cur = makeSource({ kind: "current" });
  let r = await collect({ sources: [cur], env });
  assert.equal(r.pool.length, 10);
  assert.equal(r.reports[0].note, "Set 3.md");
  screen = { kind: "note", entry: E("Journey.md"), name: "Journey.md", text: JOURNEY };
  r = await collect({ sources: [cur], env });
  assert.equal(r.pool.length, 2, "follows the screen to the other note");
  screen = { kind: "none" };
  r = await collect({ sources: [cur], env });
  assert.equal(r.pool.length, 0);
  assert.equal(r.reports[0].error, "Nothing to quiz on screen.");
});

test("Current screen: an unsaved note or a PDF's text is parsed from the text on screen", async () => {
  const text = "1. Which one?\nA. Yes\nB. No\nAnswer: A\n";
  const env = fakeEnv({}, { screen: { kind: "pdf", name: "Review.pdf", text } });
  const { pool } = await collect({ sources: [makeSource({ kind: "current" })], env });
  assert.equal(pool.length, 1);
  assert.equal(pool[0].correct, "A");
  assert.equal(pool[0].sourceTitle, "Review.pdf");
});

test("deck questions are used in place so grading them still saves to the deck", async () => {
  const deckQs = [
    { id: "q1", type: "short", prompt: "P1", answer: "A1", choices: [], correct: null, box: 0, right: 0, wrong: 0, last: "", due: "", order: 1 },
    { id: "q2", type: "short", prompt: "P2", answer: "A2", choices: [], correct: null, box: 2, right: 1, wrong: 0, last: "2026-01-01", due: "2026-01-02", order: 1 },
  ];
  const env = fakeEnv({ "Set 3.md": SET3 });
  const sources = [makeSource({ kind: "deck" }), makeSource({ kind: "note", entry: E("Set 3.md") })];
  const { pool } = await collect({ sources, env, deckQuestions: () => deckQs });
  assert.equal(pool.length, 12);
  assert.strictEqual(pool[0], deckQs[0]);
  assert.equal(pool[0].from, "deck");
  assert.equal(pool[0].uid, "deck#q1");
  assert.equal(pool[2].from, "note");
});

test("progress is keyed by question, so changing sources never resets it", async () => {
  const storage = memoryStorage();
  const env = fakeEnv({ "Set 3.md": SET3, "Journey.md": JOURNEY });
  const note = makeSource({ kind: "note", entry: E("Set 3.md") });
  let { pool } = await collect({ sources: [note], env });
  gradeNoteQuestion(pool[0], false, new Date("2026-10-25T12:00:00"));
  gradeNoteQuestion(pool[1], true, new Date("2026-10-25T12:00:00"));
  saveQuestionProgress(storage, pool[0]);
  saveQuestionProgress(storage, pool[1]);
  assert.equal(pool[0].box, 1);
  assert.equal(pool[0].due, "2026-10-25");
  assert.equal(pool[1].box, 2);
  assert.equal(pool[1].due, "2026-10-26");
  // Different mix of sources, same question: progress comes back.
  ({ pool } = await collect({ sources: [makeSource({ kind: "note", entry: E("Journey.md") }), note], env, progress: loadProgress(storage) }));
  const again = pool.find((q) => q.key === pool.find((x) => x.label === "Q1").key);
  assert.equal(again.box, 1);
  assert.equal(again.wrong, 1);
  assert.equal(pool.find((q) => q.label === "Q2").box, 2);
  assert.equal(pool.find((q) => q.label === "Q3").box, 0);
  assert.deepEqual(applyProgress({ box: 0 }, null), { box: 0 });
});

test("pickFrom and statsOf follow the Due / Missed / New / All modes", async () => {
  const env = fakeEnv({ "Set 3.md": SET3 });
  const { pool } = await collect({ sources: [makeSource({ kind: "note", entry: E("Set 3.md") })], env });
  const now = new Date("2026-10-25T12:00:00");
  gradeNoteQuestion(pool[2], false, now);
  gradeNoteQuestion(pool[4], true, now);
  assert.equal(statsOf(pool, now).new, 8);
  assert.equal(statsOf(pool, now).missed, 1);
  assert.equal(statsOf(pool, now).due, 1, "only the missed card is due today");
  assert.equal(pickFrom(pool, "due", { now }).label, "Q3");
  assert.equal(pickFrom(pool, "missed", { now }).label, "Q3");
  assert.equal(pickFrom(pool, "new", { now }).label, "Q1");
  assert.equal(pickFrom(pool, "new", { now, exclude: new Set([pool[0].uid]) }).label, "Q2");
  assert.equal(pickFrom(pool, "all", { now }).label, "Q1");
  assert.equal(pickFrom([], "all", { now }), null);
});

test("dedupeSources collapses the same practice note under overlapping pins", () => {
  const a = makeSource({ kind: "note", entry: { rootId: "vault", rel: "Medical School/Practice Questions/Stop 1.md" }, label: "Exam 4 Practice Questions — Stop 1 — Headache" });
  const b = makeSource({ kind: "note", entry: { rootId: "pq", rel: "Practice Questions/Stop 1.md" }, label: "Exam 4 Practice Questions — Stop 1 — Headache" });
  const out = dedupeSources([a, b, makeSource({ kind: "current" }), makeSource({ kind: "current" })]);
  assert.equal(out.filter((s) => s.kind === "note").length, 1);
  assert.equal(out.filter((s) => s.kind === "current").length, 1);
  assert.equal(out.find((s) => s.kind === "note").entry.rel, "Practice Questions/Stop 1.md");
  assert.equal(shortSourceLabel(a, a.label), "Stop 1");
});

test("a hub note with no questions still reports the notes it links to", async () => {
  const hub = `# Exam 4 Study Journey

No questions here — open the practice sets.

## Related concepts
[[Exam 4 Practice Questions — Stop 1]] · [[Exam 4 Practice Questions — Stop 2]]

See also [[Exam 4 Index]].
`;
  const env = fakeEnv({ "Journey.md": hub });
  const { pool, reports } = await collect({ sources: [makeSource({ kind: "note", entry: E("Journey.md"), label: "Exam 4 Study Journey" })], env });
  assert.equal(pool.length, 0);
  assert.match(reports[0].error, /No questions found/);
  assert.deepEqual(reports[0].linkedTitles, [
    "Exam 4 Practice Questions — Stop 1",
    "Exam 4 Practice Questions — Stop 2",
    "Exam 4 Index",
  ]);
  assert.deepEqual(linkTargetsFromNote("See [[Alpha]] and [[Alpha]] again.", null), ["Alpha"]);
});

for (const run of pending) await run();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
