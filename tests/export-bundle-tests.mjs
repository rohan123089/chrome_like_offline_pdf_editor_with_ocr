/**
 * Note bundle export: link parsing and rewriting, collecting a note's linked files, the manifest,
 * the streaming zip writer (electron/exportBundle.cjs, electron/zipStore.cjs), and the static pages
 * for index.html (js/core/bundlePages.js).
 * Run: node tests/export-bundle-tests.mjs
 */

import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createNodeHarness } from "./node-harness.mjs";
import { setMarkdownLibLoader } from "../js/core/obsidianMarkdown.js";
import { buildBundlePages, finishBundleHtml, headingSlugger } from "../js/core/bundlePages.js";

setMarkdownLibLoader(() => Promise.all([import("marked"), import("dompurify")]));

const requireCjs = createRequire(import.meta.url);
const eb = requireCjs("../electron/exportBundle.cjs");
const zs = requireCjs("../electron/zipStore.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("export-bundle");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-bundle-"));
const vault = path.join(tmp, "Vault");
const write = (p, data = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
};
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });

const pharm = path.join(vault, "Medical School", "Pharm");
const pdfBytes = Buffer.from("%PDF-1.4\n% fake lecture\n");
const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
write(path.join(pharm, "L11 Cell Wall.pdf"), pdfBytes);
write(path.join(vault, "Attachments", "map é.png"), pngBytes);
write(path.join(vault, "Attachments", "notes #1.txt"), "plain");
write(
  path.join(pharm, "Cephalosporins.md"),
  [
    "---",
    "related: \"[[Frontmatter Only]]\"",
    "---",
    "# Cephalosporins",
    "",
    "See [[L11 Cell Wall.pdf#page=7]] and [[Penicillins|the penicillin note]].",
    "Heading link: [[Penicillins#Adverse Reactions]] and block [[Penicillins#^abc123]].",
    "Same note: [[#Generations]].",
    "Image: ![[map é.png|300]] and markdown image ![map](../../Attachments/map%20é.png).",
    "Other file: [notes](../../Attachments/notes%20%231.txt). Web: [site](https://example.com). Anchor: [top](#cephalosporins).",
    "Broken: [[Does Not Exist]]. Outside: [x](../../../outside.md).",
    "Code: `[[Penicillins]]` and",
    "```",
    "[[Penicillins]]",
    "```",
    "## Generations",
    "Five of them.",
  ].join("\n"),
);
write(path.join(pharm, "Penicillins.md"), "# Penicillins\n\n## Adverse Reactions\nRash. ^abc123\n\nBack to [[Cephalosporins]]. Deeper: [[Beta Lactamase]].\n");
write(path.join(vault, "Topics", "Beta Lactamase.md"), "# Beta Lactamase\nSee [[Deepest]] and ![[L11 Cell Wall.pdf#page=2]].\n");
write(path.join(vault, "Topics", "Deepest.md"), "# Deepest\n");
write(path.join(tmp, "outside.md"), "outside the vault");
// Two notes called "Same" in different folders.
write(path.join(vault, "A", "Same.md"), "# Same A\n");
write(path.join(vault, "B", "Same.md"), "# Same B\n");
write(path.join(vault, "Hub.md"), "# Hub\n[a](A/Same.md) and [b](B/Same.md)\n");

const root = path.join(pharm, "Cephalosporins.md");

try {
  await test("linkSpans skips frontmatter, code, web links and in-note anchors", () => {
    const text = fs.readFileSync(root, "utf8");
    const spans = eb.linkSpans(text);
    const raws = spans.map((s) => s.raw);
    assert(!raws.some((r) => r.includes("Frontmatter Only")), "frontmatter link skipped");
    assertEq(raws.filter((r) => r === "[[Penicillins]]").length, 0, "code links skipped");
    assert(!raws.some((r) => r.includes("example.com")), "web link skipped");
    assert(!raws.some((r) => r.includes("#cephalosporins")), "in-note anchor skipped");
    const pdf = spans.find((s) => s.raw === "[[L11 Cell Wall.pdf#page=7]]");
    assertEq(pdf.target, "L11 Cell Wall.pdf");
    assertEq(pdf.sub, "page=7");
    const img = spans.find((s) => s.raw.startsWith("![map]"));
    assertEq(img.kind, "md");
    assertEq(img.target, "../../Attachments/map é.png");
    for (const s of spans) assertEq(text.slice(s.start, s.end), s.raw, "offsets line up");
  });

  await test("bundleHref encodes names but keeps #page=N and ^block readable", () => {
    assertEq(eb.bundleHref("pdfs/L11 Cell Wall.pdf", "page=7"), "pdfs/L11%20Cell%20Wall.pdf#page=7");
    assertEq(eb.bundleHref("A (1).md", "Adverse Reactions"), "A%20%281%29.md#Adverse%20Reactions");
    assertEq(eb.bundleHref("Penicillins.md", "^abc123"), "Penicillins.md#^abc123");
    assertEq(eb.bundleHref("files/notes #1.txt"), "files/notes%20%231.txt");
  });

  let plan;
  await test("collects the note, linked notes to depth 2, PDFs, images and other files once each", async () => {
    plan = await eb.collectBundle(root, { depth: 2 });
    const byPath = new Map(plan.files.map((f) => [f.bundlePath, f]));
    assertEq(plan.root, "Cephalosporins.md");
    assertEq(plan.bundleName, "Cephalosporins-bundle");
    for (const p of ["Cephalosporins.md", "Penicillins.md", "Beta Lactamase.md", "pdfs/L11 Cell Wall.pdf", "images/map é.png", "files/notes #1.txt"]) {
      assert(byPath.has(p), `has ${p}`);
    }
    assert(!byPath.has("Deepest.md"), "depth 3 note left out");
    assertEq(plan.files.filter((f) => f.bundlePath === "pdfs/L11 Cell Wall.pdf").length, 1, "PDF once");
    assertEq(byPath.get("pdfs/L11 Cell Wall.pdf").sha256, sha(pdfBytes));
    assertEq(byPath.get("pdfs/L11 Cell Wall.pdf").originalPath, "Medical School/Pharm/L11 Cell Wall.pdf");
    assertEq(byPath.get("images/map é.png").originalPath, "Attachments/map é.png");
    assert(plan.files.every((f) => !path.isAbsolute(f.originalPath)), "original paths are vault-relative");
  });

  await test("rewrites wikilinks and relative links to top-level-relative Markdown links", () => {
    const text = plan.files.find((f) => f.bundlePath === "Cephalosporins.md").data.toString("utf8");
    assert(text.includes("[L11 Cell Wall.pdf › page=7](pdfs/L11%20Cell%20Wall.pdf#page=7)"), "pdf page link");
    assert(text.includes("[the penicillin note](Penicillins.md)"), "alias");
    assert(text.includes("[Penicillins › Adverse Reactions](Penicillins.md#Adverse%20Reactions)"), "heading");
    assert(text.includes("[Penicillins › abc123](Penicillins.md#^abc123)"), "block");
    assert(text.includes("[Generations](#Generations)"), "same-note heading");
    assert(text.includes("![map é.png|300](images/map%20%C3%A9.png)"), "image embed keeps its width alias");
    assert(text.includes("![map](images/map%20%C3%A9.png)"), "markdown image");
    assert(text.includes("[notes](files/notes%20%231.txt)"), "other file with # in its name");
    assert(text.includes("[[Does Not Exist]]"), "broken link left as written");
    assert(text.includes("[x](../../../outside.md)"), "outside link left as written");
    assert(text.includes("`[[Penicillins]]`") && text.includes("```\n[[Penicillins]]\n```"), "code untouched");
    assert(text.includes('related: "[[Frontmatter Only]]"'), "frontmatter untouched");
    assert(!/\]\(\.\.\//.test(text.replace("[x](../../../outside.md)", "")), "no ../ links");
  });

  await test("skipped links are listed with a reason and never fail the export", () => {
    const reasons = Object.fromEntries(plan.skipped.map((s) => [s.raw, s.reason]));
    assertEq(reasons["[[Does Not Exist]]"], "missing");
    assertEq(reasons["[x](../../../outside.md)"], "outside-vault");
    assertEq(reasons["[[Deepest]]"], "too-deep");
    const beta = plan.files.find((f) => f.bundlePath === "Beta Lactamase.md").data.toString("utf8");
    assert(beta.includes("[[Deepest]]"), "too-deep link left as written");
    assert(beta.includes("[L11 Cell Wall.pdf › page=2](pdfs/L11%20Cell%20Wall.pdf#page=2)"), "PDF embed becomes a link");
  });

  await test("a cycle (A links B links A) includes each note once", () => {
    assertEq(plan.files.filter((f) => f.bundlePath === "Cephalosporins.md").length, 1);
    const pen = plan.files.find((f) => f.bundlePath === "Penicillins.md").data.toString("utf8");
    assert(pen.includes("[Cephalosporins](Cephalosporins.md)"), "back link rewritten");
  });

  await test("two notes with the same name get a hash suffix and links follow the rename", async () => {
    const hub = await eb.collectBundle(path.join(vault, "Hub.md"));
    const names = hub.files.map((f) => f.bundlePath);
    assert(names.includes("Same.md"), "first keeps its name");
    const other = names.find((n) => /^Same-[0-9a-f]{4}\.md$/.test(n));
    assert(other, "second gets -<hash>");
    assertEq(hub.renamed.length, 1);
    const text = hub.files[0].data.toString("utf8");
    assert(text.includes("[a](Same.md)") && text.includes(`[b](${other})`), "links point at the renamed file");
  });

  await test("depth 0 keeps only the note itself (plus its files)", async () => {
    const p0 = await eb.collectBundle(root, { depth: 0 });
    assertEq(p0.files.filter((f) => f.kind === "note").length, 1);
    assert(p0.skipped.some((s) => s.raw.startsWith("[[Penicillins") && s.reason === "too-deep"));
  });

  await test("notes only: no PDFs, images or files; their links stay as written and are listed", async () => {
    const notesOnly = await eb.collectBundle(root, { depth: 2, includeFiles: false });
    assert(notesOnly.files.every((f) => f.kind === "note"), "only notes");
    assertEq(notesOnly.files.length, 3, "same notes as the full bundle at depth 2");
    assertEq(notesOnly.includeFiles, false);
    const text = notesOnly.files[0].data.toString("utf8");
    assert(text.includes("[[L11 Cell Wall.pdf#page=7]]"), "PDF link left as written");
    assert(text.includes("![[map é.png|300]]"), "image embed left as written");
    assert(text.includes("[the penicillin note](Penicillins.md)"), "note links still rewritten");
    const reasons = Object.fromEntries(notesOnly.skipped.map((s) => [s.raw, s.reason]));
    assertEq(reasons["[[L11 Cell Wall.pdf#page=7]]"], "notes-only");
    assertEq(reasons["[notes](../../Attachments/notes%20%231.txt)"], "notes-only");
    assertEq(reasons["[[Deepest]]"], "too-deep");
    assertEq(reasons["[[Does Not Exist]]"], "missing");
  });

  await test("manifest hashes match the bundled bytes and the zip round-trips", async () => {
    const dest = path.join(tmp, "out.zip");
    const { pages, indexHtml } = await buildBundlePages(eb.previewOf("id", plan));
    const res = await eb.writeBundle(plan, dest, { pages, indexHtml, appVersion: "1.2.3" });
    assert(!fs.existsSync(`${dest}.part`), "no .part left behind");
    const entries = zs.unzipStore(fs.readFileSync(dest));
    const byName = new Map(entries.map((e) => [e.name, e]));
    const manifest = JSON.parse(byName.get("Cephalosporins-bundle/manifest.json").data.toString("utf8"));
    assertEq(manifest.format, "ope-note-bundle");
    assertEq(manifest.version, 1);
    assertEq(manifest.app.version, "1.2.3");
    assertEq(manifest.root, "Cephalosporins.md");
    for (const f of manifest.files) {
      const e = byName.get(`Cephalosporins-bundle/${f.bundlePath}`);
      assert(e, `zip has ${f.bundlePath}`);
      assertEq(sha(e.data), f.sha256, `hash of ${f.bundlePath}`);
      assertEq(e.data.length, f.size, `size of ${f.bundlePath}`);
      assertEq(zs.crc32(e.data), e.crc, `crc of ${f.bundlePath}`);
    }
    assert(manifest.files.some((f) => f.bundlePath === "index.html" && f.kind === "page"));
    assert(manifest.files.some((f) => f.bundlePath === "html/Cephalosporins.html"));
    assertEq(res.manifest.skipped.length, plan.skipped.length);
  });

  await test("writeBundle refuses pages that aren't for a note in the plan", async () => {
    let threw = false;
    try {
      await eb.writeBundle(plan, path.join(tmp, "bad.zip"), { pages: { "../evil.html": "x" } });
    } catch {
      threw = true;
    }
    assert(threw, "rejected");
    assert(!fs.existsSync(path.join(tmp, "bad.zip")));
  });

  await test("writeZipStream fails cleanly when a file changed since it was measured", async () => {
    const f = path.join(tmp, "changing.bin");
    write(f, "before");
    const { size, crc } = await eb.hashFile(f);
    write(f, "after!!");
    let code = "";
    try {
      await zs.writeZipStream(path.join(tmp, "changed.zip"), [{ name: "a.bin", filePath: f, size, crc }]);
    } catch (error) {
      code = error.code;
    }
    assertEq(code, "changed");
    assert(!fs.existsSync(path.join(tmp, "changed.zip")) && !fs.existsSync(path.join(tmp, "changed.zip.part")), "nothing left behind");
  });

  await test("the 4 GB limit is refused before anything is written", () => {
    let code = "";
    try {
      zs.checkZipLimits([{ name: "big.pdf", size: 3 * 1024 ** 3 }, { name: "big2.pdf", size: 2 * 1024 ** 3 }]);
    } catch (error) {
      code = error.code;
    }
    assertEq(code, "too-large");
  });

  await test("readZipDirectory + entryReadStream read stored and deflated entries", async () => {
    const data = Buffer.from("hello hello hello hello");
    const stored = path.join(tmp, "stored.zip");
    await zs.writeZipStream(stored, [{ name: "a.txt", data }]);
    const dir = await zs.readZipDirectory(stored);
    assertEq(dir[0].name, "a.txt");
    const chunks = [];
    for await (const c of await zs.entryReadStream(stored, dir[0])) chunks.push(c);
    assertEq(Buffer.concat(chunks).toString(), data.toString());

    // Hand-built deflated entry (what Windows' "Compressed folder" writes).
    const comp = zlib.deflateRawSync(data);
    const name = Buffer.from("b.txt");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(zs.crc32(data), 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(zs.crc32(data), 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(46 + name.length, 12);
    end.writeUInt32LE(30 + name.length + comp.length, 16);
    const deflated = path.join(tmp, "deflated.zip");
    fs.writeFileSync(deflated, Buffer.concat([local, name, comp, central, name, end]));
    const d2 = await zs.readZipDirectory(deflated);
    const out = [];
    for await (const c of await zs.entryReadStream(deflated, d2[0])) out.push(c);
    assertEq(Buffer.concat(out).toString(), data.toString());
    assertEq(zs.unzipStore(fs.readFileSync(deflated))[0].data.toString(), data.toString(), "unzipStore inflates too");
  });

  await test("headingSlugger: Obsidian-style ids, duplicates numbered", () => {
    const slug = headingSlugger();
    assertEq(slug("Adverse Reactions"), "h-adverse-reactions");
    assertEq(slug("Adverse Reactions"), "h-adverse-reactions-2");
    assertEq(slug("**Bold** `code`"), "h-bold-code");
  });

  await test("finishBundleHtml: heading ids, .md links → .html#id, ../ for files, images get src", () => {
    const html = [
      '<h2 data-heading="adverse reactions">Adverse Reactions</h2>',
      '<p><a href="Penicillins.md#Adverse%20Reactions">x</a> <a href="Penicillins.md#^abc123">b</a>',
      '<a href="pdfs/L11%20Cell%20Wall.pdf#page=7">p</a> <a href="#Generations">g</a>',
      '<a href="https://example.com">w</a> <a href="#" class="qlWikilink" data-wikilink="Nope" data-subpath="">Nope</a>',
      '<img class="obsEmbedImg" data-local-src="images/map é.png" alt="map"></p>',
    ].join("");
    const out = finishBundleHtml(html);
    assert(out.includes('<h2 data-heading="adverse reactions" id="h-adverse-reactions">'), "heading id");
    assert(out.includes('href="Penicillins.html#h-adverse-reactions"'), "note heading link");
    assert(out.includes('href="Penicillins.html"'), "block link drops the anchor");
    assert(out.includes('href="../pdfs/L11%20Cell%20Wall.pdf#page=7"'), "pdf link climbs out of html/");
    assert(out.includes('href="#h-generations"'), "in-page anchor");
    assert(out.includes('href="https://example.com"'), "web link untouched");
    assert(out.includes('<span class="bundleMissing">Nope</span>'), "unresolved wikilink becomes text");
    assert(out.includes('src="../images/map%20%C3%A9.png"'), "image src");
  });

  await test("buildBundlePages renders every note and an index page", async () => {
    const preview = eb.previewOf("id", plan);
    const { pages, indexHtml } = await buildBundlePages(preview);
    assertEq(Object.keys(pages).sort().join(","), preview.notes.map((n) => n.htmlPath).sort().join(","));
    const page = pages["html/Cephalosporins.html"];
    assert(page.startsWith("<!doctype html>"), "full document");
    assert(page.includes('id="h-generations"'), "heading ids");
    assert(page.includes('href="../pdfs/L11%20Cell%20Wall.pdf#page=7"'), "pdf link");
    assert(page.includes('href="Penicillins.html#h-adverse-reactions"'), "note link");
    assert(!/<script/i.test(page) && !/<script/i.test(indexHtml), "no scripts");
    assert(indexHtml.includes('href="html/Cephalosporins.html"'), "index links the main note");
    assert(indexHtml.includes("Extract"), "extract-first notice");
    assert(indexHtml.includes('href="pdfs/L11%20Cell%20Wall.pdf"'), "index lists files");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
