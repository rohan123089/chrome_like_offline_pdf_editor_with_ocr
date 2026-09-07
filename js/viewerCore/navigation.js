/**
 * Page scroll / horizontal recenter helpers (viewerCore).
 * Editor chrome (sidebar close, thumb sync) stays in the host via onPageChange.
 */

import {
  computeCenteredScrollLeft,
  computeShellScrollTop,
  resolveMostVisiblePage,
  shouldCenterHorizontally,
  shouldUseSmoothScroll,
} from "../core/viewerUx.js";

/**
 * Wait until a page shell exists (placeholders ready) or timeout.
 * @param {import("./host.js").ViewerHost} host
 * @param {number} page
 * @param {{ timeoutMs?: number, ensurePlaceholders?: (page: number) => void|Promise<void> }} [opts]
 * @returns {Promise<HTMLElement|null>}
 */
export async function waitForPageShell(host, page, opts = {}) {
  if (!host) return null;
  const timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(0, opts.timeoutMs) : 2000;
  const ensure =
    typeof opts.ensurePlaceholders === "function"
      ? opts.ensurePlaceholders
      : typeof host.ensurePlaceholders === "function"
        ? host.ensurePlaceholders.bind(host)
        : null;

  const probe = () => host.getShell?.(page) || null;
  let shell = probe();
  if (shell) return shell;

  if (ensure) {
    try {
      await ensure(page);
    } catch {
      /* host may not be ready */
    }
    shell = probe();
    if (shell) return shell;
  }

  if (timeoutMs <= 0) return probe();

  if (typeof requestAnimationFrame !== "function") {
    return probe();
  }

  const start = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      const found = probe();
      if (found) {
        resolve(found);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        resolve(null);
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * Jump the viewer to a 1-based page via computed shell offset (not scrollIntoView).
 * Preserves scrollLeft; does not recenter. Defers onPageChange to avoid drawer-close races.
 * @param {import("./host.js").ViewerHost} host
 * @param {number} page 1-based
 * @param {{
 *   smooth?: boolean,
 *   getDeviceProfile?: () => object,
 *   shouldUseSmoothScroll?: (profile: object) => boolean,
 *   ensurePlaceholders?: (page: number) => void|Promise<void>,
 *   timeoutMs?: number,
 *   centerHorizontally?: boolean,
 * }} [opts]
 */
export async function scrollToPage(host, page, opts = {}) {
  if (!host) return;
  const pageNum = Number(page);
  if (!Number.isFinite(pageNum) || pageNum < 1) return;

  const shell = await waitForPageShell(host, pageNum, {
    timeoutMs: opts.timeoutMs,
    ensurePlaceholders: opts.ensurePlaceholders,
  });
  const viewer = host.viewerEl;
  if (!shell || !viewer) {
    // Still notify chrome so thumbs/highlight can update when shells appear later.
    host.onPageChange?.(pageNum);
    return;
  }

  const getProfile = typeof opts.getDeviceProfile === "function" ? opts.getDeviceProfile : () => ({});
  const smoothFn =
    typeof opts.shouldUseSmoothScroll === "function" ? opts.shouldUseSmoothScroll : shouldUseSmoothScroll;
  const profile = getProfile() || {};
  const smooth = opts.smooth === undefined ? true : Boolean(opts.smooth);
  const useSmooth = smooth && Boolean(smoothFn(profile));

  const keepLeft = viewer.scrollLeft;
  const targetTop = computeShellScrollTop(viewer, shell);

  if (typeof viewer.scrollTo === "function") {
    viewer.scrollTo({
      top: targetTop,
      left: keepLeft,
      behavior: useSmooth ? "smooth" : "auto",
    });
  } else {
    viewer.scrollTop = targetTop;
    viewer.scrollLeft = keepLeft;
  }

  // Guard against layout / scrollIntoView side-effects resetting horizontal pan.
  if (opts.centerHorizontally) {
    centerViewerHorizontally(host, { reason: "reset", force: true });
  } else if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      if (host.viewerEl) host.viewerEl.scrollLeft = keepLeft;
    });
  } else if (host.viewerEl) {
    host.viewerEl.scrollLeft = keepLeft;
  }

  // Defer chrome (e.g. drawer close) so it does not race the scroll jump.
  const notify = () => host.onPageChange?.(pageNum);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      requestAnimationFrame(notify);
    });
  } else {
    notify();
  }
}

/**
 * Keep the page centered horizontally — only for open / fit / zoom / explicit reset.
 * Bare calls (sidebar / layout / resize) are no-ops so user pan is preserved.
 * @param {import("./host.js").ViewerHost} host
 * @param {{ reason?: string, force?: boolean }} [opts]
 */
export function centerViewerHorizontally(host, opts = {}) {
  const viewer = host?.viewerEl;
  if (!viewer) return;
  const reason = opts.reason || "layout";
  if (!opts.force && !shouldCenterHorizontally(reason)) return;

  const apply = () => {
    if (!host?.viewerEl) return;
    host.viewerEl.scrollLeft = computeCenteredScrollLeft(
      host.viewerEl.scrollWidth,
      host.viewerEl.clientWidth
    );
  };
  apply();
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
}

/** Reset vertical scroll and center the page(s) horizontally (open policy). */
export function centerViewerOnOpen(host) {
  const viewer = host?.viewerEl;
  if (!viewer) return;
  viewer.scrollTop = 0;
  const applyOpen = () => {
    if (!host?.viewerEl) return;
    host.viewerEl.scrollLeft = computeCenteredScrollLeft(
      host.viewerEl.scrollWidth,
      host.viewerEl.clientWidth
    );
  };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(applyOpen);
  else applyOpen();
}

/** Most-visible page from mounted shells vs the viewer viewport. */
export function getVisiblePage(host) {
  const pagesEl = host?.pagesEl;
  const viewer = host?.viewerEl;
  const shells = [...(pagesEl?.querySelectorAll(".pageShell") || [])];
  if (!shells.length || !viewer) return 1;
  const vRect = viewer.getBoundingClientRect();
  const entries = shells.map((shell) => {
    const r = shell.getBoundingClientRect();
    return { page: Number(shell.dataset.page), top: r.top, bottom: r.bottom };
  });
  return resolveMostVisiblePage(entries, vRect.top, vRect.bottom);
}
