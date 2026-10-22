/**
 * Split view helpers: which open tabs can sit on the other side, and how a source is classified.
 * Run: node tests/split-view-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { neighbourAfterClose } from "../js/docTabs.js";
import { isNoteSplitSource, listSplitCandidateTabs } from "../js/splitSources.js";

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

await finish();
