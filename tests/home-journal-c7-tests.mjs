/**
 * C7: Home move/rename/trash stamp History when under a vault (.obsidian).
 * Run: node tests/home-journal-c7-tests.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";

const require = createRequire(import.meta.url);
const ops = require("../electron/homeFileOps.cjs");
const { readMerged } = require("../electron/journal.cjs");
const { undoBatch } = require("../electron/journalUndo.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("home-journal-c7");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-home-c7-"));
const vault = path.join(tmp, "vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(path.join(vault, "Notes"), { recursive: true });
fs.writeFileSync(path.join(vault, "Notes", "a.md"), "# a");
fs.writeFileSync(path.join(vault, "Notes", "b.md"), "# b");
fs.writeFileSync(path.join(vault, "Notes", "c.md"), "# c");
ops.registerHomeRoot(vault);
const trashDir = path.join(tmp, "trash");
const trash = ops.trashIntoFolder(trashDir);

await test("C7 move: journals batch and undo restores", async () => {
  fs.mkdirSync(path.join(vault, "Kept"), { recursive: true });
  const res = await ops.moveEntries({
    rootPath: vault,
    items: [{ rel: "Notes/a.md" }],
    destDirRel: "Kept",
  });
  assertEq(res.results[0].ok, true);
  assert(res.batchId, "batch id");
  assert(fs.existsSync(path.join(vault, "Kept", "a.md")));
  const { entries } = await readMerged(vault, { limit: 50, order: "asc" });
  const mine = entries.filter((e) => e.batch_id === res.batchId);
  assert(mine.length >= 1);
  assertEq(mine[0].op, "move");
  assertEq(mine[0].actor.kind, "human");
  assertEq((await undoBatch(vault, res.batchId)).ok, true);
  assert(fs.existsSync(path.join(vault, "Notes", "a.md")));
});

await test("C7 rename: journals and undoes", async () => {
  const res = await ops.renameEntry({ rootPath: vault, rel: "Notes/b.md", newName: "renamed" });
  assertEq(res.ok, true);
  assert(res.batchId, "batch id");
  assert(fs.existsSync(path.join(vault, "Notes", "renamed.md")));
  const { entries } = await readMerged(vault, { limit: 80, order: "asc" });
  assertEq(entries.find((e) => e.batch_id === res.batchId)?.op, "rename");
  assertEq((await undoBatch(vault, res.batchId)).ok, true);
  assert(fs.existsSync(path.join(vault, "Notes", "b.md")));
});

await test("C7 trash: stamps delete; file stays in trash folder", async () => {
  const res = await ops.trashEntries({ rootPath: vault, rels: ["Notes/c.md"] }, { trash });
  assertEq(res.results[0].ok, true);
  assert(res.batchId, "batch id");
  assert(!fs.existsSync(path.join(vault, "Notes", "c.md")));
  const { entries } = await readMerged(vault, { limit: 80, order: "asc" });
  const row = entries.find((e) => e.batch_id === res.batchId);
  assertEq(row?.op, "delete");
  assert(row?.removed === true);
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
