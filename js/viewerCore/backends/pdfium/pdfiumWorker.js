/**
 * Single Pdfium WASM worker — ALL Pdfium calls serialize here (one async lane).
 *
 * Loads local `libs/pdfium/pdfium.wasm` (no CDN). Renders tiles and whole pages via
 * FPDF_RenderPageBitmapWithMatrix.
 *
 * Byte order: FPDF_REVERSE_BYTE_ORDER (0x10) so BGRA → RGBA for ImageData.
 * Matrix: d = +scale, e/f = -origin (see coords.js) — matches classic RenderPageBitmap.
 */

import { init } from "../../../../libs/pdfium/pdfium.js";
import { tileRenderMatrix, tileClipRect, normalizeRotation, TILE_SIZE } from "./coords.js";

const FPDF_REVERSE_BYTE_ORDER = 0x10;
const FPDF_ANNOT = 0x01;
/** Loaded FPDF_PAGE handles kept open: a page's tiles and its preview reuse one parse. */
const PAGE_CACHE_SIZE = 6;

/** @type {import('@embedpdf/pdfium').WrappedPdfiumModule | null} */
let pdfium = null;
let filePtr = 0;
let fileLen = 0;
let docPtr = 0;
/** @type {{ page: number, width: number, height: number }[]} */
let pageSizes = [];
/** pageIndex → FPDF_PAGE, least recently used first. @type {Map<number, number>} */
const loadedPages = new Map();

const canMakeBitmaps = typeof createImageBitmap === "function" && typeof ImageData === "function";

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
      if (result && typeof ImageBitmap !== "undefined" && result.bitmap instanceof ImageBitmap) transfer.push(result.bitmap);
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
    case "renderPage":
      return renderPage(msg);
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
  // Sizes from each page's dictionary (MediaBox/CropBox + Rotate, same numbers as the loaded
  // page gives) without parsing its content. Loading every page made a big book (First Aid:
  // 865 dense pages) take ~13 s before anything painted.
  const sizePtr = typeof api.FPDF_GetPageSizeByIndexF === "function" ? api.pdfium.wasmExports.malloc(8) : 0;
  try {
    for (let i = 0; sizePtr && i < count; i += 1) {
      if (!api.FPDF_GetPageSizeByIndexF(docPtr, i, sizePtr)) break;
      const heap = api.pdfium.HEAPF32;
      const width = heap[sizePtr >> 2];
      const height = heap[(sizePtr >> 2) + 1];
      pageSizes.push({ page: i + 1, width: Number(width) || 612, height: Number(height) || 792 });
    }
  } catch {
    /* fall through to loading the pages */
  } finally {
    if (sizePtr) api.pdfium.wasmExports.free(sizePtr);
  }
  if (pageSizes.length === count) return { pageCount: pageSizes.length, pages: pageSizes.slice() };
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
  return { pageCount: pageSizes.length, pages: pageSizes.slice() };
}

function closeLoadedPages() {
  const api = pdfium;
  for (const pagePtr of loadedPages.values()) {
    try {
      api?.FPDF_ClosePage(pagePtr);
    } catch {
      /* ignore */
    }
  }
  loadedPages.clear();
}

async function closeDoc() {
  const api = pdfium;
  closeLoadedPages();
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

/** A loaded page handle, kept open for the next tiles of the same page. */
function pageHandle(api, pageIndex) {
  const hit = loadedPages.get(pageIndex);
  if (hit) {
    loadedPages.delete(pageIndex);
    loadedPages.set(pageIndex, hit);
    return hit;
  }
  const pagePtr = api.FPDF_LoadPage(docPtr, pageIndex);
  if (!pagePtr) throw new Error(`FPDF_LoadPage failed for ${pageIndex + 1}`);
  loadedPages.set(pageIndex, pagePtr);
  while (loadedPages.size > PAGE_CACHE_SIZE) {
    const [oldIndex, oldPtr] = loadedPages.entries().next().value;
    loadedPages.delete(oldIndex);
    api.FPDF_ClosePage(oldPtr);
  }
  return pagePtr;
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
 * Paint one rectangle of a page (a tile, or the whole page from origin 0,0) into tight RGBA.
 * @returns {Uint8Array}
 */
function renderRegion({ page, width, height, originX, originY, scale, rotation, pageWidthPts, pageHeightPts }) {
  const api = assertPdfium();
  if (!docPtr) throw new Error("No document open");
  const pageIndex = page - 1;
  if (pageIndex < 0 || pageIndex >= pageSizes.length) {
    throw new Error(`Invalid page ${page}`);
  }
  const pagePtr = pageHandle(api, pageIndex);

  let bitmapPtr = 0;
  let matrixPtr = 0;
  let clipPtr = 0;

  try {
    // alpha=1 → BGRA; REVERSE_BYTE_ORDER yields RGBA for canvas ImageData
    bitmapPtr = api.FPDFBitmap_Create(width, height, 1);
    if (!bitmapPtr) throw new Error("FPDFBitmap_Create failed");

    api.FPDFBitmap_FillRect(bitmapPtr, 0, 0, width, height, 0xffffffff);

    // The matrix needs the page's unrotated size; the request carries the rotated one.
    const unrotated = pageSizes[pageIndex];
    const matrix = tileRenderMatrix({
      pageWidthPts: unrotated?.width ?? pageWidthPts,
      pageHeightPts: unrotated?.height ?? pageHeightPts,
      scale,
      originX,
      originY,
      rotation,
    });
    const clip = tileClipRect(width, height);

    matrixPtr = allocFloats(api, [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f]);
    clipPtr = allocFloats(api, [clip.left, clip.top, clip.right, clip.bottom]);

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
    if (stride === width * 4) {
      return new Uint8Array(
        api.pdfium.HEAPU8.buffer,
        api.pdfium.HEAPU8.byteOffset + bufferPtr,
        bufferSize,
      ).slice();
    }
    const rgba = new Uint8Array(bufferSize);
    for (let y = 0; y < height; y += 1) {
      const src = bufferPtr + y * stride;
      rgba.set(api.pdfium.HEAPU8.subarray(src, src + width * 4), y * width * 4);
    }
    return rgba;
  } finally {
    if (matrixPtr) api.pdfium.wasmExports.free(matrixPtr);
    if (clipPtr) api.pdfium.wasmExports.free(clipPtr);
    if (bitmapPtr) api.FPDFBitmap_Destroy(bitmapPtr);
  }
}

/**
 * Pixels as an ImageBitmap when asked and possible (the main thread draws it without copying),
 * else as a transferable RGBA buffer.
 */
async function packPixels(rgba, width, height, wantBitmap) {
  if (wantBitmap && canMakeBitmaps) {
    try {
      const bitmap = await createImageBitmap(new ImageData(new Uint8ClampedArray(rgba.buffer), width, height));
      return { bitmap };
    } catch {
      /* fall back to raw pixels */
    }
  }
  return { data: rgba.buffer };
}

/**
 * @param {any} msg
 */
async function renderTile(msg) {
  const page = Number(msg.page);
  const width = Math.max(1, Math.floor(Number(msg.width) || TILE_SIZE));
  const height = Math.max(1, Math.floor(Number(msg.height) || TILE_SIZE));
  const originX = Number(msg.originX) || 0;
  const originY = Number(msg.originY) || 0;
  const rgba = renderRegion({
    page,
    width,
    height,
    originX,
    originY,
    scale: Number(msg.scale),
    rotation: Number(msg.rotation) || 0,
    pageWidthPts: Number(msg.pageWidthPts),
    pageHeightPts: Number(msg.pageHeightPts),
  });
  return {
    page,
    tileX: Number(msg.tileX),
    tileY: Number(msg.tileY),
    key: msg.key,
    width,
    height,
    originX,
    originY,
    gen: msg.gen,
    ...(await packPixels(rgba, width, height, msg.wantBitmap)),
  };
}

/**
 * The whole page in one render at `scale` device px per point (view rotation applied).
 * @param {any} msg
 */
async function renderPage(msg) {
  const page = Number(msg.page);
  const entry = pageSizes[page - 1];
  if (!entry) throw new Error(`Invalid page ${page}`);
  const rotation = normalizeRotation(msg.rotation);
  const scale = Number(msg.scale) || 1;
  const sideways = rotation === 90 || rotation === 270;
  const width = Math.max(1, Math.ceil((sideways ? entry.height : entry.width) * scale));
  const height = Math.max(1, Math.ceil((sideways ? entry.width : entry.height) * scale));
  const rgba = renderRegion({ page, width, height, originX: 0, originY: 0, scale, rotation });
  return { page, key: msg.key, width, height, gen: msg.gen, ...(await packPixels(rgba, width, height, msg.wantBitmap)) };
}
