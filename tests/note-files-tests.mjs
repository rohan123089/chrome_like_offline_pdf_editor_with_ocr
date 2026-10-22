/**
 * Markdown notes outside Study: link resolution and files written next to the PDF
 * (electron/noteFiles.cjs), the PDF text → Markdown export (js/snip.js).
 * Run: node tests/note-files-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";
import { pagesToMarkdown, snipFileName, textNoteName } from "../js/snip.js";
import { baseName, outlineTree } from "../js/noteView.js";

const requireCjs = createRequire(import.meta.url);
const nf = requireCjs("../electron/noteFiles.cjs");
const { allowPath } = requireCjs("../electron/fileSave.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("note-files");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "note-files-"));
const vault = path.join(tmp, "Vault");
const course = path.join(vault, "Medical School", "CSI");
const write = (p, text = "x") => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
write(path.join(course, "Adrenal.md"), "# Adrenal\nSee [[Cortisol]] and [[lecture.pdf#page=3]].");
write(path.join(course, "lecture.pdf"), "%PDF-1.4");
write(path.join(vault, "Topics", "Cortisol.md"), "# Cortisol");
write(path.join(vault, "Index.md"), "# Index");
const fromNote = path.join(course, "Adrenal.md");

try {
  await test("[[Note]] finds Note.md anywhere in the vault", async () => {
    const hit = await nf.resolveNoteLink(fromNote, "Cortisol");
    assertEq(hit?.kind, "md");
    assertEq(hit.path, path.join(vault, "Topics", "Cortisol.md"));
  });

  await test("a PDF link resolves next to the note and drops the #page part", async () => {
    const hit = await nf.resolveNoteLink(fromNote, "lecture.pdf#page=3");
    assertEq(hit?.kind, "pdf");
    assertEq(hit.path, path.join(course, "lecture.pdf"));
  });

  await test("vault-root paths and URL-encoded names resolve", async () => {
    assertEq((await nf.resolveNoteLink(fromNote, "Index"))?.path, path.join(vault, "Index.md"));
    assertEq((await nf.resolveNoteLink(fromNote, "Topics/Cortisol%2Emd"))?.path, path.join(vault, "Topics", "Cortisol.md"));
  });

  await test("links that climb out with .. or don't exist return null", async () => {
    // A real file outside the vault, three levels up from the note: a bypass would resolve to it.
    write(path.join(tmp, "secret.md"), "outside");
    for (const climb of [
      "../../../secret.md",
      "..%5C..%5C..%5Csecret.md",
      "..%2F..%2F..%2Fsecret.md",
      "..\\..\\..\\secret.md",
      "%2E%2E/%2E%2E/%2E%2E/secret.md",
      ".. /.. /.. /secret.md",
      ".../.../secret.md",
      `${tmp.replace(/\\/g, "/")}/secret.md`,
    ]) {
      assertEq(await nf.resolveNoteLink(fromNote, climb), null, climb);
    }
    assertEq(await nf.resolveNoteLink(fromNote, "Nope"), null);
    assertEq(await nf.resolveNoteLink(path.join(course, "lecture.pdf"), "Cortisol"), null);
  });

  await test("UNC-looking and backslash links stay inside the vault", async () => {
    assertEq(await nf.resolveNoteLink(fromNote, "//server/share/x.md"), null);
    assertEq((await nf.resolveNoteLink(fromNote, "Topics\\Cortisol"))?.path, path.join(vault, "Topics", "Cortisol.md"));
    assertEq((await nf.resolveNoteLink(fromNote, "Topics%5CCortisol.md"))?.path, path.join(vault, "Topics", "Cortisol.md"));
  });

  await test("noteStat only answers for .md files", async () => {
    const st = await nf.noteStat(fromNote);
    assert(st && st.mtimeMs > 0 && st.size > 0, "stat of a note");
    assertEq(await nf.noteStat(path.join(course, "lecture.pdf")), null);
  });

  await test("safeBesideName accepts a bare .png/.md name only", () => {
    assertEq(nf.safeBesideName("lecture p3 101500.png"), "lecture p3 101500.png");
    assertEq(nf.safeBesideName("lecture - Text.md"), "lecture - Text.md");
    for (const bad of ["../x.png", "sub/x.png", "x.exe", "x.png.exe", "a:b.png", "", "C:\\x.md", "CON.md", "nul.png", "com1.md", "LPT9.png", "aux.notes.md", ".md", ".hidden.png"]) {
      assertEq(nf.safeBesideName(bad), "", bad);
    }
  });

  await test("writeBesidePdf needs a PDF the user opened", async () => {
    const other = path.join(tmp, "Other", "x.pdf");
    write(other, "%PDF");
    let threw = false;
    try {
      await nf.writeBesidePdf({ pdfPath: other, name: "a.md", text: "hi" });
    } catch {
      threw = true;
    }
    assert(threw, "unopened PDF refused");
    assert(!fs.existsSync(path.join(tmp, "Other", "a.md")), "nothing written");
  });

  await test("writeBesidePdf writes, then asks before replacing", async () => {
    const pdf = path.join(course, "lecture.pdf");
    allowPath(pdf);
    const first = await nf.writeBesidePdf({ pdfPath: pdf, name: "lecture - Text.md", text: "one" });
    assertEq(first.exists, false);
    assertEq(fs.readFileSync(path.join(course, "lecture - Text.md"), "utf8"), "one");
    const again = await nf.writeBesidePdf({ pdfPath: pdf, name: "lecture - Text.md", text: "two" });
    assertEq(again.exists, true);
    assertEq(fs.readFileSync(path.join(course, "lecture - Text.md"), "utf8"), "one", "not replaced without overwrite");
    await nf.writeBesidePdf({ pdfPath: pdf, name: "lecture - Text.md", text: "two", overwrite: true });
    assertEq(fs.readFileSync(path.join(course, "lecture - Text.md"), "utf8"), "two");
    const png = await nf.writeBesidePdf({ pdfPath: pdf, name: "snip.png", buffer: new Uint8Array([137, 80, 78, 71]) });
    assertEq(fs.readFileSync(png.path).length, 4);
  });

  await test("nextBounds: default size without a saved place; cascades off windows sitting there", () => {
    const def = nf.nextBounds([], { width: 820, height: 900 });
    assertEq(JSON.stringify(def), JSON.stringify({ width: 820, height: 900 }), "no x/y → OS places it");
    const saved = { x: 100, y: 80, width: 900, height: 700 };
    const win = (x, y, destroyed = false) => ({ isDestroyed: () => destroyed, getBounds: () => ({ x, y }) });
    assertEq(JSON.stringify(nf.nextBounds([], saved)), JSON.stringify(saved), "free spot used as-is");
    const two = nf.nextBounds([win(100, 80), win(128, 108)], saved);
    assertEq(`${two.x},${two.y},${two.width},${two.height}`, "156,136,900,700", "steps past both");
    const gone = nf.nextBounds([win(100, 80, true)], saved);
    assertEq(`${gone.x},${gone.y}`, "100,80", "closed windows don't count");
    const stack = Array.from({ length: 20 }, (_, i) => win(100 + 28 * i, 80 + 28 * i));
    const capped = nf.nextBounds(stack, saved);
    assertEq(`${capped.x},${capped.y}`, `${100 + 28 * 12},${80 + 28 * 12}`, "gives up after 12 steps");
  });

  await test("pagesToMarkdown: one section per page, headings link to the page", () => {
    const md = pagesToMarkdown("Adrenal Lecture.pdf", [
      { page: 2, text: "Cortisol  \n\n\n\nrises" },
      { page: 1, text: "Intro" },
      { page: 3, text: "" },
    ]);
    assert(md.startsWith("---\ntype: pdf-text\nsource: \"[[Adrenal Lecture.pdf]]\"\npages: 3\n---\n"), md);
    assert(md.includes("# Adrenal Lecture\n"), "title");
    assert(md.indexOf("[[Adrenal Lecture.pdf#page=1|Page 1]]") < md.indexOf("[[Adrenal Lecture.pdf#page=2|Page 2]]"), "pages in order");
    assert(md.includes("## [[Adrenal Lecture.pdf#page=2|Page 2]]\n\nCortisol\n\nrises\n"), "blank runs collapsed, lines trimmed");
    assert(md.includes("_No text on this page._"), "empty page marked");
    assert(md.endsWith("\n") && !md.endsWith("\n\n"), "one trailing newline");
  });

  await test("file names for snips and the text note", () => {
    assertEq(textNoteName("Adrenal Lecture.pdf"), "Adrenal Lecture - Text.md");
    assertEq(snipFileName("a:b.pdf", 4, new Date(2026, 0, 1, 9, 5, 7)), "a b p4 090507.png");
    const snip = snipFileName("Lecture.pdf", 1);
    assertEq(nf.safeBesideName(snip), snip, "snip names pass the main-process check");
    assertEq(baseName("C:\\Vault\\Topics\\Cortisol.md"), "Cortisol.md");
    assertEq(baseName("/v/a/b.md"), "b.md");
  });

  await test("outlineTree nests each heading under the shallower one before it", () => {
    const h = (level, text) => ({ level, text });
    const tree = outlineTree([h(1, "Title"), h(2, "Step 1"), h(3, "Part A"), h(4, "Detail"), h(3, "Part B"), h(2, "Step 2"), h(4, "Skips a level"), h(1, "Appendix")]);
    const shape = (nodes) => nodes.map((n) => (n.items.length ? `${n.text}(${shape(n.items)})` : n.text)).join(",");
    assertEq(shape(tree), "Title(Step 1(Part A(Detail),Part B),Step 2(Skips a level)),Appendix");
    assertEq(shape(outlineTree([h(3, "Deep first"), h(2, "Then shallower"), h(3, "Child")])), "Deep first,Then shallower(Child)");
    assertEq(outlineTree([]).length, 0);
    const dups = outlineTree([h(1, "Title"), h(2, "The chain"), h(3, "Recall"), h(2, "The chain"), h(3, "Recall")]);
    assertEq(shape(dups), "Title(The chain(Recall),The chain(Recall))");
    assertEq(dups[0].items[0].text, dups[0].items[1].text);
    assert(dups[0].items[0] !== dups[0].items[1], "same-title siblings stay separate nodes");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
