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
import { agentLog, measureViewerCenter } from "../debugSessionLog.js";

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
    // #region agent log
    try {
      fetch("http://127.0.0.1:7255/ingest/cb5df9dc-520d-49d3-b4b2-7cea485e1a40", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "595858" },
        body: JSON.stringify({
          sessionId: "595858",
          runId: "thumb-nav",
          hypothesisId: "T2",
          location: "navigation.js:scrollToPage",
          message: "no shell or viewer",
          data: { pageNum, hasShell: Boolean(shell), hasViewer: Boolean(viewer) },
          timestamp: Date.now(),
        }),
      }).catch(() => {});
    } catch {
      /* ignore */
    }
    // #endregion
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

  // #region agent log
  try {
    fetch("http://127.0.0.1:7255/ingest/cb5df9dc-520d-49d3-b4b2-7cea485e1a40", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "595858" },
      body: JSON.stringify({
        sessionId: "595858",
        runId: "thumb-nav",
        hypothesisId: "T2",
        location: "navigation.js:scrollToPage",
        message: "scrolling to page",
        data: {
          pageNum,
          targetTop,
          scrollTopBefore: viewer.scrollTop,
          scrollHeight: viewer.scrollHeight,
          clientHeight: viewer.clientHeight,
        },
        timestamp: Date.now(),
      }),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
  // #endregion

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

  // #region agent log
  try {
    const after = () => {
      fetch("http://127.0.0.1:7255/ingest/cb5df9dc-520d-49d3-b4b2-7cea485e1a40", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "595858" },
        body: JSON.stringify({
          sessionId: "595858",
          runId: "thumb-nav",
          hypothesisId: "T2",
          location: "navigation.js:scrollToPage:after",
          message: "scrollTop after jump",
          data: {
            pageNum,
            targetTop,
            scrollTopAfter: viewer.scrollTop,
            stuckNearTarget: Math.abs((viewer.scrollTop || 0) - targetTop) < 40,
          },
          timestamp: Date.now(),
        }),
      }).catch(() => {});
    };
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(after));
    } else {
      after();
    }
  } catch {
    /* ignore */
  }
  // #endregion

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
  if (!viewer) {
    // #region agent log
    agentLog({
      hypothesisId: "D",
      location: "navigation.js:centerViewerHorizontally",
      message: "center skipped — no viewerEl",
      data: { reason: opts.reason || "layout", force: Boolean(opts.force), hasHost: Boolean(host) },
    });
    // #endregion
    return;
  }
  const reason = opts.reason || "layout";
  const allowed = Boolean(opts.force) || shouldCenterHorizontally(reason);
  if (!allowed) {
    // #region agent log
    agentLog({
      hypothesisId: "C",
      location: "navigation.js:centerViewerHorizontally",
      message: "center skipped — reason blocked",
      data: {
        reason,
        force: Boolean(opts.force),
        ...measureViewerCenter(viewer, host.pagesEl),
      },
    });
    // #endregion
    return;
  }

  const apply = () => {
    if (!host?.viewerEl) return;
    const before = measureViewerCenter(host.viewerEl, host.pagesEl);
    applyHorizontalCenter(host);
    // #region agent log
    agentLog({
      hypothesisId: "A",
      location: "navigation.js:centerViewerHorizontally:apply",
      message: "horizontal center applied",
      runId: "post-fix",
      data: {
        reason,
        force: Boolean(opts.force),
        before,
        after: measureViewerCenter(host.viewerEl, host.pagesEl),
      },
    });
    // #endregion
  };
  apply();
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(apply);
}

/** Reset vertical scroll and center the page(s) horizontally (open policy). */
export function centerViewerOnOpen(host) {
  const viewer = host?.viewerEl;
  if (!viewer) {
    // #region agent log
    agentLog({
      hypothesisId: "D",
      location: "navigation.js:centerViewerOnOpen",
      message: "open center skipped — no viewerEl",
      data: { hasHost: Boolean(host) },
    });
    // #endregion
    return;
  }
  // Defer top reset into applyOpen so a mid-open thumb jump is not wiped.
  const applyOpen = () => {
    if (!host?.viewerEl) return;
    // Don't clobber a thumb-jump that landed during async thumbnail build.
    if ((Number(host.viewerEl.scrollTop) || 0) > 24) {
      // #region agent log
      agentLog({
        hypothesisId: "T2",
        location: "navigation.js:centerViewerOnOpen:skipTop",
        message: "skip scrollTop=0 — user already navigated",
        data: { scrollTop: host.viewerEl.scrollTop },
      });
      // #endregion
      applyHorizontalCenter(host);
      return;
    }
    host.viewerEl.scrollTop = 0;
    const before = measureViewerCenter(host.viewerEl, host.pagesEl);
    applyHorizontalCenter(host);
    // #region agent log
    agentLog({
      hypothesisId: "A",
      location: "navigation.js:centerViewerOnOpen:apply",
      message: "open center applied",
      runId: "post-fix",
      data: {
        before,
        after: measureViewerCenter(host.viewerEl, host.pagesEl),
      },
    });
    // #endregion
  };
  // Double-rAF: placeholders often finish sizing one frame after open.
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(applyOpen));
  } else {
    applyOpen();
  }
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
