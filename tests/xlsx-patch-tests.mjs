/** js/core/xlsxPatch.js with the real engine: edits land, everything else survives. Run: node tests/xlsx-patch-tests.mjs */
import fs from "node:fs";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { initSync, Model } from "@ironcalc/wasm-xlsx";
import { createNodeHarness } from "./node-harness.mjs";
import { patchWorkbook, sameContent, wouldLose } from "../js/core/xlsxPatch.js";

const { test, finish, assert, assertEq } = createNodeHarness("xlsx-patch");
const env = { DOMParser, XMLSerializer, unzipSync, zipSync };
initSync({ module: fs.readFileSync(new URL("../node_modules/@ironcalc/wasm-xlsx/wasm_bg.wasm", import.meta.url)) });
const original = new Uint8Array(fs.readFileSync(new URL("./fixtures/office/clinic-hours.xlsx", import.meta.url)));
const open = (b) => Model.fromXlsx(b, "t", "en", "UTC", "en");
function edit(run, from = original) {
  const m = open(from), baseline = m.toXlsx();
  run(m);
  const current = m.toXlsx(), out = patchWorkbook({ original: from, baseline, current, env });
  assert(sameContent(open(out).toXlsx(), current, env), "the saved file reads back the same");
  const a = unzipSync(from), b = unzipSync(out);
  return { m, out, files: b, changed: Object.keys(a).filter((k) => !b[k] || Buffer.compare(Buffer.from(a[k]), Buffer.from(b[k]))).sort(), sheet: (n) => strFromU8(b[`xl/worksheets/sheet${n}.xml`]) };
}

await test("nothing edited, nothing changed", () => assertEq(edit(() => {}).changed.join(), ""));
await test("text edit touches only its sheet and the recalculation notes", () => {
  const r = edit((m) => m.setUserInput(0, 2, 1, "Ana & <Bo>"));
  assertEq(r.changed.join(), "[Content_Types].xml,xl/_rels/workbook.xml.rels,xl/calcChain.xml,xl/workbook.xml,xl/worksheets/sheet1.xml");
  for (const part of ["conditionalFormatting", "dataValidation", "autoFilter", "mergeCell", "drawing", "legacyDrawing", "pane"]) assert(r.sheet(1).includes(part), part);
  assert(strFromU8(r.files["xl/workbook.xml"]).includes('fullCalcOnLoad="1"'));
});
await test("a new number reaches formulas on every sheet", () => {
  const r = edit((m) => m.setUserInput(0, 2, 3, "10"));
  assertEq(open(r.out).getFormattedCellValue(1, 1, 1), "237.5");
  assert(/<c r="E2"[^>]*><f[^>]*t="shared"/.test(r.sheet(1)), "shared formula kept when only its result changed");
});
await test("editing the owner of a shared formula leaves the others working", () => {
  const r = edit((m) => m.setUserInput(0, 2, 5, "=1+1")), n = open(r.out);
  assertEq(n.getCellContent(0, 3, 5), "=C3*D3"); assertEq(n.getCellContent(0, 4, 5), "=C4*D4"); assert(!r.sheet(1).includes("shared"));
});
await test("bold keeps the cell's number format and other cells' styles", () => {
  const r = edit((m) => m.updateRangeStyle({ sheet: 0, row: 3, column: 5, width: 1, height: 1 }, "font.b", "true"));
  assertEq(open(r.out).getFormattedCellValue(0, 3, 5), "$75.00");
  const ids = [...r.sheet(1).matchAll(/<c r="(E[234])"[^>]*s="(\d+)"/g)].map((m) => m[2]);
  assert(ids[1] !== ids[0] && ids[0] === ids[2], ids.join());
});
await test("cleared cell, far-away cell, column width, frozen rows", () => {
  const r = edit((m) => { m.rangeClearContents(0, 7, 1, 7, 1); m.setUserInput(0, 40, 30, "far"); m.setColumnsWidth(0, 3, 3, 222); m.setFrozenRowsCount(0, 0); });
  const n = open(r.out);
  assertEq(n.getCellContent(0, 7, 1), ""); assertEq(n.getCellContent(0, 40, 30), "far"); assertEq(n.getFrozenRowsCount(0), 0);
  assert(Math.abs(n.getColumnWidth(0, 3) - 222) < 2, String(n.getColumnWidth(0, 3)));
});
await test("renaming a table heading renames the table's column", () => {
  const r = edit((m) => m.setUserInput(2, 1, 2, "Dose mg"));
  const t = Object.keys(r.files).find((k) => /tables\/table/.test(k)); assert(strFromU8(r.files[t]).includes('name="Dose mg"'));
});
await test("what the engine's own export would drop is noticed", () => {
  const m = open(original); m.insertRows(0, 3, 1);
  const lost = wouldLose(original, m.toXlsx(), env); for (const w of ["charts", "pictures", "comments", "dropdowns and entry rules"]) assert(lost.includes(w), `${w}: ${lost}`);
});
finish();
