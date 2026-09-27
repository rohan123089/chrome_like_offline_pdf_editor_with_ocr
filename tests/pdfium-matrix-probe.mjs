/**
 * Local Pdfium probe: classic FPDF_RenderPageBitmap vs WithMatrix tile path.
 * Writes NDJSON to debug-595858.log (session 595858).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const workspaceRoot = path.resolve(root, "..");
const logTargets = [
  path.resolve(workspaceRoot, ".cursor", "debug-595858.log"),
  path.resolve(root, "debug-595858.log"),
  path.resolve(workspaceRoot, "debug-595858.log"),
];

function tileRenderMatrix({ scale, originX, originY }) {
  const s = Number(scale);
  const ox = Number(originX) || 0;
  const oy = Number(originY) || 0;
  return { a: s, b: 0, c: 0, d: s, e: -ox, f: -oy };
}

function tileRenderMatrixLegacyFlip({ pageHeightPts, scale, originX, originY }) {
  const s = Number(scale);
  const ox = Number(originX) || 0;
  const oy = Number(originY) || 0;
  const pageH = Number(pageHeightPts);
  return { a: s, b: 0, c: 0, d: -s, e: -ox, f: pageH * s - oy };
}

function log(hypothesisId, location, message, data) {
  const line = JSON.stringify({
    sessionId: "595858",
    runId: "post-fix",
    hypothesisId,
    location,
    message,
    data,
    timestamp: Date.now(),
  });
  for (const p of logTargets) {
    try {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.appendFileSync(p, `${line}\n`);
    } catch {
      /* ignore */
    }
  }
  console.log(message, JSON.stringify(data));
}

function sampleCorner(rgba, w, h, x, y) {
  const xx = Math.max(0, Math.min(w - 1, x));
  const yy = Math.max(0, Math.min(h - 1, y));
  const i = (yy * w + xx) * 4;
  return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
}

function countNonWhite(rgba) {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (!(rgba[i] > 250 && rgba[i + 1] > 250 && rgba[i + 2] > 250)) n += 1;
  }
  return n;
}

function copyBitmap(pdfium, bitmapPtr, W, H) {
  const buf = pdfium.FPDFBitmap_GetBuffer(bitmapPtr);
  const stride = pdfium.FPDFBitmap_GetStride(bitmapPtr);
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    rgba.set(pdfium.pdfium.HEAPU8.subarray(buf + y * stride, buf + y * stride + W * 4), y * W * 4);
  }
  return rgba;
}

function makeMinimalPdf() {
  const content = [
    "BT /F1 24 Tf 20 250 Td (TOP) Tj ET",
    "1 0 0 rg 20 230 60 40 re f",
    "0 0 1 rg 20 20 60 40 re f",
  ].join("\n");
  const objects = [];
  objects.push("1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n");
  objects.push("2 0 obj<< /Type /Pages /Kids [3 0 R] /Count 1 >>endobj\n");
  objects.push(
    "3 0 obj<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 4 0 R /Resources<< /Font<< /F1 5 0 R >> >> >>endobj\n",
  );
  objects.push(`4 0 obj<< /Length ${content.length} >>stream\n${content}\nendstream\nendobj\n`);
  objects.push("5 0 obj<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>endobj\n");
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "utf8"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "utf8");
  body += `xref\n0 ${objects.length + 1}\n`;
  body += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, "utf8");
}

async function loadInit() {
  const src = path.join(root, "libs/pdfium/pdfium.js");
  const dest = path.join(__dirname, "_pdfium_tmp.mjs");
  fs.copyFileSync(src, dest);
  const mod = await import(pathToFileURL(dest).href + `?t=${Date.now()}`);
  if (typeof mod.init === "function") return mod.init;
  if (mod.default && typeof mod.default.init === "function") return mod.default.init;
  throw new Error("Could not load pdfium init()");
}

function renderWithMatrix(pdfium, pagePtr, matrix, W, H, mPtr, cPtr) {
  const bmp = pdfium.FPDFBitmap_Create(W, H, 1);
  pdfium.FPDFBitmap_FillRect(bmp, 0, 0, W, H, 0xffffffff);
  const floats = [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f];
  for (let i = 0; i < 6; i++) pdfium.pdfium.setValue(mPtr + i * 4, floats[i], "float");
  for (let i = 0; i < 4; i++) pdfium.pdfium.setValue(cPtr + i * 4, [0, 0, W, H][i], "float");
  pdfium.FPDF_RenderPageBitmapWithMatrix(bmp, pagePtr, mPtr, cPtr, 0x10 | 0x01);
  const rgba = copyBitmap(pdfium, bmp, W, H);
  pdfium.FPDFBitmap_Destroy(bmp);
  return rgba;
}

async function main() {
  const bytes = makeMinimalPdf();
  const wasmBinary = fs.readFileSync(path.join(root, "libs/pdfium/pdfium.wasm"));
  const init = await loadInit();
  const pdfium = await init({ wasmBinary });
  pdfium.PDFiumExt_Init();

  const fileLen = bytes.byteLength;
  const filePtr = pdfium.pdfium.wasmExports.malloc(fileLen);
  pdfium.pdfium.HEAPU8.set(bytes, filePtr);
  const docPtr = pdfium.FPDF_LoadMemDocument(filePtr, fileLen, "");
  if (!docPtr) throw new Error(`LoadMemDocument failed ${pdfium.FPDF_GetLastError()}`);
  const pagePtr = pdfium.FPDF_LoadPage(docPtr, 0);
  const pw = pdfium.FPDF_GetPageWidthF(pagePtr);
  const ph = pdfium.FPDF_GetPageHeightF(pagePtr);

  const scale = 1;
  const W = Math.ceil(pw * scale);
  const H = Math.ceil(ph * scale);

  const bmp1 = pdfium.FPDFBitmap_Create(W, H, 1);
  pdfium.FPDFBitmap_FillRect(bmp1, 0, 0, W, H, 0xffffffff);
  pdfium.FPDF_RenderPageBitmap(bmp1, pagePtr, 0, 0, W, H, 0, 0x10 | 0x01);
  const rgba1 = copyBitmap(pdfium, bmp1, W, H);
  pdfium.FPDFBitmap_Destroy(bmp1);

  const mPtr = pdfium.pdfium.wasmExports.malloc(24);
  const cPtr = pdfium.pdfium.wasmExports.malloc(16);

  const matrix = tileRenderMatrix({ scale, originX: 0, originY: 0 });
  const rgba2 = renderWithMatrix(pdfium, pagePtr, matrix, W, H, mPtr, cPtr);

  const legacy = tileRenderMatrixLegacyFlip({
    pageHeightPts: ph,
    scale,
    originX: 0,
    originY: 0,
  });
  const rgbaL = renderWithMatrix(pdfium, pagePtr, legacy, W, H, mPtr, cPtr);

  const isRed = (c) => c[0] > 150 && c[1] < 100 && c[2] < 100;
  const isBlue = (c) => c[2] > 150 && c[0] < 100 && c[1] < 100;
  const classicTop = sampleCorner(rgba1, W, H, 40, 30);
  const matrixTop = sampleCorner(rgba2, W, H, 40, 30);
  const classicBot = sampleCorner(rgba1, W, H, 40, H - 40);
  const matrixBot = sampleCorner(rgba2, W, H, 40, H - 40);
  const legacyTop = sampleCorner(rgbaL, W, H, 40, 30);

  log("A", "probe:compare", "classic vs fixed matrix", {
    matrix,
    classicTopRed: isRed(classicTop),
    matrixTopRed: isRed(matrixTop),
    classicBotBlue: isBlue(classicBot),
    matrixBotBlue: isBlue(matrixBot),
    fixVerified: isRed(classicTop) && isRed(matrixTop) && isBlue(classicBot) && isBlue(matrixBot),
    legacyStillFlipped: isBlue(legacyTop) && isRed(classicTop),
    nonWhiteClassic: countNonWhite(rgba1),
    nonWhiteMatrix: countNonWhite(rgba2),
  });

  pdfium.pdfium.wasmExports.free(mPtr);
  pdfium.pdfium.wasmExports.free(cPtr);
  pdfium.FPDF_ClosePage(pagePtr);
  pdfium.FPDF_CloseDocument(docPtr);
  pdfium.pdfium.wasmExports.free(filePtr);
  try {
    fs.unlinkSync(path.join(__dirname, "_pdfium_tmp.mjs"));
  } catch {
    /* ignore */
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
