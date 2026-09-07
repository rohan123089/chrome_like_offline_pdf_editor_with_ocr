/**
 * PdfJsBackend — ViewerBackend adapter over the existing pdf.js measure / placeholder path.
 *
 * Thin wrapper: open/measure/layout + coordinate maps. Painting still goes through
 * pageRenderer.renderPageIntoShell (or a host-supplied paintPage). app.js can adopt
 * incrementally; when featureFlags.nativeViewer is false the legacy path is unchanged.
 */

import { createViewerHost } from "../host.js";
import {
  measureBasePageSizes,
  sizesAtScale,
  applyPagePlaceholders,
} from "../pageLayout.js";
import { renderPageIntoShell } from "../pageRenderer.js";
import {
  pageLocalFromClient,
  clientFromPageLocal,
  layoutSizeAtScale,
  normalizeOpenSource,
} from "../backend.js";

/**
 * @param {{
 *   host?: import("../host.js").ViewerHost | {
 *     viewerEl?: HTMLElement|null,
 *     pagesEl?: HTMLElement|null,
 *     getShell?: (page: number) => HTMLElement|null,
 *     ensurePlaceholders?: (page: number) => void|Promise<void>,
 *     onPageChange?: (page: number) => void,
 *   },
 *   pdfjsLib: { getDocument: Function, GlobalWorkerOptions?: object },
 *   getRotation?: () => number,
 *   twoPage?: () => boolean,
 *   onOverlay?: (overlay: HTMLElement, pageNumber: number) => void,
 *   paintPage?: (args: {
 *     pdfDoc: any,
 *     pageNumber: number,
 *     shell: HTMLElement,
 *     scale: number,
 *     rotation: number,
 *     quality?: string,
 *   }) => Promise<{ cancelled?: boolean }>,
 *   yieldFn?: () => Promise<void>,
 * }} opts
 * @returns {import("../backend.js").ViewerBackend & {
 *   getPdfDoc: () => any,
 *   getBasePageSizes: () => { page: number, width: number, height: number }[],
 *   ensurePlaceholders: (opts?: { inPlace?: boolean }) => Promise<HTMLElement[]>,
 *   paintVisible: (opts?: { pages?: number[], quality?: "preview"|"full" }) => Promise<void>,
 * }}
 */
export function createPdfJsBackend(opts = {}) {
  const pdfjsLib = opts.pdfjsLib;
  if (!pdfjsLib?.getDocument) {
    throw new Error("createPdfJsBackend requires pdfjsLib.getDocument");
  }

  const host = createViewerHost(opts.host || {});
  const getRotation = typeof opts.getRotation === "function" ? opts.getRotation : () => 0;
  const twoPage = typeof opts.twoPage === "function" ? opts.twoPage : () => false;
  const onOverlay = typeof opts.onOverlay === "function" ? opts.onOverlay : null;
  const yieldFn = typeof opts.yieldFn === "function" ? opts.yieldFn : undefined;
  const customPaint = typeof opts.paintPage === "function" ? opts.paintPage : null;

  /** @type {any} */
  let pdfDoc = null;
  /** @type {{ page: number, width: number, height: number }[]} */
  let baseSizes = [];
  let transform = { scale: 1, scrollX: 0, scrollY: 0 };
  /** @type {Set<(req: any) => void>} */
  const paintListeners = new Set();
  let destroyed = false;
  let loadingTask = null;

  function assertAlive() {
    if (destroyed) throw new Error("PdfJsBackend destroyed");
  }

  function findBase(page) {
    const n = Number(page);
    return baseSizes.find((s) => s.page === n) || null;
  }

  function emitPaint(req = {}) {
    for (const fn of paintListeners) {
      try {
        fn(req);
      } catch {
        /* listener errors must not break backend */
      }
    }
  }

  function syncScrollFromViewer() {
    const v = host.viewerEl;
    if (!v) return;
    transform.scrollX = v.scrollLeft || 0;
    transform.scrollY = v.scrollTop || 0;
  }

  function applyScrollToViewer() {
    const v = host.viewerEl;
    if (!v) return;
    if (Number.isFinite(transform.scrollX)) v.scrollLeft = transform.scrollX;
    if (Number.isFinite(transform.scrollY)) v.scrollTop = transform.scrollY;
  }

  /**
   * @param {ArrayBuffer|Uint8Array|string|{ url?: string, data?: ArrayBuffer|Uint8Array, password?: string }} source
   */
  async function open(source) {
    assertAlive();
    await close();
    const args = normalizeOpenSource(source);
    loadingTask = pdfjsLib.getDocument(args);
    pdfDoc = await loadingTask.promise;
    loadingTask = null;
    const measured = await measureBasePageSizes(pdfDoc, getRotation(), { yieldFn });
    baseSizes = measured || [];
    emitPaint({ reason: "open", pages: baseSizes.map((s) => s.page) });
  }

  async function close() {
    if (loadingTask) {
      try {
        loadingTask.destroy?.();
      } catch {
        /* ignore */
      }
      loadingTask = null;
    }
    if (pdfDoc) {
      try {
        await pdfDoc.destroy?.();
      } catch {
        /* ignore */
      }
      pdfDoc = null;
    }
    baseSizes = [];
  }

  function getPageCount() {
    return pdfDoc?.numPages || 0;
  }

  function getBasePageSize(page) {
    const base = findBase(page);
    return base ? { width: base.width, height: base.height } : null;
  }

  function getPageSize(page) {
    const base = findBase(page);
    if (!base) return null;
    return layoutSizeAtScale(base, transform.scale);
  }

  function setViewTransform(partial = {}) {
    assertAlive();
    if (partial.scale != null && Number.isFinite(Number(partial.scale))) {
      transform.scale = Math.max(0.01, Number(partial.scale));
    }
    if (partial.scrollX != null && Number.isFinite(Number(partial.scrollX))) {
      transform.scrollX = Number(partial.scrollX);
    }
    if (partial.scrollY != null && Number.isFinite(Number(partial.scrollY))) {
      transform.scrollY = Number(partial.scrollY);
    }
    applyScrollToViewer();
    emitPaint({ reason: "viewTransform" });
  }

  function getViewTransform() {
    syncScrollFromViewer();
    return { ...transform };
  }

  function subscribePaint(listener) {
    if (typeof listener !== "function") return () => {};
    paintListeners.add(listener);
    return () => paintListeners.delete(listener);
  }

  function requestPaint(req = {}) {
    emitPaint(req);
  }

  /**
   * Build / resize page shells from measured sizes (same as app renderPagesVirtualized layout step).
   * @param {{ inPlace?: boolean }} [layoutOpts]
   */
  async function ensurePlaceholders(layoutOpts = {}) {
    assertAlive();
    if (!pdfDoc || !host.pagesEl) return [];
    if (!baseSizes.length) {
      const measured = await measureBasePageSizes(pdfDoc, getRotation(), { yieldFn });
      if (measured) baseSizes = measured;
    }
    const sizes = sizesAtScale(baseSizes, transform.scale);
    const existing = layoutOpts.inPlace
      ? [...host.pagesEl.querySelectorAll(".pageShell")]
      : null;
    return applyPagePlaceholders({
      pagesEl: host.pagesEl,
      sizes,
      twoPage: twoPage(),
      existingShells: existing,
      onOverlay,
    });
  }

  /**
   * Paint specific pages (or all) via renderPageIntoShell / custom paintPage.
   */
  async function paintVisible({ pages, quality = "full" } = {}) {
    assertAlive();
    if (!pdfDoc) return;
    const list =
      Array.isArray(pages) && pages.length
        ? pages.map(Number).filter((p) => p >= 1 && p <= getPageCount())
        : baseSizes.map((s) => s.page);
    const rotation = getRotation();
    const scale = transform.scale;
    for (const pageNumber of list) {
      const shell = host.getShell?.(pageNumber);
      if (!shell) continue;
      if (customPaint) {
        await customPaint({ pdfDoc, pageNumber, shell, scale, rotation, quality });
      } else {
        await renderPageIntoShell({
          pdfDoc,
          pageNumber,
          shell,
          scale,
          rotation,
          quality,
          skipTextLayer: quality !== "full",
        });
      }
    }
    emitPaint({ reason: "paintVisible", pages: list, quality });
  }

  function pagePointFromClient(clientX, clientY) {
    assertAlive();
    const n = getPageCount();
    if (!n) return null;
    // Prefer live shell rects (matches overlay hit-testing / annotations).
    for (let page = 1; page <= n; page += 1) {
      const shell = host.getShell?.(page);
      if (!shell || typeof shell.getBoundingClientRect !== "function") continue;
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
    if (!shell || typeof shell.getBoundingClientRect !== "function") return null;
    return clientFromPageLocal(x, y, shell.getBoundingClientRect());
  }

  async function destroy() {
    destroyed = true;
    paintListeners.clear();
    await close();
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
    // pdf.js escape hatches for incremental app.js adoption
    getPdfDoc: () => pdfDoc,
    getBasePageSizes: () => baseSizes.slice(),
    ensurePlaceholders,
    paintVisible,
  };
}
