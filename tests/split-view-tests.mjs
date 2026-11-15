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

await finish();
