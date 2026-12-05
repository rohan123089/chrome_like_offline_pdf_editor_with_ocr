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
  dialog: { showOpenDialog: async (o) => ({ canceled: false, filePaths: o?.properties?.includes("multiSelections") ? attachPicks : [picked] }) },
  getFiles: () => files,
  getRoots: () => [vault],
  resize: (buf, width) => {
    resizeCalls++;
    return Buffer.concat([Buffer.from("JPEG:"), buf.subarray(0, 4)]);
  },
});
var attachPicks = [];
const call = (name, arg) => handlers[name]({}, arg);
const sha = (p) => crypto.createHash("sha1").update(fs.readFileSync(p)).digest("hex");

await test("the bridge exposes every channel the page uses", () => {
  const calls = [];
  const api = preloadApi({ invoke: (n, a) => (calls.push(n), Promise.resolve(a)) });
  for (const k of ["scan", "read", "write", "archive", "thumb", "attach", "saveImage", "importPick", "importRead", "importApply"]) assert(typeof api[k] === "function", k);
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

await test("the wall's style is saved to Keep/_wall.md and read back, and that note is not a card", async () => {
  const mk = () => createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p) }, root: vault });
  const store = mk();
  await store.load();
  const before = store.entries.size;
  assertEq(store.getStyle(), { background: "plain", size: "comfortable" });
  const res = await store.setStyle({ background: "dots" });
  assert(res.ok, JSON.stringify(res));
  const wallFile = path.join(vault, "Keep", "_wall.md");
  assert(fs.readFileSync(wallFile, "utf8").includes("type: keep-page") && fs.readFileSync(wallFile, "utf8").includes("background: dots"));
  assert((await store.setStyle({ size: "large" })).ok, "a second change goes through");
  const fresh = mk();
  await fresh.load();
  assertEq(fresh.getStyle(), { background: "dots", size: "large" });
  assertEq(fresh.entries.size, before, "the style note is not on the wall as a card");
});

await test("Trash marks the card, Restore clears it, Delete forever moves the file to _Quarantine", async () => {
  const moves = [];
  const quarantine = async (payload) => {
    moves.push(payload);
    const from = path.join(vault, ...payload.items[0].rel.split("/"));
    const toDir = path.join(vault, ...payload.destDirRel.split("/"));
    fs.mkdirSync(toDir, { recursive: true });
    fs.renameSync(from, path.join(toDir, path.basename(from)));
    return { results: [{ ok: true }] };
  };
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p) }, root: vault, quarantine });
  await store.load();
  assert((await store.trash(C, true)).ok);
  assert(fs.readFileSync(C, "utf8").includes("trashed: true"));
  assertEq(wallOrder([...store.entries.values()], { rail: { kind: "trash" } }).map((e) => e.id), [C]);
  assert(!wallOrder([...store.entries.values()]).some((e) => e.id === C), "gone from the wall");
  assert((await store.trash(C, false)).ok);
  assert(!fs.readFileSync(C, "utf8").includes("trashed"), "Restore removes the line");
  assert(!store.canDestroy(LINKED), "a note that joins the wall can't be deleted from here");
  const made = await store.create({ body: "Temporary card" });
  assert(made.ok && store.canDestroy(made.id));
  assert((await store.destroy(made.id)).ok);
  assertEq(moves[0].destDirRel, "_Quarantine/Keep");
  assert(!fs.existsSync(made.id) && fs.existsSync(path.join(vault, "_Quarantine", "Keep", path.basename(made.id))), "moved, not deleted");
  assert(!store.get(made.id), "and gone from the wall");
});

await test("Keep a photo or file: the picked files are copied into Keep/_attachments, never moved", async () => {
  const pic = path.join(tmp, "holiday.png");
  const doc = path.join(tmp, "notes.pdf");
  fs.writeFileSync(pic, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  fs.writeFileSync(doc, "%PDF-1.4 test");
  attachPicks = [pic, doc];
  const photos = await call("keep-attach", { root: vault, kind: "photo" });
  assert(photos.ok, JSON.stringify(photos));
  assertEq(photos.files.map((f) => f.name), ["holiday.png"], "only the picture is taken for a photo card");
  assert(photos.warnings.some((w) => /notes\.pdf.*not a picture/.test(w)));
  assert(/^Keep\/_attachments\/[^/]+\/holiday\.png$/.test(photos.files[0].rel));
  assertEq(photos.files[0].mime, "image/png");
  assert(fs.existsSync(path.join(vault, ...photos.files[0].rel.split("/"))) && fs.existsSync(pic), "copied, the original stays");
  const files = await call("keep-attach", { root: vault, kind: "file" });
  assertEq(files.files.map((f) => [f.name, f.mime]), [["holiday.png", "image/png"], ["notes.pdf", "application/pdf"]]);
  attachPicks = ["C:\does\not\exist.bin"];
  const none = await call("keep-attach", { root: vault, kind: "file" });
  assert(none.ok && none.files.length === 0 && none.warnings.length === 1, "a missing file is reported, not a crash");
});

await test("a link, photo or file card is created with its own properties and reads back", async () => {
  const store = createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p) }, root: vault });
  await store.load();
  const link = await store.create({ kind: "link", body: "example.org", extra: { url: "https://example.org/a?b=1", site: "example.org" } });
  const photo = await store.create({ kind: "photo", body: "", extra: { image: "Keep/_attachments/t/snap.png" } });
  const file = await store.create({ kind: "file", body: "notes.pdf", extra: { file: "Keep/_attachments/t/notes.pdf", mime: "application/pdf" } });
  assert(link.ok && photo.ok && file.ok);
  const fresh = createStore({ bridge: { scan: (p) => call("keep-scan", p) }, root: vault });
  await fresh.load();
  const l = fresh.get(link.id).card;
  assertEq([l.kind, l.props.url, l.props.site], ["link", "https://example.org/a?b=1", "example.org"]);
  assertEq(fresh.get(photo.id).card.props.image, "Keep/_attachments/t/snap.png");
  assertEq([fresh.get(file.id).card.kind, fresh.get(file.id).card.props.mime], ["file", "application/pdf"]);
  for (const id of [link.id, photo.id, file.id]) fs.rmSync(id);
});

await test("pages: made, renamed, cards moved between them, deleted without touching the cards", async () => {
  const moves = [];
  const quarantine = async (payload) => {
    moves.push(payload);
    const from = path.join(vault, ...payload.items[0].rel.split("/"));
    const toDir = path.join(vault, ...payload.destDirRel.split("/"));
    fs.mkdirSync(toDir, { recursive: true });
    fs.renameSync(from, path.join(toDir, path.basename(from)));
    return { results: [{ ok: true }] };
  };
  const mk = () => createStore({ bridge: { scan: (p) => call("keep-scan", p), write: (p) => call("keep-write", p) }, root: vault, quarantine, now: () => new Date(2026, 11, 4, 10, 0, 0) });
  const store = mk();
  await store.load();
  const cards = store.entries.size;
  assertEq(store.pages().map((p) => p.name), ["Keep wall"]);
  const firstStyle = store.getStyle("");
  const made = await store.createPage("Renal study");
  assert(made.ok && made.id === "renal-study", JSON.stringify(made));
  assert((await store.createPage("renal STUDY")).error, "a second page with the same name is refused");
  assert(fs.readFileSync(path.join(vault, "Keep", "_page-renal-study.md"), "utf8").includes("name: Renal study"));
  assert((await store.setStyle({ background: "grid" }, made.id)).ok);
  assertEq(store.getStyle(made.id), { background: "grid", size: "comfortable" });
  assertEq(store.getStyle(""), firstStyle, "the first page keeps its own style");
  assert((await store.setPageColor(made.id, "sky")).ok);
  assert((await store.setCardPage(C, made.id)).ok);
  assert(fs.readFileSync(C, "utf8").includes("page: renal-study"));
  const onPage = [...store.entries.values()].filter((e) => store.pageOfCard(e) === made.id).map((e) => e.id);
  assertEq(onPage, [C]);
  const newCard = await store.create({ body: "On the page", page: made.id });
  assert(newCard.ok && fs.readFileSync(newCard.id, "utf8").includes("page: renal-study"));
  const fresh = mk();
  await fresh.load();
  assertEq(fresh.pages().map((p) => [p.id, p.name, p.color]), [["", "Keep wall", ""], ["renal-study", "Renal study", "sky"]]);
  assertEq(fresh.entries.size, cards + 1, "page notes are not cards");
  assert((await fresh.renamePage(made.id, "Kidney")).ok);
  assertEq(fresh.getPage(made.id).name, "Kidney");
  assertEq(fresh.pageOfCard(fresh.get(C)), made.id, "cards follow the page id, so a rename keeps them");
  assert((await fresh.deletePage(made.id)).ok);
  assertEq(moves[0].items[0].rel, "Keep/_page-renal-study.md");
  assert(fs.existsSync(path.join(vault, "_Quarantine", "Keep", "_page-renal-study.md")) && fs.existsSync(C), "the note is moved, the card stays");
  assertEq(fresh.pageOfCard(fresh.get(C)), "", "its cards fall back to the first page");
  assert((await fresh.setCardPage(C, "")).ok && !fs.readFileSync(C, "utf8").includes("page:"), "moving to the first page removes the line");
  fs.rmSync(newCard.id);
});

await test("a sketch is saved as a PNG under Keep/_attachments, and nothing else is accepted", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const ok = await call("keep-save-image", { root: vault, bytes: png });
  assert(ok.ok && /^Keep\/_attachments\/[^/]+-sketch-[0-9a-f]+\/sketch\.png$/.test(ok.rel), JSON.stringify(ok));
  assertEq([...fs.readFileSync(path.join(vault, ...ok.rel.split("/")))], [...png]);
  const second = await call("keep-save-image", { root: vault, bytes: png });
  assert(second.ok && second.rel !== ok.rel, "each sketch gets its own folder");
  assert(!(await call("keep-save-image", { root: vault, bytes: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]) })).ok, "not a PNG");
  assert(!(await call("keep-save-image", { root: vault, bytes: new Uint8Array(0) })).ok, "empty");
  assert(!(await call("keep-save-image", { root: vault, bytes: new Uint8Array(9 * 1024 * 1024).fill(0x89) })).ok, "too big");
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
