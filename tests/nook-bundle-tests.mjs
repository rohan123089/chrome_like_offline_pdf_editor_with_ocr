/**
 * Nook USB bundle builder: frontmatter strip, wikilinks → text, chapter split, index merge.
 * Run: node tests/nook-bundle-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";

const requireCjs = createRequire(import.meta.url);
const nb = requireCjs("../electron/nookBundle.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("nook-bundle");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nook-bundle-"));
const write = (p, data) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};

test("stripFrontmatter removes YAML block", () => {
  const out = nb.stripFrontmatter("---\ntitle: x\n---\n\n# Hello\n");
  assertEq(out.trim(), "# Hello");
});

test("wikilinks become alias or target text; embeds dropped", () => {
  assertEq(nb.wikilinksToText("See [[Penicillins|the note]]."), "See the note.");
  assertEq(nb.wikilinksToText("See [[Folder/Penicillins.md]]."), "See Penicillins.");
  assertEq(nb.wikilinksToText("Pic ![[map.png]] here"), "Pic  here");
});

test("mdToSimplifiedHtml keeps headings bold lists tables blockquotes and drops images", () => {
  const html = nb.mdToSimplifiedHtml(
    [
      "---",
      "tags: [a]",
      "---",
      "# Title",
      "",
      "Hello **world** and *italics*.",
      "",
      "> a quote",
      "",
      "| A | B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "- one",
      "- two",
      "",
      "![x](a.png)",
      "",
    ].join("\n"),
  );
  assert(html.includes("<h1>Title</h1>"), "heading");
  assert(html.includes("<strong>world</strong>"), "bold");
  assert(html.includes("<em>italics</em>"), "italic");
  assert(html.includes("<ul>"), "list");
  assert(html.includes("<table"), "table");
  assert(html.includes("<blockquote>"), "blockquote");
  assert(!html.includes("img"), "no images");
  assert(!html.includes("tags"), "no frontmatter");
});

test("mdToSimplifiedHtml turns included wikilinks into kula-note anchors", () => {
  const html = nb.mdToSimplifiedHtml("See [[Other Note|label]] and [[Missing]].", {
    linkHrefByStem: { "other note": "kula-note:abc123" },
  });
  assert(html.includes('<a href="kula-note:abc123">label</a>'), "tappable included");
  assert(html.includes("Missing"), "missing text kept");
  assert(!html.includes("[[Missing]]"), "no raw wikilink");
  assert(!/kula-note:[^"]*Missing/.test(html), "missing not linked");
});

test("splitChapters breaks on h1/h2/h3", () => {
  const html = ["<h1>A</h1>", "<p>one</p>", "<h2>B</h2>", "<p>two</p>", "<h3>C</h3>", "<p>three</p>"].join("\n");
  const ch = nb.splitChapters(html, "Fallback");
  assert(ch.length >= 3, `expected >=3 chapters, got ${ch.length}`);
  assertEq(ch[0].file, "ch-001.html");
  assert(ch[0].html.includes("<h1>A</h1>"), "first chapter has A");
  assert(ch.some((c) => c.html.includes("<h2>B</h2>")), "has B");
  assert(ch.some((c) => c.html.includes("<h3>C</h3>")), "has C");
});

test("buildNoteBundle + writeBundleToKulaRoot writes index and chapters", async () => {
  const note = path.join(tmp, "vault", "Topics", "Demo Note.md");
  write(
    note,
    ["---", "type: topic", "---", "# Demo Note", "", "Body with [[Other|a link]].", "", "## Second", "", "More text."].join("\n"),
  );
  const bundle = await nb.buildNoteBundle(note);
  assertEq(bundle.title, "Demo Note");
  assert(bundle.id.length === 12, "id length");
  assert(bundle.chapters.length >= 1, "has chapters");
  assert(bundle.chapters[0].html.includes("a link"), "wikilink resolved");

  const kula = path.join(tmp, "My Files", "Kula");
  const written = nb.writeBundleToKulaRoot(kula, bundle);
  assertEq(written.unchanged, false);
  assert(fs.existsSync(path.join(written.path, "meta.json")), "meta");
  assert(fs.existsSync(path.join(written.path, "ch-001.html")), "ch-001");
  assert(fs.existsSync(path.join(written.path, "cover.png")), "cover.png");
  const coverBytes = fs.readFileSync(path.join(written.path, "cover.png"));
  assert(coverBytes[0] === 0x89 && coverBytes[1] === 0x50, "PNG magic");
  const index = JSON.parse(fs.readFileSync(path.join(kula, "index.json"), "utf8"));
  assertEq(index.items.length, 1);
  assertEq(index.items[0].id, bundle.id);
  assertEq(index.items[0].hash, bundle.hash);

  const again = nb.writeBundleToKulaRoot(kula, bundle);
  assertEq(again.unchanged, true);
  assert(fs.existsSync(path.join(again.path, "cover.png")), "cover kept on unchanged");

  const bundle2 = await nb.buildNoteBundle(note);
  // force change: re-read same content → same hash; mutate by rewriting note
  write(note, "# Demo Note\n\nChanged body.\n");
  const changed = await nb.buildNoteBundle(note);
  const written2 = nb.writeBundleToKulaRoot(kula, changed);
  assertEq(written2.unchanged, false);
  const index2 = JSON.parse(fs.readFileSync(path.join(kula, "index.json"), "utf8"));
  assertEq(index2.items.length, 1);
  assertEq(index2.items[0].hash, changed.hash);
  assert(index2.items[0].hash !== bundle2.hash || changed.hash !== bundle.hash, "hash changed");
});

test("buildNoteBundleFromPaths links included notes only", async () => {
  const hub = path.join(tmp, "vault", "Hub.md");
  const linked = path.join(tmp, "vault", "Linked.md");
  const skipped = path.join(tmp, "vault", "Skipped.md");
  write(hub, "# Hub\n\nSee [[Linked]] and [[Skipped]].\n\n### Section\n\nMore.\n");
  write(linked, "# Linked\n\nBody of linked.\n");
  write(skipped, "# Skipped\n\nNot sent.\n");
  const bundle = await nb.buildNoteBundleFromPaths({
    rootPath: hub,
    notePaths: [hub, linked],
  });
  assert(bundle.title.includes("Hub"), "title");
  assert(bundle.title.includes("+1"), "linked count in title");
  const allHtml = bundle.chapters.map((c) => c.html).join("\n");
  assert(/kula-note:[a-f0-9]+/.test(allHtml), "has kula-note link");
  assert(allHtml.includes(">Linked<") || allHtml.includes(">Linked</a>"), "Linked label");
  assert(allHtml.includes("Skipped"), "Skipped plain text present");
  assert(!/kula-note:[^"]+">Skipped</.test(allHtml), "Skipped not linked");
  assert(bundle.meta.noteIds, "noteIds map");
  assert(Object.keys(bundle.meta.noteIds).length === 2, "two note starts");
  assert(bundle.chapters.length >= 2, "hub + section or linked chapters");
});

test("findMountedNookKulaRoot is a function (platform-specific)", () => {
  assert(typeof nb.findMountedNookKulaRoot === "function", "exported");
  const root = nb.findMountedNookKulaRoot();
  assert(typeof root === "string", "returns string");
});

test("resolveKulaRoot appends Kula when needed", () => {
  // Windows-style drive paths only resolve as such on Windows; use portable paths elsewhere.
  const parent = process.platform === "win32" ? "E:\\My Files" : path.resolve("/tmp/My Files");
  assertEq(nb.resolveKulaRoot(parent), path.resolve(parent, "Kula"));
  assertEq(nb.resolveKulaRoot(path.join(parent, "Kula")), path.resolve(parent, "Kula"));
});

test("buildEpubBundle from minimal DRM-free EPUB", async () => {
  const JSZip = requireCjs("jszip");
  const zip = new JSZip();
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0"?>
<package>
  <metadata>
    <dc:title>Sample Book</dc:title>
    <dc:creator>Ada</dc:creator>
  </metadata>
  <manifest>
    <item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
  </spine>
</package>`,
  );
  zip.file(
    "OEBPS/ch1.xhtml",
    `<html><body><h1>One</h1><p>Hello <strong>world</strong>.</p></body></html>`,
  );
  zip.file("OEBPS/ch2.xhtml", `<html><body><h1>Two</h1><p>Second chapter.</p></body></html>`);
  const epubPath = path.join(tmp, "sample.epub");
  const buf = await zip.generateAsync({ type: "nodebuffer" });
  fs.writeFileSync(epubPath, buf);

  const inspected = await nb.inspectEpub(epubPath);
  assertEq(inspected.encrypted, false);
  assertEq(inspected.title, "Sample Book");
  assertEq(inspected.author, "Ada");
  assert(inspected.chapters.length >= 2, "chapter titles");

  const bundle = await nb.buildEpubBundle(epubPath);
  assertEq(bundle.title, "Sample Book");
  assertEq(bundle.meta.type, "book");
  assert(bundle.chapters.length >= 2, "bundle chapters");
  assert(bundle.chapters[0].html.includes("Hello"), "chapter html");
  assert(bundle.chapters[0].html.includes("<strong>world</strong>"), "bold kept");

  const kula = path.join(tmp, "My Files", "Kula-epub");
  const written = nb.writeBundleToKulaRoot(kula, bundle);
  assertEq(written.unchanged, false);
  const index = JSON.parse(fs.readFileSync(path.join(kula, "index.json"), "utf8"));
  assertEq(index.items[0].type, "book");
  assertEq(index.items[0].title, "Sample Book");
});

test("buildEpubBundle rejects encryption.xml", async () => {
  const JSZip = requireCjs("jszip");
  const zip = new JSZip();
  zip.file("META-INF/container.xml", `<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`);
  zip.file("META-INF/encryption.xml", `<encryption/>`);
  zip.file("OEBPS/content.opf", `<package><metadata><dc:title>Locked</dc:title></metadata><manifest></manifest><spine></spine></package>`);
  const epubPath = path.join(tmp, "locked.epub");
  fs.writeFileSync(epubPath, await zip.generateAsync({ type: "nodebuffer" }));
  let threw = false;
  try {
    await nb.buildEpubBundle(epubPath);
  } catch (error) {
    threw = /DRM/i.test(error?.message || "");
  }
  assert(threw, "DRM error");
});

test("listLibraryItems reads index; setSleepInfoBoard writes sleep-info.json", async () => {
  const kula = path.join(tmp, "My Files", "Kula-sleep");
  const note = path.join(tmp, "vault", "Sleep Note.md");
  write(note, "# Sleep Note\n\nHello.\n");
  nb.writeBundleToKulaRoot(kula, await nb.buildNoteBundle(note));
  const listed = nb.listLibraryItems(kula);
  assertEq(listed.exists, true);
  assertEq(listed.items.length, 1);
  assertEq(listed.items[0].title, "Sleep Note");

  const info = await nb.setSleepInfoBoard(
    { title: "Kula", continueTitle: "Sleep Note", progress: "Note", quote: "hi" },
    { kulaRoot: kula },
  );
  assertEq(info.mode, "info");
  assert(fs.existsSync(path.join(kula, "sleep-info.json")), "sleep-info.json");
  const payload = JSON.parse(fs.readFileSync(path.join(kula, "sleep-info.json"), "utf8"));
  assertEq(payload.continueTitle, "Sleep Note");
  assertEq(listed.sleepInfo || fs.existsSync(path.join(kula, "sleep-info.json")), true);
});

test("mdToNookBlocks: nested lists, h4, task lists, in-pack md links, plain external links", async () => {
  const blocks = await nb.mdToNookBlocks(
    "# T\n\n#### Deep\n\n- a\n  - nested\n- [x] done\n- [ ] todo\n\nSee [Other](Other.md) and [web](http://a.com).\n",
    { linkHrefByStem: { other: "kula-note:abc" } },
  );
  const html = blocks.join("\n");
  assert(html.includes("<h4>Deep</h4>"), "h4 kept");
  assert(/<li>a<ul>/.test(html), "nested list");
  assert(html.includes("[x] done") && html.includes("[ ] todo"), "task boxes as text");
  assert(html.includes('href="kula-note:abc"'), "md link to included note");
  assert(!html.includes("http://a.com"), "external link unwrapped");
  const chapters = nb.splitChapterBlocks(blocks, "T");
  assert(
    chapters.every((c) => (c.html.match(/<ul>/g) || []).length === (c.html.match(/<\/ul>/g) || []).length),
    "no list cut across chapters",
  );
});

test("mdToNookBlocks: every Obsidian callout kind becomes a labeled box; nested, math, footnotes, embeds", async () => {
  const kinds = ["note", "info", "todo", "abstract", "summary", "tldr", "tip", "hint", "important", "success", "check", "done", "question", "help", "faq", "warning", "caution", "attention", "failure", "fail", "missing", "danger", "error", "bug", "example", "quote", "cite"];
  const md = kinds.map((k) => "> [!" + k + "]\n> body " + k).join("\n\n")
    + "\n\n> [!warning]- Folded\n> outer\n> > [!tip] Inner\n> > deep\n\nMath $\\alpha^2$ and $$x_1$$ and $5 and $10.\n\nNote[^1] <!-- c -->\n\n[^1]: The footnote.\n\n![[Other#Sec]]\n";
  const html = (await nb.mdToNookBlocks(md, { noteTextByStem: { other: "# Other\n\n## Sec\n\nEmbedded body\n\n## After\n\nnope" } })).join("\n");
  for (const k of kinds) assert(html.includes("&nbsp; " + k[0].toUpperCase() + k.slice(1) + "</strong>"), "callout " + k);
  assert(html.includes("Folded") && html.includes("&nbsp; Inner</strong>"), "nested callout");
  assert(html.includes("α²") && html.includes("x₁"), "math as text");
  assert(html.includes("$5 and $10"), "dollar amounts untouched");
  assert(html.includes("<sup>1</sup>") && html.includes("The footnote."), "footnote");
  assert(html.includes("Embedded body") && !html.includes("nope"), "note embed by section");
  assert(!html.includes("<!--"), "html comment removed");
});

test("auto re-send: tracked journey re-sends after a save, settles first, skips other notes, untracks deleted", async () => {
  const ud = path.join(tmp, "autosend-ud");
  fs.mkdirSync(ud, { recursive: true });
  const j = path.join(tmp, "Exam 3 Study Journey.md");
  write(j, "# Journey\n\nStop 1\n");
  assert(nb.isAutoResendPath(j), "journey .md qualifies");
  assert(nb.isAutoResendPath(path.join(tmp, "Penicillins.md")), "plain note qualifies too");
  assert(nb.isAutoResendPath(path.join(tmp, "Book.epub")), "epub qualifies");
  assert(!nb.isAutoResendPath(path.join(tmp, "Notes.txt")), "other files do not");
  assert(!nb.isAutoResendPath(path.join(tmp, "Journey.pdf")), "pdf does not");

  nb.trackAutoResend(j, fs.statSync(j).mtimeMs, ud);
  const calls = [];
  const send = async (p) => { calls.push(p); };

  let r = await nb.checkAutoResends({ userDataDir: ud, send });
  assertEq(r.resent.length, 0, "unchanged file is not re-sent");

  fs.appendFileSync(j, "Stop 2 (new lecture)\n");
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(j, old, old);
  r = await nb.checkAutoResends({ userDataDir: ud, send, now: Date.now() - 59500 });
  assertEq(r.resent.length, 0, "still inside settle window");
  r = await nb.checkAutoResends({ userDataDir: ud, send });
  assertEq(calls.length, 1, "re-sent once after save");

  fs.unlinkSync(j);
  await nb.checkAutoResends({ userDataDir: ud, send });
  assertEq(nb.listAutoResend(ud).length, 0, "deleted file untracked");
});

test("source edited after send: any sent note re-sends, including old sends seeded from the mirror", async () => {
  const ud = path.join(tmp, "stale-ud");
  fs.mkdirSync(ud, { recursive: true });
  const note = path.join(tmp, "Penicillins.md");
  const linked = path.join(tmp, "Linked.md");
  write(note, "# Pen\n");
  write(linked, "# Linked\n");
  // Pretend a previous Kula sent it: mirror item with meta.sourcePath, no tracker file.
  const mirror = nb.localLibraryRoot(ud);
  write(path.join(mirror, "pen", "meta.json"), JSON.stringify({ id: "pen", title: "Penicillins", sourcePath: note, includedNotes: [note, linked], updated: new Date(Date.now() - 3600_000).toISOString() }));
  write(path.join(mirror, "index.json"), JSON.stringify({ version: 1, items: [{ id: "pen", folder: "pen", title: "Penicillins", hash: "h" }] }));
  const old = new Date(Date.now() - 7200_000);
  fs.utimesSync(note, old, old);
  fs.utimesSync(linked, old, old);
  const calls = [];
  const send = async (p, o) => { calls.push([p, o.entry?.paths || []]); return { title: "Penicillins" }; };
  let r = await nb.checkAutoResends({ userDataDir: ud, send });
  assertEq(r.resent.length, 0, "not edited since it was sent: nothing to do");
  // Edit only the linked note, long enough ago to be settled.
  const edited = new Date(Date.now() - 60_000);
  fs.utimesSync(linked, edited, edited);
  r = await nb.checkAutoResends({ userDataDir: ud, send });
  assertEq(r.resent.length, 1, "edited linked note triggers a re-send");
  assertEq(r.titles.join(), "Penicillins");
  assertEq(calls[0][1].length, 1, "pack keeps its linked notes");
  r = await nb.checkAutoResends({ userDataDir: ud, send });
  assertEq(r.resent.length, 0, "no repeat once re-sent");
});

finish();
