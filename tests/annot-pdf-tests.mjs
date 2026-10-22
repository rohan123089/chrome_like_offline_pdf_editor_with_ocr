/**
 * Save engine round-trip: editor records -> real PDF annotations -> editor records.
 * Rendering is checked with Pdfium (Chrome's PDF engine) so "visible in other apps" is verified.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import {
  writeOpeFile,
  readOpeFile,
  hasOpeMarkers,
  pageGeometry,
  wrapLines,
  applyMatrix,
  decodeLongText,
} from "../js/core/annotPdf.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);
const PDFLib = require("pdf-lib");
const fontkit = require("@pdf-lib/fontkit");

const { test, finish } = createNodeHarness("annot-pdf");

const fonts = {
  regular: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Regular.ttf")),
  bold: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Bold.ttf")),
  italic: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-Italic.ttf")),
  boldItalic: fs.readFileSync(path.join(root, "libs/fonts/NotoSans-BoldItalic.ttf")),
};

const PNG_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function makeBase() {
  const doc = await PDFLib.PDFDocument.create();
  doc.addPage([612, 792]);
  const p2 = doc.addPage([612, 792]);
  p2.setRotation(PDFLib.degrees(90));
  doc.addPage([400, 300]);
  return doc.save({ useObjectStreams: false });
}

const ANNOTS = [
  { id: "t1", type: "text", page: 1, x: 60, y: 80, w: 220, h: 70, text: "Line one\nαβγ second line", fontSize: 16, color: "#c00000", bold: true },
  { id: "n1", type: "note", page: 1, x: 320, y: 80, w: 160, h: 60, text: "Sticky note", fontSize: 12 },
  { id: "h1", type: "highlight", page: 1, x: 60, y: 200, w: 200, h: 20, color: "#ffe600" },
  {
    id: "d1",
    type: "drawing",
    page: 1,
    x: 60,
    y: 260,
    w: 200,
    h: 60,
    color: "#1030c0",
    stroke: 4,
    points: [
      { x: 60, y: 260, p: 0.2 },
      { x: 160, y: 320, p: 0.8 },
      { x: 260, y: 260, p: 0.5 },
    ],
  },
  { id: "i1", type: "image", page: 1, x: 320, y: 200, w: 80, h: 80, imageDataUrl: PNG_1PX },
  { id: "s1", type: "sticker", page: 1, x: 420, y: 200, w: 40, h: 40, color: "#22aa44" },
  { id: "r1", type: "redact", page: 1, x: 60, y: 360, w: 120, h: 24 },
  { id: "w1", type: "watermark", page: 1, x: 100, y: 500, w: 400, h: 120, text: "DRAFT", fontSize: 48 },
  { id: "c1", type: "changetext", page: 1, x: 300, y: 360, w: 150, h: 24, text: "Replaced", fontSize: 14, coverColor: "#ffffff" },
  { id: "f1", type: "formtext", page: 1, x: 60, y: 420, w: 180, h: 24, text: "typed value", fontSize: 12 },
  { id: "k1", type: "formcheck", page: 1, x: 260, y: 420, w: 18, h: 18, checked: true },
  { id: "g1", type: "sigfield", page: 1, x: 320, y: 440, w: 160, h: 40, label: "Sign here" },
  { id: "u1", type: "highlight", markup: "underline", page: 1, x: 60, y: 640, w: 200, h: 20, color: "#dc2626", opacity: 1 },
  { id: "x1", type: "highlight", markup: "strikeout", page: 1, x: 60, y: 680, w: 200, h: 20, color: "#2563eb", opacity: 1 },
  { id: "q1", type: "highlight", markup: "squiggly", page: 1, x: 60, y: 720, w: 200, h: 20, color: "#16a34a", opacity: 1 },
  { id: "t2", type: "text", page: 2, x: 100, y: 100, w: 200, h: 40, text: "Rotated page", fontSize: 14, color: "#000000" },
  { id: "u2", type: "highlight", markup: "underline", page: 2, x: 100, y: 200, w: 200, h: 20, color: "#dc2626", opacity: 1 },
  { id: "d2", type: "drawing", page: 2, x: 400, y: 300, w: 100, h: 100, color: "#ff0000", stroke: 6, points: [{ x: 400, y: 300 }, { x: 500, y: 400 }] },
];

const DECK = { version: 2, updated: "2026-09-29T00:00:00.000Z", questions: [{ id: "q1", type: "mcq", prompt: "?" }] };

let pdfium = null;
async function getPdfium() {
  if (pdfium) return pdfium;
  const src = path.join(root, "libs/pdfium/pdfium.js");
  const dest = path.join(__dirname, "_pdfium_annot_tmp.mjs");
  fs.copyFileSync(src, dest);
  try {
    const mod = await import(pathToFileURL(dest).href);
    const init = mod.init || mod.default?.init;
    pdfium = await init({ wasmBinary: fs.readFileSync(path.join(root, "libs/pdfium/pdfium.wasm")) });
    pdfium.PDFiumExt_Init();
  } finally {
    try {
      fs.unlinkSync(dest);
    } catch {
      /* ignore */
    }
  }
  return pdfium;
}

/** Render one page (annotations on) at scale 1 and return { rgba, W, H }. */
async function renderPage(bytes, pageIndex) {
  const p = await getPdfium();
  const len = bytes.byteLength;
  const filePtr = p.pdfium.wasmExports.malloc(len);
  p.pdfium.HEAPU8.set(bytes, filePtr);
  const docPtr = p.FPDF_LoadMemDocument(filePtr, len, "");
  if (!docPtr) throw new Error(`pdfium load failed ${p.FPDF_GetLastError()}`);
  const pagePtr = p.FPDF_LoadPage(docPtr, pageIndex);
  const W = Math.ceil(p.FPDF_GetPageWidthF(pagePtr));
  const H = Math.ceil(p.FPDF_GetPageHeightF(pagePtr));
  const bmp = p.FPDFBitmap_Create(W, H, 1);
  p.FPDFBitmap_FillRect(bmp, 0, 0, W, H, 0xffffffff);
  p.FPDF_RenderPageBitmap(bmp, pagePtr, 0, 0, W, H, 0, 0x10 | 0x01);
  const buf = p.FPDFBitmap_GetBuffer(bmp);
  const stride = p.FPDFBitmap_GetStride(bmp);
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) rgba.set(p.pdfium.HEAPU8.subarray(buf + y * stride, buf + y * stride + W * 4), y * W * 4);
  p.FPDFBitmap_Destroy(bmp);
  p.FPDF_ClosePage(pagePtr);
  p.FPDF_CloseDocument(docPtr);
  p.pdfium.wasmExports.free(filePtr);
  return { rgba, W, H };
}

function inkInRect({ rgba, W, H }, x, y, w, h) {
  let n = 0;
  for (let yy = Math.max(0, Math.floor(y)); yy < Math.min(H, Math.ceil(y + h)); yy++) {
    for (let xx = Math.max(0, Math.floor(x)); xx < Math.min(W, Math.ceil(x + w)); xx++) {
      const i = (yy * W + xx) * 4;
      if (!(rgba[i] > 245 && rgba[i + 1] > 245 && rgba[i + 2] > 245)) n += 1;
    }
  }
  return n;
}

const base = await makeBase();
const written = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: ANNOTS, docId: "doc-123", studyDeck: DECK, fonts });
const read = await readOpeFile({ PDFLib, bytes: written.bytes });

await test("writer reports no skipped records and no missing glyphs", ({ assertEq }) => {
  assertEq(written.warnings.skipped.length, 0, `skipped ${written.warnings.skipped.join(",")}`);
  assertEq(written.warnings.missingGlyphs, 0, "missing glyphs");
});

await test("saved file carries markers (no object streams)", ({ assert }) => {
  assert(hasOpeMarkers(written.bytes));
  assert(!hasOpeMarkers(base));
});

await test("round-trip restores every record, doc id and deck", ({ assertEq, assert }) => {
  assertEq(read.docId, "doc-123");
  assertEq(read.annotations.length, ANNOTS.length, "record count");
  assertEq(JSON.stringify(read.studyDeck), JSON.stringify(DECK), "deck");
  const ids = new Set(read.annotations.map((a) => a.id));
  for (const a of ANNOTS) assert(ids.has(a.id), `missing ${a.id}`);
});

await test("text keeps newlines, Greek, styling and geometry", ({ assertEq, assertApprox }) => {
  const t = read.annotations.find((a) => a.id === "t1");
  assertEq(t.text, "Line one\nαβγ second line");
  assertEq(t.bold, true);
  assertEq(t.color, "#c00000");
  assertApprox(t.x, 60, 1e-6);
  assertApprox(t.y, 80, 1e-6);
  assertApprox(t.w, 220, 1e-6);
  assertEq(t.page, 1);
});

await test("form values survive (field value is the source of truth)", ({ assertEq }) => {
  assertEq(read.annotations.find((a) => a.id === "f1").text, "typed value");
  assertEq(read.annotations.find((a) => a.id === "k1").checked, true);
});

await test("render copy strips our annotations and re-save does not duplicate", async ({ assertEq, assert }) => {
  assert(read.baseBytes, "baseBytes present");
  const reread = await readOpeFile({ PDFLib, bytes: read.baseBytes });
  assertEq(reread.opeCount, 0, "base still has ope annots");
  assertEq(reread.annotations.length, 0);
  const again = await writeOpeFile({ PDFLib, fontkit, baseBytes: read.baseBytes, annotations: read.annotations, docId: read.docId, studyDeck: read.studyDeck, fonts });
  const read2 = await readOpeFile({ PDFLib, bytes: again.bytes });
  assertEq(read2.annotations.length, ANNOTS.length, "second save count");
  assertEq(read2.opeCount, read.opeCount, "annotation objects stable");
  const doc = await PDFLib.PDFDocument.load(again.bytes);
  const fields = doc.getForm().getFields().length;
  assertEq(fields, 3, "form fields not duplicated");
  const ef = doc.catalog.lookup(PDFLib.PDFName.of("Names")).lookup(PDFLib.PDFName.of("EmbeddedFiles"));
  assertEq(ef.lookup(PDFLib.PDFName.of("Names")).size(), 2, "single deck attachment");
});

await test("recorder transcript links ride beside the deck and are not duplicated on re-save", async ({ assertEq }) => {
  const LINKS = { transcripts: [{ file: "Lecture - Transcript 2026-10-07 0900.md", title: "Lecture: recording", created: "2026-10-07T09:00:00.000Z" }], updated: "2026-10-07T10:00:00.000Z" };
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: ANNOTS.slice(0, 2), docId: "d", studyDeck: DECK, links: LINKS, fonts });
  const back = await readOpeFile({ PDFLib, bytes: saved.bytes });
  assertEq(JSON.stringify(back.links), JSON.stringify(LINKS), "links");
  assertEq(JSON.stringify(back.studyDeck), JSON.stringify(DECK), "deck kept");
  const again = await writeOpeFile({ PDFLib, fontkit, baseBytes: back.baseBytes, annotations: back.annotations, docId: "d", studyDeck: back.studyDeck, links: back.links, fonts });
  const doc = await PDFLib.PDFDocument.load(again.bytes);
  const ef = doc.catalog.lookup(PDFLib.PDFName.of("Names")).lookup(PDFLib.PDFName.of("EmbeddedFiles"));
  assertEq(ef.lookup(PDFLib.PDFName.of("Names")).size(), 4, "one deck + one links attachment");
  const none = await readOpeFile({ PDFLib, bytes: written.bytes });
  assertEq(none.links, null, "no links attachment -> null");
});

await test("rotated page: records keep view coordinates", ({ assertApprox }) => {
  const t2 = read.annotations.find((a) => a.id === "t2");
  assertApprox(t2.x, 100, 1e-6);
  assertApprox(t2.y, 100, 1e-6);
  const d2 = read.annotations.find((a) => a.id === "d2");
  assertApprox(d2.points[1].x, 500, 1e-6);
  assertApprox(d2.points[1].y, 400, 1e-6);
});

await test("underline, strikethrough and squiggly save as standard markup annotations and come back as themselves", async ({ assertEq, assert }) => {
  const doc = await PDFLib.PDFDocument.load(written.bytes);
  const N = PDFLib.PDFName.of;
  const byId = new Map();
  for (const page of doc.getPages()) {
    for (const ref of page.node.Annots()?.asArray() || []) {
      const d = doc.context.lookup(ref);
      const nm = d.lookup(N("NM"))?.decodeText?.() || "";
      byId.set(nm.replace(/^ope:/, ""), d);
    }
  }
  const subtype = (id) => byId.get(id)?.lookup(N("Subtype"))?.toString();
  assertEq(subtype("u1"), "/Underline");
  assertEq(subtype("x1"), "/StrikeOut");
  assertEq(subtype("q1"), "/Squiggly");
  assertEq(subtype("h1"), "/Highlight", "plain highlight unchanged");
  assertEq(subtype("u2"), "/Underline", "rotated page");
  assertEq(byId.get("u1").lookup(N("QuadPoints")).size(), 8, "quad covers the text box");
  for (const id of ["u1", "x1", "q1", "u2"]) {
    const back = read.annotations.find((a) => a.id === id);
    const orig = ANNOTS.find((a) => a.id === id);
    assertEq(back.markup, orig.markup, `${id} kind`);
    assertEq(back.color, orig.color, `${id} color`);
    assert(Math.abs(back.x - orig.x) < 1e-6 && Math.abs(back.y - orig.y) < 1e-6 && Math.abs(back.h - orig.h) < 1e-6, `${id} geometry`);
  }
});

await test("markup lines sit where they belong in the text box (Pdfium)", async ({ assert }) => {
  const shot = await renderPage(written.bytes, 0);
  const band = (a, from, to) => inkInRect(shot, a.x + 2, a.y + a.h * from, a.w - 4, a.h * (to - from));
  const [u1, x1, q1] = ["u1", "x1", "q1"].map((id) => ANNOTS.find((a) => a.id === id));
  assert(band(u1, 0.75, 1) > 100 && band(u1, 0, 0.6) === 0, "underline near the bottom only");
  assert(band(x1, 0.4, 0.7) > 100 && band(x1, 0, 0.35) === 0 && band(x1, 0.8, 1) === 0, "strikethrough through the middle only");
  assert(band(q1, 0.75, 1) > 100 && band(q1, 0, 0.6) === 0, "squiggle along the bottom only");
});

await test("view rotation change re-expresses records via PDF space", async ({ assertApprox }) => {
  const turned = await readOpeFile({ PDFLib, bytes: written.bytes, viewRotation: 90 });
  const t1 = turned.annotations.find((a) => a.id === "t1");
  // Page 1 is 612x792 portrait; rotated 90 cw, view point (x,y) -> (792 - y, x).
  assertApprox(t1.x, 792 - 80 - 70, 1e-6);
  assertApprox(t1.y, 60, 1e-6);
  assertApprox(t1.w, 70, 1e-6);
  assertApprox(t1.h, 220, 1e-6);
});

await test("geometry: page /Rotate 90 maps view origin to PDF bottom-left", ({ assertApprox }) => {
  const doc = { getRotation: () => ({ angle: 90 }), getMediaBox: () => ({ x: 0, y: 0, width: 612, height: 792 }), getCropBox: () => ({ x: 0, y: 0, width: 612, height: 792 }) };
  const g = pageGeometry(doc, 0);
  assertApprox(g.viewWidth, 792, 1e-6);
  assertApprox(g.viewHeight, 612, 1e-6);
  const [px, py] = applyMatrix(g.toPdf, 0, 0);
  assertApprox(px, 0, 1e-6);
  assertApprox(py, 0, 1e-6);
});

await test("wrapLines honors newlines and width", ({ assertEq }) => {
  const lines = wrapLines("aa bb cc\n\ndd", 5, (s) => s.length);
  assertEq(JSON.stringify(lines), JSON.stringify(["aa bb", "cc", "", "dd"]));
});

await test("Pdfium (Chrome engine) draws saved annotations; base copy is blank there", async ({ assert }) => {
  const saved = await renderPage(written.bytes, 0);
  const blank = await renderPage(read.baseBytes, 0);
  for (const a of ANNOTS.filter((x) => x.page === 1 && !["formcheck", "sigfield", "formtext", "image"].includes(x.type))) {
    const ink = inkInRect(saved, a.x, a.y, a.w, a.h);
    assert(ink > 10, `${a.id} not visible in saved file (ink=${ink})`);
    assert(inkInRect(blank, a.x, a.y, a.w, a.h) === 0, `${a.id} still drawn in base copy`);
  }
});

await test("Pdfium draws annotations on a /Rotate 90 page at the same view position", async ({ assert }) => {
  const saved = await renderPage(written.bytes, 1);
  assert(saved.W === 792 && saved.H === 612, `rotated size ${saved.W}x${saved.H}`);
  const t2 = ANNOTS.find((a) => a.id === "t2");
  assert(inkInRect(saved, t2.x, t2.y, t2.w, t2.h) > 10, "rotated text not visible");
  assert(inkInRect(saved, 440, 340, 20, 20) > 10, "rotated ink not visible on diagonal");
});

await test("open/save cycles don't grow the file or leave app data in the render copy", async ({ assert }) => {
  const contains = (u8, s) => Buffer.from(u8).includes(Buffer.from(s, "latin1"));
  let bytes = written.bytes;
  const sizes = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    const opened = await readOpeFile({ PDFLib, bytes });
    // The doc id intentionally stays in the render copy; annotation data and the deck must not.
    assert(!contains(opened.baseBytes, "OPEData"), `cycle ${cycle}: render copy still has annotation data`);
    assert(!contains(opened.baseBytes, "ope-study.json"), `cycle ${cycle}: render copy still has the deck`);
    const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: opened.baseBytes, annotations: opened.annotations, docId: opened.docId, studyDeck: opened.studyDeck, fonts });
    bytes = saved.bytes;
    sizes.push(bytes.byteLength);
  }
  const drift = Math.abs(sizes[2] - sizes[0]);
  assert(drift < 2048, `file grows across cycles: ${sizes.join(" -> ")}`);
});

/** Render with annotations OFF, so only page content counts. */
async function renderContentOnly(bytes, pageIndex) {
  const p = await getPdfium();
  const len = bytes.byteLength;
  const filePtr = p.pdfium.wasmExports.malloc(len);
  p.pdfium.HEAPU8.set(bytes, filePtr);
  const docPtr = p.FPDF_LoadMemDocument(filePtr, len, "");
  const pagePtr = p.FPDF_LoadPage(docPtr, pageIndex);
  const W = Math.ceil(p.FPDF_GetPageWidthF(pagePtr));
  const H = Math.ceil(p.FPDF_GetPageHeightF(pagePtr));
  const bmp = p.FPDFBitmap_Create(W, H, 1);
  p.FPDFBitmap_FillRect(bmp, 0, 0, W, H, 0xffffffff);
  p.FPDF_RenderPageBitmap(bmp, pagePtr, 0, 0, W, H, 0, 0x10);
  const buf = p.FPDFBitmap_GetBuffer(bmp);
  const stride = p.FPDFBitmap_GetStride(bmp);
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) rgba.set(p.pdfium.HEAPU8.subarray(buf + y * stride, buf + y * stride + W * 4), y * W * 4);
  p.FPDFBitmap_Destroy(bmp);
  p.FPDF_ClosePage(pagePtr);
  p.FPDF_CloseDocument(docPtr);
  p.pdfium.wasmExports.free(filePtr);
  return { rgba, W, H };
}

await test("flattened copy: edits are page content, no app data, fields stay fillable", async ({ assert, assertEq }) => {
  const flatAnns = ANNOTS.filter((a) => a.type !== "redact");
  const flat = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: flatAnns, fonts, flatten: true });
  assertEq(flat.warnings.skipped.length, 0, `skipped ${flat.warnings.skipped.join(",")}`);
  assert(!hasOpeMarkers(flat.bytes), "flattened copy must not carry app markers");
  const doc = await PDFLib.PDFDocument.load(flat.bytes);
  assertEq(doc.getForm().getFields().length, 3, "form fields kept");
  const annots = doc.getPage(0).node.Annots();
  const nonWidget = (annots ? annots.asArray() : []).filter((ref) => {
    const d = doc.context.lookup(ref);
    return d.lookup(PDFLib.PDFName.of("Subtype"))?.toString() !== "/Widget";
  });
  assertEq(nonWidget.length, 0, "only form widgets remain as annotations");
  const content = await renderContentOnly(flat.bytes, 0);
  for (const a of flatAnns.filter((x) => x.page === 1 && !["formcheck", "sigfield", "formtext", "image"].includes(x.type))) {
    assert(inkInRect(content, a.x, a.y, a.w, a.h) > 10, `${a.id} not baked into page content`);
  }
  const rotated = await renderContentOnly(flat.bytes, 1);
  const t2 = ANNOTS.find((a) => a.id === "t2");
  assert(inkInRect(rotated, t2.x, t2.y, t2.w, t2.h) > 10, "rotated page text not baked at view position");
  const reread = await readOpeFile({ PDFLib, bytes: flat.bytes });
  assertEq(reread.opeCount, 0, "app does not re-import a flattened copy as editable");
});

await test("annotations from other apps survive open + save untouched", async ({ assertEq, assert }) => {
  const doc = await PDFLib.PDFDocument.load(base);
  const page = doc.getPage(0);
  const foreign = doc.context.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: [500, 700, 520, 720],
    Contents: PDFLib.PDFHexString.fromText("Acrobat comment"),
    NM: PDFLib.PDFString.of("acrobat-123"),
  });
  page.node.addAnnot(doc.context.register(foreign));
  const withForeign = await doc.save({ useObjectStreams: false });
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: withForeign, annotations: ANNOTS.slice(0, 2), docId: "d", fonts });
  const opened = await readOpeFile({ PDFLib, bytes: saved.bytes });
  assertEq(opened.annotations.length, 2, "only our records are imported");
  const baseDoc = await PDFLib.PDFDocument.load(opened.baseBytes);
  const names = baseDoc
    .getPage(0)
    .node.Annots()
    .asArray()
    .map((ref) => baseDoc.context.lookup(ref).lookup(PDFLib.PDFName.of("NM"))?.decodeText?.());
  assert(names.includes("acrobat-123"), "foreign annotation kept in the render copy");
  const resaved = await writeOpeFile({ PDFLib, fontkit, baseBytes: opened.baseBytes, annotations: opened.annotations, docId: "d", fonts });
  const finalDoc = await PDFLib.PDFDocument.load(resaved.bytes);
  const finalNames = finalDoc
    .getPage(0)
    .node.Annots()
    .asArray()
    .map((ref) => finalDoc.context.lookup(ref).lookup(PDFLib.PDFName.of("NM"))?.decodeText?.());
  assertEq(finalNames.filter((n) => n === "acrobat-123").length, 1, "foreign annotation present once after re-save");
});

/** Deep equality with a numeric tolerance; returns the first differing path or "". */
function diffRecords(a, b, at = "") {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-6 ? "" : `${at}: ${a} vs ${b}`;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b ? "" : `${at}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const d = diffRecords(a[k], b[k], `${at}.${k}`);
    if (d) return d;
  }
  return "";
}

await test("every record round-trips field for field (not just its id)", ({ assert }) => {
  for (const original of ANNOTS) {
    const back = read.annotations.find((a) => a.id === original.id);
    const d = diffRecords(back, original, original.id);
    assert(!d, `record changed on round-trip: ${d}`);
  }
});

/** Rewrite every OPEData record in a saved file through `edit(record) -> record | null` (null = remove). */
async function editOpeData(bytes, edit) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  const N = (s) => PDFLib.PDFName.of(s);
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(N("Annots"));
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const dict = doc.context.lookup(annots.get(i));
      const raw = dict.lookup(N("OPEData"));
      if (!raw) continue;
      const next = edit(JSON.parse(decodeLongText(PDFLib, raw)));
      if (next == null) dict.delete(N("OPEData"));
      else dict.set(N("OPEData"), PDFLib.PDFHexString.fromText(JSON.stringify(next)));
    }
  }
  return doc.save({ useObjectStreams: false });
}

const FORM = [{ id: "fx", type: "formtext", page: 1, x: 60, y: 420, w: 180, h: 24, text: "Hi 😀 日本", fontSize: 12 }];

await test("form field text the bundled font can't draw still round-trips exactly", async ({ assertEq, assert }) => {
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: FORM, docId: "d", fonts });
  assert(saved.warnings.missingGlyphs > 0, "emoji/CJK are missing from the bundled font");
  const back = await readOpeFile({ PDFLib, bytes: saved.bytes });
  assertEq(back.annotations[0].text, "Hi 😀 日本");
  assertEq("_fieldValue" in back.annotations[0], false, "internal marker not leaked into the record");
});

await test("a form value changed or cleared in another app wins over the saved text", async ({ assertEq }) => {
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: FORM, docId: "d", fonts });
  for (const value of ["filled in Acrobat", ""]) {
    const doc = await PDFLib.PDFDocument.load(saved.bytes);
    doc.getForm().getTextField("ope_text_fx").setText(value);
    const edited = await doc.save({ useObjectStreams: false });
    const back = await readOpeFile({ PDFLib, bytes: edited });
    assertEq(back.annotations[0].text, value, `value ${JSON.stringify(value)}`);
  }
});

await test("files saved before the field-value marker keep their exact form text", async ({ assertEq }) => {
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: FORM, docId: "d", fonts });
  const legacy = await editOpeData(saved.bytes, (rec) => {
    delete rec._fieldValue;
    return rec;
  });
  const back = await readOpeFile({ PDFLib, bytes: legacy });
  assertEq(back.annotations[0].text, "Hi 😀 日本");
});

await test("an annotation that lost its app data stays in the file instead of vanishing", async ({ assertEq }) => {
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: ANNOTS.slice(0, 2), docId: "d", fonts });
  const stripped = await editOpeData(saved.bytes, () => null);
  const back = await readOpeFile({ PDFLib, bytes: stripped });
  assertEq(back.annotations.length, 0, "not importable as ours");
  const render = await PDFLib.PDFDocument.load(back.baseBytes || stripped);
  assertEq(render.getPage(0).node.Annots()?.size() || 0, 2, "both annotations still on the page");
  // And a save from that state must not delete them either.
  const resaved = await writeOpeFile({ PDFLib, fontkit, baseBytes: back.baseBytes || stripped, annotations: back.annotations, docId: "d", fonts });
  const finalDoc = await PDFLib.PDFDocument.load(resaved.bytes);
  assertEq(finalDoc.getPage(0).node.Annots()?.size() || 0, 2, "still there after the next save");
});

await test("the writer reports images it can't embed instead of failing the whole save", async ({ assert, assertEq }) => {
  const webp = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";
  const saved = await writeOpeFile({
    PDFLib,
    fontkit,
    baseBytes: base,
    annotations: [{ id: "iw", type: "image", page: 1, x: 10, y: 10, w: 20, h: 20, imageDataUrl: webp }, ANNOTS[0], { ...ANNOTS[1], id: "gone", page: 9 }],
    docId: "d",
    fonts,
  });
  assert(saved.warnings.skipped.some((s) => s.startsWith("iw")), `webp reported: ${saved.warnings.skipped}`);
  assert(saved.warnings.skipped.includes("gone"), "annotation on a missing page reported");
  const back = await readOpeFile({ PDFLib, bytes: saved.bytes });
  assertEq(back.annotations.map((a) => a.id).join(), "t1", "the rest still saved");
});

/** A real PNG of noise (doesn't compress), so the data URL is large like a pasted screenshot. */
function noisePngDataUrl(side) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const raw = crypto.randomBytes((side * 3 + 1) * side);
  for (let y = 0; y < side; y++) raw[y * (side * 3 + 1)] = 0;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}

const BIG_PNG = noisePngDataUrl(300);
const BIG_IMAGE = { id: "big", type: "image", page: 1, x: 40, y: 40, w: 200, h: 200, imageDataUrl: BIG_PNG };

await test("a large pasted image reopens as an editable image", async ({ assert, assertEq }) => {
  assert(BIG_PNG.length > 200_000, `fixture is large (${BIG_PNG.length} chars)`);
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: [BIG_IMAGE], docId: "d", fonts });
  assertEq(saved.warnings.skipped.length, 0, "written");
  // The record holds the data URL once at ~1 byte per character, not 4 hex digits per character.
  const extra = saved.bytes.length - base.byteLength;
  assert(extra < BIG_PNG.length * 2.5, `file grew ${extra} B for a ${BIG_PNG.length}-char image`);
  const back = await readOpeFile({ PDFLib, bytes: saved.bytes });
  assertEq(back.annotations.length, 1, "restored as ours");
  assertEq(back.annotations[0].imageDataUrl, BIG_PNG, "image data intact");
  assertEq(back.unreadableIds.length, 0);
});

await test("large records from older saves (UTF-16 hex) still read back", async ({ assertEq }) => {
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: [BIG_IMAGE, ANNOTS[0]], docId: "d", fonts });
  const legacy = await editOpeData(saved.bytes, (rec) => rec);
  const back = await readOpeFile({ PDFLib, bytes: legacy });
  assertEq(back.annotations.map((a) => a.id).sort().join(), "big,t1");
  assertEq(back.annotations.find((a) => a.id === "big").imageDataUrl, BIG_PNG);
  assertEq(back.annotations.find((a) => a.id === "t1").text, ANNOTS[0].text);
});

await test("an annotation written twice reopens once and leaves the page", async ({ assertEq }) => {
  const once = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: [BIG_IMAGE], docId: "d", fonts });
  // What the old journal replay produced: the file's own copy plus a second one on top.
  const twice = await writeOpeFile({ PDFLib, fontkit, baseBytes: once.bytes, annotations: [BIG_IMAGE], docId: "d", fonts });
  const back = await readOpeFile({ PDFLib, bytes: twice.bytes });
  assertEq(back.annotations.length, 1, "one editable copy");
  const render = await PDFLib.PDFDocument.load(back.baseBytes);
  assertEq(render.getPage(0).node.Annots()?.size() || 0, 0, "both copies removed from the render bytes");
});

await test("annotations whose data can't be read are reported by id", async ({ assertEq }) => {
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: ANNOTS.slice(0, 2), docId: "d", fonts });
  const stripped = await editOpeData(saved.bytes, () => null);
  const back = await readOpeFile({ PDFLib, bytes: stripped });
  assertEq(back.unreadableIds.sort().join(), "n1,t1");
});

await test("record text with parentheses, backslashes and non-ASCII survives the literal string", async ({ assertEq }) => {
  const text = "a (b) \\ c ) ( \\) 日本 😀 \u2028 end";
  const ann = { id: "esc", type: "text", page: 1, x: 40, y: 40, w: 300, h: 60, text, fontSize: 12 };
  const saved = await writeOpeFile({ PDFLib, fontkit, baseBytes: base, annotations: [ann], docId: "d", fonts });
  const back = await readOpeFile({ PDFLib, bytes: saved.bytes });
  assertEq(back.annotations[0].text, text);
});

await test("isEncryptedPdf spots owner-password files from the trailer", async ({ assertEq }) => {
  const { isEncryptedPdf } = await import("../js/core/annotPdf.js");
  assertEq(isEncryptedPdf(base), false, "plain file");
  assertEq(isEncryptedPdf(written.bytes), false, "our saved file");
  const enc = Buffer.from("%PDF-1.6\n1 0 obj<<>>endobj\ntrailer\n<</Root 1 0 R/Encrypt 9 0 R/ID[<a><a>]>>\n%%EOF", "latin1");
  assertEq(isEncryptedPdf(new Uint8Array(enc)), true, "trailer /Encrypt");
});

finish();
