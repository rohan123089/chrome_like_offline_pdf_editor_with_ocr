/**
 * P5 F3: SheetJS cell edit + binary save-as-copy journal.
 * Run: node tests/sheet-workbook-tests.mjs
 */

import { createRequire, Module } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";
import {
  openWorkbook,
  sheetToGrid,
  setCell,
  writeWorkbookBytes,
  isSheetName,
} from "../js/core/sheetWorkbook.js";

const requireCjs = createRequire(import.meta.url);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sheet-wb-"));
const userData = path.join(tmp, "userData");
fs.mkdirSync(userData, { recursive: true });
const electronStub = { app: { getPath: () => userData }, ipcMain: { handle() {} }, dialog: {} };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "electron") return electronStub;
  return origLoad.call(this, request, parent, isMain);
};

const { createJournal } = requireCjs("../electron/journal.cjs");
const { saveOfficeBinary, recordBinaryWrite, unusedCopyPath } = requireCjs("../electron/binaryWrite.cjs");
const { undoBatch } = requireCjs("../electron/journalUndo.cjs");
const { JOURNAL_DIR } = requireCjs("../electron/vaultWrite.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("sheet-workbook");

const vault = path.join(tmp, "Vault");
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const course = path.join(vault, "Medical School");
fs.mkdirSync(course, { recursive: true });

let clock = Date.UTC(2026, 10, 29, 20, 0, 0);
const now = () => (clock += 1000);
const journal = createJournal({ device: "Sheet Test PC", now });

await test("isSheetName recognizes spreadsheet extensions", () => {
  assert(isSheetName("grades.xlsx"));
  assert(isSheetName("a.CSV"));
  assert(!isSheetName("slides.pptx"));
  assert(!isSheetName("note.md"));
});

await test("open → setCell → write round-trips a value", async () => {
  const XLSX = requireCjs("xlsx");
  const seed = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Drug", "Dose"],
    ["Metformin", 500],
  ]);
  XLSX.utils.book_append_sheet(seed, sheet, "Meds");
  const bytes = XLSX.write(seed, { bookType: "xlsx", type: "buffer" });

  const { XLSX: api, wb } = await openWorkbook(bytes, { name: "meds.xlsx", XLSX });
  setCell(api, wb, "Meds", "B2", 850);
  const out = await writeWorkbookBytes(api, wb);
  const again = await openWorkbook(out, { name: "meds.xlsx", XLSX: api });
  const grid = sheetToGrid(again.XLSX, again.wb, "Meds");
  assertEq(String(grid.rows[1][0]), "Metformin");
  assertEq(Number(grid.rows[1][1]), 850);
});

await test("saveOfficeBinary defaults to copy + journals kind file", async () => {
  const XLSX = requireCjs("xlsx");
  const seed = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(seed, XLSX.utils.aoa_to_sheet([["a", 1]]), "S");
  const original = path.join(course, "table.xlsx");
  const bytes = XLSX.write(seed, { bookType: "xlsx", type: "buffer" });
  fs.writeFileSync(original, bytes);

  const edited = await openWorkbook(bytes, { name: "table.xlsx", XLSX });
  setCell(edited.XLSX, edited.wb, "S", "B1", 99);
  const out = await writeWorkbookBytes(edited.XLSX, edited.wb);

  const result = await saveOfficeBinary({
    sourcePath: original,
    buffer: out,
    replace: false,
    journal,
    now,
  });
  assert(result.copied, "should save as copy");
  assert(fs.existsSync(result.path), "copy exists");
  assert(fs.existsSync(original), "original kept");
  assertEq(path.basename(result.path), "table (copy).xlsx");
  assert(result.journal?.path, "journaled path");
  assertEq(result.journal?.base_hash || "", ""); // create of new copy → no before
  assert(result.journal?.new_hash, "after blob");

  const lines = fs
    .readdirSync(path.join(vault, JOURNAL_DIR), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((d) => {
      const dir = path.join(vault, JOURNAL_DIR, d.name);
      return fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl")).flatMap((f) =>
        fs
          .readFileSync(path.join(dir, f), "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l)),
      );
    });
  const hit = lines.find((e) => e.batch_id === result.batchId);
  assert(hit, "journal line");
  assertEq(hit.kind, "file");
  assertEq(hit.op, "create");
});

await test("replace original journals before-image and undo restores bytes", async () => {
  const XLSX = requireCjs("xlsx");
  const seed = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(seed, XLSX.utils.aoa_to_sheet([["x", 1]]), "S");
  const original = path.join(course, "replace-me.xlsx");
  const beforeBytes = XLSX.write(seed, { bookType: "xlsx", type: "buffer" });
  fs.writeFileSync(original, beforeBytes);

  const edited = await openWorkbook(beforeBytes, { name: "replace-me.xlsx", XLSX });
  setCell(edited.XLSX, edited.wb, "S", "B1", 42);
  const afterBytes = Buffer.from(await writeWorkbookBytes(edited.XLSX, edited.wb));

  const result = await saveOfficeBinary({
    sourcePath: original,
    buffer: afterBytes,
    replace: true,
    journal,
    now,
  });
  assert(!result.copied);
  assert(result.journal?.base_hash, "before blob stored");
  assert(Buffer.compare(fs.readFileSync(original), afterBytes) === 0);

  const undone = await undoBatch(vault, result.batchId, { journal });
  assert(undone.ok, `undo ok: ${undone.error || JSON.stringify(undone.skipped)}`);
  assert(Buffer.compare(fs.readFileSync(original), beforeBytes) === 0, "bytes restored");
});

await test("unusedCopyPath skips existing copies", async () => {
  const base = path.join(course, "many.xlsx");
  fs.writeFileSync(base, "x");
  fs.writeFileSync(path.join(course, "many (copy).xlsx"), "y");
  const next = await unusedCopyPath(base);
  assertEq(path.basename(next), "many (copy 2).xlsx");
});

await test("recordBinaryWrite no-ops outside vault but returns hashes", async () => {
  const loose = path.join(tmp, "Loose", "out.xlsx");
  fs.mkdirSync(path.dirname(loose), { recursive: true });
  const buf = Buffer.from([1, 2, 3, 4]);
  const rec = await recordBinaryWrite({
    absPath: loose,
    before: null,
    after: buf,
    created: true,
    journal,
    now,
  });
  assertEq(rec.vaultRoot, "");
  assert(rec.new_hash);
});

finish();
