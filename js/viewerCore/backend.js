/**
 * ViewerBackend contract — swap pdf.js ↔ Pdfium without rewriting annotations.
 *
 * Coordinate space (must stay identical across backends):
 * - Pages are **1-based** (same as pdf.js `getPage(n)`, `.pageShell[data-page]`, annotation.page).
 * - `getPageSize(page)` returns layout CSS size of the page shell at the current view scale
 *   (width/height of `.pageShell` / `.overlay`). At scale=1 this equals pdf.js
 *   `page.getViewport({ scale: 1, rotation }).{width,height}` (“CSS points”).
 * - Annotation `x`/`y`/`w`/`h` (and ink points) are **page-local points at zoom=1**
 *   (origin = page top-left, Y down). View zoom is a camera: DOM uses pagePt × zoom.
 *   Do not mutate annotation geometry on zoom.
 * - Client coords are viewport/`getBoundingClientRect` pixels (DOM clientX/clientY).
 *
 * @typedef {object} ViewTransform
 * @property {number} scale   layout zoom (placeholder CSS size = base × scale)
 * @property {number} scrollX viewer.scrollLeft
 * @property {number} scrollY viewer.scrollTop
 *
 * @typedef {object} PageSize
 * @property {number} width
 * @property {number} height
 *
 * @typedef {object} PagePoint
 * @property {number} page  1-based
 * @property {number} x     page-local CSS px
 * @property {number} y     page-local CSS px
 *
 * @typedef {object} PaintRequest
 * @property {number[]} [pages] preferred 1-based pages to paint
 * @property {{ left: number, top: number, right: number, bottom: number }} [visibleRect] client rect
 * @property {"preview"|"full"|"any"} [quality]
 * @property {string} [reason]
 *
 * @typedef {object} ViewerBackend
 * @property {(source: ArrayBuffer|Uint8Array|string|{ url?: string, data?: ArrayBuffer|Uint8Array, password?: string }) => Promise<void>} open
 * @property {() => Promise<void>|void} close
 * @property {() => number} getPageCount
 * @property {(page: number) => PageSize|null} getPageSize
 * @property {(page: number) => PageSize|null} [getBasePageSize] scale=1 CSS points
 * @property {(t: Partial<ViewTransform>) => void} setViewTransform
 * @property {() => ViewTransform} [getViewTransform]
 * @property {(listener: (req: PaintRequest) => void) => () => void} subscribePaint
 * @property {(req?: PaintRequest) => void} [requestPaint]
 * @property {(clientX: number, clientY: number) => PagePoint|null} pagePointFromClient
 * @property {(page: number, x: number, y: number) => { x: number, y: number }|null} clientPointFromPage
 * @property {() => void|Promise<void>} destroy
 */

/**
 * Page-local point from a client point and the page element's client rect.
 * Mirrors app.js `pointFromEvent` (overlay-relative).
 * @param {number} clientX
 * @param {number} clientY
 * @param {{ left: number, top: number, width?: number, height?: number }} pageRect
 * @returns {{ x: number, y: number }}
 */
export function pageLocalFromClient(clientX, clientY, pageRect) {
  return {
    x: Number(clientX) - Number(pageRect.left),
    y: Number(clientY) - Number(pageRect.top),
  };
}

/**
 * Client point from a page-local point and the page element's client rect.
 * @param {number} pageX
 * @param {number} pageY
 * @param {{ left: number, top: number }} pageRect
 * @returns {{ x: number, y: number }}
 */
export function clientFromPageLocal(pageX, pageY, pageRect) {
  return {
    x: Number(pageRect.left) + Number(pageX),
    y: Number(pageRect.top) + Number(pageY),
  };
}

/**
 * Content (pagesEl) coordinates from client, matching interactiveZoom.contentPointFromClient.
 * @param {number} clientX
 * @param {number} clientY
 * @param {{ left: number, top: number }} viewerRect
 * @param {number} scrollX
 * @param {number} scrollY
 * @param {number} [offsetLeft=0] pagesEl.offsetLeft
 * @param {number} [offsetTop=0] pagesEl.offsetTop
 * @param {number} [liveScale=1] CSS transform scale during live zoom
 */
export function contentPointFromClientScroll(
  clientX,
  clientY,
  viewerRect,
  scrollX,
  scrollY,
  offsetLeft = 0,
  offsetTop = 0,
  liveScale = 1,
) {
  const scale = liveScale || 1;
  return {
    x: (Number(clientX) - Number(viewerRect.left) + Number(scrollX) - Number(offsetLeft || 0)) / scale,
    y: (Number(clientY) - Number(viewerRect.top) + Number(scrollY) - Number(offsetTop || 0)) / scale,
  };
}

/**
 * Layout size at zoom (base CSS points × scale).
 * @param {{ width: number, height: number }} base
 * @param {number} scale
 * @returns {{ width: number, height: number }}
 */
export function layoutSizeAtScale(base, scale) {
  const s = Number(scale);
  const mult = Number.isFinite(s) && s > 0 ? s : 1;
  return {
    width: Number(base?.width || 0) * mult,
    height: Number(base?.height || 0) * mult,
  };
}

/**
 * Hit-test stacked vertical page layout in content Y (pagesEl space, scale already applied).
 * @param {number} contentY
 * @param {{ page: number, top: number, height: number }[]} layouts
 * @returns {number|null} 1-based page or null
 */
export function hitTestPageAtContentY(contentY, layouts) {
  const y = Number(contentY);
  if (!Number.isFinite(y) || !layouts?.length) return null;
  // Inside a page wins; in a gap between pages or past either end, the nearest page.
  let best = null;
  let bestDist = Infinity;
  for (const entry of layouts) {
    const top = Number(entry.top);
    const h = Number(entry.height);
    if (!Number.isFinite(top) || !Number.isFinite(h)) continue;
    if (y >= top && y < top + h) return Number(entry.page);
    const dist = y < top ? top - y : y - (top + h);
    if (dist < bestDist) {
      bestDist = dist;
      best = Number(entry.page);
    }
  }
  return best;
}

/**
 * Normalize open() source into pdf.js getDocument args.
 * @param {ArrayBuffer|Uint8Array|string|{ url?: string, data?: ArrayBuffer|Uint8Array, password?: string }} source
 * @returns {{ data?: ArrayBuffer|Uint8Array, url?: string, password?: string }}
 */
export function normalizeOpenSource(source) {
  if (source == null) return {};
  if (typeof source === "string") return { url: source };
  if (typeof ArrayBuffer !== "undefined" && source instanceof ArrayBuffer) {
    return { data: source };
  }
  if (typeof ArrayBuffer !== "undefined" && typeof ArrayBuffer.isView === "function" && ArrayBuffer.isView(source)) {
    return { data: source };
  }
  if (typeof source === "object") {
    const out = {};
    if (source.url) out.url = source.url;
    if (source.data) out.data = source.data;
    if (source.password) out.password = source.password;
    // Plain { byteLength } buffers without prototype (rare)
    if (!out.data && !out.url && source.byteLength != null && source.buffer == null && !source.url) {
      return { data: source };
    }
    return out;
  }
  return {};
}
