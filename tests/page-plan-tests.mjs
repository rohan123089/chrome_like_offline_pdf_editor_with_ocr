/**
 * Page plans (move/delete/rotate/insert/duplicate) and the in-place byte rewrite: the same page
 * objects are re-linked, so the outline, form fields and inherited page attributes survive.
 */
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
import {
  planMovePage,
  planDelete,
  planRotate,
  planInsertBlankAfter,
  planDuplicate,
  planFromOrder,
  composePlans,
  oldToNewMap,
  applyPlanToPageIds,
  isIdentityPlan,
  identityPlan,
  rewritePdfPages,
} from "../js/core/pagePlan.js";
import { remapDeckPages, createDeck } from "../js/core/studyDeck.js";

const require = createRequire(import.meta.url);
const PDFLib = require("pdf-lib");
const { PDFName, PDFString } = PDFLib;
const { test, finish, assert, assertEq } = createNodeHarness("page-plan");

const TAG = PDFName.of("OPETestId");

async function makeDoc(n, { outline = false, form = false } = {}) {
  const doc = await PDFLib.PDFDocument.create();
  const pages = [];
  for (let i = 1; i <= n; i += 1) {
    const page = doc.addPage([400 + i, 600]);
    page.node.set(TAG, PDFString.of(`p${i}`));
    pages.push(page);
  }
  if (outline) {
    const ctx = doc.context;
    const outlineRef = ctx.nextRef();
    const itemRef = ctx.nextRef();
    ctx.assign(itemRef, ctx.obj({ Title: PDFString.of("Chapter on page 1"), Parent: outlineRef, Dest: [pages[0].ref, "Fit"] }));
    ctx.assign(outlineRef, ctx.obj({ Type: "Outlines", First: itemRef, Last: itemRef, Count: 1 }));
    doc.catalog.set(PDFName.of("Outlines"), outlineRef);
  }
  if (form) {
    const field = doc.getForm().createTextField("answer");
    field.setText("kept");
    field.addToPage(pages[1], { x: 40, y: 40, width: 120, height: 24 });
  }
  return doc.save({ useObjectStreams: false });
}

async function ids(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  return doc.getPages().map((p) => {
    const v = p.node.get(TAG);
    return v ? v.decodeText() : "blank";
  });
}

await test("planMovePage moves one page and shifts the rest", () => {
  const plan = planMovePage(5, 1, 3);
  assertEq(plan.map((e) => e.from).join(), "2,3,1,4,5", "order");
  const map = oldToNewMap(plan);
  assertEq(map(1), 3, "page 1 → 3");
  assertEq(map(2), 1, "page 2 → 1");
  assertEq(map(5), 5, "page 5 stays");
});

await test("composePlans folds a later edit into the earlier one", () => {
  const a = planMovePage(5, 1, 3); // 2,3,1,4,5
  const b = planMovePage(5, 5, 1); // against a's result: 5,2,3,1,4
  const c = composePlans(a, b);
  assertEq(c.map((e) => e.from).join(), "5,2,3,1,4", "composed");
  const del = composePlans(c, planDelete(5, [2]));
  assertEq(del.map((e) => e.from).join(), "5,3,1,4", "then delete the new page 2 (old 2)");
  const rot = composePlans(planRotate(3, [1], 90), planRotate(3, [1], 90));
  assertEq(rot[0].rotate, 180, "rotations add up");
  assert(isIdentityPlan(composePlans(planRotate(2, [1], 90), planRotate(2, [1], -90)), 2), "rotations cancel");
});

await test("delete/insert/duplicate maps follow the pages", () => {
  const del = oldToNewMap(planDelete(5, [2, 4]));
  assertEq([1, 2, 3, 4, 5].map(del).join(), "1,0,2,0,3", "delete");
  const ins = planInsertBlankAfter(3, [1], () => [100, 200]);
  assertEq(ins.length, 4, "one blank added");
  assert(ins[1].blank, "blank after page 1");
  assertEq(oldToNewMap(ins)(2), 3, "page 2 shifts down");
  const dup = planDuplicate(3, [2]);
  assertEq(dup.map((e) => e.from).join(), "1,2,2,3", "copy right after");
  assertEq(oldToNewMap(dup)(3), 4, "page 3 shifts");
  assertEq(planDuplicate(3, [1], { atEnd: true }).map((e) => e.from).join(), "1,2,3,1", "copy at the end");
  assertEq(planFromOrder([2, 0, 1]).map((e) => e.from).join(), "3,1,2", "sidebar order");
});

await test("applyPlanToPageIds keeps ids on move/delete; copies and blanks get new ids", () => {
  const ids = ["a", "b", "c"];
  const moved = applyPlanToPageIds(ids, planMovePage(3, 1, 3));
  assertEq(moved.join(), "b,c,a", "reorder keeps identities");
  const del = applyPlanToPageIds(ids, planDelete(3, [2]));
  assertEq(del.join(), "a,c", "delete drops b");
  let n = 0;
  const dup = applyPlanToPageIds(ids, planDuplicate(3, [2]), () => `n${++n}`);
  assertEq(dup[0], "a");
  assertEq(dup[1], "b", "original keeps id");
  assertEq(dup[2], "n1", "copy gets new id");
  assertEq(dup[3], "c");
  const blank = applyPlanToPageIds(["a", "b", "c"], planInsertBlankAfter(3, [1], () => [1, 1]), () => `n${++n}`);
  assertEq(blank[0], "a");
  assert(blank[1].startsWith("n"), "blank is new");
  assertEq(blank[2], "b");
  assertEq(blank[3], "c");
});

await test("study deck source pages and covered list follow a move", () => {
  const deck = createDeck({ pdfName: "x.pdf", pageCount: 5 });
  deck.questions.push({ id: "q1", sourcePage: 1 }, { id: "q2", sourcePage: 2 }, { id: "q3", sourcePage: null });
  deck.covered = [1, 2, 5];
  const changed = remapDeckPages(deck, oldToNewMap(planMovePage(5, 1, 3)), 5);
  assert(changed, "reported a change");
  assertEq(deck.questions.map((q) => q.sourcePage).join(), "3,1,", "source pages");
  assertEq(deck.covered.join(), "1,3,5", "covered");
  remapDeckPages(deck, oldToNewMap(planDelete(5, [3])), 4);
  assertEq(deck.questions[0].sourcePage, null, "question on a deleted page loses its page");
  assertEq(deck.pageCount, 4, "page count");
});

await test("moving page 1 to 3 rewrites in place and keeps the outline target and form field", async () => {
  const base = await makeDoc(5, { outline: true, form: true });
  const out = await rewritePdfPages(PDFLib, base, planMovePage(5, 1, 3));
  assertEq((await ids(out)).join(), "p2,p3,p1,p4,p5", "page order");
  const doc = await PDFLib.PDFDocument.load(out);
  const outlines = doc.catalog.lookup(PDFName.of("Outlines"));
  const first = outlines.lookup(PDFName.of("First"));
  const destRef = first.lookup(PDFName.of("Dest")).get(0);
  const target = doc.getPages().findIndex((p) => p.ref === destRef || p.ref.toString() === destRef.toString());
  assertEq(target, 2, "outline still points at the old page 1 (now 3)");
  assertEq(doc.getForm().getTextField("answer").getText(), "kept", "form field value");
  const p2 = doc.getPages()[0];
  assertEq(p2.node.Annots()?.size() || 0, 1, "widget stays on its page");
});

await test("delete drops the page objects; rotate and blank insert land on the right pages", async () => {
  const base = await makeDoc(4);
  const del = await rewritePdfPages(PDFLib, base, planDelete(4, [2]));
  assertEq((await ids(del)).join(), "p1,p3,p4", "after delete");
  assert(del.byteLength < base.byteLength, `file shrinks (${del.byteLength} < ${base.byteLength})`);
  const rot = await rewritePdfPages(PDFLib, base, planRotate(4, [3], 90));
  const rdoc = await PDFLib.PDFDocument.load(rot);
  assertEq(rdoc.getPage(2).getRotation().angle, 90, "page 3 rotated");
  assertEq(rdoc.getPage(0).getRotation().angle, 0, "page 1 untouched");
  const ins = await rewritePdfPages(PDFLib, base, planInsertBlankAfter(4, [4], () => [200, 300]));
  const idoc = await PDFLib.PDFDocument.load(ins);
  assertEq((await ids(ins)).join(), "p1,p2,p3,p4,blank", "blank appended");
  assertEq(Math.round(idoc.getPage(4).getSize().width), 200, "blank size");
  const dup = await rewritePdfPages(PDFLib, base, planDuplicate(4, [1]));
  assertEq((await ids(dup)).join(), "p1,p1,p2,p3,p4", "copy after the page");
});

await test("pages that inherit MediaBox from the page tree keep their size when moved", async () => {
  const doc = await PDFLib.PDFDocument.create();
  for (let i = 0; i < 3; i += 1) doc.addPage([300, 500]).node.set(TAG, PDFString.of(`p${i + 1}`));
  const root = doc.catalog.Pages();
  root.set(PDFName.of("MediaBox"), doc.context.obj([0, 0, 300, 500]));
  for (const p of doc.getPages()) p.node.delete(PDFName.of("MediaBox"));
  const base = await doc.save({ useObjectStreams: false });
  const out = await rewritePdfPages(PDFLib, base, planMovePage(3, 3, 1));
  const back = await PDFLib.PDFDocument.load(out);
  assertEq((await ids(out)).join(), "p3,p1,p2", "order");
  for (const p of back.getPages()) {
    assert(p.node.get(PDFName.of("MediaBox")), "MediaBox pinned on the page");
    assertEq(Math.round(p.getSize().height), 500, "size kept");
  }
});

await test("20 moves composed on a 300-page PDF rewrite in one pass", async () => {
  const base = await makeDoc(300);
  let plan = identityPlan(300);
  for (let k = 0; k < 20; k += 1) plan = composePlans(plan, planMovePage(300, 1 + ((k * 37) % 300), 1 + ((k * 101) % 300)));
  const expected = plan.map((e) => `p${e.from}`).join();
  const t0 = Date.now();
  const out = await rewritePdfPages(PDFLib, base, plan, { fast: true });
  const ms = Date.now() - t0;
  assertEq((await ids(out)).join(), expected, "final order");
  assert(ms < 8000, `rewrite took ${ms} ms`);
});

finish();
