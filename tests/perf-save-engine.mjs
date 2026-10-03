/**
 * Manual timing check for the save engine on a large lecture-sized PDF (not part of `npm test`).
 *   node tests/perf-save-engine.mjs [sizeMB=50] [pages=300]
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { writeOpeFile, readOpeFile } from "../js/core/annotPdf.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const PDFLib = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");
const fonts = {
  regular: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Regular.ttf")),
  bold: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Bold.ttf")),
  italic: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Italic.ttf")),
  boldItalic: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-BoldItalic.ttf")),
};

const sizeMB = Number(process.argv[2]) || 50;
const pageCount = Number(process.argv[3]) || 300;

async function makeLargePdf() {
  const doc = await PDFLib.PDFDocument.create();
  const perPage = Math.floor((sizeMB * 1024 * 1024) / pageCount);
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([612, 792]);
    // Incompressible payload per page stands in for slide images.
    const blob = doc.context.stream(crypto.randomBytes(perPage), { Type: "XObject", Subtype: "Form", BBox: [0, 0, 1, 1] });
    const ref = doc.context.register(blob);
    page.node.newXObject("Blob", ref);
    page.drawText(`Slide ${i + 1}`, { x: 40, y: 740, size: 18 });
  }
  return doc.save({ useObjectStreams: false });
}

const annotations = [];
for (let i = 0; i < 200; i++) {
  annotations.push({ id: `t${i}`, type: "text", page: (i % pageCount) + 1, x: 60, y: 100, w: 240, h: 60, text: `Note ${i}\nα-adrenergic β₂ → ↑cAMP`, fontSize: 14 });
  annotations.push({
    id: `d${i}`,
    type: "drawing",
    page: (i % pageCount) + 1,
    x: 60,
    y: 300,
    w: 300,
    h: 100,
    stroke: 3,
    points: Array.from({ length: 120 }, (_, k) => ({ x: 60 + k * 2.5, y: 300 + 50 * Math.sin(k / 8) + 50, p: 0.5 + 0.3 * Math.sin(k / 5) })),
  });
}

const t0 = performance.now();
const base = await makeLargePdf();
const t1 = performance.now();
console.log(`base PDF: ${(base.byteLength / 1048576).toFixed(1)} MB, ${pageCount} pages (built in ${(t1 - t0).toFixed(0)} ms)`);

const w0 = performance.now();
const written = await writeOpeFile({ PDFLib, fontkit, fonts, baseBytes: base, annotations, docId: "perf", studyDeck: { format: "ope-study", version: 1, markdown: "# deck" }, fast: true });
const w1 = performance.now();
console.log(`write (${annotations.length} annotations): ${(w1 - w0).toFixed(0)} ms -> ${(written.bytes.byteLength / 1048576).toFixed(1)} MB`);

const r0 = performance.now();
const read = await readOpeFile({ PDFLib, bytes: written.bytes, fast: true });
const r1 = performance.now();
console.log(`open/strip: ${(r1 - r0).toFixed(0)} ms, ${read.annotations.length} records`);

const s0 = performance.now();
await writeOpeFile({ PDFLib, fontkit, fonts, baseBytes: read.baseBytes, annotations: read.annotations, docId: "perf", fast: true });
const s1 = performance.now();
console.log(`re-save from base: ${(s1 - s0).toFixed(0)} ms`);
