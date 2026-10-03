/**
 * Layout / placeholders: every page is a sized empty slot so scroll height is correct.
 * Canvases are filled later by the virtualization controller.
 */
import { effectiveRotation } from "../core/rotation.js";

/**
 * Expand intersecting page numbers by ±buffer (clamped to [1, numPages]).
 * @param {Iterable<number>} visiblePages
 * @param {number} numPages
 * @param {number} [buffer=1]
 * @returns {Set<number>}
 */
export function expandPageBuffer(visiblePages, numPages, buffer = 1) {
  const n = Math.max(0, Number(numPages) || 0);
  const buf = Math.max(0, Number(buffer) || 0);
  const desired = new Set();
  if (n < 1) return desired;
  for (const raw of visiblePages || []) {
    const page = Number(raw);
    if (!Number.isFinite(page)) continue;
    const lo = Math.max(1, Math.floor(page) - buf);
    const hi = Math.min(n, Math.floor(page) + buf);
    for (let i = lo; i <= hi; i += 1) desired.add(i);
  }
  return desired;
}

/**
 * Order page numbers by closeness of each shell's vertical center to the viewport center.
 * @param {Iterable<number>} pages
 * @param {Map<number, { top: number, bottom: number }> | Record<number, { top: number, bottom: number }>} metrics
 * @param {number} viewerCenterY
 * @returns {number[]}
 */
export function orderPagesByCenterPriority(pages, metrics, viewerCenterY) {
  const centerY = Number(viewerCenterY);
  const list = [...(pages || [])].map(Number).filter((p) => Number.isFinite(p));
  const get = (page) => {
    if (metrics instanceof Map) return metrics.get(page);
    return metrics?.[page];
  };
  return list.sort((a, b) => {
    const ma = get(a);
    const mb = get(b);
    const ca = ma && Number.isFinite(ma.top) && Number.isFinite(ma.bottom) ? (ma.top + ma.bottom) / 2 : Infinity;
    const cb = mb && Number.isFinite(mb.top) && Number.isFinite(mb.bottom) ? (mb.top + mb.bottom) / 2 : Infinity;
    const da = Number.isFinite(centerY) ? Math.abs(ca - centerY) : ca;
    const db = Number.isFinite(centerY) ? Math.abs(cb - centerY) : cb;
    return da - db || a - b;
  });
}

/** True when scroll speed exceeds the fast-fling threshold (px/ms). */
export function isFastScrollVelocity(velocityPxPerMs, threshold = 1.25) {
  const v = Math.abs(Number(velocityPxPerMs) || 0);
  const t = Number(threshold);
  return v > (Number.isFinite(t) ? t : 1.25);
}

/**
 * Scale base (scale=1) page sizes to the current zoom.
 * @param {{ page: number, width: number, height: number }[]} baseSizes
 * @param {number} scale
 */
export function sizesAtScale(baseSizes, scale) {
  const s = Number(scale) || 1;
  return (baseSizes || []).map((entry) => ({
    page: entry.page,
    width: entry.width * s,
    height: entry.height * s,
  }));
}

/**
 * Measure each page at scale 1 for the given rotation (cheap vs full raster).
 * @param {import('pdfjs-dist').PDFDocumentProxy} pdfDoc
 * @param {number} rotation
 * @param {{ isLatest?: () => boolean, yieldEvery?: number, yieldFn?: () => Promise<void> }} [opts]
 */
export async function measureBasePageSizes(pdfDoc, rotation, opts = {}) {
  const { isLatest, yieldEvery = 8, yieldFn } = opts;
  const sizes = [];
  const numPages = pdfDoc.numPages;
  for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
    if (isLatest && !isLatest()) return null;
    if (yieldFn && pageNumber > 1 && (pageNumber - 1) % yieldEvery === 0) {
      await yieldFn();
      if (isLatest && !isLatest()) return null;
    }
    const page = await pdfDoc.getPage(pageNumber);
    if (isLatest && !isLatest()) return null;
    const viewport = page.getViewport({ scale: 1, rotation: effectiveRotation(page, rotation) });
    sizes.push({ page: pageNumber, width: viewport.width, height: viewport.height });
  }
  return sizes;
}

/**
 * @param {number} pageNumber
 * @param {number} width
 * @param {number} height
 * @returns {HTMLElement}
 */
export function createPageShell(pageNumber, width, height) {
  const shell = document.createElement("div");
  shell.className = "pageShell";
  shell.dataset.page = String(pageNumber);
  shell.style.width = `${width}px`;
  shell.style.height = `${height}px`;

  const label = document.createElement("div");
  label.className = "pageLabel";
  label.textContent = `Page ${pageNumber}`;

  const placeholder = document.createElement("div");
  placeholder.className = "pagePlaceholder";
  placeholder.setAttribute("aria-hidden", "true");

  const textLayer = document.createElement("div");
  textLayer.className = "textLayer";
  textLayer.dataset.page = String(pageNumber);

  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.dataset.page = String(pageNumber);

  shell.append(label, placeholder, textLayer, overlay);
  return shell;
}

/**
 * @param {HTMLElement} shell
 * @param {number} width
 * @param {number} height
 */
export function resizePageShell(shell, width, height) {
  if (!shell) return;
  shell.style.width = `${width}px`;
  shell.style.height = `${height}px`;
}

/**
 * Build or reuse placeholder shells for every page. Does not rasterize.
 * @param {{
 *   pagesEl: HTMLElement,
 *   sizes: { page: number, width: number, height: number }[],
 *   twoPage?: boolean,
 *   existingShells?: HTMLElement[],
 *   onOverlay?: (overlay: HTMLElement, pageNumber: number) => void,
 * }} opts
 * @returns {HTMLElement[]}
 */
export function applyPagePlaceholders({
  pagesEl,
  sizes,
  twoPage = false,
  existingShells = null,
  onOverlay = null,
}) {
  if (!pagesEl || !sizes?.length) return [];
  pagesEl.classList.toggle("twoPage", Boolean(twoPage));

  const canReuse =
    Array.isArray(existingShells) &&
    existingShells.length === sizes.length &&
    existingShells.every((shell, i) => Number(shell.dataset.page) === sizes[i].page);

  if (canReuse) {
    for (let i = 0; i < sizes.length; i += 1) {
      resizePageShell(existingShells[i], sizes[i].width, sizes[i].height);
    }
    return existingShells;
  }

  pagesEl.innerHTML = "";
  const shells = [];
  for (const size of sizes) {
    const shell = createPageShell(size.page, size.width, size.height);
    const overlay = shell.querySelector(".overlay");
    if (overlay && onOverlay) onOverlay(overlay, size.page);
    pagesEl.append(shell);
    shells.push(shell);
  }
  return shells;
}
