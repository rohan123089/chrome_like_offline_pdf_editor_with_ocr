/**
 * Inbox journaled move/quarantine (electron/homeFileOps.cjs inboxMoveEntries): the file moves, one
 * journal batch exists with actor, op and reason, nothing is deleted, and journalUndo puts it back.
 * Run: node tests/inbox-move-tests.mjs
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
const { test, finish, assert, assertEq } = createNodeHarness("inbox-move");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-inbox-"));
const vault = path.join(tmp, "vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(path.join(vault, "Inbox"), { recursive: true });
fs.writeFileSync(path.join(vault, "Inbox", "a.md"), "hello");
fs.writeFileSync(path.join(vault, "Inbox", "a.pdf"), "pdf");
fs.writeFileSync(path.join(vault, "Inbox", "b.md"), "bye");
ops.registerHomeRoot(vault);

await test("Keep-style move: file lands in a new folder, journaled with actor, op and reason", async () => {
  const res = await ops.inboxMoveEntries({ rootPath: vault, items: [{ rel: "Inbox/a.md", companions: ["Inbox/a.pdf"] }], destDirRel: "Keep", reason: "inbox triage: keep it" });
  assertEq(res.results[0].ok, true);
  assert(fs.existsSync(path.join(vault, "Keep", "a.md")) && fs.existsSync(path.join(vault, "Keep", "a.pdf")), "moved with companion");
  assert(res.batchId, "batch id");
  const { entries } = await readMerged(vault, { limit: 50, order: "asc" });
  const mine = entries.filter((e) => e.batch_id === res.batchId);
  assertEq(mine.length, 2);
  assertEq(mine[0].op, "move");
  assertEq(mine[0].reason, "inbox triage: keep it");
  assertEq(mine[0].actor.kind, "human");
  assertEq(mine[0].path_to, "Keep/a.md");
  const undo = await undoBatch(vault, res.batchId);
  assertEq(undo.ok, true);
  assert(fs.existsSync(path.join(vault, "Inbox", "a.md")) && !fs.existsSync(path.join(vault, "Keep", "a.md")), "undo restores");
});

await test("Quarantine: lands under _Quarantine/Inbox, op quarantine, never deleted", async () => {
  const res = await ops.inboxMoveEntries({ rootPath: vault, items: [{ rel: "Inbox/b.md" }], destDirRel: "_Quarantine/Inbox", quarantine: true, reason: "inbox triage: throw away" });
  assert(fs.existsSync(path.join(vault, "_Quarantine", "Inbox", "b.md")), "in quarantine");
  const { entries } = await readMerged(vault, { limit: 50, order: "asc" });
  assertEq(entries.find((e) => e.batch_id === res.batchId).op, "quarantine");
  assertEq((await undoBatch(vault, res.batchId)).ok, true);
  assert(fs.existsSync(path.join(vault, "Inbox", "b.md")), "undo restores");
});

await test("a taken name is numbered, never overwritten; a folder that isn't pinned is refused", async () => {
  fs.mkdirSync(path.join(vault, "School"), { recursive: true });
  fs.writeFileSync(path.join(vault, "School", "b.md"), "existing");
  const res = await ops.inboxMoveEntries({ rootPath: vault, items: [{ rel: "Inbox/b.md" }], destDirRel: "School", reason: "t" });
  assertEq(res.results[0].toRel, "School/b (2).md");
  assertEq(fs.readFileSync(path.join(vault, "School", "b.md"), "utf8"), "existing");
  let threw = false;
  try {
    await ops.inboxMoveEntries({ rootPath: tmp, items: [{ rel: "x" }], destDirRel: "y" });
  } catch {
    threw = true;
  }
  assert(threw, "refused");
});

await test("C5: journal failure puts the file back and fails honestly", async () => {
  fs.mkdirSync(path.join(vault, "Inbox"), { recursive: true });
  fs.writeFileSync(path.join(vault, "Inbox", "c5.md"), "c5");
  const vw = require("../electron/vaultWrite.cjs");
  const orig = vw.getJournal;
  vw.getJournal = () => ({
    append: async () => {
      throw new Error("forced journal fail");
    },
  });
  let msg = "";
  try {
    await ops.inboxMoveEntries({ rootPath: vault, items: [{ rel: "Inbox/c5.md" }], destDirRel: "Keep", reason: "c5" });
  } catch (e) {
    msg = String(e?.message || e);
  } finally {
    vw.getJournal = orig;
  }
  assert(/History/i.test(msg), msg);
  assert(fs.existsSync(path.join(vault, "Inbox", "c5.md")), "file put back in Inbox");
  assert(!fs.existsSync(path.join(vault, "Keep", "c5.md")), "not left in Keep");
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
