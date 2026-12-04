/**
 * Keep wall host: scan, journaled writes, one-file moves, previews cache, archive, and the Takeout import
 * (one Undo step, duplicates skipped, the export folder untouched). Uses the real note editor and journal.
 * Run: node tests/keep-host-tests.mjs
 */
import { createRequire, Module } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { parseCard, setProps } from "../js/keep/cardModel.js";
import { planMove, wallOrder } from "../js/keep/wallModel.js";
import { planImport } from "../js/keep/import/takeout.js";
import { createStore } from "../js/keep/store.js";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "keep-host-"));
const userData = path.join(tmp, "userData");
fs.mkdirSync(userData, { recursive: true });
const electronStub = { app: { getPath: () => userData }, ipcMain: { handle() {} }, dialog: {} };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return electronStub;
  return origLoad.call(this, request, parent, isMain);
};

const { createMcpFiles } = require("../electron/mcpFiles.cjs");
const { registerKeep, preloadApi, isKeepFolderRel } = require("../js/keep/keepHost.cjs");
const { undoBatch, batchEntries } = require("../electron/journalUndo.cjs");
const { resetJournalForTests } = require("../electron/vaultWrite.cjs");
const { test, finish, assert, assertEq: eq } = createNodeHarness("keep-host");
const assertEq = (a, b, msg) => eq(JSON.stringify(a), JSON.stringify(b), msg);

const vault = path.join(tmp, "vault");
const write = (rel, text) => {
  const p = path.join(vault, ...rel.split("/"));
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const card = (extra, body) => `---\ntype: keep-card\nkeep: true\nkind: note\ncolor: plain\npinned: false\narchived: false\nlabels: []\n${extra}---\n${body}\n`;
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const A = write("Keep/a.md", card('rank: "a"\ncreated: 2026-12-01T10:00:00-06:00\n', "Alpha"));
const B = write("Keep/b.md", card('rank: "b"\ncreated: 2026-12-01T10:00:00-06:00\n', "Beta"));
const C = write("Keep/c.md", card('rank: "c"\ncreated: 2026-12-01T10:00:00-06:00\n', "Gamma"));
const D = write("Keep/d.md", card('rank: "d"\ncreated: 2026-12-01T10:00:00-06:00\n', "Delta"));
const LINKED = write("Medical School/Notes/pharm.md", "---\nkeep: true\ncolor: sage\nlabels: [School]\n---\n# Pharm\n\n- [ ] Review beta blockers\n");
write("Medical School/Notes/plain.md", "---\ntags: [x]\n---\nnot on the wall\n");
write("Keep/_attachments/a/pic.png", "PNGDATA");

const files = createMcpFiles({ getRoots: () => [vault], backupDir: path.join(tmp, "bak") });
const handlers = {};
const picked = path.join(tmp, "takeout");
let resizeCalls = 0;
registerKeep({
  ipcMain: { handle: (n, f) => (handlers[n] = f) },
  dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [picked] }) },
  getFiles: () => files,
  getRoots: () => [vault],
  resize: (buf, width) => {
    resizeCalls++;
    return Buffer.concat([Buffer.from("JPEG:"), buf.subarray(0, 4)]);
  },
});
const call = (name, arg) => handlers[name]({}, arg);
const sha = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");

await test("the bridge exposes every channel the page uses", () => {
  const calls = [];
  const api = preloadApi({ invoke: (n, a) => (calls.push(n), Promise.resolve(a)) });
  for (const k of ["scan", "read", "write", "archive", "thumb", "importPick", "importRead", "importApply"]) assert(typeof api[k] === "function", k);
  api.scan({});
  api.importApply({});
  assertEq(calls, ["keep-scan", "keep-import-apply"]);
  for (const n of calls) assert(handlers[n], `host handles ${n}`);
});

await test("scan finds Keep cards and notes that say keep: true, and nothing else", async () => {
  const r = await call("keep-scan", { root: vault });
  assert(r.ok, r.error);
  const names = r.entries.map((e) => e.rel).sort();
  assertEq(names, ["Keep/a.md", "Keep/b.md", "Keep/c.md", "Keep/d.md", "Medical School/Notes/pharm.md"]);
  assertEq(r.entries.find((e) => e.rel.endsWith("pharm.md")).linked, true);
  const again = await call("keep-scan", { root: vault, known: Object.fromEntries(r.entries.map((e) => [e.path, e.mtimeMs])) });
  assert(again.entries.every((e) => e.unchanged && !e.text), "unchanged cards are not read again");
  const bad = await call("keep-scan", { root: path.join(tmp, "elsewhere") });
  assert(!bad.ok, "a folder Kula does not know is refused");
  assert(isKeepFolderRel("Keep/x.md") && isKeepFolderRel("Keep/_archive/x.md") && !isKeepFolderRel("Keep/_attachments/a/x.md") && !isKeepFolderRel("Notes/x.md"));
});

await test("changing a colour writes the file, is journaled, and Undo restores it", async () => {
  const before = fs.readFileSync(A, "utf8");
  const read = await call("keep-read", { root: vault, path: A });
  const res = await call("keep-write", { root: vault, writes: [{ path: A, text: setProps(read.text, { color: "rose" }), expectMtime: read.mtimeMs }] });
  assert(res.ok && res.changed && res.batchId, JSON.stringify(res));
  assert(fs.readFileSync(A, "utf8").includes("color: rose"));
  const { entries } = await batchEntries(vault, res.batchId);
  assertEq(entries.length, 1);
  assertEq(entries[0].path, "Keep/a.md");
  const undo = await undoBatch(vault, res.batchId);
  assert(undo.ok, JSON.stringify(undo));
  assertEq(fs.readFileSync(A, "utf8"), before, "Undo puts the file back exactly");
});

await test("a stale write is refused, not forced", async () => {
  const read = await call("keep-read", { root: vault, path: B });
  fs.writeFileSync(B, fs.readFileSync(B, "utf8") + "added elsewhere\n");
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(B, later, later);
  const res = await call("keep-write", { root: vault, writes: [{ path: B, text: setProps(read.text, { color: "sky" }), expectMtime: read.mtimeMs }] });
  assert(!res.ok && res.conflict, JSON.stringify(res));
  assert(fs.readFileSync(B, "utf8").includes("added elsewhere") && !fs.readFileSync(B, "utf8").includes("color: sky"));
});

await test("a drag changes only the moved card's file", async () => {
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p), archive: (p) => call("keep-archive", p) }, root: vault });
  await store.load();
  const shown = wallOrder([...store.entries.values()].filter((e) => !e.linked));
  assertEq(shown.map((e) => e.card.title), ["Alpha", "Beta", "Gamma", "Delta"]);
  const snap = Object.fromEntries([A, B, C, D].map((p) => [p, sha(p)]));
  const plan = planMove(shown, D, 1);
  assertEq(plan.writes.length, 1);
  const res = await store.applyMoves(plan.writes);
  assert(res.ok && res.batchId, JSON.stringify(res));
  const changed = [A, B, C, D].filter((p) => sha(p) !== snap[p]);
  assertEq(changed, [D], "exactly one file changed");
  const next = wallOrder([...store.entries.values()].filter((e) => !e.linked));
  assertEq(next.map((e) => e.card.title), ["Alpha", "Delta", "Beta", "Gamma"], "the wall shows the new order");
  const fresh = createStore({ bridge: { scan: (p) => call("keep-scan", p) }, root: vault });
  await fresh.load();
  assertEq(wallOrder([...fresh.entries.values()].filter((e) => !e.linked)).map((e) => e.card.title), ["Alpha", "Delta", "Beta", "Gamma"], "and so does a fresh read of the files");
  const undo = await undoBatch(vault, res.batchId);
  assert(undo.ok);
  assertEq(sha(D), snap[D]);
});

await test("ticking a checklist item on a linked note changes that one line in the note", async () => {
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p) }, root: vault, now: () => new Date(2026, 11, 4) });
  await store.load();
  const e = store.get(LINKED);
  assert(e && e.linked);
  const line = e.card.body.split("\n").findIndex((l) => l.startsWith("- [ ]"));
  const res = await store.tick(LINKED, line, true);
  assert(res.ok, JSON.stringify(res));
  assert(fs.readFileSync(LINKED, "utf8").includes("- [x] Review beta blockers ✅ 2026-12-04"));
  assert(fs.readFileSync(LINKED, "utf8").startsWith("---\nkeep: true\ncolor: sage"), "its frontmatter is untouched");
});

await test("Claude changing a card's colour is picked up by the next scan", async () => {
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p) }, root: vault });
  await store.load();
  await files.mdSetProperty(C, { color: "teal" }, { folders: [] }, { actor: "claude" });
  await store.load();
  assertEq(store.get(C).card.color, "teal");
});

await test("archive moves a card into Keep/_archive/ with a journal entry, and back", async () => {
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p), archive: (p) => call("keep-archive", p) }, root: vault });
  await store.load();
  const res = await store.archive(B, true);
  assert(res.ok, JSON.stringify(res));
  const to = path.join(vault, "Keep", "_archive", "b.md");
  assert(fs.existsSync(to) && !fs.existsSync(B), "moved, not copied");
  assert(parseCard(fs.readFileSync(to, "utf8")).archived === true);
  const back = await store.archive(to, false);
  assert(back.ok && fs.existsSync(B) && !fs.existsSync(to));
  assert(parseCard(fs.readFileSync(B, "utf8")).archived === false);
  const mv = await call("keep-archive", { root: vault, path: B, archived: true });
  assert(mv.ok && mv.moved && mv.batchId, JSON.stringify(mv));
  const undoMove = await undoBatch(vault, mv.batchId);
  assert(undoMove.ok && fs.existsSync(B) && !fs.existsSync(to), "Undo of the move puts the file back: " + JSON.stringify(undoMove));
  const linked = await call("keep-archive", { root: vault, path: LINKED, archived: true });
  assert(linked.ok && linked.moved === false, "a linked note is never moved");
});

await test("previews are made once into .kula/thumbs and rebuilt if deleted", async () => {
  const arg = { root: vault, path: A, image: "Keep/_attachments/a/pic.png" };
  const first = await call("keep-thumb", arg);
  assert(first.ok && first.made && first.url.startsWith("data:image/jpeg;base64,"), JSON.stringify(first));
  const dir = path.join(vault, ".kula", "thumbs");
  assertEq(fs.readdirSync(dir).length, 1);
  const calls = resizeCalls;
  const second = await call("keep-thumb", arg);
  assert(second.ok && !second.made && resizeCalls === calls, "second time reads the stored preview");
  fs.rmSync(dir, { recursive: true });
  const third = await call("keep-thumb", arg);
  assert(third.ok && third.made, "rebuilt after deleting");
  assert(!(await call("keep-thumb", { root: vault, path: A, image: "../../outside.png" })).ok, "paths outside the vault are refused");
  assert(!(await call("keep-thumb", { root: vault, path: A, image: "Keep/a.md" })).ok, "only pictures");
});

await test("writes outside Keep cards are refused", async () => {
  for (const p of [path.join(vault, "Medical School", "Notes", "plain.md"), path.join(tmp, "x.md"), path.join(vault, "Keep", "..", "x.md")]) {
    const r = await call("keep-write", { root: vault, writes: [{ path: p, text: "x" }] });
    assert(!r.ok, `refused ${p}`);
  }
});

// ---- import ----

fs.cpSync(path.join(here, "fixtures", "keep-takeout"), picked, { recursive: true });
const exportHash = () => {
  const all = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : all.push(sha(path.join(d, e.name)) + path.relative(picked, path.join(d, e.name)))));
  walk(picked);
  return all.sort().join("|");
};

await test("import: the whole export is one journal batch, attachments copied, the export untouched", async () => {
  const before = exportHash();
  const pick = await call("keep-import-pick");
  assert(pick.ok);
  const read = await call("keep-import-read");
  assert(read.ok, read.error);
  assertEq(read.sources.length, 9, "nine note files; Labels.txt and the html are not notes");
  const plan = planImport(read.sources, {});
  const res = await call("keep-import-apply", { root: vault, cards: plan.cards.map((c) => ({ relPath: c.relPath, text: c.text, attachments: c.attachments })) });
  assert(res.ok, res.error);
  assertEq(res.written.length, 7);
  assertEq(res.warnings, []);
  assert(fs.existsSync(path.join(vault, "Keep", "to-do.md")) && fs.existsSync(path.join(vault, "Keep", "_archive", "archived-thing.md")));
  assert(fs.existsSync(path.join(vault, "Keep", "_attachments", "whiteboard", "photo1.png")), "picture copied beside the card");
  const { entries } = await batchEntries(vault, res.batchId);
  assertEq(entries.length, 7, "every card is in the one batch");
  assert(entries.every((e) => e.created && e.actor === "import" || e.actor?.client === "import" || JSON.stringify(e.actor).includes("import")), "actor is import");
  assertEq(exportHash(), before, "the Takeout folder was only read");
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p) }, root: vault });
  await store.load();
  assertEq([...store.entries.values()].filter((e) => e.card.props.imported_from).length, 7);
  assertEq(store.get(path.join(vault, "Keep", "_archive", "archived-thing.md")).card.archived, true);

  // a second import: everything is a duplicate, nothing is written
  const again = planImport(read.sources, { existingFrom: new Set([...store.entries.values()].map((e) => String(e.card.props.imported_from || "")).filter(Boolean)), existingSlugs: new Set() });
  assertEq(again.cards.length, 0);
  // and a name already on disk is never overwritten even if the page asks
  const clash = await call("keep-import-apply", { root: vault, cards: [{ relPath: plan.cards[0].relPath, text: "overwrite!", attachments: [] }] });
  assert(clash.ok && clash.skipped.length === 1 && clash.written.length === 0);
  assert(!fs.readFileSync(path.join(vault, plan.cards[0].relPath), "utf8").includes("overwrite!"));

  // one Undo step takes the whole import back (into _Quarantine, nothing is deleted)
  const undo = await undoBatch(vault, res.batchId);
  assert(undo.ok, JSON.stringify(undo));
  assert(!fs.existsSync(path.join(vault, "Keep", "to-do.md")), "the cards are gone from Keep/");
  assert(fs.existsSync(path.join(vault, "_Quarantine", "Keep", "to-do.md")), "but kept in _Quarantine");
});

await test("import: paths that leave Keep/ or the export are refused", async () => {
  const bad = await call("keep-import-apply", {
    root: vault,
    cards: [
      { relPath: "../escape.md", text: "x", attachments: [] },
      { relPath: "Keep/ok.md", text: "x", attachments: [{ from: "../../../etc/passwd", toRel: "Keep/_attachments/ok/p" }, { from: "Takeout/Keep/photo1.png", toRel: "Notes/outside.png" }] },
    ],
  });
  assert(bad.ok);
  assertEq(bad.skipped.length, 1);
  assertEq(bad.warnings.length, 2);
  assert(!fs.existsSync(path.join(tmp, "escape.md")) && !fs.existsSync(path.join(vault, "Notes", "outside.png")));
});

resetJournalForTests();
finish();
