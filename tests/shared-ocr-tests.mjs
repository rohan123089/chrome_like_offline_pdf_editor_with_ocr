/**
 * Shared OCR cache writes, carry-over, word boxes, and searchable-PDF placement.
 * Run: node tests/shared-ocr-tests.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createNodeHarness } from "./node-harness.mjs";
import { carryEffect, mergeCachedOcr, textWithOcr } from "../js/core/sharedOcrCache.js";
import {
  unrotateNorm,
  rotateNorm,
  wordBoxesFromRecognition,
  structureFromRecognition,
  formatOcrBlocks,
  plainFromOcrMarkup,
  sampleInkHex,
  colorizeOcrBlocks,
  blocksFromTextContent,
} from "../js/core/ocrWords.js";
import { horizontalScale, wordPdfRect, addInvisibleOcrText } from "../js/core/searchablePdf.js";

const require = createRequire(import.meta.url);
const { test, finish } = createNodeHarness("shared-ocr");
const { allowPath } = require("../electron/fileSave.cjs");
const { writeSharedOcr, carrySharedOcr, readSharedOcr } = require("../electron/sharedOcrCache.cjs");
const PDFLib = require("../libs/pdf-lib.min.js");

const page = (text, words, engine = "tesseract.js@5") => ({ text, words, engine, lang: "eng" });

await test("cache write merges pages, rounds boxes, and refuses encrypted PDFs", async ({ assertEq, assert }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-write-"));
  const pdf = path.join(dir, "Scan.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4 one");
  allowPath(pdf);
  const denied = await writeSharedOcr({
    filePath: pdf,
    encrypted: true,
    root: dir,
    pages: { 1: page("secret", []) },
  });
  assertEq(denied.reason, "encrypted");
  const first = await writeSharedOcr({
    filePath: pdf,
    root: dir,
    pageCount: 2,
    pages: { 1: page("INVOICE", [["INVOICE", 0.1, 0.2, 0.3, 0.123456]]) },
  });
  assert(first.ok, "wrote page 1");
  const second = await writeSharedOcr({
    filePath: pdf,
    root: dir,
    pages: { 2: page("due", [["due", 0, 0, 1, 1]]) },
  });
  assert(second.ok, "wrote page 2");
  const hit = await readSharedOcr({ filePath: pdf, root: dir });
  assertEq(hit.pages[1], "INVOICE");
  assertEq(hit.pages[2], "due");
  assertEq(hit.words[1][0][2], 0.2);
  assertEq(hit.words[1][0][4], 0.1235);
  fs.rmSync(dir, { recursive: true, force: true });
});

await test("carry copies OCR onto the new hash and skips burned or rotated pages", async ({ assertEq, assert }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-carry-"));
  const pdf = path.join(dir, "Scan.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4 before");
  allowPath(pdf);
  const before = await writeSharedOcr({
    filePath: pdf,
    root: dir,
    pageCount: 2,
    pages: {
      1: page("kept", [["kept", 0, 0, 0.2, 0.1]]),
      2: page("burned", [["burned", 0, 0, 0.2, 0.1]]),
    },
  });
  fs.writeFileSync(pdf, "%PDF-1.4 after save");
  const carried = await carrySharedOcr({ fromSha: before.sha, filePath: pdf, skipPages: [2], root: dir });
  assert(carried.ok && carried.carried === 1, "one page carried");
  const hit = await readSharedOcr({ filePath: pdf, root: dir });
  assertEq(hit.pages[1], "kept");
  assertEq(hit.pages[2], undefined);
  const blocked = await carrySharedOcr({ fromSha: before.sha, filePath: pdf, encrypted: true, root: dir });
  assertEq(blocked.reason, "encrypted");
  fs.rmSync(dir, { recursive: true, force: true });
});

await test("page edits: rotate skips that page, a delete breaks carry", ({ assertEq }) => {
  assertEq(JSON.stringify(carryEffect([{ from: 1 }, { from: 2, rotate: 90 }])), JSON.stringify({ broken: false, skip: [2] }));
  assertEq(carryEffect([{ from: 1 }, { from: 3 }]).broken, true);
});

await test("MCP ocr auto uses the cache only when the text layer is thin", ({ assertEq }) => {
  assertEq(textWithOcr("12", "Cortisol rises", "auto").source, "ocr");
  assertEq(textWithOcr("The adrenal cortex has three zones.", "Cortisol rises", "auto").source, "text");
  assertEq(textWithOcr("The adrenal cortex has three zones.", "Cortisol rises", "force").text, "Cortisol rises");
  assertEq(textWithOcr("12", "", "auto").source, "missing");
  assertEq(textWithOcr("12", "Cortisol rises", "off").source, "text");
});

await test("cached OCR fills only pages that don't already have text", ({ assertEq }) => {
  assertEq(
    JSON.stringify(mergeCachedOcr({ 1: "already" }, { 1: "cache", 2: "from cache", 3: "  " })),
    JSON.stringify({ 1: "already", 2: "from cache" }),
  );
});

await test("word boxes are normalised onto the unrotated page", ({ assertEq }) => {
  assertEq(JSON.stringify(unrotateNorm(0.2, 0.1, 90)), JSON.stringify([0.1, 0.8]));
  const boxes = wordBoxesFromRecognition(
    { blocks: [{ paragraphs: [{ lines: [{ words: [{ text: "Hi", bbox: { x0: 10, y0: 20, x1: 30, y1: 40 } }] }] }] }] },
    100,
    200,
    0,
  );
  assertEq(JSON.stringify(boxes), JSON.stringify([["Hi", 0.1, 0.1, 0.3, 0.2]]));
});

await test("OCR keeps paragraphs, headings, and underline", async ({ assertEq }) => {
  const box = (text, y0, y1, extra = {}) => ({ text, bbox: { x0: 0, y0, x1: 40, y1 }, ...extra });
  const structured = structureFromRecognition({
    blocks: [{
      paragraphs: [
        { lines: [{ words: [box("Adrenal", 0, 40), box("Cortex", 0, 40, { is_underlined: true })] }] },
        { lines: [
          { words: [box("Three", 60, 78), box("zones.", 60, 78, { is_underlined: true })] },
          { words: [box("More", 82, 100)] },
        ] },
        { lines: [{ words: [box("Must", 120, 138, { is_bold: true, is_underlined: true }), box("know", 120, 138, { is_bold: true, is_underlined: true })] }] },
      ],
    }],
  }, 200, 400, 0);
  assertEq(structured.text, "Adrenal Cortex\n\nThree zones. More\n\nMust know");
  assertEq(structured.blocks[0].type, "heading");
  assertEq(structured.blocks[0].text, "Adrenal <u>Cortex</u>");
  assertEq(structured.blocks[1].type, "para");
  assertEq(structured.blocks[1].text, "Three <u>zones.</u> More");
  assertEq(structured.blocks[2].underline, true);
  assertEq(structured.blocks[2].bold, true);
  assertEq(formatOcrBlocks(structured.blocks), "# Adrenal <u>Cortex</u>\n\nThree <u>zones.</u> More\n\n# **<u>Must know</u>**");
  assertEq(plainFromOcrMarkup("# **<u>Must know</u>**"), "Must know");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-blocks-"));
  const pdf = path.join(dir, "Scan.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4 blocks");
  allowPath(pdf);
  await writeSharedOcr({
    filePath: pdf,
    root: dir,
    pageCount: 1,
    pages: {
      1: {
        text: "ignored",
        words: [["Adrenal", 0, 0, 0.2, 0.1]],
        blocks: [
          { type: "heading", text: "Adrenal <u>Cortex</u>", color: "#1d4ed8" },
          { type: "para", text: "See note.", underline: true },
          { type: "nope", text: "drop me" },
        ],
        engine: "tesseract.js@5",
        lang: "eng",
      },
    },
  });
  const hit = await readSharedOcr({ filePath: pdf, root: dir });
  assertEq(hit.pages[1], "Adrenal Cortex\n\nSee note.");
  assertEq(hit.blocks[1][0].text, "Adrenal <u>Cortex</u>");
  assertEq(hit.blocks[1][0].color, "#1d4ed8");
  assertEq(hit.blocks[1][1].underline, true);
  assertEq(hit.blocks[1].length, 2);
  assertEq(formatOcrBlocks(hit.blocks[1]), '# <span color="#1d4ed8">Adrenal <u>Cortex</u></span>\n\n<u>See note.</u>');
  fs.rmSync(dir, { recursive: true, force: true });
});

await test("ink colour sampling and text-layer blocks", ({ assertEq }) => {
  const back = rotateNorm(...unrotateNorm(0.2, 0.1, 90), 90);
  assertEq(Math.round(back[0] * 1e6) / 1e6, 0.2);
  assertEq(Math.round(back[1] * 1e6) / 1e6, 0.1);
  const w = 40;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255;
  }
  // Blue ink blob in the left half.
  for (let y = 4; y < 16; y += 1) {
    for (let x = 2; x < 18; x += 1) {
      const i = (y * w + x) * 4;
      data[i] = 29;
      data[i + 1] = 78;
      data[i + 2] = 216;
    }
  }
  const imageData = { width: w, height: h, data };
  assertEq(sampleInkHex(imageData, 0, 0, 0.5, 1), "#1d4ed8");
  assertEq(sampleInkHex(imageData, 0.6, 0, 1, 1), "");
  const colored = colorizeOcrBlocks(
    [{ type: "heading", text: "INVOICE" }],
    [["INVOICE", 0.05, 0.2, 0.45, 0.8]],
    imageData,
    0,
  );
  assertEq(colored[0].color, "#1d4ed8");
  const fromLayer = blocksFromTextContent(
    [
      { str: "Title", fontName: "Helvetica-Bold", hasEOL: true },
      { str: "Body text.", fontName: "Helvetica", hasEOL: true },
    ],
    { "Helvetica-Bold": { fontFamily: "Helvetica Bold" }, Helvetica: { fontFamily: "Helvetica" } },
  );
  assertEq(fromLayer[0].type, "heading");
  assertEq(fromLayer[0].bold, true);
  assertEq(fromLayer[1].type, "para");
});

await test("a word box maps through the crop box and Tz fits its width", ({ assertEq }) => {
  const rect = wordPdfRect(["INVOICE", 0.1, 0.1, 0.4, 0.2], [0, 0, 200, 400]);
  assertEq(rect.x, 20);
  assertEq(rect.y, 320);
  assertEq(rect.width, 60);
  assertEq(rect.height, 40);
  assertEq(horizontalScale(30, 60), 200);
});

await test("searchable PDF places invisible text and skips an empty page", async ({ assertEq }) => {
  const doc = await PDFLib.PDFDocument.create();
  doc.addPage([200, 400]);
  const raw = await doc.save();
  const { bytes, pagesPlaced } = await addInvisibleOcrText(raw, {
    1: [["INVOICE", 0.1, 0.1, 0.4, 0.2]],
    2: [["nope", 0, 0, 1, 1]],
  }, PDFLib);
  assertEq(pagesPlaced, 1);
  const again = await PDFLib.PDFDocument.load(bytes);
  const contents = again.getPages()[0].node.Contents();
  assertEq(Boolean(contents), true);
});

finish();
