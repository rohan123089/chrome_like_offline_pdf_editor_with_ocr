/** Eval script helpers: passage loading, keyword search, scoring. Run: node tests/guide-eval-tests.mjs */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";
import { loadBlocks, makeSearch, score } from "../scripts/guide-eval.mjs";
const { test, finish, assert, assertEq } = createNodeHarness("guide-eval");

const vault = fs.mkdtempSync(path.join(os.tmpdir(), "eval-vault-"));
fs.mkdirSync(path.join(vault, "Rules"));
fs.mkdirSync(path.join(vault, ".obsidian"));
fs.writeFileSync(path.join(vault, "Cardio.md"), "---\ntags: x\n---\nThe sinoatrial node is the natural pacemaker of the heart and sets the resting rate of the whole organ.\n\nThe AV node delays conduction so that the atria finish contracting before the ventricles start.");
fs.writeFileSync(path.join(vault, "Renal.md"), "The nephron filters blood in the glomerulus and then reabsorbs water and salts along the tubule over a long path.");
fs.writeFileSync(path.join(vault, "Rules", "r.md"), "should be skipped ".repeat(10));

test("loads passages, skips Rules and hidden folders", () => {
  const b = loadBlocks(vault);
  assert(b.length >= 2 && b.every((x) => !x.path.startsWith("Rules")));
});
test("keyword search ranks the right note first", async () => {
  const s = makeSearch(loadBlocks(vault));
  assertEq((await s("what is the natural pacemaker"))[0].path, "Cardio.md");
  assertEq((await s("glomerulus filtration"))[0].path, "Renal.md");
  assertEq((await s("zzzz qqqq")).length, 0);
});
test("scoring: source, abstain, unanswerable", () => {
  const q = { question: "x", answerable: true, source: "Cardio.md" };
  assertEq(score(q, { found: true, citations: [{ path: "Cardio.md" }], verified: true }).ok, true);
  assertEq(score(q, { found: true, citations: [{ path: "Renal.md" }], verified: true }).ok, false);
  assertEq(score(q, { found: true, citations: [{ path: "Cardio.md" }], verified: false }).ok, false);
  assertEq(score({ answerable: false }, { found: false, citations: [] }).ok, true);
  assertEq(score({ answerable: false }, { found: true, citations: [{ path: "a" }] }).ok, false);
});
finish();
