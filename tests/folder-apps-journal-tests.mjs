/**
 * C3: kulaBridge.write journals through vaultWrite; a journal failure restores bytes.
 * Run: node tests/folder-apps-journal-tests.mjs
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
const { test, finish, assert, assertEq } = createNodeHarness("folder-apps-journal");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kula-folder-app-"));
const vault = path.join(tmp, "vault");
const space = path.join(vault, "Apps", "Demo");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(space, { recursive: true });
fs.writeFileSync(path.join(space, "state.json"), '{"n":1}');

resetJournalForTests();
const token = await registerTestRoot(space);

await test("write journals Understory state.json with actor folder-app", async () => {
  const res = await bridgeOp(token, "write", { rel: "state.json", text: '{"n":2}' });
  assertEq(res.ok, true);
  assert(res.batchId, "batch id");
  assertEq(fs.readFileSync(path.join(space, "state.json"), "utf8"), '{"n":2}');
  const { entries } = await readMerged(vault, { limit: 20, order: "desc" });
  const line = entries.find((e) => e.batch_id === res.batchId);
  assert(line, "journal line");
  assertEq(line.tool, "kulaBridge");
  assertEq(line.actor?.client, "folder-app");
  assertEq(line.reason, "folder app write");
});

await test("C3: journal failure restores previous text", async () => {
  fs.writeFileSync(path.join(space, "state.json"), '{"n":3}');
  const vw = require("../electron/vaultWrite.cjs");
  const orig = vw.journalVaultWrite;
  vw.journalVaultWrite = async () => null;
  let msg = "";
  try {
    await bridgeOp(token, "write", { rel: "state.json", text: '{"n":999}' });
  } catch (e) {
    msg = String(e?.message || e);
  } finally {
    vw.journalVaultWrite = orig;
  }
  assert(/History/i.test(msg), msg);
  assertEq(fs.readFileSync(path.join(space, "state.json"), "utf8"), '{"n":3}', "previous text restored");
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
