/**
 * Back / forward across notes and PDFs (js/core/navHistory.js).
 * Run: node tests/nav-history-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { createNavHistory } from "../js/core/navHistory.js";

const { test, finish, assertEq } = createNodeHarness("nav-history");
const note = (path, line) => ({ kind: "note", path, line });
const pdf = (path, page) => ({ kind: "pdf", path, page });

try {
  await test("visits add entries; staying in a document only updates its position", () => {
    const h = createNavHistory();
    h.observe(note("A.md", 3));
    h.observe(note("A.md", 40));
    h.observe(pdf("L.pdf", 2));
    assertEq(h.entries().length, 2);
    assertEq(h.entries()[0].line, 40);
    assertEq(h.canBack, true);
    assertEq(h.canForward, false);
  });

  await test("back returns to where you were and saves where you are; forward goes again", () => {
    const h = createNavHistory();
    h.observe(note("A.md", 12));
    h.observe(pdf("L.pdf", 1));
    const back = h.back(pdf("L.pdf", 9));
    assertEq(JSON.stringify(back), JSON.stringify({ kind: "note", path: "A.md", title: "", line: 12 }));
    const fwd = h.forward(note("A.md", 20));
    assertEq(fwd.page, 9);
    assertEq(h.entries()[0].line, 20);
    assertEq(h.forward(), null);
  });

  await test("a new visit after going back drops the forward entries", () => {
    const h = createNavHistory();
    h.observe(note("A.md"));
    h.observe(note("B.md"));
    h.observe(note("C.md"));
    h.back();
    h.back();
    h.observe(pdf("D.pdf", 4));
    assertEq(h.entries().map((e) => e.path).join(","), "A.md,D.pdf");
    assertEq(h.canForward, false);
  });

  await test("survives a relaunch through storage, capped, junk dropped", () => {
    let saved = null;
    const h = createNavHistory({ save: (d) => (saved = JSON.parse(JSON.stringify(d))), max: 3 });
    for (const p of ["1.md", "2.md", "3.md", "4.md"]) h.observe(note(p, 1));
    assertEq(saved.entries.map((e) => e.path).join(","), "2.md,3.md,4.md");
    const again = createNavHistory({ load: () => ({ ...saved, entries: [...saved.entries, { kind: "x" }] }) });
    assertEq(again.last.path, "4.md");
    assertEq(again.canBack, true);
  });
} finally {
  finish();
}
