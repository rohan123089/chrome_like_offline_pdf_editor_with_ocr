/**
 * Real Pdfium renders: the tile matrix (js/viewerCore/backends/pdfium/coords.js) must paint
 * exactly what Pdfium's own FPDF_RenderPageBitmap paints, at every view rotation, for any
 * tile origin, and for pages that carry their own /Rotate.
 * Run: node tests/pdfium-render-tests.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { tileRenderMatrix, normalizeRotation } from "../js/viewerCore/backends/pdfium/coords.js";

const { test, finish, assert, assertEq } = createNodeHarness("pdfium-render");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

/** 400×300 page: red box top-left, blue bottom-left, green right edge, black text. */
function makePdf({ rotate = 0 } = {}) {
  const content = [
    "BT /F1 24 Tf 120 250 Td (TOP) Tj ET",
    "1 0 0 rg 20 230 60 40 re f",
    "0 0 1 rg 20 20 60 40 re f",
    "0 0.6 0 rg 360 100 30 120 re f",
  ].join("\n");
  const rot = rotate ? ` /Rotate ${rotate}` : "";
  const objects = [
    "1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n",
    "2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n",
    `3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300]${rot} /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj\n`,
    `4 0 obj<< /Length ${content.length} >>stream\n${content}\nendstream\nendobj\n`,
    "5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xref = Buffer.byteLength(body, "utf8");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  body += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "utf8");
}

async function loadPdfium() {
  // libs/pdfium/pdfium.js is an ES module but the package isn't "type": "module".
  const tmp = path.join(__dirname, `_pdfium_tmp_${process.pid}.mjs`);
  fs.copyFileSync(path.join(root, "libs/pdfium/pdfium.js"), tmp);
  try {
    const mod = await import(pathToFileURL(tmp).href);
    const init = mod.init || mod.default?.init;
    const pdfium = await init({ wasmBinary: fs.readFileSync(path.join(root, "libs/pdfium/pdfium.wasm")) });
    pdfium.PDFiumExt_Init();
    return pdfium;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const FLAGS = 0x10 | 0x01; // REVERSE_BYTE_ORDER | ANNOT

function copyBitmap(pdfium, bmp, w, h) {
  const buf = pdfium.FPDFBitmap_GetBuffer(bmp);
  const stride = pdfium.FPDFBitmap_GetStride(bmp);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) out.set(pdfium.pdfium.HEAPU8.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
  return out;
}

function renderClassic(pdfium, pagePtr, w, h, rotation) {
  const bmp = pdfium.FPDFBitmap_Create(w, h, 1);
  pdfium.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
  pdfium.FPDF_RenderPageBitmap(bmp, pagePtr, 0, 0, w, h, normalizeRotation(rotation) / 90, FLAGS);
  const rgba = copyBitmap(pdfium, bmp, w, h);
  pdfium.FPDFBitmap_Destroy(bmp);
  return rgba;
}

function renderTile(pdfium, pagePtr, matrix, w, h) {
  const bmp = pdfium.FPDFBitmap_Create(w, h, 1);
  pdfium.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xffffffff);
  const m = pdfium.pdfium.wasmExports.malloc(24);
  const c = pdfium.pdfium.wasmExports.malloc(16);
  try {
    [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].forEach((v, i) => pdfium.pdfium.setValue(m + i * 4, v, "float"));
    [0, 0, w, h].forEach((v, i) => pdfium.pdfium.setValue(c + i * 4, v, "float"));
    pdfium.FPDF_RenderPageBitmapWithMatrix(bmp, pagePtr, m, c, FLAGS);
    return copyBitmap(pdfium, bmp, w, h);
  } finally {
    pdfium.pdfium.wasmExports.free(m);
    pdfium.pdfium.wasmExports.free(c);
    pdfium.FPDFBitmap_Destroy(bmp);
  }
}

/** Fraction of pixels in `tile` that differ from the same region of `full`. */
function mismatch(full, fullW, tile, ox, oy, w, h) {
  let bad = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = ((oy + y) * fullW + (ox + x)) * 4;
      const j = (y * w + x) * 4;
      if (Math.abs(full[i] - tile[j]) > 60 || Math.abs(full[i + 1] - tile[j + 1]) > 60 || Math.abs(full[i + 2] - tile[j + 2]) > 60) bad += 1;
    }
  }
  return bad / (w * h);
}

function nonWhite(rgba) {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] < 240 || rgba[i + 1] < 240 || rgba[i + 2] < 240) n += 1;
  return n;
}

const pdfium = await loadPdfium();

function withPage(bytes, fn) {
  const filePtr = pdfium.pdfium.wasmExports.malloc(bytes.byteLength);
  pdfium.pdfium.HEAPU8.set(bytes, filePtr);
  const doc = pdfium.FPDF_LoadMemDocument(filePtr, bytes.byteLength, "");
  assert(doc, `document loads (error ${pdfium.FPDF_GetLastError()})`);
  const page = pdfium.FPDF_LoadPage(doc, 0);
  try {
    return fn(page, pdfium.FPDF_GetPageWidthF(page), pdfium.FPDF_GetPageHeightF(page));
  } finally {
    pdfium.FPDF_ClosePage(page);
    pdfium.FPDF_CloseDocument(doc);
    pdfium.pdfium.wasmExports.free(filePtr);
  }
}

function checkAllRotations(bytes, label) {
  withPage(bytes, (page, pw, ph) => {
    const scale = 1.5;
    for (const rotation of [0, 90, 180, 270]) {
      const sideways = rotation % 180 !== 0;
      const W = Math.ceil((sideways ? ph : pw) * scale);
      const H = Math.ceil((sideways ? pw : ph) * scale);
      const classic = renderClassic(pdfium, page, W, H, rotation);
      assert(nonWhite(classic) > 1000, `${label} ${rotation}°: reference render has content`);
      const whole = renderTile(pdfium, page, tileRenderMatrix({ pageWidthPts: pw, pageHeightPts: ph, scale, originX: 0, originY: 0, rotation }), W, H);
      const full = mismatch(classic, W, whole, 0, 0, W, H);
      assert(full < 0.01, `${label} ${rotation}°: whole-page tile matches Pdfium's own render (${(full * 100).toFixed(2)}% differ)`);
      for (const [ox, oy] of [[128, 64], [W - 100, H - 90]]) {
        const tw = Math.min(128, W - ox);
        const th = Math.min(128, H - oy);
        const tile = renderTile(pdfium, page, tileRenderMatrix({ pageWidthPts: pw, pageHeightPts: ph, scale, originX: ox, originY: oy, rotation }), tw, th);
        const off = mismatch(classic, W, tile, ox, oy, tw, th);
        assert(off < 0.02, `${label} ${rotation}°: tile at ${ox},${oy} lines up (${(off * 100).toFixed(2)}% differ)`);
      }
    }
  });
}

await test("tile matrix matches Pdfium's own render at 0°, 90°, 180° and 270°", () => {
  checkAllRotations(makePdf(), "plain page");
});

await test("pages with their own /Rotate render the same way (matrix uses the post-/Rotate size)", () => {
  checkAllRotations(makePdf({ rotate: 90 }), "/Rotate 90 page");
});

await test("the red box sits top-left unrotated and top-right after a 90° turn", () => {
  withPage(makePdf(), (page, pw, ph) => {
    const isRed = (rgba, w, x, y) => {
      const i = (y * w + x) * 4;
      return rgba[i] > 150 && rgba[i + 1] < 100 && rgba[i + 2] < 100;
    };
    const flat = renderTile(pdfium, page, tileRenderMatrix({ pageWidthPts: pw, pageHeightPts: ph, scale: 1, originX: 0, originY: 0 }), pw, ph);
    assert(isRed(flat, pw, 40, 40), "unrotated: top-left");
    const turned = renderTile(pdfium, page, tileRenderMatrix({ pageWidthPts: pw, pageHeightPts: ph, scale: 1, originX: 0, originY: 0, rotation: 90 }), ph, pw);
    assert(isRed(turned, ph, ph - 40, 40), "90° clockwise: top-right");
    assert(!isRed(turned, ph, 40, 40), "not left in the old corner");
  });
});

await test("normalizeRotation folds any angle onto 0/90/180/270", () => {
  assertEq(normalizeRotation(450), 90);
  assertEq(normalizeRotation(-90), 270);
  assertEq(normalizeRotation(undefined), 0);
  assertEq(normalizeRotation(178), 180);
});

finish();
