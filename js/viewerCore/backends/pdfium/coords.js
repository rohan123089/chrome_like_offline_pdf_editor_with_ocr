/**
 * Pdfium tile / page coordinate helpers.
 *
 * Overlay annotations stay in CSS-pt page space (origin = page top-left, Y down),
 * matching ViewerBackend + app.js overlays. Raster tiles are an underlay only.
 *
 * Device bitmaps use top-left, Y down. Empirically, FPDF_RenderPageBitmapWithMatrix
 * in @embedpdf/pdfium matches classic FPDF_RenderPageBitmap when using a positive-d
 * scale matrix (d = +scale, f = -originY). Manual PDF Y-flip (d = -scale) double-flips
 * and produces upside-down tiles — see tests/pdfium-render-tests.mjs.
 */

import {
  pageLocalFromClient,
  clientFromPageLocal,
  layoutSizeAtScale,
} from "../../backend.js";

export const TILE_SIZE = 256;

export { pageLocalFromClient, clientFromPageLocal, layoutSizeAtScale };

/**
 * Quantize zoom/dpr for cache keys (avoids float thrash).
 * @param {number} n
 * @param {number} [digits=3]
 */
export function quantizeScale(n, digits = 3) {
  const x = Number(n);
  if (!Number.isFinite(x) || x <= 0) return 1;
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

/**
 * Device pixels per PDF point for the current view.
 * @param {number} zoom layout CSS scale (1 = 100%)
 * @param {number} dpr devicePixelRatio
 */
export function deviceScale(zoom, dpr) {
  const z = Number(zoom);
  const d = Number(dpr);
  return (Number.isFinite(z) && z > 0 ? z : 1) * (Number.isFinite(d) && d > 0 ? d : 1);
}

/**
 * Full page size in device pixels at zoom×dpr.
 * @param {number} pageWidthPts
 * @param {number} pageHeightPts
 * @param {number} zoom
 * @param {number} dpr
 */
export function pageDeviceSize(pageWidthPts, pageHeightPts, zoom, dpr) {
  const s = deviceScale(zoom, dpr);
  return {
    width: Math.max(1, Math.ceil(Number(pageWidthPts) * s)),
    height: Math.max(1, Math.ceil(Number(pageHeightPts) * s)),
  };
}

/**
 * Stable tile cache key.
 * @param {number} page 1-based
 * @param {number} tileX
 * @param {number} tileY
 * @param {number} zoom
 * @param {number} dpr
 * @param {number} [tileSize=TILE_SIZE]
 */
export function tileKey(page, tileX, tileY, zoom, dpr, tileSize = TILE_SIZE) {
  const z = quantizeScale(zoom);
  const d = quantizeScale(dpr);
  return `${Number(page)}:${Number(tileX)}:${Number(tileY)}:${z}:${d}:${Number(tileSize)}`;
}

/**
 * Parse a tileKey back into parts (best-effort).
 * @param {string} key
 */
export function parseTileKey(key) {
  const parts = String(key).split(":");
  if (parts.length < 6) return null;
  return {
    page: Number(parts[0]),
    tileX: Number(parts[1]),
    tileY: Number(parts[2]),
    zoom: Number(parts[3]),
    dpr: Number(parts[4]),
    tileSize: Number(parts[5]),
  };
}

/**
 * Tile grid covering a page at the given device size.
 * @param {number} deviceWidth
 * @param {number} deviceHeight
 * @param {number} [tileSize=TILE_SIZE]
 * @returns {{ tilesX: number, tilesY: number }}
 */
export function tileGrid(deviceWidth, deviceHeight, tileSize = TILE_SIZE) {
  const t = Math.max(1, Number(tileSize) || TILE_SIZE);
  return {
    tilesX: Math.max(1, Math.ceil(Math.max(1, deviceWidth) / t)),
    tilesY: Math.max(1, Math.ceil(Math.max(1, deviceHeight) / t)),
  };
}

/**
 * Visible rect in page-local CSS px → intersecting tile indices.
 *
 * @param {{
 *   page: number,
 *   pageWidthPts: number,
 *   pageHeightPts: number,
 *   zoom: number,
 *   dpr: number,
 *   visibleCss?: { left: number, top: number, right: number, bottom: number } | null,
 *   tileSize?: number,
 *   padTiles?: number,
 * }} opts
 * @returns {{ page: number, tileX: number, tileY: number, key: string, originX: number, originY: number, width: number, height: number }[]}
 */
export function tilesForVisiblePage(opts) {
  const page = Number(opts.page);
  const zoom = Number(opts.zoom);
  const dpr = Number(opts.dpr);
  const tileSize = Math.max(1, Number(opts.tileSize) || TILE_SIZE);
  const pad = Math.max(0, Math.floor(Number(opts.padTiles) || 0));
  const pageW = Number(opts.pageWidthPts);
  const pageH = Number(opts.pageHeightPts);
  if (!Number.isFinite(page) || !Number.isFinite(pageW) || !Number.isFinite(pageH)) return [];

  const device = pageDeviceSize(pageW, pageH, zoom, dpr);
  const { tilesX, tilesY } = tileGrid(device.width, device.height, tileSize);
  const s = deviceScale(zoom, dpr);

  let minTX = 0;
  let minTY = 0;
  let maxTX = tilesX - 1;
  let maxTY = tilesY - 1;

  const vis = opts.visibleCss;
  if (vis && Number.isFinite(vis.left)) {
    // CSS px → device px within the page
    const left = Math.floor(Number(vis.left) * (dpr > 0 ? dpr : 1));
    const top = Math.floor(Number(vis.top) * (dpr > 0 ? dpr : 1));
    const right = Math.ceil(Number(vis.right) * (dpr > 0 ? dpr : 1));
    const bottom = Math.ceil(Number(vis.bottom) * (dpr > 0 ? dpr : 1));
    minTX = Math.max(0, Math.floor(left / tileSize) - pad);
    minTY = Math.max(0, Math.floor(top / tileSize) - pad);
    maxTX = Math.min(tilesX - 1, Math.floor((right - 1) / tileSize) + pad);
    maxTY = Math.min(tilesY - 1, Math.floor((bottom - 1) / tileSize) + pad);
  }

  const out = [];
  for (let ty = minTY; ty <= maxTY; ty += 1) {
    for (let tx = minTX; tx <= maxTX; tx += 1) {
      const originX = tx * tileSize;
      const originY = ty * tileSize;
      const width = Math.min(tileSize, device.width - originX);
      const height = Math.min(tileSize, device.height - originY);
      if (width < 1 || height < 1) continue;
      out.push({
        page,
        tileX: tx,
        tileY: ty,
        key: tileKey(page, tx, ty, zoom, dpr, tileSize),
        originX,
        originY,
        width,
        height,
        // CSS placement of this tile within the page shell
        cssLeft: originX / (dpr > 0 ? dpr : 1),
        cssTop: originY / (dpr > 0 ? dpr : 1),
        cssWidth: width / (dpr > 0 ? dpr : 1),
        cssHeight: height / (dpr > 0 ? dpr : 1),
        zoom,
        dpr,
        scale: s,
        pageWidthPts: pageW,
        pageHeightPts: pageH,
        tileSize,
      });
    }
  }
  return out;
}

/**
 * Cache key for a whole-page bitmap. Zoom and dpr sit where tile keys keep them, so
 * scale pruning treats both alike; it never collides with a tile key.
 */
export function wholePageKey(page, zoom, dpr) {
  return `${Number(page)}:page:page:${quantizeScale(zoom)}:${quantizeScale(dpr)}:page`;
}

/**
 * One render request covering the whole page (same shape as a tile from tilesForVisiblePage).
 * @param {{ page: number, pageWidthPts: number, pageHeightPts: number, zoom: number, dpr: number }} opts
 */
export function wholePageRequest(opts) {
  const page = Number(opts.page);
  const zoom = Number(opts.zoom);
  const dpr = Number(opts.dpr) > 0 ? Number(opts.dpr) : 1;
  const device = pageDeviceSize(opts.pageWidthPts, opts.pageHeightPts, zoom, dpr);
  return {
    page,
    tileX: 0,
    tileY: 0,
    key: wholePageKey(page, zoom, dpr),
    whole: true,
    originX: 0,
    originY: 0,
    width: device.width,
    height: device.height,
    cssLeft: 0,
    cssTop: 0,
    cssWidth: device.width / dpr,
    cssHeight: device.height / dpr,
    zoom,
    dpr,
    scale: deviceScale(zoom, dpr),
    pageWidthPts: Number(opts.pageWidthPts),
    pageHeightPts: Number(opts.pageHeightPts),
  };
}

/** Device pixel area of a page at zoom×dpr (decides whole page vs tiles). */
export function pageDevicePixels(pageWidthPts, pageHeightPts, zoom, dpr) {
  const d = pageDeviceSize(pageWidthPts, pageHeightPts, zoom, dpr);
  return d.width * d.height;
}

/**
 * FS_MATRIX mapping page space → tile bitmap device space for
 * FPDF_RenderPageBitmapWithMatrix.
 *
 * Pdfium applies this on top of its own page → top-left/Y-down point space, so the
 * unrotated matrix is a plain positive scale (matches FPDF_RenderPageBitmap).
 * `rotation` turns the view clockwise like pdf.js; `pageWidthPts`/`pageHeightPts`
 * are the page's *unrotated* size (after its own /Rotate). Then translate by the
 * tile origin. Pdfium maps x' = a·x + c·y + e, y' = b·x + d·y + f.
 *
 * @param {{ pageWidthPts: number, pageHeightPts: number, scale: number, originX: number, originY: number, rotation?: number }} opts
 * @returns {{ a: number, b: number, c: number, d: number, e: number, f: number }}
 */
export function tileRenderMatrix(opts) {
  const s = Number(opts.scale);
  const ox = Number(opts.originX) || 0;
  const oy = Number(opts.originY) || 0;
  const w = Number(opts.pageWidthPts) || 0;
  const h = Number(opts.pageHeightPts) || 0;
  const rot = normalizeRotation(opts.rotation);
  if (rot === 90) return { a: 0, b: s, c: -s, d: 0, e: s * h - ox, f: -oy };
  if (rot === 180) return { a: -s, b: 0, c: 0, d: -s, e: s * w - ox, f: s * h - oy };
  if (rot === 270) return { a: 0, b: -s, c: s, d: 0, e: -ox, f: s * w - oy };
  return { a: s, b: 0, c: 0, d: s, e: -ox, f: -oy };
}

/** 0, 90, 180 or 270 for any multiple of 90 (others round to the nearest). */
export function normalizeRotation(deg) {
  const r = Math.round((Number(deg) || 0) / 90) * 90;
  return ((r % 360) + 360) % 360;
}

/**
 * Clip rect in tile-bitmap device coords (full tile).
 * @param {number} width
 * @param {number} height
 */
export function tileClipRect(width, height) {
  return {
    left: 0,
    top: 0,
    right: Math.max(1, Number(width)),
    bottom: Math.max(1, Number(height)),
  };
}

/**
 * Page-local CSS point from client, given the page shell/overlay client rect.
 * @param {number} clientX
 * @param {number} clientY
 * @param {{ left: number, top: number }} pageRect
 * @param {number} page 1-based
 */
export function pagePointFromClientRect(clientX, clientY, pageRect, page) {
  const local = pageLocalFromClient(clientX, clientY, pageRect);
  return { page: Number(page), x: local.x, y: local.y };
}
