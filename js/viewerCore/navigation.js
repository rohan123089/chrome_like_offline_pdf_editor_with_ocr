/**
 * Page scroll / horizontal recenter helpers (viewerCore).
 * Editor chrome (sidebar close, thumb sync) stays in the host via onPageChange.
 */

import {
  computeCenteredScrollLeft,
  computeShellCenterScrollLeft,
  computeShellScrollTop,
  resolveMostVisiblePage,
  shouldCenterHorizontally,
  shouldUseSmoothScroll,
} from "../core/viewerUx.js";

/** Prefer shell-geometry scroll; fall back to scrollWidth mid when no shell yet. */
function applyHorizontalCenter(host) {
  const viewer = host?.viewerEl;
  if (!viewer) return;
  const shell =
    (typeof host.getShell === "function" ? host.getShell(1) : null) ||
    host.pagesEl?.querySelector?.(".pageShell") ||
    null;
  if (shell) {
    viewer.scrollLeft = computeShellCenterScrollLeft(viewer, shell);
  } else {
    viewer.scrollLeft = computeCenteredScrollLeft(viewer.scrollWidth, viewer.clientWidth);
  }
}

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
    if (host?.viewerEl) applyHorizontalCenter(host);
  };
  apply();
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
}

/** Reset vertical scroll and center the page(s) horizontally (open policy). */
export function centerViewerOnOpen(host) {
  const viewer = host?.viewerEl;
  if (!viewer) return;
  // Defer top reset into applyOpen so a mid-open thumb jump is not wiped.
  const applyOpen = () => {
    if (!host?.viewerEl) return;
    // Don't clobber a thumb-jump that landed during async thumbnail build.
    if ((Number(host.viewerEl.scrollTop) || 0) > 24) {
      applyHorizontalCenter(host);
      return;
    }
    host.viewerEl.scrollTop = 0;
    applyHorizontalCenter(host);
  };
  // Double-rAF: placeholders often finish sizing one frame after open.
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(applyOpen));
  } else {
    applyOpen();
  }
}

/**
 * The page shells overlapping the viewer, with their rects. Shells run down the page in order, so
 * the first one in view is found by bisection: a 300-page document measures ~10 shells, not 300.
 * @returns {{ viewRect: DOMRect | null, list: { shell: HTMLElement, rect: DOMRect }[] }}
 */
export function shellsInView(host) {
  const pagesEl = host?.pagesEl;
  const viewer = host?.viewerEl;
  if (!pagesEl || !viewer) return { viewRect: null, list: [] };
  // Mid-swap the old document's (stale) shells are what's on screen until the new ones exist.
  let shells = pagesEl.querySelectorAll(".pageShell:not([data-stale])");
  if (!shells.length) shells = pagesEl.querySelectorAll(".pageShell");
  const viewRect = viewer.getBoundingClientRect();
  let lo = 0;
  let hi = shells.length - 1;
  let first = shells.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (shells[mid].getBoundingClientRect().bottom > viewRect.top) {
      first = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  const list = [];
  // One back: in two-page rows a shorter left page can end above its taller neighbour.
  for (let i = Math.max(0, first - 1); i < shells.length; i += 1) {
    const rect = shells[i].getBoundingClientRect();
    if (rect.top >= viewRect.bottom) break;
    if (rect.bottom > viewRect.top) list.push({ shell: shells[i], rect });
  }
  return { viewRect, list };
}

/** Most-visible page from mounted shells vs the viewer viewport. */
export function getVisiblePage(host) {
  const first = host?.pagesEl?.querySelector(".pageShell");
  if (!first || !host?.viewerEl) return 1;
  const { viewRect, list } = shellsInView(host);
  if (!list.length) return Math.max(1, Number(first.dataset.page) || 1);
  const entries = list.map(({ shell, rect }) => ({ page: Number(shell.dataset.page), top: rect.top, bottom: rect.bottom }));
  return resolveMostVisiblePage(entries, viewRect.top, viewRect.bottom);
}
