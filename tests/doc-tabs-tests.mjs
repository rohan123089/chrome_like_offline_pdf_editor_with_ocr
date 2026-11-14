/**
 * Tab strip helpers: focus keys, overflow → More, Recents stable, pinned never collapse.
 * Run: node tests/doc-tabs-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import {
  tabKey,
  mergeTabs,
  neighbourAfterClose,
  planStripTabs,
  maxSlotsForWidth,
  availableStripWidth,
} from "../js/docTabs.js";
import { recentFingerprintForClosedTab, recentEntryForClosedTab } from "../js/core/recentPdfs.js";

const { test, finish, assert, assertEq } = createNodeHarness("doc-tabs");

await test("tabKey prefers path, then handle, then doc id", () => {
  assertEq(tabKey({ sourcePath: "C:/A.pdf", docId: "d1" }), "path:c:\\a.pdf");
  assertEq(tabKey({ fileHandleKey: "h1", docId: "d1" }), "handle:h1");
  assertEq(tabKey({ docId: "d1" }), "doc:d1");
  assertEq(tabKey({}), "");
});

await test("mergeTabs keeps open tabs and fills from saved", () => {
  const open = [{ key: "path:a", name: "A" }];
  const saved = [
    { key: "path:b", name: "B" },
    { key: "path:a", name: "A-old" },
  ];
  const merged = mergeTabs(open, saved);
  assertEq(merged.map((t) => t.key).join(","), "path:b,path:a");
  assertEq(merged.find((t) => t.key === "path:a").name, "A");
});

await test("neighbourAfterClose picks next then previous", () => {
  const tabs = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assertEq(neighbourAfterClose(tabs, 0).id, "b");
  assertEq(neighbourAfterClose(tabs, 2).id, "b");
  assertEq(neighbourAfterClose([{ id: "only" }], 0), null);
});

await test("planStripTabs shows all when they fit", () => {
  const tabs = [
    { id: "1", pinned: false },
    { id: "2", pinned: false },
  ];
  const { visible, overflow } = planStripTabs(tabs, { shownId: "1", maxSlots: 5 });
  assertEq(visible.length, 2);
  assertEq(overflow.length, 0);
});

await test("planStripTabs overflows only when strip is full", () => {
  const tabs = [
    { id: "a", pinned: false },
    { id: "b", pinned: false },
    { id: "c", pinned: false },
    { id: "d", pinned: false },
  ];
  const { visible, overflow } = planStripTabs(tabs, { shownId: "a", maxSlots: 2 });
  assert(visible.some((t) => t.id === "a"), "shown tab stays visible");
  assertEq(visible.length, 2);
  assertEq(overflow.length, 2);
  assert(!overflow.some((t) => t.id === "a"), "shown tab never overflows");
});

await test("planStripTabs never collapses pinned tabs", () => {
  const tabs = [
    { id: "pin", pinned: true },
    { id: "shown", pinned: false },
    { id: "x", pinned: false },
    { id: "y", pinned: false },
  ];
  const { visible, overflow } = planStripTabs(tabs, { shownId: "shown", maxSlots: 2 });
  assert(visible.some((t) => t.id === "pin"), "pinned stays");
  assert(visible.some((t) => t.id === "shown"), "shown stays");
  assert(overflow.every((t) => !t.pinned), "no pinned in overflow");
  assert(overflow.length >= 1, "extras overflow");
});

await test("maxSlotsForWidth reserves Recents; More only when overflowing", () => {
  const wide = maxSlotsForWidth(800, 3, { tabPx: 132, recentPx: 72, morePx: 72 });
  assertEq(wide, 3);
  const tight = maxSlotsForWidth(300, 5, { tabPx: 132, recentPx: 72, morePx: 72 });
  assert(tight < 5, "fewer slots when strip is short");
  assert(tight >= 1, "at least one slot");
});

await test("overflow only when count > slots (1–2 tabs do not falsely overflow)", () => {
  // Typical strip share (~62% of a mid window) easily fits two chips + Recents.
  const slots2 = maxSlotsForWidth(520, 2, { tabPx: 132, recentPx: 72, morePx: 72 });
  assertEq(slots2, 2);
  const { overflow: o2 } = planStripTabs(
    [
      { id: "pdf", pinned: false },
      { id: "note", pinned: false },
    ],
    { shownId: "note", maxSlots: slots2 },
  );
  assertEq(o2.length, 0, "opening one note beside a PDF must not shove the PDF into More");

  const slots1 = maxSlotsForWidth(520, 1, { tabPx: 132, recentPx: 72, morePx: 72 });
  assertEq(slots1, 1);
  const { overflow: o1 } = planStripTabs([{ id: "only", pinned: false }], {
    shownId: "only",
    maxSlots: slots1,
  });
  assertEq(o1.length, 0);

  // Truly full strip: count > slots → overflow.
  const { overflow: oFull } = planStripTabs(
    [
      { id: "a", pinned: false },
      { id: "b", pinned: false },
      { id: "c", pinned: false },
      { id: "d", pinned: false },
    ],
    { shownId: "a", maxSlots: 2 },
  );
  assert(oFull.length > 0, "overflow when count exceeds slots");
});

await test("availableStripWidth prefers parent share over content-sized bar", () => {
  const parent = { clientWidth: 1000, children: [] };
  const bar = {
    clientWidth: 140, // content-sized (one chip) — must not drive maxSlots alone
    parentElement: parent,
  };
  parent.children = [bar];
  // Without getComputedStyle, falls back to parent width; real CSS max-width 62% applies in browser.
  const w = availableStripWidth(bar);
  assert(w >= 140, "at least self width");
  assert(w >= 500, "uses parent share so 1–2 tabs do not falsely overflow");
});

await test("closed tab without docId still gets a Recent fingerprint from path", () => {
  const fp = recentFingerprintForClosedTab(
    { sourcePath: "C:/Lectures/Cardio.pdf", name: "Cardio.pdf" },
    [],
  );
  assertEq(fp, "path:c:\\lectures\\cardio.pdf");
});

await test("closed tab without docId reuses matching Home Recent fingerprint", () => {
  const recent = [
    {
      fingerprint: "doc-stable-1",
      docId: "doc-stable-1",
      sourcePath: "C:\\Lectures\\Cardio.pdf",
      pdfName: "Cardio.pdf",
    },
  ];
  const fp = recentFingerprintForClosedTab({ sourcePath: "C:/Lectures/Cardio.pdf" }, recent);
  assertEq(fp, "doc-stable-1");
});

await test("closed tab without docId can key off fileHandleKey", () => {
  assertEq(recentFingerprintForClosedTab({ fileHandleKey: "h42" }, []), "handle:h42");
  assertEq(
    recentFingerprintForClosedTab({ fileHandleKey: "h42" }, [{ fingerprint: "prev", fileHandleKey: "h42" }]),
    "prev",
  );
});

await test("rememberClosed note lands in unified Recents entry", () => {
  const note = recentEntryForClosedTab(
    { kind: "note", name: "Lecture.md", sourcePath: "C:/Vault/Lecture.md" },
    [],
  );
  assert(note, "notes are remembered");
  assertEq(note.pdfName, "Lecture.md");
  assertEq(note.fingerprint, "path:c:\\vault\\lecture.md");
  assertEq(note.sourcePath, "C:/Vault/Lecture.md");

  const pdf = recentEntryForClosedTab(
    { kind: "pdf", name: "Scan.pdf", sourcePath: "C:/Vault/Scan.pdf", docId: "doc-scan" },
    [],
  );
  assert(pdf, "pdfs are remembered");
  assertEq(pdf.fingerprint, "doc-scan");

  assertEq(recentEntryForClosedTab({ kind: "note", name: "Scratch.md" }, []), null, "no path → skip");
});

await test("path open key matches tabKey used for focusExistingTab", () => {
  // openPdfPathAt / focusExistingTab use sourcePath → same key as restored inactive tabs.
  const path = "D:/Vault/Notes/scan.pdf";
  assertEq(tabKey({ sourcePath: path }), "path:d:\\vault\\notes\\scan.pdf");
  assertEq(tabKey({ sourcePath: path, docId: "ignored-when-path" }), "path:d:\\vault\\notes\\scan.pdf");
});

await finish();
