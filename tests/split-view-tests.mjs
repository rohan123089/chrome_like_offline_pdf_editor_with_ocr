/**
 * Split view helpers: which open tabs can sit on the other side, and how a source is classified.
 * Run: node tests/split-view-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { neighbourAfterClose } from "../js/docTabs.js";
import { splitOpenState } from "../js/core/splitOpenState.js";
import {
  isNoteSplitSource,
  listSplitCandidateTabs,
  planSplitDrop,
  shouldPauseSplitSync,
  splitSourceNeedsReload,
} from "../js/splitSources.js";

const { test, finish, assert, assertEq } = createNodeHarness("split-view");

await test("listSplitCandidateTabs keeps PDFs and other notes, not the note on screen", () => {
  const tabs = [
    { id: "n1", kind: "note", name: "A.md", sourcePath: "A.md", active: true },
    { id: "n2", kind: "note", name: "B.md", sourcePath: "B.md", active: false },
    { id: "p1", kind: "pdf", name: "L.pdf", sourcePath: "L.pdf", active: false },
  ];
  const ids = listSplitCandidateTabs(tabs).map((t) => t.id);
  assertEq(ids.join(","), "n2,p1");
});

await test("split pane stays open for PDF while split note state stays note-only", () => {
  const pdf = splitOpenState({ hidden: false }, { hidden: true });
  assert(pdf.paneOpen, "visible split pane is open");
  assert(!pdf.noteOpen, "hidden note host is not an open note");

  const note = splitOpenState({ hidden: false }, { hidden: false });
  assert(note.paneOpen && note.noteOpen, "visible pane and note host are an open split note");

  const closed = splitOpenState({ hidden: true }, { hidden: false });
  assert(!closed.paneOpen && !closed.noteOpen, "a hidden pane closes both states");
});

await test("listSplitCandidateTabs keeps the current PDF so you can compare it with itself", () => {
  const tabs = [{ id: "p1", kind: "pdf", name: "L.pdf", sourcePath: "L.pdf", active: true }];
  assertEq(listSplitCandidateTabs(tabs).map((t) => t.id).join(","), "p1");
});

await test("a note without a file or handle cannot go in the split picker", () => {
  const tabs = [
    { id: "n1", kind: "note", name: "Scratch.md", active: false },
    { id: "n2", kind: "note", name: "Saved.md", handle: {}, active: false },
  ];
  assertEq(listSplitCandidateTabs(tabs).map((t) => t.id).join(","), "n2");
});

await test("isNoteSplitSource recognises notes picked from a tab or Open a file", () => {
  assert(isNoteSplitSource({ kind: "note", path: "A.md" }));
  assert(isNoteSplitSource({ note: true, name: "A.md" }));
  assert(!isNoteSplitSource({ name: "L.pdf", bytes: new Uint8Array([1]) }));
  assert(!isNoteSplitSource(null));
});

await test("closing a note tab lands on the neighbouring document of either type", () => {
  const tabs = [
    { id: "n1", kind: "note" },
    { id: "p1", kind: "pdf" },
    { id: "n2", kind: "note" },
  ];
  assertEq(neighbourAfterClose(tabs, 0).id, "p1");
  assertEq(neighbourAfterClose(tabs, 1).id, "n2");
  assertEq(neighbourAfterClose(tabs, 2).id, "p1");
});

await test("split sync pauses when either PDF is missing or page counts differ", () => {
  assert(shouldPauseSplitSync(0, 0));
  assert(shouldPauseSplitSync(3, 0));
  assert(shouldPauseSplitSync(3, 2));
});

await test("split sync remains available for equal nonzero page counts", () => {
  assert(!shouldPauseSplitSync(3, 3));
});

await test("a changed PDF reloads only when it is the source shown in split", () => {
  assert(splitSourceNeedsReload({ paneOpen: true, kind: "pdf", sourceId: "p1", changedSourceId: "p1" }));
  assert(!splitSourceNeedsReload({ paneOpen: true, kind: "pdf", sourceId: "p1", changedSourceId: "p2" }));
});

await test("closed panes and note sources do not reload for PDF byte changes", () => {
  assert(!splitSourceNeedsReload({ paneOpen: false, kind: "pdf", sourceId: "p1", changedSourceId: "p1" }));
  assert(!splitSourceNeedsReload({ paneOpen: true, kind: "note", sourceId: "p1", changedSourceId: "p1" }));
});

const pdfA = { kind: "pdf", name: "A.pdf", path: "A.pdf" };
const pdfB = { kind: "pdf", name: "B.pdf", path: "B.pdf" };
const noteA = { kind: "note", name: "A.md", path: "A.md" };
const noteB = { kind: "note", name: "B.md", path: "B.md" };

await test("planSplitDrop from Home opens full screen regardless of zone", () => {
  for (const zone of ["left", "center", "right"]) {
    const plan = planSplitDrop({ leftDoc: null, rightDoc: null, isSplit: false, incomingDoc: pdfA, zone });
    assertEq(plan.mode, "single");
    assertEq(plan.mainDoc.name, "A.pdf");
    assertEq(plan.splitDoc, null);
    assertEq(plan.flipped, false);
  }
});

await test("planSplitDrop on center replaces the screen and exits split", () => {
  const single = planSplitDrop({ leftDoc: pdfA, rightDoc: null, isSplit: false, incomingDoc: noteA, zone: "center" });
  assertEq(single.mode, "single");
  assertEq(single.mainDoc.name, "A.md");
  assertEq(single.splitDoc, null);

  const fromSplit = planSplitDrop({ leftDoc: pdfA, rightDoc: noteA, isSplit: true, incomingDoc: pdfB, zone: "center" });
  assertEq(fromSplit.mode, "single");
  assertEq(fromSplit.mainDoc.name, "B.pdf");
  assertEq(fromSplit.splitDoc, null);
});

await test("planSplitDrop always puts PDF in mainDoc and note in splitDoc for highlighting", () => {
  // Single PDF + drop note on right -> PDF main (left), note split (right), not flipped
  const p1 = planSplitDrop({ leftDoc: pdfA, rightDoc: null, isSplit: false, incomingDoc: noteA, zone: "right" });
  assertEq(p1.mode, "split");
  assertEq(p1.mainDoc.name, "A.pdf");
  assertEq(p1.splitDoc.name, "A.md");
  assertEq(p1.flipped, false);

  // Single PDF + drop note on left -> PDF main (visual right), note split (visual left), flipped
  const p2 = planSplitDrop({ leftDoc: pdfA, rightDoc: null, isSplit: false, incomingDoc: noteA, zone: "left" });
  assertEq(p2.mode, "split");
  assertEq(p2.mainDoc.name, "A.pdf");
  assertEq(p2.splitDoc.name, "A.md");
  assertEq(p2.flipped, true);

  // Single note + drop PDF on right -> PDF promoted to main (visual right), note to split (visual left), flipped
  const p3 = planSplitDrop({ leftDoc: noteA, rightDoc: null, isSplit: false, incomingDoc: pdfA, zone: "right" });
  assertEq(p3.mode, "split");
  assertEq(p3.mainDoc.name, "A.pdf");
  assertEq(p3.splitDoc.name, "A.md");
  assertEq(p3.flipped, true);

  // Single note + drop PDF on left -> PDF promoted to main (visual left), note to split (visual right), not flipped
  const p4 = planSplitDrop({ leftDoc: noteA, rightDoc: null, isSplit: false, incomingDoc: pdfA, zone: "left" });
  assertEq(p4.mode, "split");
  assertEq(p4.mainDoc.name, "A.pdf");
  assertEq(p4.splitDoc.name, "A.md");
  assertEq(p4.flipped, false);
});

await test("planSplitDrop in split screen replaces only the targeted side", () => {
  // Replace right note with another note; left PDF stays
  const r1 = planSplitDrop({ leftDoc: pdfA, rightDoc: noteA, isSplit: true, incomingDoc: noteB, zone: "right" });
  assertEq(r1.mode, "split");
  assertEq(r1.mainDoc.name, "A.pdf");
  assertEq(r1.splitDoc.name, "B.md");
  assertEq(r1.flipped, false);

  // Replace left PDF with another PDF; right note stays
  const r2 = planSplitDrop({ leftDoc: pdfA, rightDoc: noteA, isSplit: true, incomingDoc: pdfB, zone: "left" });
  assertEq(r2.mode, "split");
  assertEq(r2.mainDoc.name, "B.pdf");
  assertEq(r2.splitDoc.name, "A.md");
  assertEq(r2.flipped, false);

  // Flipped (note left, PDF right): replace right PDF with another PDF; left note stays flipped
  const r3 = planSplitDrop({ leftDoc: noteA, rightDoc: pdfA, isSplit: true, incomingDoc: pdfB, zone: "right" });
  assertEq(r3.mode, "split");
  assertEq(r3.mainDoc.name, "B.pdf");
  assertEq(r3.splitDoc.name, "A.md");
  assertEq(r3.flipped, true);

  // Flipped (note left, PDF right): replace left note with a PDF -> PDF + PDF, unflipped
  const r4 = planSplitDrop({ leftDoc: noteA, rightDoc: pdfA, isSplit: true, incomingDoc: pdfB, zone: "left" });
  assertEq(r4.mode, "split");
  assertEq(r4.mainDoc.name, "B.pdf");
  assertEq(r4.splitDoc.name, "A.pdf");
  assertEq(r4.flipped, false);
});

await finish();
