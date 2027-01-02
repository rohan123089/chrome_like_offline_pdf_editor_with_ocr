/**
 * AI Access (MCP connector): connections and keys, the file rules (allowed folders, backups, undo,
 * Obsidian attachment folders, PDF page links), the Claude Desktop bundle, quote → boxes, pictures
 * on a page, and an end-to-end run through the HTTP server and the stdio bridge with a fake editor.
 * Run: node tests/ai-access-tests.mjs
 */

import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { findQuoteRects, mergeLineBoxes, quoteContexts } from "../js/core/quoteRects.js";
import { imageBoxesFromOperatorList, toPageBoxes, drawingBoxesFromOperatorList, clusterDrawings, pagePictures } from "../js/core/pageImages.js";

const requireCjs = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createConnectionStore, permissionError, idFrom, SECRET_RE } = requireCjs("../electron/mcpConnections.cjs");
const {
  createMcpFiles,
  insertMarkdown,
  resolveAttachmentDir,
  noteLinks,
  safeFileStem,
  replaceSection,
  outlineOf,
  parseFrontmatter,
  tagsFromNote,
  formatObsidianDate,
  fuzzyScore,
} = requireCjs("../electron/mcpFiles.cjs");
const { buildMcpb, buildMcpbManifest, unzipStore, crc32 } = requireCjs("../electron/mcpBundle.cjs");
const { messagesFrom } = requireCjs("../mcp/stdio-bridge.cjs");
const { createMcpHost } = requireCjs("../electron/mcpServer.cjs");
const { listScripts, NPM_SCRIPTS, SCRIPT_DIRS } = requireCjs("../electron/mcpScripts.cjs");
const { createSnipStage } = requireCjs("../electron/snipStage.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("ai-access");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-access-"));
const write = (p, text = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

function tinyPng(w = 2, h = 2) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h, 0x7f);
  for (let y = 0; y < h; y += 1) raw[y * (w * 4 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

try {
  // ---------- connections ----------

  let clock = Date.UTC(2026, 9, 7);
  const storeFile = path.join(tmp, "store", "mcp-connections.json");
  const store = createConnectionStore({ file: storeFile, now: () => clock });

  await test("a new connection has a Client ID, a secret that signs in, and every permission on", () => {
    const c = store.create({ name: "Claude Desktop", app: "claude-desktop" });
    assert(/^ope_cid_[a-z0-9]+$/.test(c.clientId), c.clientId);
    assert(SECRET_RE.test(c.secret), "secret shape");
    assertEq(idFrom(c.secret), c.id, "secret carries the id");
    assertEq(idFrom(c.clientId), c.id);
    assert(Object.values(c.permissions).every(Boolean), "all permissions on");
    const auth = store.authenticate({ bearer: c.secret });
    assert(auth.ok, auth.message);
    assert(store.authenticate({ clientId: c.clientId, secret: c.secret }).ok, "client id + secret");
    assert(!("secret" in store.list()[0]), "list never includes the secret");
  });

  await test("secrets can be shown again, also from a fresh store reading the file", () => {
    const c = store.list()[0];
    const secret = store.reveal(c.id);
    const again = createConnectionStore({ file: storeFile, now: () => clock });
    assertEq(again.reveal(c.id), secret);
    assert(again.authenticate({ bearer: secret }).ok, "persisted");
  });

  await test("regenerate: the old secret stops working, the Client ID stays", () => {
    const c = store.list()[0];
    const old = store.reveal(c.id);
    const res = store.regenerate(c.id);
    assertEq(res.clientId, c.clientId);
    assert(res.secret !== old, "new secret");
    const bad = store.authenticate({ bearer: old });
    assertEq(bad.ok, false);
    assertEq(bad.reason, "bad-secret");
    assert(/regenerated/i.test(bad.message), bad.message);
    assert(store.authenticate({ bearer: res.secret }).ok, "new one works");
    assert(store.find(c.id).lastFailure?.reason === "bad-secret", "failure recorded for Test connection");
  });

  await test("a Client ID from another connection is refused", () => {
    const other = store.create({ name: "Cursor" });
    const first = store.list()[0];
    const res = store.authenticate({ clientId: other.clientId, secret: store.reveal(first.id) });
    assertEq(res.reason, "mismatch");
    store.revoke(other.id);
  });

  await test("expiry: 7 days later the connection is refused with a plain message", () => {
    const c = store.create({ name: "Script", expiresInDays: 7 });
    assert(store.authenticate({ bearer: c.secret }).ok, "works now");
    clock += 8 * 86400000;
    const res = store.authenticate({ bearer: c.secret });
    assertEq(res.reason, "expired");
    assert(store.find(c.id).expired, "view says expired");
    store.update(c.id, { expiresInDays: 30 });
    assert(store.authenticate({ bearer: c.secret }).ok, "extended");
    let threw = false;
    try {
      store.update(c.id, { expiresInDays: 12 });
    } catch {
      threw = true;
    }
    assert(threw, "only never / 7 / 30");
    store.revoke(c.id);
  });

  await test("revoke removes it; permission switches are checked per tool", () => {
    const c = store.create({ name: "Temp", permissions: { write: false } });
    assertEq(permissionError(store.find(c.id), "read"), "");
    assert(/Write and edit notes/.test(permissionError(store.find(c.id), "write")), "names the switch");
    store.update(c.id, { permissions: { write: true } });
    assertEq(permissionError(store.find(c.id), "write"), "");
    assert(store.find(c.id).permissions.read, "a partial update keeps the others");
    assert(store.revoke(c.id), "revoked");
    assertEq(store.authenticate({ bearer: c.secret }).reason, "revoked");
    assertEq(store.authenticate({ bearer: "nonsense" }).reason, "missing");
  });

  await test("activity is kept newest first, per connection", () => {
    const id = store.list()[0].id;
    store.record({ connectionId: id, tool: "md_read", ok: true });
    store.record({ connectionId: id, tool: "md_write", ok: true });
    store.record({ connectionId: "zzzzzzzz", tool: "other", ok: true });
    const rows = store.activity({ id });
    assertEq(rows[0].tool, "md_write");
    assert(rows.every((r) => r.connectionId === id), "filtered");
    store.flush();
  });

  // ---------- Markdown helpers ----------

  await test("insertMarkdown: end, start after frontmatter, and the end of a heading's section", () => {
    assertEq(insertMarkdown("", "A"), "A\n");
    assertEq(insertMarkdown("# T\n\nbody\n\n\n", "A"), "# T\n\nbody\n\nA\n");
    assertEq(insertMarkdown("---\ntype: x\n---\n# T\n", "A", "start"), "---\ntype: x\n---\n\nA\n\n# T\n");
    assertEq(insertMarkdown("# T\n", "A", "start"), "A\n\n# T\n");
    const doc = "# T\n\n## Figures\n\nold\n\n### Sub\n\nsub text\n\n## Next\n\nnext\n";
    assertEq(insertMarkdown(doc, "A", { at: "afterHeading", heading: "Figures" }), "# T\n\n## Figures\n\nold\n\n### Sub\n\nsub text\n\nA\n\n## Next\n\nnext\n");
    assert(insertMarkdown("# T\n\n## Last\n\nx", "A", { at: "afterHeading", heading: "## last" }).endsWith("x\n\nA\n"), "last section");
    const fenced = "## A\n\n```\n## Not a heading\n```\n\n## B\n";
    assert(insertMarkdown(fenced, "X", { at: "afterHeading", heading: "A" }).includes("```\n\nX\n\n## B"), "fences skipped");
    let threw = false;
    try {
      insertMarkdown(doc, "A", { at: "afterHeading", heading: "Missing" });
    } catch (e) {
      threw = /no heading/i.test(e.message);
    }
    assert(threw, "missing heading is an error, not a silent append");
  });

  await test("resolveAttachmentDir follows each Obsidian setting and never leaves the vault", () => {
    const v = path.join(tmp, "V");
    const n = path.join(v, "Course", "Week1");
    assertEq(resolveAttachmentDir(v, n, "/"), v);
    assertEq(resolveAttachmentDir(v, n, undefined), v);
    assertEq(resolveAttachmentDir(v, n, "./"), n);
    assertEq(resolveAttachmentDir(v, n, "./attachments"), path.join(n, "attachments"));
    assertEq(resolveAttachmentDir(v, n, "Assets/Images"), path.join(v, "Assets", "Images"));
    assertEq(resolveAttachmentDir(v, n, "../../outside"), v);
    assertEq(resolveAttachmentDir("", n, "Assets"), n, "no vault: next to the note");
  });

  await test("noteLinks and safeFileStem", () => {
    const links = noteLinks("See [[Lecture.pdf#page=4|p. 4]] and ![[fig.png]] and [x](<Notes/Lecture.pdf#page=2>) and [w](https://x.org)");
    assertEq(links.length, 3);
    assertEq(links[0].target, "Lecture.pdf");
    assertEq(links[0].sub, "page=4");
    assertEq(links[2].target, "Notes/Lecture.pdf");
    assertEq(safeFileStem("a:b|c#d.pdf"), "a b c d");
    assertEq(safeFileStem(""), "image");
  });

  // ---------- files ----------

  const vault = path.join(tmp, "Vault");
  const course = path.join(vault, "Medical School", "CSI");
  const outside = path.join(tmp, "Outside");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  write(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ attachmentFolderPath: "./attachments" }));
  write(path.join(course, "Adrenal.md"), "# Adrenal\r\n\r\nSee [[Adrenal Lecture.pdf#page=3|p. 3]].\r\n\r\n## Figures\r\n\r\nnone yet\r\n");
  write(path.join(course, "Adrenal Lecture.pdf"), "%PDF-1.4");
  write(path.join(vault, "Topics", "Cortisol.md"), "# Cortisol\n\nRises in the morning. Linked: [[Adrenal Lecture.pdf#page=7]]");
  write(path.join(outside, "Secret.md"), "# no");
  const backupDir = path.join(tmp, "backups");
  const live = new Map();
  const files = createMcpFiles({
    getRoots: () => [course],
    backupDir,
    liveNote: { get: async (abs) => (live.has(abs) ? live.get(abs) : null), set: async (abs, text) => live.set(abs, text) },
  });
  const all = { folders: [] };

  await test("allowed: inside a pinned folder or its vault; outside is refused", async () => {
    assertEq(await files.allowed(path.join(course, "Adrenal.md"), all), path.join(course, "Adrenal.md"));
    assertEq(await files.allowed(path.join(vault, "Topics", "Cortisol.md"), all), path.join(vault, "Topics", "Cortisol.md"), "the vault around a pinned folder counts");
    let msg = "";
    try {
      await files.allowed(path.join(outside, "Secret.md"), all);
    } catch (e) {
      msg = e.message;
    }
    assert(/outside the folders/.test(msg), msg);
    msg = "";
    try {
      await files.allowed(path.join(course, "..", "..", "..", "Outside", "Secret.md"), all);
    } catch (e) {
      msg = e.message;
    }
    assert(msg, "../ escapes are refused");
    const roots = await files.listRoots(all);
    assert(roots.some((r) => r.toLowerCase() === vault.toLowerCase()), "vault listed");
  });

  await test("a connection's folder limit narrows what it can reach", async () => {
    const limited = { folders: [path.join(vault, "Topics")] };
    assert(await files.allowed(path.join(vault, "Topics", "Cortisol.md"), limited), "inside the limit");
    let refused = false;
    try {
      await files.allowed(path.join(course, "Adrenal.md"), limited);
    } catch {
      refused = true;
    }
    assert(refused, "outside the limit");
    const bogus = { folders: [outside] };
    let none = "";
    try {
      await files.allowed(path.join(outside, "Secret.md"), bogus);
    } catch (e) {
      none = e.message;
    }
    assert(/can't see any folders/.test(none), "a limit outside the allowed folders grants nothing");
  });

  await test("md_edit keeps CRLF line endings, journals blobs (no new .versions), and Undo restores", async () => {
    const note = path.join(course, "Adrenal.md");
    const before = fs.readFileSync(note, "utf8");
    const res = await files.mdEdit(note, "none yet", "Figure 1", all);
    assertEq(res.replaced, 1);
    const after = fs.readFileSync(note, "utf8");
    assert(after.includes("Figure 1\r\n") && !/[^\r]\n/.test(after), "CRLF kept");
    assert(!res.version, "no new .versions file for vault notes");
    assert(!fs.existsSync(path.join(vault, ".versions")), "no .versions tree written");
    assert(fs.existsSync(path.join(vault, ".journal", "blobs")), "history blobs written");
    assert(!fs.existsSync(backupDir), "the app's backup folder is only a fallback now");
    await files.undo(res.backupId);
    assertEq(fs.readFileSync(note, "utf8"), before, "restored");
    let again = "";
    try {
      await files.undo(res.backupId);
    } catch (e) {
      again = e.message;
    }
    assert(/can't be undone/.test(again), "one undo per change");
  });

  await test("md_edit refuses ambiguous or missing text", async () => {
    const note = path.join(vault, "Topics", "Cortisol.md");
    let msg = "";
    try {
      await files.mdEdit(note, "not there", "x", all);
    } catch (e) {
      msg = e.message;
    }
    assert(/isn't in the note/.test(msg), msg);
    write(path.join(vault, "Topics", "Twice.md"), "a b a");
    msg = "";
    try {
      await files.mdEdit(path.join(vault, "Topics", "Twice.md"), "a", "c", all);
    } catch (e) {
      msg = e.message;
    }
    assert(/2 times/.test(msg), msg);
    assertEq((await files.mdEdit(path.join(vault, "Topics", "Twice.md"), "a", "c", all, { all: true })).replaced, 2);
  });

  await test("md_write creates a note; undoing a new note moves it into the backups (nothing deleted)", async () => {
    const p = path.join(course, "New", "Summary.md");
    const res = await files.mdWrite(p, "# Summary\n", all);
    assert(res.created && fs.existsSync(p), "created");
    const u = await files.undo(res.backupId);
    assert(!fs.existsSync(p), "moved away");
    assert(u.movedTo && fs.existsSync(u.movedTo), "kept in backups");
    let refused = false;
    try {
      await files.mdWrite(path.join(course, "evil.js"), "x", all);
    } catch {
      refused = true;
    }
    assert(refused, "only .md");
  });

  await test("md_append under a heading; a note open with unsaved edits is changed through the app", async () => {
    const note = path.join(course, "Adrenal.md");
    live.set(note, "# Adrenal\n\n## Figures\n\nunsaved edit\n");
    const diskBefore = fs.readFileSync(note, "utf8");
    const res = await files.mdAppend(note, "- new point", all, { heading: "Figures" });
    assert(live.get(note).endsWith("unsaved edit\n\n- new point\n"), live.get(note));
    assertEq(fs.readFileSync(note, "utf8"), diskBefore, "disk left to the app's own save");
    assert(res.backupId, "still undoable");
    live.delete(note);
  });

  await test("md_search, md_list and notes_linking_to_pdf", async () => {
    const { notes: hits } = await files.mdSearch("morning", all);
    assertEq(path.basename(hits[0].path), "Cortisol.md");
    assertEq(hits[0].title, "Cortisol");
    const list = await files.mdList(all, { query: "cortisol" });
    assertEq(list.notes.length, 1);
    const linking = await files.notesLinkingToPdf(path.join(course, "Adrenal Lecture.pdf"), all);
    const names = linking.notes.map((n) => path.basename(n.path)).sort();
    assertEq(names.join(","), "Adrenal.md,Cortisol.md");
    assertEq(linking.notes.find((n) => n.path.endsWith("Cortisol.md")).pages.join(","), "7");
  });

  await test("link_to_pdf_page: short [[name.pdf#page=N]] when it resolves, labelled", async () => {
    const pdf = path.join(course, "Adrenal Lecture.pdf");
    const res = await files.linkToPdfPage({ pdfPath: pdf, page: 4, fromNote: path.join(vault, "Topics", "Cortisol.md") }, all);
    assertEq(res.wikilink, "[[Adrenal Lecture.pdf#page=4|p. 4]]");
    assertEq(res.markdownLink, "[p. 4](<../Medical School/CSI/Adrenal Lecture.pdf#page=4>)");
    write(path.join(vault, "Other", "Adrenal Lecture.pdf"), "%PDF-1.4");
    const amb = await files.linkToPdfPage({ pdfPath: pdf, page: 2, label: "Fig", fromNote: path.join(vault, "Other", "Note.md") }, all);
    assertEq(amb.wikilink, "[[Medical School/CSI/Adrenal Lecture.pdf#page=2|Fig]]", "a same-named PDF elsewhere: vault path");
  });

  await test("attachments follow the vault's setting, get unique names, and must be PNG", async () => {
    const note = path.join(course, "Adrenal.md");
    const { dir } = await files.attachmentDirFor(note);
    assertEq(dir, path.join(course, "attachments"));
    const a = await files.saveAttachment(note, "Adrenal Lecture p3", tinyPng(), all);
    const b = await files.saveAttachment(note, "Adrenal Lecture p3", tinyPng(), all);
    assertEq(a.name, "Adrenal Lecture p3.png");
    assertEq(b.name, "Adrenal Lecture p3 2.png");
    assertEq(a.embed, "![[Adrenal Lecture p3.png]]");
    let msg = "";
    try {
      await files.saveAttachment(note, "x", Buffer.from("GIF89a"), all);
    } catch (e) {
      msg = e.message;
    }
    assert(/PNG/.test(msg), msg);
    await files.setAside(b.path);
    assert(!fs.existsSync(b.path), "set aside");
  });

  await test("md_outline: headings outside code, block ids, frontmatter keys and mtimeMs", async () => {
    const p = path.join(vault, "Topics", "Shape.md");
    write(p, "---\ntags: [a]\ncourse: CSI\n---\n# Shape\n\nPara ^intro\n\n```\n## not\n```\n\n## Part A\n\ntext\n\n### Sub\n\n## Part B\n");
    const o = await files.mdOutline(p, all);
    assertEq(o.frontmatter.join(","), "tags,course");
    assertEq(o.headings.map((h) => `${h.level}:${h.text}`).join("|"), "1:Shape|2:Part A|3:Sub|2:Part B");
    assertEq(o.headings[1].line, 13);
    assertEq(JSON.stringify(o.blocks), JSON.stringify([{ id: "intro", line: 7 }]));
    assert(o.mtimeMs > 0 && !("text" in o), "shape only");
    assertEq(outlineOf("").headings.length, 0);
  });

  await test("parseFrontmatter, tags, sliceNote, and Obsidian-parity file helpers", async () => {
    const fmDoc = "---\ntype: topic-note\ntags: [alpha, beta]\nstatus: active\n---\n# T\n\ninline #gamma here\n\n```\n#notatag\n```\n";
    assertEq(parseFrontmatter(fmDoc).type, "topic-note");
    assertEq(JSON.stringify(parseFrontmatter(fmDoc).tags), JSON.stringify(["alpha", "beta"]));
    assertEq(tagsFromNote(fmDoc).sort().join(","), "alpha,beta,gamma");
    const shaped = path.join(vault, "Topics", "Shape.md");
    const section = await files.mdRead(shaped, all, { heading: "Part A" });
    assert(section.slice === "heading" && section.lineStart === 13, JSON.stringify(section));
    assert(section.text.includes("### Sub") && !section.text.includes("## Part B"), section.text);
    const block = await files.mdRead(shaped, all, { block: "intro" });
    assertEq(block.text.trim(), "Para ^intro");
    assertEq(block.lineStart, 7);
    assertEq(formatObsidianDate("YYYY-MM-DD", new Date("2026-11-13T12:00:00Z")), "2026-11-13");
    const tags = await files.listTags(all);
    assert(tags.tags.some((t) => t.tag === "a" && t.count >= 1), JSON.stringify(tags.tags));
    const byTag = await files.mdNotesByTag("a", all, { limit: 10 });
    assert(byTag.notes.some((n) => n.path.endsWith("Shape.md")), JSON.stringify(byTag));
    const fm = await files.mdGetFrontmatter(shaped, all);
    assertEq(fm.frontmatter.course, "CSI");
    write(path.join(course, "Tasks.md"), "- [ ] Finish pharm\n\n* [x] done\n\n1. [ ] numbered\n");
    const todos = await files.getOpenTodos(all, { limit: 20 });
    assert(todos.todos.some((t) => t.text.includes("Finish pharm") && t.path.endsWith("Tasks.md")), JSON.stringify(todos));
    const pngPath = path.join(course, "attachments", "parity.png");
    fs.mkdirSync(path.dirname(pngPath), { recursive: true });
    fs.writeFileSync(pngPath, tinyPng());
    const att = await files.mdReadAttachment(all, { fromNote: path.join(course, "Adrenal.md"), name: "parity.png" });
    assertEq(att.mime, "image/png");
    assert(att.data.length > 8, "png bytes");
    write(path.join(vault, ".obsidian", "daily-notes.json"), JSON.stringify({ format: "YYYY-MM-DD", folder: "Journal" }));
    const dayFixed = Date.UTC(2026, 10, 13, 15, 0, 0);
    const clocked = createMcpFiles({
      getRoots: () => [course],
      backupDir,
      now: () => dayFixed,
    });
    const daily = await clocked.appendDailyNote("## Evening\n\nLogged.", all);
    const dailyPath = path.join(vault, "Journal", "2026-11-13.md");
    assert(fs.existsSync(dailyPath), dailyPath);
    assert(fs.readFileSync(dailyPath, "utf8").includes("Logged."), "appended");
    assert(daily.daily && daily.changed, JSON.stringify(daily));
  });

  await test("replaceSection: swaps one section's body, keeps subheadings' end, asks when a heading repeats", () => {
    const doc = "# T\n\n## A\n\nold a\n\n### A1\n\nsub\n\n## B\n\nb\n";
    assertEq(replaceSection(doc, "A", "new a"), "# T\n\n## A\n\nnew a\n\n## B\n\nb\n");
    assertEq(replaceSection(doc, "## B", "x"), "# T\n\n## A\n\nold a\n\n### A1\n\nsub\n\n## B\n\nx\n");
    const twice = "## A\n\n1\n\n## A\n\n2\n";
    let code = "";
    try {
      replaceSection(twice, "A", "z");
    } catch (e) {
      code = e.code;
    }
    assertEq(code, "ambiguous");
    assertEq(replaceSection(twice, "A", "z", { occurrence: 2 }), "## A\n\n1\n\n## A\n\nz\n");
    code = "";
    try {
      replaceSection(doc, "Missing", "z");
    } catch (e) {
      code = e.code;
    }
    assertEq(code, "not_found");
  });

  await test("md_replace_section with expectMtime: works when current, refuses as stale otherwise, undoable", async () => {
    const p = path.join(vault, "Topics", "Sections.md");
    write(p, "# S\n\n## A\n\nold a\n\n## B\n\nb\n");
    const o = await files.mdOutline(p, all);
    const res = await files.mdReplaceSection(p, "A", "new a", all, { expectMtime: o.mtimeMs });
    assert(res.changed && res.mtimeMs > 0, JSON.stringify(res));
    assertEq(fs.readFileSync(p, "utf8"), "# S\n\n## A\n\nnew a\n\n## B\n\nb\n");
    let err = null;
    try {
      await files.mdReplaceSection(p, "B", "x", all, { expectMtime: o.mtimeMs - 5000 });
    } catch (e) {
      err = e;
    }
    assertEq(err?.code, "stale");
    assert(/now mtimeMs/.test(err.message), err.message);
    err = null;
    try {
      await files.mdEdit(p, "new a", "y", all, { expectMtime: o.mtimeMs - 5000 });
    } catch (e) {
      err = e;
    }
    assertEq(err?.code, "stale", "md_edit checks it too");
    await files.undo(res.backupId);
    assert(fs.readFileSync(p, "utf8").includes("old a"), "restored");
  });

  await test("md_read many: full and vault-relative paths; a refused path gets its own error", async () => {
    const res = await files.mdReadMany([path.join(vault, "Topics", "Cortisol.md"), "Topics/Shape.md", path.join(outside, "Secret.md")], all);
    assertEq(res.notes.length, 3);
    assert(res.notes[0].text.includes("morning"), "first read");
    assertEq(res.notes[1].path, path.join(vault, "Topics", "Shape.md"), "relative path resolved under the one root it exists in");
    assertEq(res.notes[2].code, "not_allowed");
    let code = "";
    try {
      await files.mdReadMany(Array.from({ length: 21 }, () => "x.md"), all);
    } catch (e) {
      code = e.code;
    }
    assertEq(code, "too_large");
  });

  await test("md_grep: regex by default, literal on request, modes, context, case and bad patterns", async () => {
    write(path.join(vault, "Topics", "Grep.md"), "first\nfoo zq.x bar\nzqyx\nlast\nCSI and Micro\n");
    const lit = await files.mdGrep("zq.x", all, { literal: true, context: 1 });
    assertEq(lit.hits.length, 1);
    assertEq(lit.hits[0].line, 2);
    assertEq(lit.hits[0].before.join("|"), "first");
    assertEq(lit.hits[0].after.join("|"), "zqyx");
    assert(lit.notesSearched > 1 && lit.truncated === false, JSON.stringify(lit));
    assertEq((await files.mdGrep("zq.x", all)).hits.length, 2, "default is regex so . matches");
    assertEq((await files.mdGrep("ZQ.X", all, { literal: true, caseSensitive: true })).hits.length, 0);
    assertEq((await files.mdGrep("ZQ.X", all, { literal: true })).hits.length, 1);
    const counted = await files.mdGrep("(CSI|Micro)", all, { mode: "count" });
    assertEq(counted.mode, "count");
    assert(counted.count >= 1, JSON.stringify(counted));
    let code = "";
    try {
      await files.mdGrep("(", all);
    } catch (e) {
      code = e.code;
    }
    assertEq(code, "invalid");
  });

  await test("searchPdfs: aggregates text hits across reachable PDFs", async () => {
    write(path.join(vault, "Topics", "Extra.pdf"), "%PDF");
    const searched = [];
    const res = await files.searchPdfs("cortisol", all, {
      folder: course,
      searchPdf: async (abs, q, limit) => {
        searched.push(abs);
        if (abs.toLowerCase().endsWith("adrenal lecture.pdf")) return { matches: [{ page: 7, snippet: "morning cortisol peak" }] };
        return { matches: [] };
      },
    });
    assertEq(res.matches.length, 1);
    assertEq(res.matches[0].page, 7);
    assert(/morning cortisol/.test(res.matches[0].snippet), res.matches[0].snippet);
    assertEq(res.matches[0].name, "Adrenal Lecture.pdf");
    assert(searched.some((p) => /Adrenal Lecture\.pdf$/i.test(p)), searched.map((p) => path.basename(p)).join(","));
  });

  await test("file_read and json_get: text/json only, dot paths and pointers, caps", async () => {
    const cfg = path.join(course, "view-state.json");
    const big = path.join(course, "big.json");
    const bin = path.join(course, "data.txt");
    write(cfg, JSON.stringify({ app: { theme: "dark", zoom: 1.1 }, tags: ["a", "b"] }, null, 2));
    write(big, JSON.stringify({ payload: "x".repeat(40000) }));
    fs.writeFileSync(bin, Buffer.from([0x7f, 0x00, 0x01]));
    const yaml = path.join(vault, "Topics", "prefs.yaml");
    write(yaml, "key: value\n");
    const fr = await files.fileRead(cfg, all);
    assert(fr.text.includes("theme"), fr.text.slice(0, 80));
    assertEq((await files.fileRead(yaml, all)).text.trim(), "key: value");
    let code = "";
    try {
      await files.fileRead(path.join(course, "Adrenal.md"), all);
    } catch (e) {
      code = e.code;
    }
    assertEq(code, "invalid", ".md refused");
    try {
      await files.fileRead(bin, all);
    } catch (e) {
      code = e.code;
    }
    assertEq(code, "invalid", "binary refused");
    const dot = await files.jsonGet(cfg, all, { path: "app.theme" });
    assertEq(dot.text.trim(), '"dark"');
    assertEq(dot.type, "string");
    const ptr = await files.jsonGet(cfg, all, { path: "/tags/1" });
    assertEq(ptr.text.trim(), '"b"');
    assertEq((await files.jsonGet(cfg, all, { path: "" })).type, "object");
    let miss = null;
    try {
      await files.jsonGet(cfg, all, { path: "missing.key" });
    } catch (e) {
      miss = e;
    }
    assertEq(miss?.code, "not_found");
    const trunc = await files.jsonGet(big, all, { path: "payload", maxChars: 500 });
    assert(trunc.truncated && trunc.text.length <= 501, JSON.stringify({ len: trunc.text.length, truncated: trunc.truncated }));
    assert(trunc.value === undefined, "huge string omitted from value");
  });

  await test("file_write / json_set / md_set_property: journaled non-md + tags", async () => {
    const cfg = path.join(course, "prefs.json");
    const note = path.join(course, "Tagged.md");
    write(cfg, JSON.stringify({ app: { theme: "light" } }, null, 2));
    write(note, "---\ntype: note\ntags: [alpha]\n---\n\nBody\n");
    const human = { kind: "human", client: "test", session: "" };
    const fw = await files.fileWrite(cfg, JSON.stringify({ app: { theme: "dark" } }, null, 2) + "\n", all, { actor: human, tool: "file_write" });
    assert(fw.changed && !fw.pendingApproval, JSON.stringify(fw));
    assert(/dark/.test(fs.readFileSync(cfg, "utf8")));
    const js = await files.jsonSet(cfg, "app.theme", "dim", all, { actor: human, tool: "json_set" });
    assert(js.changed, JSON.stringify(js));
    assertEq(JSON.parse(fs.readFileSync(cfg, "utf8")).app.theme, "dim");
    let scalarFail = null;
    try {
      await files.jsonSet(cfg, "app.theme.nested", "x", all, { actor: human, tool: "json_set" });
    } catch (e) {
      scalarFail = e;
    }
    assertEq(scalarFail?.code, "invalid", "refuses setting through a scalar");
    const tags = await files.mdSetProperty(note, { status: "active" }, all, { addTags: ["beta"], removeTags: ["alpha"], actor: human, tool: "md_set_property" });
    assert(tags.changed, JSON.stringify(tags));
    const body = fs.readFileSync(note, "utf8");
    assert(/status: active/.test(body), body);
    assert(/tags: \[beta\]/.test(body), body);
    assert(!/alpha/.test(body), body);
  });

  await test("md_rename / quarantine: dryRun + human apply; AI waits under risky; undo reverses", async () => {
    const src = path.join(course, "RenameMe.md");
    const linked = path.join(course, "Linker.md");
    write(src, "# RenameMe\n");
    write(linked, "See [[RenameMe]]\n");
    const human = { kind: "human", client: "test", session: "" };
    const preview = await files.mdRename(src, "Renamed", all, { actor: human, dryRun: true, relink: true });
    assert(preview.dryRun && preview.changed && fs.existsSync(src), JSON.stringify(preview));
    const renamed = await files.mdRename(src, "Renamed", all, { actor: human, relink: true });
    assert(renamed.changed && fs.existsSync(path.join(course, "Renamed.md")), JSON.stringify(renamed));
    assert(/\[\[Renamed\]\]/.test(fs.readFileSync(linked, "utf8")), fs.readFileSync(linked, "utf8"));
    const aiHold = await files.quarantine(path.join(course, "Renamed.md"), all, { actor: "Claude (t)", dryRun: false });
    assert(aiHold.pendingApproval && !aiHold.changed && fs.existsSync(path.join(course, "Renamed.md")), JSON.stringify(aiHold));
    const q = await files.quarantine(path.join(course, "Renamed.md"), all, { actor: human });
    assert(q.changed && q.quarantinedTo && q.batchId, JSON.stringify(q));
    assert(!fs.existsSync(path.join(course, "Renamed.md")));
    assert(fs.existsSync(path.join(vault, "_Quarantine", "Medical School", "CSI", "Renamed.md")) || fs.existsSync(q.toPath), q.toPath);
    const { readMerged } = requireCjs("../electron/journal.cjs");
    const { entries } = await readMerged(vault, { limit: 0, order: "desc" });
    const qEntry = entries.find((e) => e.op === "quarantine" && e.batch_id === q.batchId);
    assert(qEntry, `journal batch_id must match returned batchId; got ${entries.filter((e) => e.op === "quarantine").map((e) => e.batch_id).join(",")}`);
    const undone = await files.undo(q.batchId);
    assert(undone.restored, JSON.stringify(undone));
    assert(fs.existsSync(path.join(course, "Renamed.md")), "quarantine undo restores the note");
  });

  await test("listScripts: allow-listed scripts/ and npm names only", () => {
    const res = listScripts({ appRoot: ROOT });
    assert(res.listingOnly && res.runScriptAvailable === false, "discovery only");
    assertEq(res.allowedDirs.join(","), SCRIPT_DIRS.join(","));
    assert(res.scripts.some((s) => s.id === "node:scripts/ensure-build.cjs" && s.run === "node scripts/ensure-build.cjs"), JSON.stringify(res.scripts.map((s) => s.id)));
    assert(res.scripts.some((s) => s.id === "npm:test" && s.kind === "npm"), "npm:test");
    assert(!res.scripts.some((s) => s.name === "start" || s.id === "npm:start"), "start not allow-listed");
    assertEq(new Set(res.scripts.filter((s) => s.kind === "npm").map((s) => s.name)).size, NPM_SCRIPTS.size, "npm count matches allow-list");
    const filtered = listScripts({ appRoot: ROOT, query: "ensure-build", kind: "node" });
    assertEq(filtered.scripts.length, 1);
    assertEq(filtered.scripts[0].name, "ensure-build.cjs");
  });

  await test("vault_check and link helpers: broken files, headings, blocks and backlinks", async () => {
    const bad = path.join(course, "BadLinks.md");
    const blk = path.join(vault, "Topics", "Blocks.md");
    write(bad, "# Bad\n\nSee [[No Such Note]] and [[Adrenal#Not a heading]]\n");
    write(blk, "Jump to [[^ghost-id]]\n");
    const check = await files.vaultCheck(all, { limit: 20 });
    assert(check.brokenCount >= 3, JSON.stringify(check.broken));
    assert(check.broken.some((b) => b.reason === "missing"), check.broken.map((b) => b.reason).join(","));
    assert(check.broken.some((b) => b.reason === "missing_heading"), check.broken.map((b) => b.reason).join(","));
    assert(check.broken.some((b) => b.reason === "missing_block"), check.broken.map((b) => b.reason).join(","));
    const links = await files.mdLinks(path.join(course, "Adrenal.md"), all);
    assert(links.links.some((l) => l.ok && /Adrenal Lecture\.pdf/i.test(l.path || "")), JSON.stringify(links.links));
    write(path.join(course, "LinksToCortisol.md"), "See [[Cortisol]] for context.\n");
    const bl = await files.mdBacklinks("Cortisol", all);
    assert(bl.backlinks.some((n) => /LinksToCortisol\.md$/i.test(n.path)), JSON.stringify(bl));
    const brokenOnly = await files.mdBrokenLinks(all, { limit: 5 });
    assert(brokenOnly.broken.length >= 1);
  });

  await test("md_find_files: ranked by name like quick open, filtered by kind", async () => {
    assert(fuzzyScore("adr", "Adrenal.md") > 0 && fuzzyScore("xyz", "Adrenal.md") === 0, "fuzzyScore");
    assert(fuzzyScore("adr", "Adrenal.md") > fuzzyScore("adr", "Lecture about adrenal glands.md"), "start of name ranks first");
    const pdfs = await files.mdFindFiles("adren lect", all, { kind: "pdfs" });
    assert(pdfs.files.length >= 2 && pdfs.files.every((f) => f.name === "Adrenal Lecture.pdf"), JSON.stringify(pdfs.files));
    const notes = await files.mdFindFiles("cortisol", all, { kind: "notes" });
    assertEq(notes.files[0].name, "Cortisol.md");
    assertEq(notes.files[0].wikilink, "[[Cortisol]]");
    assertEq(notes.files[0].folder, "Topics");
  });

  await test("search re-reads a note after it changes (cache keyed on modified time and size)", async () => {
    const p = path.join(vault, "Topics", "Cache.md");
    write(p, "uniqueword1 here");
    assertEq((await files.mdSearch("uniqueword1", all)).notes.length, 1);
    write(p, "uniqueword2 there, longer");
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(p, later, later);
    assertEq((await files.mdSearch("uniqueword1", all)).notes.length, 0, "old text not served from the cache");
    assertEq((await files.mdGrep("uniqueword2", all)).hits.length, 1);
  });

  await test("skipped folders: global and per connection, enforced on reads, searches and finds", async () => {
    const skipList = [path.join(vault, "Other")];
    const sk = createMcpFiles({ getRoots: () => [{ path: vault, kind: "added" }], getExcluded: () => skipList, backupDir });
    let err = null;
    try {
      await sk.allowed(path.join(vault, "Other", "Adrenal Lecture.pdf"), all);
    } catch (e) {
      err = e;
    }
    assert(err?.skipped && err.code === "not_allowed" && /skip/.test(err.message), err?.message);
    const pdfs = await sk.mdFindFiles("adrenal lecture", all, { kind: "pdfs" });
    assertEq(pdfs.files.map((f) => f.path).join(","), path.join(course, "Adrenal Lecture.pdf"), "the skipped copy isn't found");
    const narrow = { folders: [], excluded: [path.join(vault, "Topics")] };
    assertEq((await sk.mdSearch("morning", narrow)).notes.length, 0, "per-connection skip");
    assertEq((await sk.mdSearch("morning", all)).notes.length, 1, "other connections still see it");
    err = null;
    try {
      await sk.mdRead(path.join(vault, "Topics", "Cortisol.md"), narrow);
    } catch (e) {
      err = e;
    }
    assert(err?.skipped, "read refused");
    const d = await sk.describeRoots(narrow);
    assertEq(d.roots.length, 1);
    assertEq(d.roots[0].skipped.length, 2);
    skipList.push(path.join(course, "New"));
    const reach = await sk.reachView();
    const top = reach.roots[0].folders;
    assert(top.find((f) => f.name === "Other")?.skipped, "Other ticked as skipped");
    assert(top.find((f) => f.name === "Topics") && !top.find((f) => f.name === "Topics").skipped, "Topics is only skipped for one connection");
    assertEq(reach.otherSkipped.join(","), path.join(course, "New"), "a deeper skip is listed separately");
    assert(sk.hasSkips() && !files.hasSkips(), "hasSkips");
  });

  // ---------- bundle ----------

  await test("the Claude Desktop bundle: manifest asks for the secret, and the bridge is inside", () => {
    const m = buildMcpbManifest({ version: "1.4.2", clientId: "ope_cid_abc12345", exePath: "C:\\App\\Kula.exe" });
    assertEq(m.manifest_version, "0.2");
    assertEq(m.server.entry_point, "server/stdio-bridge.cjs");
    assertEq(m.user_config.secret.sensitive, true);
    assertEq(m.user_config.client_id.default, "ope_cid_abc12345");
    assertEq(m.server.mcp_config.env.OPE_SECRET, "${user_config.secret}");
    assertEq(m.server.mcp_config.env.OPE_EXE, "C:\\App\\Kula.exe");
    assertEq(m.server.mcp_config.env.ELECTRON_RUN_AS_NODE, "1");
    assertEq(m.server.mcp_config.command, "C:\\App\\Kula.exe", "packaged bundle runs the bridge through Kula.exe");
    const bridgePath = path.join(ROOT, "mcp", "stdio-bridge.cjs");
    const zip = buildMcpb({ bridgePath, version: "1.4.2", clientId: "ope_cid_abc12345", exePath: "" });
    const entries = unzipStore(zip);
    assertEq(entries.map((e) => e.name).join(","), "manifest.json,server/stdio-bridge.cjs");
    const bridge = entries[1];
    assert(bridge.data.equals(fs.readFileSync(bridgePath)), "bridge bytes intact");
    assertEq(bridge.crc >>> 0, crc32(bridge.data) >>> 0, "crc");
    assert(!/ope_sk_[a-z0-9]{6,16}_[A-Za-z0-9_-]{20,}/.test(zip.toString("latin1")), "no secret in the bundle");
    const devManifest = JSON.parse(entries[0].data.toString("utf8"));
    assertEq(devManifest.server.mcp_config.env.OPE_EXE, undefined, "dev build: no exe path");
    assertEq(devManifest.server.mcp_config.command, "node", "dev build still uses node");
  });

  // ---------- quotes and pictures ----------

  const toView = (x, y) => [x, 792 - y];
  const items = [
    { str: "The mitochondria is the", transform: [10, 0, 0, 10, 72, 700], width: 115, height: 10, hasEOL: true },
    { str: "powerhouse of the cell.", transform: [10, 0, 0, 10, 72, 686], width: 115, height: 10, hasEOL: true },
    { str: "Cortisol is a gluco-", transform: [10, 0, 0, 10, 72, 672], width: 100, height: 10, hasEOL: true },
    { str: "corticoid hormone.", transform: [10, 0, 0, 10, 72, 658], width: 90, height: 10, hasEOL: false },
  ];

  await test("findQuoteRects: a quote across two lines gives one box per line, in page space", () => {
    const hits = findQuoteRects(items, "the  POWERHOUSE", toView);
    assertEq(hits.length, 1);
    const [a, b] = hits[0].boxes;
    assertEq(hits[0].boxes.length, 2);
    assert(near(a.x + a.w, 187), `ends at the line end: ${a.x + a.w}`);
    assert(near(a.y, 792 - 708) && near(a.y + a.h, 792 - 697.8), `line 1 y ${a.y}..${a.y + a.h}`);
    assert(near(b.x, 72) && b.y > a.y, "line 2 below");
    assert(/powerhouse/.test(hits[0].text), hits[0].text);
  });

  await test("findQuoteRects: hyphenated line breaks and repeated words", () => {
    assertEq(findQuoteRects(items, "glucocorticoid", toView).length, 1, "gluco- / corticoid");
    assertEq(findQuoteRects(items, "the", toView).length, 3);
    assertEq(findQuoteRects(items, "the", toView, { limit: 2 }).length, 2);
    assertEq(findQuoteRects(items, "", toView).length, 0);
    assert(quoteContexts(items, "the")[1].includes("mitochondria is the"), "context for choosing");
  });

  await test("mergeLineBoxes joins neighbours on a line, not across lines", () => {
    const out = mergeLineBoxes([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 11, y: 0, w: 10, h: 10 },
      { x: 0, y: 20, w: 10, h: 10 },
    ]);
    assertEq(out.length, 2);
    assertEq(out[0].w, 21);
  });

  await test("pictures on a page come from the drawing commands (transforms, forms, specks dropped)", () => {
    const OPS = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintJpegXObject: 5, paintInlineImageXObject: 6, paintImageMaskXObject: 7, paintImageXObjectRepeat: 8, paintInlineImageXObjectGroup: 9, paintFormXObjectBegin: 10, paintFormXObjectEnd: 11 };
    const opList = {
      fnArray: [1, 3, 4, 2, 1, 3, 10, 3, 5, 11, 2, 4, 1, 3, 8, 2],
      argsArray: [
        [],
        [200, 0, 0, 100, 72, 500],
        ["img1", 800, 400],
        [],
        [],
        [1, 0, 0, 1, 100, 100],
        [[2, 0, 0, 2, 0, 0], [0, 0, 100, 100]],
        [50, 0, 0, 50, 0, 0],
        ["img2", 64, 64],
        [],
        [],
        ["speck", 1, 1],
        [],
        [1, 0, 0, 1, 0, 0],
        ["tile", 30, 30, [300, 300, 350, 300]],
        [],
      ],
    };
    const raw = imageBoxesFromOperatorList(opList, OPS);
    assertEq(raw.length, 5);
    const boxes = toPageBoxes(raw, toView, { pageWidth: 612, pageHeight: 792 });
    assertEq(boxes.length, 4, "the 1×1 speck is dropped");
    assertEq(boxes[0].index, 1);
    assert(near(boxes[0].x, 72) && near(boxes[0].y, 192) && near(boxes[0].w, 200) && near(boxes[0].h, 100), JSON.stringify(boxes[0]));
    assertEq(boxes[0].pixelWidth, 800);
    const form = boxes.find((b) => b.pixelWidth === 64);
    assert(form && near(form.x, 100) && near(form.y, 592) && near(form.w, 100), `form xobject scale applied: ${JSON.stringify(form)}`);
    assertEq(boxes.filter((b) => near(b.w, 30)).length, 2, "repeat stamps");
    assert(!boxes[0].fullPage, "not a scan");
    const scan = toPageBoxes([{ x0: 0, y0: 0, x1: 612, y1: 792, pixelWidth: 2550, pixelHeight: 3300 }], toView, { pageWidth: 612, pageHeight: 792 });
    assert(scan[0].fullPage, "a scanned page is one whole-page picture");
  });

  await test("drawn diagrams: painted paths are boxed (clips skipped), grouped, and backgrounds and rules dropped", () => {
    const OPS = { save: 1, restore: 2, transform: 3, constructPath: 20, stroke: 21, fill: 22, endPath: 23, paintFormXObjectBegin: 10, paintFormXObjectEnd: 11 };
    const opList = {
      fnArray: [20, 22, 20, 23, 1, 3, 20, 21, 2, 20],
      argsArray: [
        [[], [], [100, 150, 500, 540]],
        [],
        [[], [], [0, 10, 0, 10]],
        [],
        [],
        [1, 0, 0, 1, 50, 0],
        [[], [], [100, 150, 500, 540]],
        [],
        [],
        [22, null, [10, 20, 30, 40]],
      ],
    };
    const raw = drawingBoxesFromOperatorList(opList, OPS);
    assertEq(raw.length, 3, "the clip is not a drawing");
    assertEq(JSON.stringify(raw[1]), JSON.stringify({ x0: 150, y0: 500, x1: 200, y1: 540 }), "transform applied");
    assertEq(JSON.stringify(raw[2]), JSON.stringify({ x0: 10, y0: 20, x1: 30, y1: 40 }), "pdf.js 4 format");

    const boxes = [
      { x0: 100, y0: 500, x1: 150, y1: 540 },
      { x0: 152, y0: 500, x1: 200, y1: 540 },
      { x0: 100, y0: 542, x1: 200, y1: 600 },
      { x0: 0, y0: 0, x1: 612, y1: 792 },
      { x0: 50, y0: 300, x1: 560, y1: 301 },
      { x0: 400, y0: 100, x1: 420, y1: 120 },
    ];
    const page = { pageWidth: 612, pageHeight: 792 };
    const drawings = clusterDrawings(boxes, toView, page);
    assertEq(drawings.length, 1, JSON.stringify(drawings));
    const d = drawings[0];
    assert(near(d.x, 100) && near(d.y, 192) && near(d.w, 100) && near(d.h, 100) && d.parts === 3 && d.drawing, JSON.stringify(d));
    assertEq(clusterDrawings(boxes, toView, { ...page, images: [{ x: 95, y: 185, w: 110, h: 110 }] }).length, 0, "lines drawn over a photo aren't a separate picture");
    const pics = pagePictures([{ x: 72, y: 400, w: 100, h: 80, index: 1 }], drawings);
    assertEq(pics.map((p) => `${p.index}:${p.kind}`).join(","), "1:drawing,2:raster", "numbered top to bottom");
  });

  // ---------- bridge parsing ----------

  await test("the bridge reads JSON and SSE response bodies", async () => {
    const json = await messagesFrom(new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { headers: { "content-type": "application/json" } }));
    assertEq(json.length, 1);
    const batch = await messagesFrom(new Response(JSON.stringify([{ id: 1 }, { id: 2 }]), { headers: { "content-type": "application/json" } }));
    assertEq(batch.length, 2);
    const sse = await messagesFrom(
      new Response('event: message\ndata: {"jsonrpc":"2.0","id":3,"result":{}}\n\n: keep-alive\n\ndata: {"jsonrpc":"2.0",\ndata: "id":4,"result":{}}\n\n', { headers: { "content-type": "text/event-stream" } }),
    );
    assertEq(sse.map((m) => m.id).join(","), "3,4");
    assertEq((await messagesFrom(new Response("", { headers: { "content-type": "application/json" } }))).length, 0);
  });

  // ---------- end to end ----------

  const userData = path.join(tmp, "userData");
  write(path.join(userData, "mcp-settings.json"), JSON.stringify({ enabled: true, port: 47911, extraRoots: [course] }));
  const pdfPath = path.join(course, "Adrenal Lecture.pdf");
  const calls = [];
  const events = [];
  const snipStage = createSnipStage({ userDataDir: userData });
  const host = createMcpHost({
    userDataDir: userData,
    exePath: "",
    version: "9.9.9",
    bridgeScript: path.join(ROOT, "mcp", "stdio-bridge.cjs"),
    bridgeExe: process.execPath,
    snipStage,
    notify: (e) => events.push(e),
    renderer: async (method, params) => {
      calls.push({ method, params });
      if (method === "status") return { activePdf: { path: pdfPath, name: "Adrenal Lecture.pdf", pages: 12, page: 3 }, tabs: [], notes: [] };
      if (method === "pdf.crop") return { png: tinyPng(), preview: tinyPng(), width: 2, height: 2, page: params.page, rect: params.rect, path: pdfPath, name: "Adrenal Lecture.pdf" };
      if (method === "pdf.search") {
        const name = path.basename(params.path || pdfPath);
        return { path: params.path || pdfPath, name, query: params.query, matches: [{ page: 2, snippet: `…${params.query}…` }], more: false };
      }
      throw new Error(`fake editor: ${method}`);
    },
  });
  await host.start();
  const conn = host.store.create({ name: "Test client" });
  const url = host.status().url;

  async function rpc(body, { secret = conn.secret, session = "", headers = {} } = {}) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${secret}`, ...(session ? { "mcp-session-id": session } : {}), ...headers },
      body: JSON.stringify(body),
    });
    return { res, msgs: res.headers.get("content-type")?.includes("json") || res.headers.get("content-type")?.includes("event-stream") ? await messagesFrom(res) : [] };
  }
  const initBody = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ai-access-tests", version: "1" } } };

  await test("server: loopback only, refuses web pages and bad secrets with plain messages", async () => {
    assert(url.startsWith("http://127.0.0.1:"), url);
    const disc = JSON.parse(fs.readFileSync(path.join(userData, "mcp.json"), "utf8"));
    assertEq(disc.url, url);
    assert(!JSON.stringify(disc).includes("ope_sk_"), "no secret in discovery");
    const web = await rpc(initBody, { headers: { origin: "https://evil.example" } });
    assertEq(web.res.status, 403);
    const bad = await rpc(initBody, { secret: conn.secret.slice(0, -2) + "zz" });
    assertEq(bad.res.status, 401);
    assert(/regenerated/.test(bad.msgs[0]?.error?.message || ""), JSON.stringify(bad.msgs));
    const noInit = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    assertEq(noInit.res.status, 400);
  });

  let session = "";
  await test("server: initialize, list tools, and run read/write tools as the connection", async () => {
    const init = await rpc(initBody);
    assertEq(init.res.status, 200);
    session = init.res.headers.get("mcp-session-id");
    assert(session, "session id");
    assert(/PDF/.test(init.msgs[0].result.instructions || ""), "instructions sent");
    await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, { session });
    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { session });
    const names = list.msgs[0].result.tools.map((t) => t.name);
    for (const n of [
      "editor_status",
      "pdf_highlight",
      "md_append",
      "pdf_image_to_note",
      "link_to_pdf_page",
      "md_outline",
      "md_replace_section",
      "md_grep",
      "md_find_files",
      "search_pdfs",
      "find_evidence",
      "vault_check",
      "md_links",
      "md_backlinks",
      "file_read",
      "json_get",
      "file_write",
      "json_set",
      "md_set_property",
      "md_rename",
      "md_move",
      "quarantine",
      "list_scripts",
      "snip_list",
      "snip_get",
      "snip_to_clipboard",
      "md_write_many",
      "journal_list",
      "changes_since",
      "pdf_coverage",
      "md_get_frontmatter",
      "list_tags",
      "md_notes_by_tag",
      "md_read_attachment",
      "get_open_todos",
      "append_daily_note",
    ])
      assert(names.includes(n), `has ${n}`);
    const st = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "editor_status", arguments: {} } }, { session });
    const statusBody = JSON.parse(st.msgs[0].result.content[0].text);
    assert(statusBody.activePdf.pages === 12, "renderer answer passed through");
    assertEq(statusBody.latestSnip, null, "no snip yet");
    assertEq(host.store.find(conn.id).clientName, "ai-access-tests", "client name remembered");
    const scripts = JSON.parse((await rpc({ jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: "list_scripts", arguments: { kind: "npm" } } }, { session })).msgs[0].result.content[0].text);
    assert(scripts.scripts.some((s) => s.id === "npm:test"), JSON.stringify(scripts.scripts.map((s) => s.id)));
    assertEq(scripts.runScriptAvailable, false);
    const staged = snipStage.stage({ buffer: tinyPng(), name: "demo.png", page: 2, pdfName: "Adrenal Lecture.pdf" });
    const snips = JSON.parse((await rpc({ jsonrpc: "2.0", id: 32, method: "tools/call", params: { name: "snip_list", arguments: {} } }, { session })).msgs[0].result.content[0].text);
    assert(snips.items.some((it) => it.id === staged.id), JSON.stringify(snips.items));
    const got = await rpc({ jsonrpc: "2.0", id: 33, method: "tools/call", params: { name: "snip_get", arguments: { id: staged.id } } }, { session });
    assert(!got.msgs[0].result.isError, JSON.stringify(got.msgs[0].result));
    assertEq(got.msgs[0].result.content[0].type, "image");
    const st2 = JSON.parse((await rpc({ jsonrpc: "2.0", id: 34, method: "tools/call", params: { name: "editor_status", arguments: {} } }, { session })).msgs[0].result.content[0].text);
    assertEq(st2.latestSnip?.id, staged.id);
    const many = await rpc(
      {
        jsonrpc: "2.0",
        id: 35,
        method: "tools/call",
        params: {
          name: "md_write_many",
          arguments: {
            dryRun: true,
            notes: [
              { path: path.join(course, "Bulk A.md"), content: "# A\n" },
              { path: path.join(course, "Bulk B.md"), content: "# B\n" },
            ],
          },
        },
      },
      { session },
    );
    const manyBody = JSON.parse(many.msgs[0].result.content[0].text);
    assert(manyBody.dryRun && manyBody.batchId, JSON.stringify(manyBody));
    assertEq(manyBody.notes?.length, 2);
  });

  await test("server: pdf_image_to_note saves the PNG, embeds it with a link back, and is undoable", async () => {
    const note = path.join(course, "Figures.md");
    const res = await rpc(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "pdf_image_to_note", arguments: { note, page: 5, rect: { x: 10, y: 10, w: 100, h: 80 }, caption: "Adrenal zones" } } },
      { session },
    );
    const result = res.msgs[0].result;
    assert(!result.isError, JSON.stringify(result));
    assertEq(result.content[1].type, "image");
    const text = fs.readFileSync(note, "utf8");
    assert(text.includes("![[Adrenal Lecture p5.png]]\n*Adrenal zones* — [[Adrenal Lecture.pdf#page=5|Adrenal Lecture, p. 5]]"), text);
    assert(fs.existsSync(path.join(course, "attachments", "Adrenal Lecture p5.png")), "image in the vault's attachment folder");
    const changed = events.find((e) => e.type === "note-changed");
    assert(changed?.backupId && changed.actor === "Test client", "toast event with undo");
    await host.files.undo(changed.backupId);
    assert(!fs.existsSync(note), "new note set aside on undo");
    const row = host.store.activity({ id: conn.id })[0];
    assertEq(row.tool, "pdf_image_to_note");
    assertEq(row.undo.kind, "note");
  });

  const call = async (id, name, args) => (await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, { session })).msgs[0].result;

  await test("server: vault_broken_links reports by name; vault_fix_broken_links fixes every link to it", async () => {
    write(path.join(course, "Renal Physiology.md"), "# Renal\n");
    write(path.join(course, "Week A.md"), "See [[Renal Physilogy]] and [[Renal Physilogy|kidney]].\n");
    write(path.join(course, "Week B.md"), "Also [[Renal Physilogy#GFR]].\n");
    const report = JSON.parse((await call(70, "vault_broken_links", {})).content[0].text);
    const g = report.groups.find((x) => x.name === "Renal Physilogy");
    assert(g, JSON.stringify(report).slice(0, 400));
    assertEq(g.links, 3);
    assertEq(g.notes, 2);
    assertEq(g.suggestions[0].linkTo, "Renal Physiology");
    assert(g.where.every((w) => w.path && w.line >= 1 && w.link.includes("[[")), "where each link is");
    const refused = await call(71, "vault_fix_broken_links", { name: "Renal Physilogy", linkTo: "No Such Note" });
    assert(refused.isError && refused.content[0].text.startsWith("[not_found] "), refused.content[0].text);
    const preview = JSON.parse((await call(72, "vault_fix_broken_links", { name: "Renal Physilogy", linkTo: "Renal Physiology", dryRun: true })).content[0].text);
    assertEq(preview.links, 3);
    assert(fs.readFileSync(path.join(course, "Week A.md"), "utf8").includes("[[Renal Physilogy]]"), "dry run wrote nothing");
    const fixed = await call(73, "vault_fix_broken_links", { name: "Renal Physilogy", linkTo: "Renal Physiology" });
    assert(!fixed.isError, JSON.stringify(fixed));
    assertEq(fs.readFileSync(path.join(course, "Week A.md"), "utf8"), "See [[Renal Physiology|Renal Physilogy]] and [[Renal Physiology|kidney]].\n");
    assertEq(fs.readFileSync(path.join(course, "Week B.md"), "utf8"), "Also [[Renal Physiology#GFR]].\n");
    const after = JSON.parse((await call(74, "vault_broken_links", {})).content[0].text);
    assert(!after.groups.some((x) => x.name === "Renal Physilogy"), "fixed names are gone from the report");
  });

  await test("server: pdf_image_to_note mode extract is temporary, and with keep saves the PNG; neither touches the note", async () => {
    const note = path.join(course, "Quiz.md");
    const pick = { note, page: 6, rect: { x: 10, y: 10, w: 100, h: 80 }, mode: "extract" };
    const looked = await call(39, "pdf_image_to_note", pick);
    assert(!looked.isError, JSON.stringify(looked));
    const temp = JSON.parse(looked.content[0].text);
    assert(temp.tempPath && temp.tempId && !temp.embed && !temp.tempPath.startsWith(vault), "a temporary picture outside the vault: " + looked.content[0].text);
    assert(!fs.existsSync(note), "note not created");
    const result = await call(40, "pdf_image_to_note", { ...pick, keep: true });
    assert(!result.isError, JSON.stringify(result));
    const out = JSON.parse(result.content[0].text);
    assertEq(out.inserted, false);
    assertEq(out.embed, "![[Adrenal Lecture p6.png]]");
    assert(out.suggested.includes(out.embed) && out.link.includes("#page=6"), JSON.stringify(out));
    assert(fs.existsSync(out.image), "PNG saved");
    assert(!fs.existsSync(note), "note not created");
    assertEq(result.content[1].type, "image");
  });

  await test("server: errors start with a [code]; skipped folders and multi-path md_read work through tools", async () => {
    const refused = await call(41, "md_read", { path: path.join(outside, "Secret.md") });
    assert(refused.isError && refused.content[0].text.startsWith("[not_allowed] "), refused.content[0].text);
    const missing = await call(42, "md_replace_section", { path: path.join(course, "Adrenal.md"), heading: "Nope", text: "x" });
    assert(missing.content[0].text.startsWith("[not_found] "), missing.content[0].text);
    const many = JSON.parse((await call(43, "md_read", { paths: [path.join(vault, "Topics", "Cortisol.md"), "Topics/Shape.md"] })).content[0].text);
    assertEq(many.notes.length, 2);
    await host.update({ excludedFolders: [path.join(vault, "Topics")] });
    const skipped = await call(44, "md_read", { path: path.join(vault, "Topics", "Cortisol.md") });
    assert(skipped.isError && /\[not_allowed\].*skip/.test(skipped.content[0].text), skipped.content[0].text);
    const folders = JSON.parse((await call(45, "list_folders", {})).content[0].text);
    assert(JSON.stringify(folders).includes("Topics"), "list_folders shows the skip");
    await host.update({ excludedFolders: [] });
    assert(!(await call(46, "md_read", { path: path.join(vault, "Topics", "Cortisol.md") })).isError, "reachable again");
  });

  await test("server: permission switches and Pause are enforced per call", async () => {
    host.store.update(conn.id, { permissions: { write: false } });
    const denied = await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "md_append", arguments: { path: path.join(course, "Adrenal.md"), text: "x" } } }, { session });
    assert(denied.msgs[0].result.isError && /Write and edit notes/.test(denied.msgs[0].result.content[0].text), JSON.stringify(denied.msgs[0]));
    host.store.update(conn.id, { permissions: { write: true } });
    await host.update({ paused: true });
    const paused = await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "list_folders", arguments: {} } }, { session });
    assert(/paused/.test(paused.msgs[0].result.content[0].text), "paused");
    await host.update({ paused: false });
    const ok = await rpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "list_folders", arguments: {} } }, { session });
    assert(!ok.msgs[0].result.isError, "resumed");
  });

  await test("Test connection explains a refused secret, and clears once the app signs in again", async () => {
    await new Promise((r) => setTimeout(r, 5));
    await rpc(initBody, { secret: conn.secret.slice(0, -2) + "zz" });
    const failed = await host.test(conn.id);
    assert(!failed.ok && /old secret/.test(failed.message), failed.message);
    await new Promise((r) => setTimeout(r, 5));
    await rpc({ jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "list_folders", arguments: {} } }, { session });
    const t = await host.test(conn.id);
    assert(t.ok, t.message);
    assertEq(host.store.find(conn.id).clientName, "ai-access-tests", "the self-test doesn't count as the app");
    const setup = host.setup(conn.id);
    assert(setup.cursorDeepLink.startsWith("cursor://anysphere.cursor-deeplink/mcp/install?name="), setup.cursorDeepLink);
    assert(setup.claudeCode.includes("--scope user") && setup.claudeCode.includes(host.store.reveal(conn.id)), "claude code command");
    assert(/OPE_SECRET/.test(setup.codexToml), "codex config");
  });

  await test("stdio bridge: an AI app talking over stdin/stdout reaches the server", async () => {
    const child = spawn(process.execPath, [path.join(ROOT, "mcp", "stdio-bridge.cjs")], {
      env: { ...process.env, OPE_USER_DATA: userData, OPE_CLIENT_ID: conn.clientId, OPE_SECRET: host.store.reveal(conn.id), OPE_EXE: path.join(tmp, "missing.exe"), LOCALAPPDATA: tmp },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const replies = new Map();
    let buf = "";
    let err = "";
    child.stderr.on("data", (c) => (err += c));
    child.stdout.on("data", (c) => {
      buf += c;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) {
          const msg = JSON.parse(line);
          replies.set(msg.id, msg);
        }
      }
    });
    const wait = async (id) => {
      for (let i = 0; i < 200 && !replies.has(id); i += 1) await new Promise((r) => setTimeout(r, 50));
      if (!replies.has(id)) throw new Error(`no reply ${id}; stderr: ${err}`);
      return replies.get(id);
    };
    const send = (m) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({ ...initBody, id: 11 });
    const init = await wait(11);
    assertEq(init.result.serverInfo.name, "kula");
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "md_read", arguments: { path: path.join(vault, "Topics", "Cortisol.md") } } });
    const read = await wait(12);
    assert(JSON.parse(read.result.content[0].text).text.includes("Rises in the morning"), JSON.stringify(read));
    child.stdin.end();
    await new Promise((r) => child.on("exit", r));
  });

  await host.stop();
  host.store.flush();
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
