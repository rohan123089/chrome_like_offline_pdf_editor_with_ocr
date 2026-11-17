/**
 * Agent journal (Wave A1): Agent/MCP note and PDF applies write `.journal/<device>/<date>.jsonl`,
 * notes get the text from before saved to `.versions/<path>/<UTC>-<batch>.md`, dryRun changes
 * nothing on disk, md_batch is one batch id, and Undo restores from the version file.
 * Run: node tests/agent-journal-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createMcpFiles } = requireCjs("../electron/mcpFiles.cjs");
const { createJournal, unifiedDiff, parseVersion, deviceName } = requireCjs("../electron/journal.cjs");
const { createMcpHost } = requireCjs("../electron/mcpServer.cjs");
const { messagesFrom } = requireCjs("../mcp/stdio-bridge.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("agent-journal");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-journal-"));
const write = (p, text = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const read = (p) => fs.readFileSync(p, "utf8");
const walk = (dir) =>
  fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : [];
const journalLines = (vault) => walk(path.join(vault, ".journal")).filter((f) => f.endsWith(".jsonl")).flatMap((f) => read(f).split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const versionsOf = (vault, rel) => walk(path.join(vault, ".versions", ...rel.split("/")));
const rejects = async (fn) => {
  try {
    await fn();
  } catch (e) {
    return e;
  }
  return null;
};

const vault = path.join(tmp, "Vault");
const course = path.join(vault, "Medical School");
const loose = path.join(tmp, "Loose");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const adrenal = path.join(course, "Adrenal.md");
const cortisol = path.join(course, "Cortisol.md");
const ADRENAL = "# Adrenal\r\n\r\n## Figures\r\n\r\nnone yet\r\n\r\n## Zones\r\n\r\nGFR\r\n";
write(adrenal, ADRENAL);
write(cortisol, "# Cortisol\n\nrises in the morning\n");
write(path.join(loose, "Scratch.md"), "# Scratch\n\nold\n");

let clock = Date.UTC(2026, 10, 13, 19, 20, 0);
const now = () => (clock += 1000);
const backupDir = path.join(tmp, "backups");
const files = createMcpFiles({ getRoots: () => [vault, loose], backupDir, now, device: "TEST PC" });
const conn = { id: "conn1", name: "Claude", folders: [] };
const actor = "Claude (conn1)";

// ---------- core helpers ----------

await test("journal core: device names are folder-safe; diffs show only what changed; version headers round-trip", async () => {
  assertEq(deviceName("ROHAN'S PC/1"), "ROHAN_S_PC_1");
  assertEq(unifiedDiff("a\nb\n", "a\nb\n"), "", "no change, no diff");
  const diff = unifiedDiff("one\ntwo\nthree\nfour\nfive\n", "one\ntwo\n3\nfour\nfive\n", "n.md");
  assert(diff.includes("-three") && diff.includes("+3") && diff.includes(" two") && !diff.includes("-one"), diff);
  const j = createJournal({ device: "d" });
  const v = await j.writeVersion(vault, adrenal, "A\r\nB\r\n", { batchId: "abc123", actor: 'He said: "hi"' });
  const parsed = parseVersion(read(v.file));
  assertEq(parsed.meta.path, "Medical School/Adrenal.md");
  assertEq(parsed.meta.batch_id, "abc123");
  assertEq(parsed.meta.actor, 'He said: "hi"');
  assert(/^\d{4}-\d\d-\d\dT/.test(parsed.meta.ts), parsed.meta.ts);
  assertEq(parsed.body, "A\r\nB\r\n", "body is exactly the old text");
  fs.rmSync(path.join(vault, ".versions"), { recursive: true, force: true });
});

// ---------- dryRun ----------

let pendingId = "";
await test("dryRun returns a diff and a pending batch id, and changes nothing on disk", async () => {
  const before = read(adrenal);
  const res = await files.mdEdit(adrenal, "none yet", "Figure 1", conn, { dryRun: true, actor });
  assert(res.dryRun && res.changed && res.batchId, JSON.stringify(res));
  assert(res.diff.includes("-none yet") && res.diff.includes("+Figure 1"), res.diff);
  assertEq(res.replaced, 1);
  assertEq(read(adrenal), before, "note untouched");
  assert(!fs.existsSync(path.join(vault, ".versions")), "no version written");
  assert(!fs.existsSync(path.join(vault, ".journal")), "nothing journaled");
  assert(!fs.existsSync(backupDir), "no backup either");
  assert(!res.backupId && !files.canUndo(res.batchId), "nothing to undo yet");
  pendingId = res.batchId;
  // The other write tools preview the same way (a new note isn't created either).
  const w = await files.mdWrite(path.join(course, "New.md"), "# New\n", conn, { dryRun: true, actor });
  assert(w.dryRun && w.created && w.diff.includes("+# New"), JSON.stringify(w));
  assert(!fs.existsSync(path.join(course, "New.md")), "new note not created");
  const a = await files.mdAppend(adrenal, "- more", conn, { dryRun: true, heading: "Figures" });
  const r = await files.mdReplaceSection(adrenal, "Zones", "zone text", conn, { dryRun: true });
  assert(a.dryRun && a.diff.includes("+- more") && r.dryRun && r.diff.includes("+zone text"), `${a.diff}\n${r.diff}`);
  assertEq(read(adrenal), before, "still untouched");
  assert(!fs.existsSync(path.join(vault, ".journal")), "still nothing journaled");
  const same = await files.mdEdit(adrenal, "none yet", "none yet", conn, { dryRun: true });
  assert(same.dryRun && !same.changed && !same.batchId, "a no-op preview has nothing pending");
});

await test("a preview can only be applied by its own connection, and not after the note changed", async () => {
  const other = await rejects(() => files.applyPending(pendingId, { id: "someone-else", folders: [] }));
  assertEq(other?.code, "not_allowed");
  const before = read(adrenal);
  fs.writeFileSync(adrenal, `${before}\r\nuser typed this\r\n`);
  const stale = await rejects(() => files.applyPending(pendingId, conn));
  assertEq(stale?.code, "stale");
  assert(!read(adrenal).includes("Figure 1"), "stale preview wrote nothing");
  fs.writeFileSync(adrenal, before);
  const gone = await rejects(() => files.applyPending("nosuchid", conn));
  assertEq(gone?.code, "not_found");
});

// ---------- apply ----------

let applied = null;
await test("apply journals the change and saves the note as it was to .versions/<path>/<UTC>-<batch>.md", async () => {
  applied = await files.applyPending(pendingId, conn);
  assertEq(applied.batchId, pendingId, "apply keeps the preview's batch id");
  assert(applied.changed && applied.backupId, JSON.stringify(applied));
  assert(read(adrenal).includes("Figure 1\r\n"), "note changed, CRLF kept");
  assertEq(files.journal.getPending(pendingId), null, "pending cleared");

  const versions = versionsOf(vault, "Medical School/Adrenal.md");
  assertEq(versions.length, 1);
  assert(new RegExp(`${pendingId}\\.md$`).test(versions[0]) && /\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-/.test(path.basename(versions[0])), versions[0]);
  const v = parseVersion(read(versions[0]));
  assertEq(v.meta.path, "Medical School/Adrenal.md");
  assertEq(v.meta.batch_id, pendingId);
  assertEq(v.meta.actor, actor);
  assertEq(v.body, ADRENAL, "the version is the old text byte for byte");

  const lines = journalLines(vault);
  assertEq(lines.length, 1);
  const l = lines[0];
  assertEq(l.batch_id, pendingId);
  assertEq(l.actor, actor);
  assertEq(l.kind, "note");
  assertEq(l.tool, "md_edit");
  assertEq(l.path, "Medical School/Adrenal.md");
  assertEq(l.version, `.versions/Medical School/Adrenal.md/${path.basename(versions[0])}`);
  assertEq(l.device, "TEST_PC");
  assertEq(l.created, false);
  assert(l.before_sha1 && l.after_sha1 && l.before_sha1 !== l.after_sha1, "hashes recorded");
  const file = walk(path.join(vault, ".journal")).filter((f) => f.endsWith(".jsonl"))[0];
  assert(file.endsWith(`${path.sep}TEST_PC${path.sep}2026-11-13.jsonl`), file);
  assert(!fs.existsSync(backupDir), "the app's backup folder isn't written for vault notes");
});

await test("Undo restores the note from its .versions file (and is journaled)", async () => {
  const u = await files.undo(applied.backupId);
  assert(u.restored, JSON.stringify(u));
  assertEq(read(adrenal), ADRENAL, "back to the old text, CRLF and all");
  assert(journalLines(vault).some((l) => l.op === "undo" && l.batch_id === pendingId && l.path === "Medical School/Adrenal.md"), "undo journaled");
  assertEq((await rejects(() => files.undo(applied.backupId)))?.code, "not_found", "one undo per change");
  // Even if the app's own backup folder is gone, the vault copy is all Undo needs.
  const res = await files.mdAppend(cortisol, "- second line", conn, { actor });
  fs.rmSync(backupDir, { recursive: true, force: true });
  await files.undo(res.backupId);
  assertEq(read(cortisol), "# Cortisol\n\nrises in the morning\n");
});

await test("creating a note is journaled with no version; undo sets it aside and nothing is deleted", async () => {
  const p = path.join(course, "Created.md");
  const res = await files.mdWrite(p, "# Created\n", conn, { actor });
  assert(res.created && !res.version, JSON.stringify(res));
  const line = journalLines(vault).find((l) => l.path === "Medical School/Created.md");
  assert(line?.created === true && line.version === "" && line.before_sha1 === "", JSON.stringify(line));
  assertEq(versionsOf(vault, "Medical School/Created.md").length, 0);
  const u = await files.undo(res.backupId);
  assert(!fs.existsSync(p) && u.movedTo && fs.existsSync(u.movedTo), "set aside, not deleted");
});

await test("a note outside any vault falls back to the app's backup folder", async () => {
  const p = path.join(loose, "Scratch.md");
  const res = await files.mdEdit(p, "old", "new", conn, { actor });
  assert(!res.version, "no .versions outside a vault");
  assert(fs.existsSync(backupDir) && walk(backupDir).some((f) => f.endsWith("Scratch.md")), "backup copy written");
  assert(!fs.existsSync(path.join(loose, ".versions")) && !fs.existsSync(path.join(loose, ".journal")), "nothing dropped next to loose notes");
  await files.undo(res.backupId);
  assertEq(read(p), "# Scratch\n\nold\n");
});

// ---------- md_batch ----------

await test("md_batch: several edits share one batch id, build on each other, and one Undo reverts them all", async () => {
  const beforeA = read(adrenal);
  const beforeC = read(cortisol);
  const lineCount = journalLines(vault).length;
  const res = await files.mdBatch(
    [
      { op: "edit", path: adrenal, find: "none yet", replace: "Figure 1" },
      { op: "append", path: adrenal, text: "- appended", heading: "Zones" },
      { op: "replace_section", path: cortisol, heading: "Cortisol", text: "peaks at 8am" },
      { op: "write", path: path.join(course, "Batch New.md"), content: "# Batch\n" },
      { op: "append", path: path.join(course, "Batch New.md"), text: "second" },
    ],
    conn,
    { actor },
  );
  assert(res.changed && res.batchId && res.backupId === res.batchId, JSON.stringify(res));
  assertEq(res.notes.length, 3, "one result per note");
  assert(read(adrenal).includes("Figure 1") && read(adrenal).includes("- appended"), "both edits to Adrenal landed");
  assertEq(read(path.join(course, "Batch New.md")), "# Batch\n\nsecond\n", "the append saw the write before it");
  const lines = journalLines(vault).slice(lineCount);
  assertEq(lines.length, 3, "one journal line per note");
  assert(lines.every((l) => l.batch_id === res.batchId && l.actor === actor && l.tool === "md_batch"), JSON.stringify(lines));
  assert(lines.find((l) => l.path.endsWith("Adrenal.md")).op === "md_edit+md_append", "ops recorded");
  assertEq(versionsOf(vault, "Medical School/Adrenal.md").filter((f) => f.endsWith(`-${res.batchId}.md`)).length, 1, "one snapshot per note per batch");
  assert(files.canUndo(res.batchId));
  const u = await files.undo(res.batchId);
  assert(u.restored && u.notes.length === 3, JSON.stringify(u));
  assertEq(read(adrenal), beforeA);
  assertEq(read(cortisol), beforeC);
  assert(!fs.existsSync(path.join(course, "Batch New.md")), "the note the batch created is set aside");
  assert(!files.canUndo(res.batchId));
});

await test("md_batch is all or nothing, and dryRun previews every note without writing", async () => {
  const beforeA = read(adrenal);
  const lineCount = journalLines(vault).length;
  const bad = await rejects(() =>
    files.mdBatch(
      [
        { op: "edit", path: adrenal, find: "none yet", replace: "X" },
        { op: "edit", path: cortisol, find: "no such text", replace: "Y" },
      ],
      conn,
      { actor },
    ),
  );
  assertEq(bad?.code, "no_match");
  assert(/Edit 2 of 2/.test(bad.message) && /nothing was changed/.test(bad.message), bad.message);
  assertEq(read(adrenal), beforeA, "the first edit wasn't written");
  assertEq(journalLines(vault).length, lineCount, "nothing journaled for a failed batch");

  const edits = [
    { op: "edit", path: adrenal, find: "none yet", replace: "Figure 2" },
    { op: "append", path: cortisol, text: "- batched" },
  ];
  const dry = await files.mdBatch(edits, conn, { dryRun: true, actor });
  assert(dry.dryRun && dry.batchId && dry.notes.length === 2 && dry.notes.every((n) => n.diff), JSON.stringify(dry));
  assertEq(read(adrenal), beforeA, "dryRun wrote nothing");
  assertEq(journalLines(vault).length, lineCount, "dryRun journaled nothing");
  const done = await files.applyPending(dry.batchId, conn);
  assertEq(done.batchId, dry.batchId);
  assertEq(done.backupId, dry.batchId, "one Undo for the applied batch");
  assert(read(adrenal).includes("Figure 2") && read(cortisol).includes("- batched"), "applied");
  await files.undo(done.backupId);
  assertEq(read(adrenal), beforeA);
});

// ---------- PDFs ----------

await test("PDF annotation changes are journaled as a line only (no .versions, no .md)", async () => {
  const pdf = path.join(course, "Lecture.pdf");
  write(pdf, "%PDF-1.4");
  const before = walk(vault).filter((f) => !f.includes(`${path.sep}.journal${path.sep}`) && !f.includes(`${path.sep}.versions${path.sep}`)).sort();
  const out = await files.journalPdf(pdf, { actor, tool: "pdf_highlight", summary: "highlighted on p. 3", detail: { ids: ["a1"], pages: [3] } });
  assert(out?.batchId, "journaled");
  const line = journalLines(vault).find((l) => l.kind === "pdf");
  assertEq(line.path, "Medical School/Lecture.pdf");
  assertEq(line.tool, "pdf_highlight");
  assertEq(line.actor, actor);
  assertEq(line.batch_id, out.batchId);
  assertEq(line.detail.pages[0], 3);
  assert(!versionsOf(vault, "Medical School/Lecture.pdf").length && !fs.existsSync(path.join(vault, ".versions", "Medical School", "Lecture.pdf")), "no version for a PDF");
  const after = walk(vault).filter((f) => !f.includes(`${path.sep}.journal${path.sep}`) && !f.includes(`${path.sep}.versions${path.sep}`)).sort();
  assertEq(after.join("|"), before.join("|"), "no stand-in .md or other file");
  assertEq(await files.journalPdf("relative.pdf", { actor }), null, "needs an absolute path");
  assertEq(await files.journalPdf(path.join(loose, "x.pdf"), { actor }), null, "outside a vault there's no journal yet");
});

// ---------- through the MCP tools ----------

const userData = path.join(tmp, "userData");
write(path.join(userData, "mcp-settings.json"), JSON.stringify({ enabled: true, port: 47932, extraRoots: [course] }));
const pdfPath = path.join(course, "Lecture.pdf");
const events = [];
const host = createMcpHost({
  userDataDir: userData,
  exePath: "",
  version: "9.9.9",
  bridgeScript: path.join(ROOT, "mcp", "stdio-bridge.cjs"),
  bridgeExe: process.execPath,
  notify: (e) => events.push(e),
  renderer: async (method, params) => {
    if (method === "pdf.highlight") return { path: pdfPath, pages: [3], ids: ["h1"], highlighted: [params.quote] };
    throw new Error(`fake editor: ${method}`);
  },
});
await host.start();
const mconn = host.store.create({ name: "Test client" });
const url = host.status().url;
async function rpc(body, session = "") {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${mconn.secret}`, ...(session ? { "mcp-session-id": session } : {}) },
    body: JSON.stringify(body),
  });
  return { res, msgs: await messagesFrom(res) };
}
const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "journal-tests", version: "1" } } });
const session = init.res.headers.get("mcp-session-id");
await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, session);
let id = 10;
const call = async (name, args) => (await rpc({ jsonrpc: "2.0", id: (id += 1), method: "tools/call", params: { name, arguments: args } }, session)).msgs[0].result;
const out = (r) => JSON.parse(r.content[0].text);
const hostLines = () => journalLines(vault);

await test("tools: md_edit dryRun previews, md_apply writes, the journal names the connection", async () => {
  const before = read(adrenal);
  const lineCount = hostLines().length;
  const pre = await call("md_edit", { path: adrenal, find: "none yet", replace: "Figure 9", dryRun: true });
  assert(!pre.isError, JSON.stringify(pre));
  const p = out(pre);
  assert(p.dryRun && p.batchId && p.diff.includes("+Figure 9"), JSON.stringify(p));
  assertEq(read(adrenal), before, "nothing written");
  assertEq(hostLines().length, lineCount);
  assert(!events.some((e) => e.type === "note-changed"), "no toast for a preview");
  const res = await call("md_apply", { batchId: p.batchId });
  assert(!res.isError, JSON.stringify(res));
  assert(read(adrenal).includes("Figure 9"), "applied");
  const line = hostLines().find((l) => l.batch_id === p.batchId);
  assert(line && line.actor === `Test client (${mconn.id})` && line.path === "Medical School/Adrenal.md", JSON.stringify(line));
  const toast = events.find((e) => e.type === "note-changed");
  assert(toast?.backupId, "toast with an Undo id");
  await host.files.undo(toast.backupId);
  assertEq(read(adrenal), before, "undo from the version file");
  const row = host.store.activity({ id: mconn.id })[0];
  assertEq(row.tool, "md_apply");
  const again = await call("md_apply", { batchId: p.batchId });
  assert(again.isError && /\[not_found\]/.test(again.content[0].text), "can't apply twice");
});

await test("tools: md_batch applies several edits as one change with one Undo", async () => {
  const before = read(adrenal);
  events.length = 0;
  const res = await call("md_batch", {
    edits: [
      { op: "edit", path: adrenal, find: "none yet", replace: "Figure 3" },
      { op: "append", path: cortisol, text: "- via batch" },
    ],
  });
  assert(!res.isError, JSON.stringify(res));
  const r = out(res);
  assert(r.changed && r.batchId && r.notes.length === 2, JSON.stringify(r));
  assertEq(events.filter((e) => e.type === "note-changed").length, 1, "one toast for the batch");
  assertEq(hostLines().filter((l) => l.batch_id === r.batchId).length, 2);
  const toast = events.find((e) => e.type === "note-changed");
  assertEq(toast.backupId, r.batchId, "the toast's Undo covers the batch");
  await host.files.undo(toast.backupId);
  assertEq(read(adrenal), before);
  const bad = await call("md_batch", { edits: [{ op: "edit", path: adrenal, find: "zzz", replace: "y" }] });
  assert(bad.isError && /\[no_match\]/.test(bad.content[0].text), bad.content?.[0]?.text);
});

await test("tools: a PDF highlight leaves a journal line", async () => {
  const res = await call("pdf_highlight", { quote: "cortisol", page: 3 });
  assert(!res.isError, JSON.stringify(res));
  const line = hostLines().find((l) => l.kind === "pdf" && l.tool === "pdf_highlight" && l.actor.startsWith("Test client"));
  assert(line && line.path === "Medical School/Lecture.pdf" && line.detail.ids[0] === "h1", JSON.stringify(line));
});

await host.stop();
host.store.flush();
fs.rmSync(tmp, { recursive: true, force: true });

finish();
