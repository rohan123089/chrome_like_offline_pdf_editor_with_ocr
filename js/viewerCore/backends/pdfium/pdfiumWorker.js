/**
 * Single Pdfium WASM worker — ALL Pdfium calls serialize here (one async lane).
 *
 * Loads local `libs/pdfium/pdfium.wasm` (no CDN). Renders tiles via
 * FPDF_RenderPageBitmapWithMatrix.
 *
 * Byte order: FPDF_REVERSE_BYTE_ORDER (0x10) so BGRA → RGBA for ImageData.
 * Matrix: d = +scale, e/f = -origin (see coords.js) — matches classic RenderPageBitmap.
 */

import { init } from "../../../../libs/pdfium/pdfium.js";
import { tileRenderMatrix, tileClipRect, TILE_SIZE } from "./coords.js";

const FPDF_REVERSE_BYTE_ORDER = 0x10;
const FPDF_ANNOT = 0x01;

/** @type {import('@embedpdf/pdfium').WrappedPdfiumModule | null} */
let pdfium = null;
let filePtr = 0;
let fileLen = 0;
let docPtr = 0;
/** @type {{ page: number, width: number, height: number }[]} */
let pageSizes = [];

/** Serialize every message so Pdfium is never re-entered. */
let chain = Promise.resolve();

/**
 * @param {MessageEvent} ev
 */
self.onmessage = (ev) => {
  const msg = ev.data || {};
  const id = msg.id;
  chain = chain
    .then(() => handle(msg))
    .then((result) => {
      const transfer = [];
      if (result && result.data instanceof ArrayBuffer) transfer.push(result.data);
      self.postMessage({ id, ok: true, result }, transfer);
    })
    .catch((err) => {
      self.postMessage({
        id,
        ok: false,
        error: err && err.message ? err.message : String(err),
      });
    });
};

/**
 * @param {any} msg
 */
async function handle(msg) {
  switch (msg.type) {
    case "init":
      return initPdfium(msg.wasmUrl);
    case "open":
      return openDoc(msg.data, msg.password);
    case "close":
      return closeDoc();
    case "getPageCount":
      return { pageCount: pageSizes.length };
    case "getPageSize":
      return getPageSize(msg.page);
    case "getPageSizes":
      return { pages: pageSizes.slice() };
    case "renderTile":
      return renderTile(msg);
    case "destroy":
      await closeDoc();
      pdfium = null;
      return { destroyed: true };
    default:
      throw new Error(`Unknown worker message: ${msg.type}`);
  }
}

/**
 * @param {string} [wasmUrl]
 */
async function initPdfium(wasmUrl) {
  if (pdfium) return { ready: true };
  const url =
    wasmUrl ||
    new URL("../../../../libs/pdfium/pdfium.wasm", import.meta.url).href;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch pdfium.wasm (${response.status}) from ${url}`);
  }
  const wasmBinary = await response.arrayBuffer();
  pdfium = await init({ wasmBinary });
  pdfium.PDFiumExt_Init();
  return { ready: true, wasmUrl: url };
}

function assertPdfium() {
  if (!pdfium) throw new Error("Pdfium worker not initialized");
  return pdfium;
}

/**
 * Keep filePtr alive until CloseDocument — LoadMemDocument borrows the buffer.
 * @param {ArrayBuffer} data
 * @param {string} [password]
 */
async function openDoc(data, password) {
  const api = assertPdfium();
  await closeDoc();

  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  fileLen = bytes.byteLength;
  filePtr = api.pdfium.wasmExports.malloc(fileLen);
  if (!filePtr) throw new Error("malloc failed for PDF bytes");
  api.pdfium.HEAPU8.set(bytes, filePtr);

  const pwd = typeof password === "string" ? password : "";
  docPtr = api.FPDF_LoadMemDocument(filePtr, fileLen, pwd);
  if (!docPtr) {
    const err = api.FPDF_GetLastError();
    api.pdfium.wasmExports.free(filePtr);
    filePtr = 0;
    fileLen = 0;
    throw new Error(`FPDF_LoadMemDocument failed (code ${err})`);
  }

  const count = api.FPDF_GetPageCount(docPtr);
  pageSizes = [];
  for (let i = 0; i < count; i += 1) {
    const pagePtr = api.FPDF_LoadPage(docPtr, i);
    if (!pagePtr) {
      pageSizes.push({ page: i + 1, width: 612, height: 792 });
      continue;
    }
    try {
      const width = api.FPDF_GetPageWidthF(pagePtr);
      const height = api.FPDF_GetPageHeightF(pagePtr);
      pageSizes.push({
        page: i + 1,
        width: Number(width) || 612,
        height: Number(height) || 792,
      });
    } finally {
      api.FPDF_ClosePage(pagePtr);
    }
  }
  // #region agent log
  workerDebugLog("B", "pdfiumWorker.js:openDoc", "page sizes", {
    pageCount: pageSizes.length,
    pages: pageSizes.slice(0, 12),
  });
  // #endregion
  return { pageCount: pageSizes.length, pages: pageSizes.slice() };
}

function workerDebugLog(hypothesisId, location, message, data) {
  try {
    self.postMessage({ type: "debugLog", hypothesisId, location, message, data, runId: "post-fix" });
  } catch {
    /* ignore */
  }
}

async function closeDoc() {
  const api = pdfium;
  if (api && docPtr) {
    try {
      api.FPDF_CloseDocument(docPtr);
    } catch {
      /* ignore */
    }
  }
  docPtr = 0;
  pageSizes = [];
  if (api && filePtr) {
    try {
      api.pdfium.wasmExports.free(filePtr);
    } catch {
      /* ignore */
    }
  }
  filePtr = 0;
  fileLen = 0;
  return { closed: true };
}

/**
 * @param {number} page 1-based
 */
function getPageSize(page) {
  const n = Number(page);
  const entry = pageSizes.find((p) => p.page === n);
  return entry ? { width: entry.width, height: entry.height } : null;
}

/**
 * Write FS_MATRIX / FS_RECTF (6 / 4 floats) into WASM heap.
 * @param {import('@embedpdf/pdfium').WrappedPdfiumModule} api
 * @param {number[]} floats
 */
function allocFloats(api, floats) {
  const bytes = floats.length * 4;
  const ptr = api.pdfium.wasmExports.malloc(bytes);
  if (!ptr) throw new Error("malloc failed for floats");
  for (let i = 0; i < floats.length; i += 1) {
    api.pdfium.setValue(ptr + i * 4, floats[i], "float");
  }
  return ptr;
}

/**
 * @param {any} msg
 */
async function renderTile(msg) {
  const api = assertPdfium();
  if (!docPtr) throw new Error("No document open");

  const page = Number(msg.page);
  const pageIndex = page - 1;
  if (pageIndex < 0 || pageIndex >= pageSizes.length) {
    throw new Error(`Invalid page ${page}`);
  }

  const pageWidthPts = Number(msg.pageWidthPts);
  const pageHeightPts = Number(msg.pageHeightPts);
  const scale = Number(msg.scale);
  const originX = Number(msg.originX) || 0;
  const originY = Number(msg.originY) || 0;
  const width = Math.max(1, Math.floor(Number(msg.width) || TILE_SIZE));
  const height = Math.max(1, Math.floor(Number(msg.height) || TILE_SIZE));

  const pagePtr = api.FPDF_LoadPage(docPtr, pageIndex);
  if (!pagePtr) throw new Error(`FPDF_LoadPage failed for ${page}`);

  let bitmapPtr = 0;
  let matrixPtr = 0;
  let clipPtr = 0;

  try {
    // alpha=1 → BGRA; REVERSE_BYTE_ORDER yields RGBA for canvas ImageData
    bitmapPtr = api.FPDFBitmap_Create(width, height, 1);
    if (!bitmapPtr) throw new Error("FPDFBitmap_Create failed");

    api.FPDFBitmap_FillRect(bitmapPtr, 0, 0, width, height, 0xffffffff);

    const matrix = tileRenderMatrix({
      pageWidthPts,
      pageHeightPts,
      scale,
      originX,
      originY,
    });
    const clip = tileClipRect(width, height);

    matrixPtr = allocFloats(api, [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f]);
    clipPtr = allocFloats(api, [clip.left, clip.top, clip.right, clip.bottom]);

    // #region agent log
    if (originX === 0 && originY === 0) {
      workerDebugLog("A", "pdfiumWorker.js:renderTile", "tile0 matrix", {
        page,
        scale,
        width,
        height,
        matrix,
        positiveD: matrix.d > 0,
      });
    }
    // #endregion

    api.FPDF_RenderPageBitmapWithMatrix(
      bitmapPtr,
      pagePtr,
      matrixPtr,
      clipPtr,
      FPDF_REVERSE_BYTE_ORDER | FPDF_ANNOT,
    );

    const bufferPtr = api.FPDFBitmap_GetBuffer(bitmapPtr);
    if (!bufferPtr) throw new Error("FPDFBitmap_GetBuffer failed");

    const stride = api.FPDFBitmap_GetStride(bitmapPtr);
    const bufferSize = width * height * 4;

    // Copy out of WASM heap (must slice — view becomes invalid after Destroy).
    // Stride may exceed width*4; pack tightly for ImageData.
    let rgba;
    if (stride === width * 4) {
      rgba = new Uint8Array(
        api.pdfium.HEAPU8.buffer,
        api.pdfium.HEAPU8.byteOffset + bufferPtr,
        bufferSize,
      ).slice();
    } else {
      rgba = new Uint8Array(bufferSize);
      for (let y = 0; y < height; y += 1) {
        const src = bufferPtr + y * stride;
        rgba.set(
          api.pdfium.HEAPU8.subarray(src, src + width * 4),
          y * width * 4,
        );
      }
    }

    return {
      page,
      tileX: Number(msg.tileX),
      tileY: Number(msg.tileY),
      key: msg.key,
      width,
      height,
      originX,
      originY,
      data: rgba.buffer,
      gen: msg.gen,
    };
  } finally {
    if (matrixPtr) api.pdfium.wasmExports.free(matrixPtr);
    if (clipPtr) api.pdfium.wasmExports.free(clipPtr);
    if (bitmapPtr) api.FPDFBitmap_Destroy(bitmapPtr);
    api.FPDF_ClosePage(pagePtr);
  }
}
