/**
 * Editable bookmarks: tree edits, page-edit remapping, and writing/reading /Outlines
 * (js/core/outlineTree.js, via writeOpeFile for the save path).
 * Run: node tests/outline-tree-tests.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import {
  countBookmarks,
  findBookmark,
  flattenBookmarks,
  indentBookmark,
  insertBookmark,
  moveBookmark,
  normalizeOutline,
  outdentBookmark,
  outlineFromPdfJs,
  readOutline,
  remapBookmarkPages,
  removeBookmark,
  shiftBookmark,
  updateBookmark,
  writeOutline,
} from "../js/core/outlineTree.js";
import { writeOpeFile, readOpeFile } from "../js/core/annotPdf.js";
import { oldToNewMap, planDelete, planMovePage, rewritePdfPages } from "../js/core/pagePlan.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const PDFLib = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const fonts = { regular: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Regular.ttf")) };
const N = PDFLib.PDFName.of;

const { test, finish } = createNodeHarness("outline-tree");

const titles = (items) => flattenBookmarks(items, { all: true }).map(({ node, depth }) => `${"-".repeat(depth)}${node.title}`);

function sample() {
  return normalizeOutline([
    { id: "a", title: "Intro", page: 1 },
    { id: "b", title: "Adrenal", page: 2, items: [{ id: "b1", title: "Cortex", page: 2 }, { id: "b2", title: "Medulla", page: 3 }] },
    { id: "c", title: "Summary", page: 4 },
  ]);
}

async function makePdf(pages = 5) {
  const doc = await PDFLib.PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([612, 792]);
  return doc.save();
}

await test("tree edits: insert, rename, delete, never mutating the input", ({ assertEq, assert }) => {
  const t = sample();
  const frozen = JSON.stringify(t);
  const added = insertBookmark(t, { id: "n", title: "New", page: 3 }, { after: "b" });
  assertEq(titles(added).join("|"), "Intro|Adrenal|-Cortex|-Medulla|New|Summary");
  const inside = insertBookmark(t, { id: "k", title: "Kid", page: 1 }, { inside: "a" });
  assertEq(titles(inside).join("|"), "Intro|-Kid|Adrenal|-Cortex|-Medulla|Summary");
  assert(findBookmark(inside, "a").node.open, "parent opens to show the new child");
  const renamed = updateBookmark(t, "b1", { title: "  Adrenal cortex \n" });
  assertEq(findBookmark(renamed, "b1").node.title, "Adrenal cortex");
  const gone = removeBookmark(t, "b");
  assertEq(titles(gone).join("|"), "Intro|Summary", "children go with their parent");
  assertEq(JSON.stringify(t), frozen, "input untouched");
  assertEq(removeBookmark(t, "nope"), t, "no-op returns the same tree");
});

await test("reorder and nest: shift, indent, outdent, drag before/after/inside", ({ assertEq }) => {
  const t = sample();
  assertEq(titles(shiftBookmark(t, "c", -1)).join("|"), "Intro|Summary|Adrenal|-Cortex|-Medulla");
  assertEq(shiftBookmark(t, "a", -1), t, "first can't move up");
  assertEq(titles(indentBookmark(t, "c")).join("|"), "Intro|Adrenal|-Cortex|-Medulla|-Summary");
  assertEq(indentBookmark(t, "a"), t, "nothing above to nest under");
  assertEq(titles(outdentBookmark(t, "b1")).join("|"), "Intro|Adrenal|-Medulla|Cortex|Summary");
  assertEq(outdentBookmark(t, "a"), t, "top level can't go further out");
  assertEq(titles(moveBookmark(t, "c", "a", "before")).join("|"), "Summary|Intro|Adrenal|-Cortex|-Medulla");
  assertEq(titles(moveBookmark(t, "a", "b2", "inside")).join("|"), "Adrenal|-Cortex|-Medulla|--Intro|Summary");
  assertEq(moveBookmark(t, "b", "b1", "inside"), t, "can't drop a bookmark into its own child");
});

await test("re-pointing a file-read bookmark drops its old destination", ({ assertEq }) => {
  const t = normalizeOutline([{ id: "x", title: "From file", dest: [{ num: 12, gen: 0 }, { name: "XYZ" }, 0, 700, null] }]);
  const moved = updateBookmark(t, "x", { page: 3 });
  const node = findBookmark(moved, "x").node;
  assertEq(node.page, 3);
  assertEq(node.dest, undefined);
  const renamed = updateBookmark(t, "x", { title: "Renamed" });
  assertEq(findBookmark(renamed, "x").node.dest[0].num, 12, "rename keeps the original target");
});

await test("pdf.js outline items: titles, styles, open state from /Count, urls", ({ assertEq }) => {
  const items = outlineFromPdfJs([
    { title: "A\nline", dest: "chap1", bold: true, color: new Uint8ClampedArray([255, 0, 0]), count: -2, items: [{ title: "A1", dest: [{ num: 4, gen: 0 }, { name: "Fit" }] }, { title: "A2", dest: null, url: "https://example.org" }] },
    { title: "", dest: [0, { name: "XYZ" }, null, null, null], items: [], color: new Uint8ClampedArray([0, 0, 0]) },
  ]);
  assertEq(items[0].title, "A line");
  assertEq(items[0].open, false, "negative /Count = collapsed");
  assertEq(items[0].bold, true);
  assertEq(items[0].color.join(","), "1,0,0");
  assertEq(items[0].items[1].url, "https://example.org");
  assertEq(items[1].title, "Untitled");
  assertEq(items[1].color, undefined, "black is the default, not stored");
  assertEq(countBookmarks(items), 4);
});

await test("page edits: numbered targets follow their page; removed pages fall back to the one before", ({ assertEq }) => {
  const t = sample();
  const moved = remapBookmarkPages(t, oldToNewMap(planMovePage(5, 4, 1)), 5);
  assertEq(findBookmark(moved, "c").node.page, 1);
  assertEq(findBookmark(moved, "a").node.page, 2);
  const del = remapBookmarkPages(t, oldToNewMap(planDelete(5, [2, 3])), 5);
  assertEq(findBookmark(del, "b").node.page, 1, "page 2 removed: goes to page 1");
  assertEq(findBookmark(del, "b2").node.page, 1);
  assertEq(findBookmark(del, "c").node.page, 2, "page 4 is now page 2");
  const file = normalizeOutline([{ id: "f", title: "F", dest: [{ num: 9, gen: 0 }] }]);
  assertEq(remapBookmarkPages(file, oldToNewMap(planDelete(5, [1])), 5)[0].dest[0].num, 9, "file targets untouched");
});

await test("write → read round trip: nesting, order, pages, top, styles, open/closed", async ({ assertEq, assert }) => {
  const doc = await PDFLib.PDFDocument.load(await makePdf());
  const items = normalizeOutline([
    { title: "Intro", page: 1, top: 500 },
    { title: "Adrenal — ünïcode", page: 2, bold: true, italic: true, color: [0.8, 0.1, 0.1], open: false, items: [{ title: "Cortex", page: 3 }, { title: "Medulla", page: 4 }] },
    { title: "Link", url: "https://example.org/a(b)" },
  ]);
  assertEq(writeOutline(PDFLib, doc, items), 5);
  const back = readOutline(PDFLib, await PDFLib.PDFDocument.load(await doc.save()));
  assertEq(titles(back).join("|"), "Intro|Adrenal — ünïcode|-Cortex|-Medulla|Link");
  assertEq(back[0].page, 1);
  assertEq(back[0].top, 500);
  assertEq(back[1].page, 2);
  assertEq(back[1].top, 792, "no top given → top of the page");
  assertEq(back[1].open, false);
  assert(back[1].bold && back[1].italic, "styles kept");
  assertEq(back[1].color.map((v) => v.toFixed(1)).join(","), "0.8,0.1,0.1");
  assertEq(back[1].items[1].page, 4);
  assertEq(back[2].url, "https://example.org/a(b)");
  const rootDict = doc.catalog.lookup(N("Outlines"));
  assertEq(rootDict.lookup(N("Count")).asNumber(), 3, "collapsed children don't count as visible");
  assertEq(rootDict.lookup(N("First")).lookup(N("Next")).lookup(N("Count")).asNumber(), -2, "closed parent: negative count");
});

await test("file-read targets are written back as they were (explicit page refs and named dests)", async ({ assertEq }) => {
  const doc = await PDFLib.PDFDocument.load(await makePdf(3));
  const p3 = doc.getPages()[2].ref;
  const items = normalizeOutline([
    { title: "Explicit", dest: [{ num: p3.objectNumber, gen: p3.generationNumber }, { name: "FitH" }, 333] },
    { title: "Named", dest: "chapter-2" },
    { title: "Dangling", dest: [{ num: 9999, gen: 0 }, { name: "Fit" }] },
  ]);
  writeOutline(PDFLib, doc, items);
  const first = doc.catalog.lookup(N("Outlines")).lookup(N("First"));
  const dest = first.lookup(N("Dest"));
  assertEq(dest.get(0).toString(), p3.toString());
  assertEq(dest.lookup(1).asString(), "/FitH");
  assertEq(dest.lookup(2).asNumber(), 333);
  const named = first.lookup(N("Next"));
  assertEq(named.lookup(N("Dest")).decodeText(), "chapter-2");
  const dangling = named.lookup(N("Next"));
  assertEq(dangling.has(N("Dest")), false, "a target that no longer exists is left out, not written broken");
  const back = readOutline(PDFLib, doc);
  assertEq(back[0].page, 3);
  assertEq(back[0].top, 333);
});

await test("empty list removes the outline; old outline objects don't pile up across saves", async ({ assertEq, assert }) => {
  const base = await makePdf(3);
  const once = await writeOpeFile({ PDFLib, fontkit, fonts, baseBytes: base, annotations: [], outline: [{ title: "One", page: 1 }, { title: "Two", page: 2 }] });
  const opened = await readOpeFile({ PDFLib, bytes: once.bytes });
  const baseAgain = opened.baseBytes || once.bytes;
  const twice = await writeOpeFile({ PDFLib, fontkit, fonts, baseBytes: baseAgain, annotations: [], outline: [{ title: "Only", page: 3 }] });
  const doc = await PDFLib.PDFDocument.load(twice.bytes);
  assertEq(titles(readOutline(PDFLib, doc)).join("|"), "Only");
  const outlineDicts = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFLib.PDFDict && o.has(N("Title")));
  assertEq(outlineDicts.length, 1, "replaced bookmarks were dropped from the file");
  const cleared = await writeOpeFile({ PDFLib, fontkit, fonts, baseBytes: twice.bytes, annotations: [], outline: [] });
  const doc2 = await PDFLib.PDFDocument.load(cleared.bytes);
  assert(!doc2.catalog.has(N("Outlines")), "outline removed");
  const kept = await writeOpeFile({ PDFLib, fontkit, fonts, baseBytes: twice.bytes, annotations: [] });
  assertEq(titles(readOutline(PDFLib, await PDFLib.PDFDocument.load(kept.bytes))).join("|"), "Only", "no outline option = file's own kept");
});

await test("page moves keep file-read targets pointing at the same page", async ({ assertEq }) => {
  const doc = await PDFLib.PDFDocument.load(await makePdf(4));
  writeOutline(PDFLib, doc, [{ title: "Third", page: 3 }]);
  const moved = await rewritePdfPages(PDFLib, await doc.save(), planMovePage(4, 3, 1));
  const back = readOutline(PDFLib, await PDFLib.PDFDocument.load(moved));
  assertEq(back[0].page, 1, "the bookmarked page moved to the front and the bookmark followed");
});

await finish();
