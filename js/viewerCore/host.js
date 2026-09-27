/**
 * Thin host adapter — DOM hooks the viewer core needs without editor chrome.
 *
 * @typedef {object} ViewerHost
 * @property {HTMLElement|null} viewerEl
 * @property {HTMLElement|null} pagesEl
 * @property {(page: number) => HTMLElement|null} getShell
 * @property {(page: number) => void} [onPageChange]
 * @property {(page: number) => void|Promise<void>} [ensurePlaceholders]
 */

/**
 * @param {{
 *   viewerEl?: HTMLElement|null,
 *   pagesEl?: HTMLElement|null,
 *   getShell?: (page: number) => HTMLElement|null,
 *   onPageChange?: (page: number) => void,
 *   ensurePlaceholders?: (page: number) => void|Promise<void>,
 * }} partial
 * @returns {ViewerHost}
 */
export function createViewerHost(partial = {}) {
  const viewerEl = partial.viewerEl ?? null;
  const pagesEl = partial.pagesEl ?? null;
  const getShell =
    typeof partial.getShell === "function"
      ? partial.getShell
      : (page) => {
          const n = Number(page);
          if (!Number.isFinite(n)) return null;
          const fromPages = pagesEl?.querySelector?.(`.pageShell[data-page="${n}"]`);
          if (fromPages) return fromPages;
          if (typeof document === "undefined" || !document?.querySelector) return null;
          return document.querySelector(`#pages .pageShell[data-page="${n}"]`) || null;
        };
  return {
    viewerEl,
    pagesEl,
    getShell,
    onPageChange: typeof partial.onPageChange === "function" ? partial.onPageChange : undefined,
    ensurePlaceholders:
      typeof partial.ensurePlaceholders === "function" ? partial.ensurePlaceholders : undefined,
  };
}

/**
 * Refresh mutable element refs on an existing host (same object identity).
 * @param {ViewerHost} host
 * @param {{ viewerEl?: HTMLElement|null, pagesEl?: HTMLElement|null }} els
 */
export function bindViewerHostEls(host, els = {}) {
  if (!host) return host;
  if ("viewerEl" in els) host.viewerEl = els.viewerEl ?? null;
  if ("pagesEl" in els) host.pagesEl = els.pagesEl ?? null;
  return host;
}
