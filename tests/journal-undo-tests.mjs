/**
 * J2: before/after blobs (`.journal/blobs/<sha256>`), durable batch undo (journalUndo.cjs),
 * multi-device journal read, journal health, and the journal-* IPC api (journalHost.cjs).
 * Run: node tests/journal-undo-tests.mjs
 */

import { createRequire, Module } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "journal-undo-"));
const userData = path.join(tmp, "userData");
fs.mkdirSync(userData, { recursive: true });
const electronStub = { app: { getPath: () => userData }, ipcMain: { handle() {} }, dialog: {} };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return electronStub;
  return origLoad.call(this, request, parent, isMain);
};

const J = requireCjs("../electron/journal.cjs");
const { createJournal, putBlob, getBlob, readMerged, health, resetHealthForTests, sha256 } = J;
const { recordWrite, resetJournalForTests } = requireCjs("../electron/vaultWrite.cjs");
const { undoBatch, historyFor, lastAiBatch, versionText, restoreVersion, QUARANTINE_DIR } = requireCjs("../electron/journalUndo.cjs");
const { createMcpFiles } = requireCjs("../electron/mcpFiles.cjs");
const { registerJournalIpc, preloadApi } = requireCjs("../electron/journalHost.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("journal-undo");

const write = (p, text = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const read = (p) => fs.readFileSync(p, "utf8");
const bytes = (p) => fs.readFileSync(p);
const walk = (dir) =>
  fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : [];
const journalLines = (vault) =>
  walk(path.join(vault, ".journal"))
    .filter((f) => f.endsWith(".jsonl"))
    .flatMap((f) => read(f).split("\n").filter(Boolean).map((l) => JSON.parse(l)));
const blobFiles = (vault) => walk(path.join(vault, ".journal", "blobs"));

const vault = path.join(tmp, "Vault");
const course = path.join(vault, "Course");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
fs.mkdirSync(course, { recursive: true });

let clock = Date.UTC(2026, 10, 16, 9, 0, 0);
const now = () => (clock += 1000);
resetJournalForTests();
resetHealthForTests();
const backupDir = path.join(tmp, "backups");
const conn = { id: "c1", name: "Claude", folders: [] };
const actor = "Claude (c1)";
const makeFiles = () => createMcpFiles({ getRoots: () => [vault], backupDir, now, device: "PC One" });

await test("blobs: flat .journal/blobs/<sha256>, written once, read back exactly", async () => {
  const text = "# héllo\r\nworld\r\n";
  const h = await putBlob(vault, text);
  assertEq(h, crypto.createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex"));
  assertEq(h, sha256(Buffer.from(text, "utf8")));
  const file = path.join(vault, ".journal", "blobs", h);
  assert(fs.existsSync(file), "flat blob file");
  const mtime = fs.statSync(file).mtimeMs;
  assertEq(await putBlob(vault, text), h, "same hash again");
  assertEq(fs.statSync(file).mtimeMs, mtime, "existing blob not rewritten");
  assertEq(await getBlob(vault, h), text);
  assertEq(await getBlob(vault, "../../etc"), null, "only sha256 names");
  assert(!blobFiles(vault).some((f) => f.endsWith(".tmp")), "no temp files left");
});

await test("recordWrite (UI) stores before + after blobs and journals base_hash / new_hash", async () => {
  const note = path.join(course, "Ui.md");
  write(note, "after ui\n");
  const out = await recordWrite({ vaultRoot: vault, absPath: note, before: "before ui\n", after: "after ui\n", client: "app-ui", tool: "note_editor", journal: createJournal({ device: "PC One", now }) });
  const line = journalLines(vault).find((l) => l.batch_id === out.batchId);
  assertEq(line.base_hash, sha256(Buffer.from("before ui\n")));
  assertEq(line.new_hash, sha256(Buffer.from("after ui\n")));
  assert(line.before_sha1 && line.after_sha1, "sha1 fields kept");
  assertEq(await getBlob(vault, line.base_hash), "before ui\n");
  assertEq(await getBlob(vault, line.new_hash), "after ui\n");
  // created: no before blob
  const created = path.join(course, "UiNew.md");
  write(created, "fresh\n");
  const out2 = await recordWrite({ vaultRoot: vault, absPath: created, before: null, after: "fresh\n", created: true, journal: createJournal({ device: "PC One", now }) });
  const line2 = journalLines(vault).find((l) => l.batch_id === out2.batchId);
  assertEq(line2.base_hash, "");
  assert(line2.new_hash, "after blob for a created note");
});

await test("UI write undo after a restart: restores the before blob", async () => {
  const note = path.join(course, "UiUndo.md");
  write(note, "v1\n");
  write(note, "v2\n");
  const out = await recordWrite({ vaultRoot: vault, absPath: note, before: "v1\n", after: "v2\n", journal: createJournal({ device: "PC One", now }) });
  const res = await undoBatch(vault, out.batchId, { journal: createJournal({ device: "PC One", now }) });
  assert(res.ok && res.restored.length === 1, JSON.stringify(res));
  assertEq(read(note), "v1\n");
});

await test("round trip byte for byte: MCP batch, then undo after a restart (fresh createMcpFiles)", async () => {
  const a = path.join(course, "Adrenal.md");
  const b = path.join(course, "Cortisol.md");
  const A = "# Adrenal\r\n\r\n## Zones\r\n\r\nGFR\r\n";
  const B = "# Cortisol\n\nmorning\n";
  write(a, A);
  write(b, B);
  const files = makeFiles();
  const res = await files.mdBatch(
    [
      { op: "edit", path: a, find: "GFR", replace: "glomerulosa, fasciculata, reticularis" },
      { op: "append", path: b, text: "- peaks at 8am" },
    ],
    conn,
    { actor },
  );
  assert(res.changed && res.batchId, JSON.stringify(res));
  const lines = journalLines(vault).filter((l) => l.batch_id === res.batchId);
  assertEq(lines.length, 2);
  for (const l of lines) assert(/^[0-9a-f]{64}$/.test(l.base_hash) && /^[0-9a-f]{64}$/.test(l.new_hash), JSON.stringify(l));
  const la = lines.find((l) => l.path === "Course/Adrenal.md");
  assertEq(la.new_hash, sha256(bytes(a)), "new_hash is the bytes on disk (CRLF kept)");
  assertEq(la.base_hash, sha256(Buffer.from(A)));

  // Simulated restart: a new mcpFiles (empty in-memory undo maps) undoes by batch id.
  const restarted = makeFiles();
  assert(!restarted.canUndo(res.batchId), "nothing in memory");
  const u = await restarted.undo(res.batchId);
  assert(u.restored && u.fromJournal && u.ok, JSON.stringify(u));
  assert(bytes(a).equals(Buffer.from(A)), "Adrenal byte for byte (CRLF)");
  assert(bytes(b).equals(Buffer.from(B)), "Cortisol byte for byte");
  const undoLines = journalLines(vault).filter((l) => l.undo_of === res.batchId);
  assertEq(undoLines.length, 2);
  assert(undoLines.every((l) => l.op === "restore" && l.batch_id && l.batch_id !== res.batchId && l.base_hash && l.new_hash), JSON.stringify(undoLines));
  // A second undo is refused.
  let err = null;
  try {
    await makeFiles().undo(res.batchId);
  } catch (e) {
    err = e;
  }
  assertEq(err?.code, "not_found", "already undone");
  const again = await undoBatch(vault, res.batchId);
  assertEq(again.error, "already_undone");

  // The undo is itself undoable.
  const redo = await undoBatch(vault, undoLines[0].batch_id, { journal: createJournal({ device: "PC One", now }) });
  assert(redo.ok && redo.restored.length === 2, JSON.stringify(redo));
  assert(read(a).includes("glomerulosa") && read(b).includes("peaks at 8am"), "redo put the AI edit back");
});

await test("changed-since conflict blocks the undo and returns both versions; resolve:restore forces", async () => {
  const p = path.join(course, "Conflict.md");
  write(p, "original\n");
  const files = makeFiles();
  const res = await files.mdEdit(p, "original", "ai text", conn, { actor });
  const batchId = journalLines(vault).find((l) => l.path === "Course/Conflict.md").batch_id;
  write(p, "ai text\nhuman edit\n");
  const r1 = await undoBatch(vault, batchId);
  assert(!r1.ok && r1.restored.length === 0, JSON.stringify(r1));
  assertEq(r1.conflicts.length, 1);
  const c = r1.conflicts[0];
  assertEq(c.path, "Course/Conflict.md");
  assertEq(c.current, "ai text\nhuman edit\n");
  assertEq(c.before, "original\n");
  assertEq(c.after, "ai text\n");
  assertEq(read(p), "ai text\nhuman edit\n", "untouched");
  const r2 = await undoBatch(vault, batchId, { resolve: "restore" });
  assert(r2.ok && r2.restored.length === 1, JSON.stringify(r2));
  assertEq(read(p), "original\n");
  assert(res.backupId, "in-memory undo id still returned");
});

await test("undoing a created file moves it to _Quarantine/<path> (never deleted)", async () => {
  const p = path.join(course, "Made By AI.md");
  const files = makeFiles();
  await files.mdWrite(p, "# new\n", conn, { actor });
  const batchId = journalLines(vault).find((l) => l.path === "Course/Made By AI.md").batch_id;
  const res = await undoBatch(vault, batchId);
  assert(res.ok, JSON.stringify(res));
  assertEq(res.restored[0].quarantinedTo, `${QUARANTINE_DIR}/Course/Made By AI.md`);
  assert(!fs.existsSync(p), "gone from its place");
  assertEq(read(path.join(vault, QUARANTINE_DIR, "Course", "Made By AI.md")), "# new\n");
  // Undoing that undo brings it back.
  const undoId = journalLines(vault).find((l) => l.undo_of === batchId).batch_id;
  const back = await undoBatch(vault, undoId);
  assert(back.ok && fs.existsSync(p) && read(p) === "# new\n", JSON.stringify(back));
});

await test("two device folders merge in ts order (blobs / inbox skipped); list() stays this device", async () => {
  const v2 = path.join(tmp, "Vault2");
  fs.mkdirSync(path.join(v2, ".obsidian"), { recursive: true });
  const t0 = Date.UTC(2026, 10, 15, 10, 0, 0);
  const ja = createJournal({ device: "Laptop" });
  const jb = createJournal({ device: "Tablet" });
  await ja.append(v2, { ts: t0 + 3000, batch_id: "a3", kind: "note", path: "x.md" });
  await jb.append(v2, { ts: t0 + 1000, batch_id: "b1", kind: "note", path: "x.md" });
  await ja.append(v2, { ts: t0 + 2000, batch_id: "a2", kind: "note", path: "y.md" });
  await jb.append(v2, { ts: Date.UTC(2026, 10, 16, 8, 0, 0), batch_id: "b4", kind: "note", path: "x.md" });
  await putBlob(v2, "some blob");
  write(path.join(v2, ".journal", "inbox", "2026-11-15.jsonl"), JSON.stringify({ ts: new Date(t0).toISOString(), batch_id: "inbox" }) + "\n");
  const all = await readMerged(v2, { limit: 0, order: "asc" });
  assertEq(all.entries.map((e) => e.batch_id).join(","), "b1,a2,a3,b4");
  assertEq(all.devices.join(","), "Laptop,Tablet");
  const newest = await readMerged(v2, { limit: 2 });
  assertEq(newest.entries.map((e) => e.batch_id).join(","), "b4,a3");
  assert(newest.truncated, "truncated");
  const since = await readMerged(v2, { since: new Date(t0 + 1500).toISOString(), limit: 0, order: "asc" });
  assertEq(since.entries.map((e) => e.batch_id).join(","), "a2,a3,b4");
  const onlyX = await readMerged(v2, { path: "x.md", limit: 0, order: "asc" });
  assertEq(onlyX.entries.map((e) => e.batch_id).join(","), "b1,a3,b4");
  const hist = await historyFor(v2, "x.md");
  assertEq(hist.map((e) => e.batch_id).join(","), "b1,a3,b4", "history oldest first");
  const mine = await ja.list(v2, { limit: 10 });
  assertEq(mine.entries.map((e) => e.batch_id).sort().join(","), "a2,a3", "list() unchanged: this device only");
});

await test("lastAiBatch: newest non-human batch that isn't undone", async () => {
  const v3 = path.join(tmp, "Vault3");
  fs.mkdirSync(path.join(v3, ".obsidian"), { recursive: true });
  const j = createJournal({ device: "PC" });
  const t = Date.UTC(2026, 10, 16, 12, 0, 0);
  await j.append(v3, { ts: t, batch_id: "ai1", actor: "Claude (x)", kind: "note", op: "md_edit", path: "a.md" });
  await j.append(v3, { ts: t + 1000, batch_id: "ai2", actor: "Claude (x)", kind: "note", op: "md_edit", path: "b.md" });
  await j.append(v3, { ts: t + 1500, batch_id: "ai2", actor: "Claude (x)", kind: "note", op: "md_edit", path: "c.md" });
  await j.append(v3, { ts: t + 2000, batch_id: "h1", actor: { kind: "human", client: "app-ui" }, kind: "note", op: "edit", path: "a.md" });
  await j.append(v3, { ts: t + 2500, batch_id: "pdf1", actor: "Claude (x)", kind: "pdf", op: "pdf_highlight", path: "a.pdf" });
  let last = await lastAiBatch(v3);
  assertEq(last.batchId, "ai2");
  assertEq(last.paths.join(","), "b.md,c.md");
  await j.append(v3, { ts: t + 3000, batch_id: "u1", undo_of: "ai2", actor: { kind: "human" }, kind: "note", op: "restore", path: "b.md" });
  last = await lastAiBatch(v3);
  assertEq(last.batchId, "ai1", "undone batch skipped");
});

await test("health counts journal failures instead of hiding them (never throws)", async () => {
  resetHealthForTests();
  assertEq(health().failures, 0);
  const bad = path.join(tmp, "BadVault");
  fs.mkdirSync(path.join(bad, ".obsidian"), { recursive: true });
  write(path.join(bad, ".journal"), "not a folder");
  const note = path.join(bad, "n.md");
  write(note, "b");
  const out = await recordWrite({ vaultRoot: bad, absPath: note, before: "a", after: "b", journal: createJournal({ device: "PC" }) });
  assertEq(out, null, "no journal file, no throw");
  const h = health();
  assert(h.failures >= 3, JSON.stringify(h)); // two blobs + the append
  assert(h.lastError && h.lastFailureTs, JSON.stringify(h));
  assertEq(createJournal().health().failures, h.failures, "shared across instances");
  resetHealthForTests();
});

await test("dryRun still writes nothing (no blobs, no journal lines)", async () => {
  const p = path.join(course, "Dry.md");
  write(p, "dry\n");
  const blobsBefore = blobFiles(vault).length;
  const linesBefore = journalLines(vault).length;
  const res = await makeFiles().mdEdit(p, "dry", "wet", conn, { actor, dryRun: true });
  assert(res.dryRun && res.batchId, JSON.stringify(res));
  assertEq(read(p), "dry\n");
  assertEq(blobFiles(vault).length, blobsBefore, "no blobs");
  assertEq(journalLines(vault).length, linesBefore, "no lines");
});

await test("versionText + restoreVersion: Docs-style snapshot read and restore", async () => {
  const p = path.join(course, "DocsHist.md");
  write(p, "v1\n");
  const res = await makeFiles().mdWrite(p, "v2\n", conn, { actor });
  assert(res.changed && res.batchId, JSON.stringify(res));
  const after = await versionText(vault, { batchId: res.batchId, path: "Course/DocsHist.md", which: "after" });
  assertEq(after.text, "v2\n");
  assert(after.hash, "after hash");
  const before = await versionText(vault, { batchId: res.batchId, path: "Course/DocsHist.md", which: "before" });
  assertEq(before.text, "v1\n");
  assertEq((await versionText(vault, { hash: after.hash })).text, "v2\n");
  write(p, "v3 live\n");
  const restored = await restoreVersion(vault, p, { hash: after.hash, journal: createJournal({ device: "PC One", now }) });
  assert(restored.ok && restored.batchId, JSON.stringify(restored));
  assertEq(read(p), "v2\n");
  const hist = await historyFor(vault, "Course/DocsHist.md");
  assert(hist.some((e) => e.op === "restore" && e.tool === "history_restore" && e.batch_id === restored.batchId), "restore journaled");
});

await test("journalHost: journal-* IPC channels and preloadApi", async () => {
  const handlers = new Map();
  registerJournalIpc({ handle: (ch, fn) => handlers.set(ch, fn) }, { getVaultRoots: () => [course] });
  const call = (ch, args) => handlers.get(ch)({}, args);
  assertEq(
    [...handlers.keys()].sort().join(","),
    "journal-approvals,journal-blob,journal-changes,journal-get-policy,journal-health,journal-history,journal-last-ai-batch,journal-resolve-approval,journal-restore-version,journal-set-policy,journal-undo-batch,journal-version-text",
  );

  const p = path.join(course, "Ipc.md");
  write(p, "ipc before\n");
  await makeFiles().mdEdit(p, "ipc before", "ipc after", conn, { actor });
  const ch = await call("journal-changes", { limit: 5 });
  assert(Array.isArray(ch.entries) && ch.entries.length === 5 && ch.truncated && ch.devices.includes("PC_One"), JSON.stringify(ch).slice(0, 300));
  const stamps = ch.entries.map((e) => Date.parse(e.ts));
  assert(stamps.every((t, i) => i === 0 || stamps[i - 1] >= t), "newest first");
  const hist = await call("journal-history", { path: p });
  assertEq(hist.vaultRoot, vault);
  assertEq(hist.path, "Course/Ipc.md");
  assertEq(hist.entries.length, 1);
  assertEq(await call("journal-blob", { path: p, hash: hist.entries[0].base_hash }), "ipc before\n");
  assertEq(await call("journal-blob", { vaultRoot: vault, hash: hist.entries[0].new_hash }), "ipc after\n");
  assertEq(await call("journal-blob", { vaultRoot: vault, hash: "nope" }), null);
  const ver = await call("journal-version-text", { path: p, batchId: hist.entries[0].batch_id, which: "after" });
  assertEq(ver.text, "ipc after\n");
  write(p, "someone else\n");
  const restored = await call("journal-restore-version", { path: p, hash: hist.entries[0].new_hash });
  assert(restored.ok, JSON.stringify(restored));
  assertEq(read(p), "ipc after\n");
  write(p, "someone else\n");
  const last = await call("journal-last-ai-batch", {});
  assertEq(last.batchId, hist.entries[0].batch_id);
  assertEq(last.vaultRoot, vault);
  const conflict = await call("journal-undo-batch", { batchId: last.batchId });
  assert(!conflict.ok && conflict.conflicts[0].current === "someone else\n" && conflict.conflicts[0].before === "ipc before\n", JSON.stringify(conflict));
  const forced = await call("journal-undo-batch", { batchId: last.batchId, resolve: "restore" });
  assert(forced.ok && forced.vaultRoot === vault, JSON.stringify(forced));
  assertEq(read(p), "ipc before\n");
  assertEq((await call("journal-undo-batch", { batchId: "000000000000" })).error, "not_found");
  const h = await call("journal-health");
  assert(typeof h.failures === "number" && "lastError" in h && "lastFailureTs" in h, JSON.stringify(h));

  const invoked = [];
  const api = preloadApi({ invoke: (ch, a) => (invoked.push(ch), Promise.resolve(a)) });
  await api.changes({});
  await api.history({ path: p });
  await api.undoBatch({ batchId: "x" });
  await api.blob({ vaultRoot: vault, hash: "x" });
  await api.versionText({ path: p, batchId: "x" });
  await api.restoreVersion({ path: p, hash: "x" });
  await api.health();
  await api.lastAiBatch();
  assertEq(invoked.join(","), "journal-changes,journal-history,journal-undo-batch,journal-blob,journal-version-text,journal-restore-version,journal-health,journal-last-ai-batch");
});

fs.rmSync(tmp, { recursive: true, force: true });
finish();
