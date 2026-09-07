/**
 * PdfiumWasmBackend — ViewerBackend over a single Pdfium WASM worker + tiled underlay.
 *
 * Annotations remain on the HTML overlay in CSS-pt page space; this backend only
 * paints raster tiles beneath `.overlay`. Default app path stays pdf.js until
 * featureFlags.pdfiumViewer (and Electron wiring) turn this on.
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
  quantizeScale,
  deviceScale,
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

  const cache = createTileCache({ maxEntries: opts.cacheEntries || 192 });

  const scheduler = createTileScheduler({
    concurrency: 1, // one worker → one in-flight render is enough; queue in scheduler
    renderTile: (req, gen) => renderTileViaWorker(req, gen),
    onTile: (req, result, gen) => {
      if (gen !== scheduler.getGeneration()) return;
      if (result?.data) {
        cache.set(req.key, {
          width: result.width,
          height: result.height,
          data: result.data,
          page: req.page,
          gen,
        });
      }
      blitTileToShell(req, result);
    },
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
    cache.clear();
    scheduler.bumpGeneration("open");
    emitPaint({ reason: "open", pages: baseSizes.map((s) => s.page) });
  }

  async function close() {
    scheduler.cancelPending();
    cache.clear();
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
      cache.clear();
      scheduler.bumpGeneration("zoom");
      clearAllTileLayers();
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
    // Remove legacy full-page pdf.js canvas if present so tiles show through
    shell.querySelector("canvas.pdfCanvas")?.remove();
    return layer;
  }

  function clearAllTileLayers() {
    const root = host.pagesEl || (typeof document !== "undefined" ? document : null);
    if (!root?.querySelectorAll) return;
    for (const layer of root.querySelectorAll(".pdfTileLayer")) {
      layer.innerHTML = "";
    }
  }

  /**
   * @param {object} req
   * @param {object} result
   */
  function blitTileToShell(req, result) {
    if (!result?.data) return;
    const shell = host.getShell?.(req.page);
    if (!shell) return;
    const layer = ensureTileLayer(shell);
    const key = req.key;
    let canvas = null;
    for (const el of layer.querySelectorAll("canvas[data-tile-key]")) {
      if (el.getAttribute("data-tile-key") === key) {
        canvas = el;
        break;
      }
    }
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.setAttribute("data-tile-key", key);
      canvas.style.position = "absolute";
      canvas.style.pointerEvents = "none";
      layer.append(canvas);
    }
    canvas.width = result.width;
    canvas.height = result.height;
    canvas.style.left = `${req.cssLeft || 0}px`;
    canvas.style.top = `${req.cssTop || 0}px`;
    canvas.style.width = `${req.cssWidth || result.width / (req.dpr || 1)}px`;
    canvas.style.height = `${req.cssHeight || result.height / (req.dpr || 1)}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const clamped = new Uint8ClampedArray(result.data);
    ctx.putImageData(new ImageData(clamped, result.width, result.height), 0, 0);
    shell.dataset.renderQuality = "full";
  }

  /**
   * @param {object} req
   * @param {number} gen
   */
  async function renderTileViaWorker(req, gen) {
    const cached = cache.get(req.key);
    if (cached?.data) {
      return {
        ...cached,
        page: req.page,
        tileX: req.tileX,
        tileY: req.tileY,
        key: req.key,
        originX: req.originX,
        originY: req.originY,
        gen,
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
      gen,
    });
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

    const requests = [];
    for (const page of pages) {
      const base = getBasePageSize(page);
      if (!base) continue;
      const shell = host.getShell?.(page);
      let visibleCss = null;
      if (shell && viewerRect && shell.getBoundingClientRect) {
        const sr = shell.getBoundingClientRect();
        const left = Math.max(0, viewerRect.left - sr.left);
        const top = Math.max(0, viewerRect.top - sr.top);
        const right = Math.min(sr.width, viewerRect.right - sr.left);
        const bottom = Math.min(sr.height, viewerRect.bottom - sr.top);
        if (right > left && bottom > top) {
          visibleCss = { left, top, right, bottom };
        } else {
          continue; // page not intersecting viewport
        }
      }
      const tiles = tilesForVisiblePage({
        page,
        pageWidthPts: base.width,
        pageHeightPts: base.height,
        zoom,
        dpr,
        visibleCss,
        tileSize,
        padTiles: 1,
      });
      for (const t of tiles) {
        const hit = cache.get(t.key);
        if (hit?.data) {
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
    destroyed = true;
    paintListeners.clear();
    scheduler.destroy();
    cache.clear();
    try {
      if (worker) await rpc("destroy");
    } catch {
      /* ignore */
    }
    if (worker) {
      worker.terminate();
      worker = null;
    }
    pending.clear();
    ready = false;
    baseSizes = [];
  }

  return {
    open,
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
