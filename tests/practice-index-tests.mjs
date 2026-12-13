/**
 * Practice Map index in the main process: opt-in bridge op, refresh on change, study decks, Tidy through the journal.
 * Run: node tests/practice-index-tests.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const { bridgeOp, registerTestRoot } = require("../electron/folderApps.cjs");
const { readMerged } = require("../electron/journal.cjs");
const { resetJournalForTests } = require("../electron/vaultWrite.cjs");
const { releaseWatchers, recordAttempt, progressForNote, seedForNote } = require("../electron/practiceIndex.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("practice-index");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-practice-"));
const vault = path.join(tmp, "vault");
const med = path.join(vault, "Medical School");
const app = path.join(med, "Practice Map");
const pq = path.join(med, "Practice Questions", "CSI");
const deckDir = path.join(med, "Course Materials", "Fall 2026", "CSI", "Exam 3");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
for (const d of [app, pq, deckDir]) fs.mkdirSync(d, { recursive: true });

const SET = `---
type: practice-questions
---
# CSI Exam 3 Stop 2 Practice Questions

1. What is the most common cause of dyspnea?
2. Which sign is typical of pulmonary embolism?

## Answers

### 1. Correct: B — Heart failure [[Approach to Dyspnea]]
### 2. Correct: A — Tachycardia [[Pulmonary Embolism]]
`;
const DECK = `---
type: study-log
---
# Deck

## Questions

### Q1 · 1st order · learning

**Q:** What is the most common life threat for dyspnea? ^q1

**A:** Pulmonary edema

**See:** [[Medical School/Topics/Pulmonology/Approach to Dyspnea]]

<!-- study id=q1 order=1 type=short page=2 box=2 right=1 wrong=1 last=2026-09-28 due=2026-09-29 added=2026-09-28 -->
`;
fs.writeFileSync(path.join(pq, "CSI Exam 3 Stop 2 Practice Questions.md"), SET);
fs.writeFileSync(path.join(deckDir, "Dyspnea - Study.md"), DECK);

resetJournalForTests();

await test("bridge refuses the practice index unless space.md opts in", async () => {
  fs.writeFileSync(path.join(app, "space.md"), "---\ntype: space\nview: x.html\n---\n");
  const token = await registerTestRoot(app);
  let msg = "";
  try { await bridgeOp(token, "practiceIndex", {}); } catch (e) { msg = String(e.message); }
  assert(/needs: practice-index/.test(msg), msg);
});

fs.writeFileSync(path.join(app, "space.md"), "---\ntype: space\nview: x.html\nneeds: practice-index\n---\n");
const token = await registerTestRoot(app);
let first;

await test("index holds the set and the study deck with their results", async () => {
  first = await bridgeOp(token, "practiceIndex", {});
  const d = JSON.parse(first.text);
  assertEq(d.sets.filter((s) => s.kind !== "deck").length, 1);
  const deck = d.sets.find((s) => s.kind === "deck");
  assert(deck, "deck set");
  assertEq(deck.cls, "CSI");
  assertEq(deck.exam, 3);
  const q = d.questions.find((x) => x.st);
  assertEq(q.st.right, 1);
  assertEq(q.st.wrong, 1);
  assertEq(d.questions.filter((x) => !x.st).length, 2);
});

await test("unchanged notes keep the same mtime (open apps don't refresh for nothing)", async () => {
  const again = await bridgeOp(token, "practiceIndex", {});
  assertEq(again.mtimeMs, first.mtimeMs);
});

await test("a changed study deck moves the index (study run -> map)", async () => {
  await new Promise((r) => setTimeout(r, 20));
  fs.writeFileSync(path.join(deckDir, "Dyspnea - Study.md"), DECK.replace("right=1 wrong=1", "right=2 wrong=1"));
  const after = await bridgeOp(token, "practiceIndex", {});
  assert(after.mtimeMs > first.mtimeMs, "mtime moved");
  assertEq(JSON.parse(after.text).questions.find((x) => x.st).st.right, 2);
});

await test("Tidy plans only missing keys, applies through the journal, and is then a no-op", async () => {
  const plan = await bridgeOp(token, "practiceTidyPlan", {});
  assertEq(plan.notes, 1);
  const res = await bridgeOp(token, "practiceTidyApply", {});
  assertEq(res.applied, 1);
  const text = fs.readFileSync(path.join(pq, "CSI Exam 3 Stop 2 Practice Questions.md"), "utf8");
  assert(/^class: CSI$/m.test(text) && /^exam: 3$/m.test(text) && /^kind: stop$/m.test(text) && /^stop: 2$/m.test(text), text.slice(0, 200));
  assert(text.includes("type: practice-questions"), "existing keys kept");
  const { entries } = await readMerged(vault, { limit: 20, order: "desc" });
  assert(entries.some((e) => e.tool === "practiceTidy"), "journal line");
  assertEq((await bridgeOp(token, "practiceTidyPlan", {})).notes, 0);
});

await test("explicit frontmatter wins over the derived class", async () => {
  const f = path.join(pq, "CSI Exam 3 Stop 2 Practice Questions.md");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("class: CSI", "class: Pharm"));
  const d = JSON.parse((await bridgeOp(token, "practiceIndex", {})).text);
  assertEq(d.sets.find((s) => s.kind !== "deck").cls, "Pharm");
});

await test("studyOpen turns map rels into absolute note paths, and refuses anything outside Practice Questions", async () => {
  const rel = "Medical School/Practice Questions/CSI/CSI Exam 3 Stop 2 Practice Questions.md";
  const res = await bridgeOp(token, "studyOpen", { rels: [rel, "Medical School/Course Materials/x.md", "../../etc/passwd.md"], replace: true });
  assertEq(res.paths.length, 1);
  assertEq(res.paths[0], path.join(pq, "CSI Exam 3 Stop 2 Practice Questions.md"));
  assertEq(res.replace, true);
  let msg = "";
  try { await bridgeOp(token, "studyOpen", { rels: ["Medical School/Course Materials/x.md"] }); } catch (e) { msg = String(e.message); }
  assert(/No practice sets/.test(msg), msg);
});

await test("a graded Study question lands in the shared record as <set>#<n>, and the map's old history is imported once", async () => {
  fs.writeFileSync(path.join(app, "space.md"), "---\ntype: space\nneeds: practice-index, progress\n---\n");
  fs.writeFileSync(path.join(app, "attempts.jsonl"), JSON.stringify({ id: "CSI/CSI Exam 3 Stop 2 Practice Questions.md#1", ok: 1, t: 1700000000000 }) + "\n");
  const note = path.join(pq, "CSI Exam 3 Stop 2 Practice Questions.md");
  assertEq((await recordAttempt({ path: note, n: "2", ok: false, t: 1700000100000 })).ok, true);
  assertEq((await recordAttempt({ path: path.join(tmp, "elsewhere.md"), n: "1", ok: true })).ok, false);
  assertEq((await recordAttempt({ path: note, n: "../x", ok: true })).ok, false);
  const p = await progressForNote(note);
  assertEq(p["2"].wrong, 1);
  assertEq(p["2"].box, 1);
  assertEq(p["1"].right, 1); // imported from attempts.jsonl
  await recordAttempt({ path: note, n: "1", ok: true, t: 1700000200000 });
  assertEq((await progressForNote(note))["1"].right, 2); // import did not run twice
  assertEq((await seedForNote(note, [{ n: "2", rec: { box: 4, right: 5, wrong: 1, last: "2026-12-01", due: "2026-12-22" } }])).seeded, 1);
  assertEq((await progressForNote(note))["2"].right, 5);
});

await test("a folder app reads and writes the same record through the bridge, and must ask for it", async () => {
  const q = "CSI/CSI Exam 3 Stop 2 Practice Questions.md#2";
  const before = (await bridgeOp(token, "progressAll", {})).states[q];
  await bridgeOp(token, "progressRecord", { id: q, ok: true });
  const after = await bridgeOp(token, "progressAll", {});
  assertEq(after.states[q].right, before.right + 1);
  assert((await bridgeOp(token, "progressRev", {})).rev === after.rev);
  await bridgeOp(token, "progressClear", { id: q });
  assertEq((await bridgeOp(token, "progressAll", {})).states[q], undefined);
  fs.writeFileSync(path.join(app, "space.md"), "---\ntype: space\n---\n");
  let msg = "";
  try { await bridgeOp(token, "progressAll", {}); } catch (e) { msg = String(e.message); }
  assert(/needs: progress/.test(msg), msg);
});

releaseWatchers(app);
fs.rmSync(tmp, { recursive: true, force: true });
finish();
process.exit(0);
