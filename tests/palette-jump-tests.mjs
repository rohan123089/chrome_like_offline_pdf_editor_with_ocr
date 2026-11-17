/**
 * Command palette jumps: "#" headings and page numbers.
 * Run: node tests/palette-jump-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { flattenOutline, headingLabel, headingQuery, pageFromQuery, rankHeadings } from "../js/core/paletteJump.js";

const { test, finish, assertEq } = createNodeHarness("palette-jump");

try {
  await test("page numbers: 12, p 12, page 12, :12; not words", () => {
    for (const q of ["12", "p 12", "page 12", "pg12", ":12", " P. 12 "]) assertEq(pageFromQuery(q), 12, q);
    for (const q of ["renal", "12b", "", "p"]) assertEq(pageFromQuery(q), 0, q);
  });

  await test("# asks for headings", () => {
    assertEq(JSON.stringify(headingQuery("#ren")), JSON.stringify({ heading: true, text: "ren" }));
    assertEq(JSON.stringify(headingQuery("## ")), JSON.stringify({ heading: true, text: "" }));
    assertEq(headingQuery("ren").heading, false);
  });

  await test("headings rank prefix, then substring, then fuzzy; strict skips fuzzy", () => {
    const hs = [
      { text: "Overview", level: 1 },
      { text: "Renal **physiology**", level: 2 },
      { text: "Causes of renal failure", level: 2 },
      { text: "Rhythm", level: 3 },
    ];
    assertEq(rankHeadings(hs, "ren").map((h) => h.text).join("|"), "Renal **physiology**|Causes of renal failure");
    assertEq(rankHeadings(hs, "").length, 4);
    assertEq(rankHeadings(hs, "physiolgy").map((h) => h.text)[0], "Renal **physiology**");
    assertEq(rankHeadings(hs, "physiolgy", { strict: true }).length, 0);
    assertEq(headingLabel({ text: "**Bold** part", level: 3 }), "    Bold part");
  });

  await test("PDF outline flattens in reading order with depth", () => {
    const flat = flattenOutline([{ title: "Ch 1", items: [{ title: "1.1" }] }, { title: "Ch 2" }]);
    assertEq(flat.map((h) => `${h.level}:${h.text}`).join(","), "1:Ch 1,2:1.1,1:Ch 2");
  });
} finally {
  finish();
}
