/**
 * PdfiumWasmBackend — ViewerBackend over a single Pdfium WASM worker + tiled underlay.
 *
 * Annotations remain on the HTML overlay in CSS-pt page space; this backend only
 * paints raster tiles beneath `.overlay`. Default app path stays pdf.js until
 * featureFlags.pdfiumViewer (and Electron wiring) turn this on.
 *
 * A page whose pixels fit `wholePageMaxPixels` is one render; bigger ones (high zoom) are
 * tiles. Either way a page appears in one step: fresh pixels stay hidden over whatever was
 * there (preview, old-zoom tiles) until every visible part has landed, or `revealTimeoutMs`
 * passes.
 */

import { createViewerHost } from "../host.js";
import {
  pageLocalFromClient,
  clientFromPageLocal,
  layoutSizeAtScale,
  normalizeOpenSource,
} from "../backend.js";
import {
  TILE_SIZE,
  tilesForVisiblePage,
  wholePageRequest,
  pageDevicePixels,
  quantizeScale,
  deviceScale,
  normalizeRotation,
} from "./pdfium/coords.js";
import { createTileCache } from "./pdfium/tileCache.js";
import { createTileScheduler } from "./pdfium/tileScheduler.js";
const DEFAULT_WASM_URL = new URL("../../../libs/pdfium/pdfium.wasm", import.meta.url).href;
const DEFAULT_WORKER_URL = new URL("./pdfium/pdfiumWorker.js", import.meta.url);

/**
 * @param {{
 *   host?: import("../host.js").ViewerHost | object,
 *   workerUrl?: string|URL,
 *   wasmUrl?: string,
 *   getRotation?: () => number,
 *   dpr?: () => number,
 *   tileSize?: number,
 *   cacheEntries?: number,
 *   cacheBytes?: number,
 *   wholePageMaxPixels?: number,
 *   revealTimeoutMs?: number,
 * }} [opts]
 * @returns {import("../backend.js").ViewerBackend & {
 *   renderVisibleTiles: (opts?: object) => Promise<void>,
 *   ensurePlaceholders?: Function,
 *   getBasePageSizes: () => { page: number, width: number, height: number }[],
 *   getWorker: () => Worker|null,
 * }}
 */
export function createPdfiumWasmBackend(opts = {}) {
  const host = createViewerHost(opts.host || {});
  const getRotation = typeof opts.getRotation === "function" ? opts.getRotation : () => 0;
  const getDpr =
    typeof opts.dpr === "function"
      ? opts.dpr
      : () => (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
  const tileSize = Math.max(64, Number(opts.tileSize) || TILE_SIZE);
  const wasmUrl = opts.wasmUrl || DEFAULT_WASM_URL;
  const wholePageMaxPixels = opts.wholePageMaxPixels != null ? Math.max(0, Number(opts.wholePageMaxPixels) || 0) : 8_000_000;
  const revealTimeoutMs = Math.max(0, Number(opts.revealTimeoutMs ?? 250));
  const wantBitmap = typeof createImageBitmap === "function";

  /** @type {Worker|null} */
  let worker = null;
  let rpcId = 0;
  /** @type {Map<number, { resolve: Function, reject: Function }>} */
  const pending = new Map();

  /** @type {{ page: number, width: number, height: number }[]} */
  let baseSizes = [];
  let transform = { scale: 1, scrollX: 0, scrollY: 0 };
  /** @type {Set<(req: any) => void>} */
  const paintListeners = new Set();
  let destroyed = false;
  let ready = false;

  const cache = createTileCache({ maxEntries: opts.cacheEntries || 384, maxBytes: opts.cacheBytes || 256 * 1024 * 1024 });
  /** Bumped when the document's pages change, so renders of the old pages are never kept. */
  let docSerial = 0;

  function keepRendered(req, result, gen) {
    if (!(result?.data || result?.bitmap) || result.fromCache) return;
    if (req._doc !== docSerial || req.rotation !== paintedRotation) {
      result.bitmap?.close?.();
      return;
    }
    cache.set(req.key, {
      width: result.width,
      height: result.height,
      data: result.data,
      bitmap: result.bitmap,
      page: req.page,
      gen,
    });
  }

  const scheduler = createTileScheduler({
    // Queue depth >1 overlaps decode/blit with the next RPC while one tile renders.
    concurrency: Math.max(1, Math.min(3, Number(opts.concurrency) || 2)),
    renderTile: (req, gen) => renderTileViaWorker(req, gen),
    onTile: (req, result, gen) => {
      if (gen !== scheduler.getGeneration()) return;
      blitTileToShell(req, result);
      keepRendered(req, result, gen);
    },
    // Scrolled past before it landed: the render is still good next time this page shows.
    onStale: (req, result, gen) => keepRendered(req, result, gen),
  });

  function assertAlive() {
    if (destroyed) throw new Error("PdfiumWasmBackend destroyed");
  }

  function emitPaint(req = {}) {
    for (const fn of paintListeners) {
      try {
        fn(req);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  function findBase(page) {
    const n = Number(page);
    return baseSizes.find((s) => s.page === n) || null;
  }

  function rotatedBase(entry) {
    if (!entry) return null;
    const rot = ((Number(getRotation()) % 360) + 360) % 360;
    if (rot === 90 || rot === 270) {
      return { page: entry.page, width: entry.height, height: entry.width };
    }
    return { page: entry.page, width: entry.width, height: entry.height };
  }

  function ensureWorker() {
    if (worker) return worker;
    const url = opts.workerUrl || DEFAULT_WORKER_URL;
    worker = new Worker(url, { type: "module" });
    worker.onmessage = (ev) => {
      const msg = ev.data || {};
      const slot = pending.get(msg.id);
      if (!slot) return;
      pending.delete(msg.id);
      if (msg.ok) slot.resolve(msg.result);
      else slot.reject(new Error(msg.error || "Pdfium worker error"));
    };
    worker.onerror = (err) => {
      for (const [, slot] of pending) {
        slot.reject(err instanceof Error ? err : new Error(String(err?.message || err)));
      }
      pending.clear();
    };
    return worker;
  }

  /**
   * @param {string} type
   * @param {object} [payload]
   * @param {Transferable[]} [transfer]
   */
  function rpc(type, payload = {}, transfer = []) {
    assertAlive();
    const w = ensureWorker();
    const id = (rpcId += 1);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ id, type, ...payload }, transfer);
    });
  }

  async function ensureInit() {
    if (ready) return;
    await rpc("init", { wasmUrl });
    ready = true;
  }

  async function open(source) {
    assertAlive();
    await close();
    await ensureInit();
    const args = normalizeOpenSource(source);
    let data = args.data;
    if (!data && args.url) {
      const res = await fetch(args.url);
      data = await res.arrayBuffer();
    }
    if (!data) throw new Error("PdfiumWasmBackend.open requires data or url");
    const bytes =
      data instanceof ArrayBuffer
        ? data.slice(0)
        : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    const result = await rpc("open", { data: bytes, password: args.password }, [bytes]);
    baseSizes = (result?.pages || []).map((p) => ({
      page: p.page,
      width: p.width,
      height: p.height,
    }));
    docSerial += 1;
    cache.clear();
    neededByPage.clear();
    scheduler.bumpGeneration("open");
    emitPaint({ reason: "open", pages: baseSizes.map((s) => s.page) });
  }

  /**
   * Swap in new bytes for the same document (after a page move/delete/rotate) without clearing
   * the painted tile layers: the moved page shells keep their pixels until fresh tiles land.
   */
  async function reopen(source) {
    assertAlive();
    scheduler.cancelPending();
    scheduler.bumpGeneration("reopen");
    docSerial += 1;
    cache.clear();
    neededByPage.clear();
    if (worker && ready) {
      try {
        await rpc("close");
      } catch {
        /* ignore */
      }
    }
    await ensureInit();
    const args = normalizeOpenSource(source);
    const data = args.data;
    if (!data) throw new Error("PdfiumWasmBackend.reopen requires data");
    const bytes =
      data instanceof ArrayBuffer
        ? data.slice(0)
        : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    const result = await rpc("open", { data: bytes, password: args.password }, [bytes]);
    baseSizes = (result?.pages || []).map((p) => ({ page: p.page, width: p.width, height: p.height }));
    docSerial += 1;
    cache.clear();
    scheduler.bumpGeneration("reopen");
  }

  /** Stop scheduled tile work (page structure is changing underneath). */
  function pause() {
    scheduler.cancelPending();
    scheduler.bumpGeneration("pause");
  }

  async function close() {
    scheduler.cancelPending();
    docSerial += 1;
    cache.clear();
    neededByPage.clear();
    clearAllTileLayers();
    if (worker && ready) {
      try {
        await rpc("close");
      } catch {
        /* ignore */
      }
    }
    baseSizes = [];
  }

  function getPageCount() {
    return baseSizes.length;
  }

  function getBasePageSize(page) {
    return rotatedBase(findBase(page));
  }

  function getPageSize(page) {
    const base = getBasePageSize(page);
    if (!base) return null;
    return layoutSizeAtScale(base, transform.scale);
  }

  function getBasePageSizes() {
    return baseSizes.map((e) => rotatedBase(e)).filter(Boolean);
  }

  function setViewTransform(partial = {}) {
    assertAlive();
    let scaleChanged = false;
    if (partial.scale != null && Number.isFinite(Number(partial.scale))) {
      const next = Math.max(0.01, Number(partial.scale));
      scaleChanged = next !== transform.scale;
      transform.scale = next;
    }
    if (partial.scrollX != null && Number.isFinite(Number(partial.scrollX))) {
      transform.scrollX = Number(partial.scrollX);
    }
    if (partial.scrollY != null && Number.isFinite(Number(partial.scrollY))) {
      transform.scrollY = Number(partial.scrollY);
    }
    const v = host.viewerEl;
    if (v) {
      if (Number.isFinite(transform.scrollX)) v.scrollLeft = transform.scrollX;
      if (Number.isFinite(transform.scrollY)) v.scrollTop = transform.scrollY;
    }
    if (scaleChanged) {
      // Prune far pyramid rungs; old-zoom DOM tiles are rescaled in place as
      // placeholders until the new-zoom tiles for that page have all landed.
      const dpr = quantizeScale(getDpr());
      cache.pruneFarScales(quantizeScale(transform.scale), dpr, 3);
      scheduler.bumpGeneration("zoom");
      markTileLayersStale(transform.scale);
    } else {
      scheduler.bumpGeneration("scroll");
    }
    emitPaint({ reason: "viewTransform" });
  }

  function getViewTransform() {
    const v = host.viewerEl;
    if (v) {
      transform.scrollX = v.scrollLeft || 0;
      transform.scrollY = v.scrollTop || 0;
    }
    return { ...transform };
  }

  function subscribePaint(listener) {
    if (typeof listener !== "function") return () => {};
    paintListeners.add(listener);
    return () => paintListeners.delete(listener);
  }

  function requestPaint(req = {}) {
    emitPaint(req);
    void renderVisibleTiles(req);
  }

  /**
   * Ensure a non-interactive tile layer under the overlay (raster underlay only).
   * @param {HTMLElement} shell
   */
  function ensureTileLayer(shell) {
    let layer = shell.querySelector(".pdfTileLayer");
    if (!layer) {
      layer = document.createElement("div");
      layer.className = "pdfTileLayer";
      layer.setAttribute("aria-hidden", "true");
      layer.style.cssText =
        "position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;";
      const overlay = shell.querySelector(".overlay");
      const textLayer = shell.querySelector(".textLayer");
      const before = textLayer || overlay || null;
      if (before) shell.insertBefore(layer, before);
      else shell.append(layer);
      if (getComputedStyle(shell).position === "static") {
        shell.style.position = "relative";
      }
    }
    shell.querySelector(".pagePlaceholder")?.remove();
    // A full-page preview canvas (sidebar thumb / low-res pass) stays underneath until the
    // page's own pixels are complete; the tile layer paints above it.
    return layer;
  }

  function clearAllTileLayers() {
    for (const id of revealTimers.values()) clearTimeout(id);
    revealTimers.clear();
    const root = host.pagesEl || (typeof document !== "undefined" ? document : null);
    if (!root?.querySelectorAll) return;
    for (const layer of root.querySelectorAll(".pdfTileLayer")) {
      layer.innerHTML = "";
    }
  }

  /**
   * What each page needs on screen at the current zoom: `keys` (visible tiles plus a margin)
   * and `visibleKeys` (the tiles actually in view, which decide when the page is complete).
   * @type {Map<number, { zoom: number, keys: Set<string>, visibleKeys: Set<string>, whole: boolean }>}
   */
  const neededByPage = new Map();
  /** page → pending fallback reveal. @type {Map<number, ReturnType<typeof setTimeout>>} */
  const revealTimers = new Map();

  function sameZoom(a, b) {
    return Math.abs(Number(a) - Number(b)) < 1e-6;
  }

  function placeTileCanvas(canvas, left, top, width, height) {
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  /**
   * Tiles rendered at another zoom cover a different CSS rect at the current
   * zoom: rescale each from its own base geometry so it stays page-aligned
   * underneath the fresh tiles. Tiles that match `zoom` get restored.
   */
  function retileLayerForZoom(layer, zoom) {
    if (!layer?.querySelectorAll) return;
    const qz = quantizeScale(zoom);
    for (const canvas of [...layer.querySelectorAll("canvas[data-tile-key]")]) {
      const z0 = Number(canvas.dataset.zoom);
      const bl = Number(canvas.dataset.baseLeft);
      const bt = Number(canvas.dataset.baseTop);
      const bw = Number(canvas.dataset.baseWidth);
      const bh = Number(canvas.dataset.baseHeight);
      if (!(z0 > 0) || ![bl, bt, bw, bh].every(Number.isFinite)) {
        canvas.remove();
        continue;
      }
      if (sameZoom(z0, qz)) {
        placeTileCanvas(canvas, bl, bt, bw, bh);
        delete canvas.dataset.stale;
        canvas.style.zIndex = "1";
        continue;
      }
      const r = qz / z0;
      placeTileCanvas(canvas, bl * r, bt * r, bw * r, bh * r);
      canvas.dataset.stale = "1";
      canvas.style.zIndex = "0";
    }
  }

  function markTileLayersStale(zoom) {
    const root = host.pagesEl || (typeof document !== "undefined" ? document : null);
    if (!root?.querySelectorAll) return;
    for (const layer of root.querySelectorAll(".pdfTileLayer")) {
      retileLayerForZoom(layer, zoom);
    }
  }

  /** Drop stale placeholders once every needed tile for the page is fresh. */
  function maybeClearStaleTiles(page, layer) {
    if (!layer?.querySelectorAll) return;
    const stale = layer.querySelectorAll("canvas[data-stale='1']");
    if (!stale.length) return;
    const need = neededByPage.get(page);
    if (!need) return;
    const present = new Set();
    for (const el of layer.querySelectorAll("canvas[data-tile-key]")) {
      if (el.dataset.stale !== "1") present.add(el.getAttribute("data-tile-key"));
    }
    for (const key of need.keys) {
      if (!present.has(key)) return;
    }
    for (const canvas of [...stale]) canvas.remove();
  }

  function freshKeysIn(layer) {
    const present = new Set();
    for (const el of layer.querySelectorAll("canvas[data-tile-key]")) {
      if (el.dataset.stale !== "1") present.add(el.getAttribute("data-tile-key"));
    }
    return present;
  }

  /** Show every held-back canvas of a page at once; tidy stand-ins if the page is complete. */
  function revealPage(page, complete) {
    const pending = revealTimers.get(page);
    if (pending) clearTimeout(pending);
    revealTimers.delete(page);
    const shell = host.getShell?.(page);
    const layer = shell?.querySelector?.(".pdfTileLayer");
    if (!layer) return;
    let shown = 0;
    for (const canvas of layer.querySelectorAll("canvas[data-tile-key]")) {
      if (canvas.style.visibility !== "hidden" || canvas.dataset.stale === "1") continue;
      canvas.style.visibility = "";
      shown += 1;
    }
    if (complete) {
      maybeClearStaleTiles(page, layer);
      // A whole-page bitmap covers everything; the blurry stand-in underneath can go.
      if (neededByPage.get(page)?.whole) shell.querySelector("canvas.pdfCanvas")?.remove();
    }
    if (!shown && !complete) return;
    shell.dataset.renderQuality = "full";
    emitPaint({ reason: "pageRevealed", page, complete: Boolean(complete) });
  }

  /** After pixels land: reveal the page if every visible part is here, else wait a little. */
  function settlePage(page, layer) {
    const need = neededByPage.get(page);
    const present = freshKeysIn(layer);
    const complete = !need || [...need.visibleKeys].every((key) => present.has(key));
    if (complete) {
      revealPage(page, true);
      return;
    }
    if (!revealTimers.has(page)) {
      revealTimers.set(
        page,
        setTimeout(() => {
          revealTimers.delete(page);
          revealPage(page, false);
        }, revealTimeoutMs),
      );
    }
  }

  /**
   * @param {object} req
   * @param {object} result
   */
  function blitTileToShell(req, result) {
    if (!result?.data && !result?.bitmap) return;
    const shell = host.getShell?.(req.page);
    if (!shell) return;
    const layer = ensureTileLayer(shell);
    const key = req.key;
    const zoomKey = String(quantizeScale(req.zoom ?? transform.scale));
    let canvas = null;
    for (const el of layer.querySelectorAll("canvas[data-tile-key]")) {
      if (el.getAttribute("data-tile-key") === key) {
        canvas = el;
        break;
      }
    }
    // Same key, same document, already sharp: these exact pixels are on screen.
    if (canvas && canvas.dataset.stale !== "1" && canvas.dataset.doc === String(docSerial) && canvas.dataset.zoom === zoomKey) {
      settlePage(req.page, layer);
      return;
    }
    const isNew = !canvas;
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.setAttribute("data-tile-key", key);
      canvas.style.position = "absolute";
      canvas.style.pointerEvents = "none";
    }
    const dpr = req.dpr || 1;
    const left = req.cssLeft || 0;
    const top = req.cssTop || 0;
    const width = req.cssWidth || result.width / dpr;
    const height = req.cssHeight || result.height / dpr;
    canvas.width = result.width;
    canvas.height = result.height;
    canvas.dataset.zoom = zoomKey;
    canvas.dataset.doc = String(docSerial);
    canvas.dataset.baseLeft = String(left);
    canvas.dataset.baseTop = String(top);
    canvas.dataset.baseWidth = String(width);
    canvas.dataset.baseHeight = String(height);
    placeTileCanvas(canvas, left, top, width, height);
    canvas.style.opacity = "1";
    canvas.style.zIndex = "1";
    delete canvas.dataset.stale;
    // Held back until the rest of the page is here (see settlePage).
    if (isNew || canvas.style.visibility === "hidden") canvas.style.visibility = "hidden";
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    try {
      if (result.bitmap) ctx.drawImage(result.bitmap, 0, 0);
      else ctx.putImageData(new ImageData(new Uint8ClampedArray(result.data), result.width, result.height), 0, 0);
    } catch {
      // The cache closed this bitmap (evicted) before it was drawn; the next pass re-renders it.
      cache.delete(key);
      return;
    }
    if (isNew) layer.append(canvas);
    settlePage(req.page, layer);
  }

  /**
   * @param {object} req
   * @param {number} gen
   */
  async function renderTileViaWorker(req, gen) {
    // Exact key only: a tile at another zoom with the same tileX/tileY covers a
    // different page region and must never stand in for this one.
    const cached = cache.get(req.key);
    if (cached?.data || cached?.bitmap) {
      return {
        ...cached,
        page: req.page,
        tileX: req.tileX,
        tileY: req.tileY,
        key: req.key,
        originX: req.originX,
        originY: req.originY,
        gen,
        fromCache: true,
      };
    }
    if (gen !== scheduler.getGeneration()) return null;
    return rpc("renderTile", {
      page: req.page,
      tileX: req.tileX,
      tileY: req.tileY,
      key: req.key,
      originX: req.originX,
      originY: req.originY,
      width: req.width,
      height: req.height,
      scale: req.scale,
      pageWidthPts: req.pageWidthPts,
      pageHeightPts: req.pageHeightPts,
      rotation: req.rotation || 0,
      wantBitmap,
      gen,
    });
  }

  let paintedRotation = 0;

  /**
   * The whole page at `scale` device px per point, straight from the worker (no tile cache,
   * no DOM). For low-res previews the caller keeps.
   * @returns {Promise<{ width: number, height: number, bitmap?: ImageBitmap, data?: ArrayBuffer } | null>}
   */
  async function renderPageImage({ page, scale }) {
    assertAlive();
    if (!findBase(page)) return null;
    const serial = docSerial;
    const result = await rpc("renderPage", { page, scale, rotation: normalizeRotation(getRotation()), wantBitmap });
    if (serial !== docSerial) {
      result?.bitmap?.close?.();
      return null;
    }
    return result;
  }

  /**
   * Visible-tile paint entry (also used as paint API).
   * @param {{
   *   pages?: number[],
   *   zoom?: number,
   *   dpr?: number,
   *   viewport?: { left: number, top: number, right: number, bottom: number },
   *   visibleRect?: { left: number, top: number, right: number, bottom: number },
   *   quality?: string,
   *   reason?: string,
   * }} [req]
   */
  async function renderVisibleTiles(req = {}) {
    assertAlive();
    if (!baseSizes.length) return;

    const zoom = req.zoom != null ? Number(req.zoom) : transform.scale;
    const dpr = req.dpr != null ? Number(req.dpr) : getDpr();
    // Tile keys don't encode rotation, so tiles from the old orientation must go.
    const rotation = normalizeRotation(getRotation());
    if (rotation !== paintedRotation) {
      paintedRotation = rotation;
      scheduler.cancelPending();
      scheduler.bumpGeneration("rotate");
      cache.clear();
      neededByPage.clear();
      clearAllTileLayers();
    }
    const pages =
      Array.isArray(req.pages) && req.pages.length
        ? req.pages.map(Number)
        : baseSizes.map((s) => s.page);

    const viewerRect =
      req.viewport ||
      req.visibleRect ||
      (host.viewerEl?.getBoundingClientRect
        ? (() => {
            const r = host.viewerEl.getBoundingClientRect();
            return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          })()
        : null);

    const explicit = Array.isArray(req.pages) && req.pages.length > 0;
    const requests = [];
    for (const page of pages) {
      const base = getBasePageSize(page);
      if (!base) continue;
      const shell = host.getShell?.(page);
      const whole = pageDevicePixels(base.width, base.height, zoom, dpr) <= wholePageMaxPixels;
      let visibleCss = null;
      if (shell && viewerRect && shell.getBoundingClientRect) {
        const sr = shell.getBoundingClientRect();
        const left = Math.max(0, viewerRect.left - sr.left);
        const top = Math.max(0, viewerRect.top - sr.top);
        const right = Math.min(sr.width, viewerRect.right - sr.left);
        const bottom = Math.min(sr.height, viewerRect.bottom - sr.top);
        if (right > left && bottom > top) {
          visibleCss = { left, top, right, bottom };
        } else if (!(whole && explicit)) {
          // Off-screen: tiles wait until it scrolls in; a page the caller asked for by name
          // (the next one down) is rendered whole ahead of time.
          continue;
        }
      }
      let tiles;
      let visibleKeys;
      if (whole) {
        tiles = [wholePageRequest({ page, pageWidthPts: base.width, pageHeightPts: base.height, zoom, dpr })];
        visibleKeys = new Set([tiles[0].key]);
      } else {
        const tileOpts = { page, pageWidthPts: base.width, pageHeightPts: base.height, zoom, dpr, visibleCss, tileSize };
        tiles = tilesForVisiblePage({ ...tileOpts, padTiles: 1 });
        visibleKeys = new Set(tilesForVisiblePage({ ...tileOpts, padTiles: 0 }).map((t) => t.key));
      }
      if (!tiles.length) continue;
      neededByPage.set(page, {
        zoom: quantizeScale(zoom),
        keys: new Set(tiles.map((t) => t.key)),
        visibleKeys,
        whole,
      });
      const existingLayer = shell?.querySelector?.(".pdfTileLayer");
      if (existingLayer) retileLayerForZoom(existingLayer, zoom);
      for (const t of tiles) {
        t.rotation = rotation;
        t._doc = docSerial;
        const hit = cache.get(t.key);
        if (hit?.data || hit?.bitmap) {
          blitTileToShell(t, hit);
          continue;
        }
        requests.push(t);
      }
    }

    if (requests.length) scheduler.schedule(requests);
    emitPaint({
      reason: req.reason || "renderVisibleTiles",
      pages,
      quality: req.quality || "full",
    });
  }

  /** Alias matching contract paint naming. */
  async function paintVisible(req = {}) {
    return renderVisibleTiles(req);
  }

  function pagePointFromClient(clientX, clientY) {
    assertAlive();
    const n = getPageCount();
    if (!n) return null;
    for (let page = 1; page <= n; page += 1) {
      const shell = host.getShell?.(page);
      if (!shell?.getBoundingClientRect) continue;
      const rect = shell.getBoundingClientRect();
      if (
        clientX >= rect.left &&
        clientX < rect.right &&
        clientY >= rect.top &&
        clientY < rect.bottom
      ) {
        const local = pageLocalFromClient(clientX, clientY, rect);
        return { page, x: local.x, y: local.y };
      }
    }
    return null;
  }

  function clientPointFromPage(page, x, y) {
    assertAlive();
    const shell = host.getShell?.(page);
    if (!shell?.getBoundingClientRect) return null;
    return clientFromPageLocal(x, y, shell.getBoundingClientRect());
  }

  async function destroy() {
    if (destroyed) return;
    paintListeners.clear();
    scheduler.destroy();
    docSerial += 1;
    cache.clear();
    for (const id of revealTimers.values()) clearTimeout(id);
    revealTimers.clear();
    // rpc() refuses once destroyed, so ask the worker to free the document first (bounded wait).
    if (worker) {
      try {
        await Promise.race([rpc("destroy"), new Promise((resolve) => setTimeout(resolve, 1500))]);
      } catch {
        /* ignore */
      }
    }
    destroyed = true;
    if (worker) {
      worker.terminate();
      worker = null;
    }
    for (const { reject } of pending.values()) {
      try {
        reject(new Error("Pdfium backend destroyed."));
      } catch {
        /* ignore */
      }
    }
    pending.clear();
    ready = false;
    baseSizes = [];
  }

  return {
    open,
    reopen,
    pause,
    close,
    getPageCount,
    getPageSize,
    getBasePageSize,
    setViewTransform,
    getViewTransform,
    subscribePaint,
    requestPaint,
    pagePointFromClient,
    clientPointFromPage,
    destroy,
    renderVisibleTiles,
    paintVisible,
    renderPageImage,
    /** Page renders queued or running (background work should wait its turn). */
    isBusy: () => scheduler.pendingCount + scheduler.activeCount > 0,
    getBasePageSizes,
    getWorker: () => worker,
    // expose math helpers for tests / Electron wiring
    _tileSize: tileSize,
    _cache: cache,
    _scheduler: scheduler,
    _quantizeScale: quantizeScale,
    _deviceScale: deviceScale,
  };
}
