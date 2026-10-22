/**
 * Pure viewer UX helpers — unit-tested without DOM/pdf.js.
 */

/**
 * Reorder 0-based page indices: move fromPage (1-based) to toPage slot (1-based).
 * @returns {number[]|null} new order or null if no-op/invalid
 */
export function movePageInOrder(numPages, fromPage, toPage) {
  const n = Number(numPages) || 0;
  const from = Number(fromPage);
  const to = Number(toPage);
  if (n < 1 || !Number.isFinite(from) || !Number.isFinite(to)) return null;
  if (from < 1 || from > n || to < 1 || to > n || from === to) return null;
  const order = [...Array(n).keys()];
  const [moved] = order.splice(from - 1, 1);
  order.splice(to - 1, 0, moved);
  return order;
}

/**
 * Zoom so one or two page columns fit the viewer width.
 * `viewerWidth` should be the content box width (clientWidth minus horizontal padding).
 * `padding` is extra safety inset; `gap` is the column gap used in two-page mode.
 */
export function computeFitWidthZoom(viewerWidth, pageWidthAtScale1, { twoPage = false, padding = 0, gap = 0 } = {}) {
  const vw = Math.max(1, Number(viewerWidth) || 1);
  const pw = Math.max(1, Number(pageWidthAtScale1) || 1);
  const pad = Number.isFinite(padding) ? Math.max(0, padding) : 0;
  const g = Number.isFinite(gap) ? Math.max(0, gap) : 0;
  const cols = twoPage ? 2 : 1;
  const gutters = twoPage ? g * (cols - 1) : 0;
  const usable = Math.max(40, vw - pad - gutters);
  const zoom = usable / (pw * cols);
  return Math.max(0.25, Math.min(3, zoom));
}

/**
 * Most-visible page from shell rects vs a vertical viewer band (viewport coords).
 * @param {{ page: number, top: number, bottom: number }[]} shells
 * @param {number} viewerTop
 * @param {number} viewerBottom
 */
export function resolveMostVisiblePage(shells, viewerTop, viewerBottom) {
  const list = Array.isArray(shells) ? shells : [];
  if (!list.length) return 1;
  const top = Number(viewerTop);
  const bottom = Number(viewerBottom);
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) {
    return Math.max(1, Number(list[0]?.page) || 1);
  }
  let best = { page: Math.max(1, Number(list[0].page) || 1), score: -1 };
  for (const shell of list) {
    const sTop = Number(shell.top);
    const sBottom = Number(shell.bottom);
    if (!Number.isFinite(sTop) || !Number.isFinite(sBottom)) continue;
    const overlap = Math.max(0, Math.min(bottom, sBottom) - Math.max(top, sTop));
    const page = Math.max(1, Number(shell.page) || 1);
    if (overlap > best.score) best = { page, score: overlap };
  }
  return best.page;
}

/**
 * Horizontal scroll offset that centers overflow content in the viewer.
 * Pair with #pages { width:max-content; min-width:100% } and .pageShell
 * { margin-inline:auto } so fit-case centering is CSS, overflow uses scroll.
 */
export function computeCenteredScrollLeft(scrollWidth, clientWidth) {
  const sw = Number(scrollWidth);
  const cw = Number(clientWidth);
  if (!Number.isFinite(sw) || !Number.isFinite(cw) || sw <= cw) return 0;
  return (sw - cw) / 2;
}

/**
 * Absolute scrollLeft that centers `shell` in the viewer's content box (padding
 * excluded). When content fits (max scroll 0), returns 0 — fit-case centering
 * must come from CSS (margin-inline:auto on .pageShell), not scroll.
 * @param {Pick<HTMLElement, "scrollLeft"|"scrollWidth"|"clientWidth"|"getBoundingClientRect">} viewerEl
 * @param {Pick<HTMLElement, "getBoundingClientRect">} shell
 */
export function computeShellCenterScrollLeft(viewerEl, shell) {
  if (!viewerEl || !shell) return 0;
  const max = Math.max(0, (Number(viewerEl.scrollWidth) || 0) - (Number(viewerEl.clientWidth) || 0));
  if (max <= 0) return 0;

  const vRect = viewerEl.getBoundingClientRect?.();
  const sRect = shell.getBoundingClientRect?.();
  if (!vRect || !sRect) {
    return computeCenteredScrollLeft(viewerEl.scrollWidth, viewerEl.clientWidth);
  }

  let padL = 0;
  let padR = 0;
  try {
    const cs = typeof getComputedStyle === "function" ? getComputedStyle(viewerEl) : null;
    padL = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
    padR = cs ? parseFloat(cs.paddingRight) || 0 : 0;
  } catch {
    padL = 0;
    padR = 0;
  }

  const contentWidth = Math.max(0, (Number(viewerEl.clientWidth) || 0) - padL - padR);
  const contentLeft = vRect.left + padL;
  const shellOffsetInContent = sRect.left - contentLeft;
  const desiredOffset = (contentWidth - sRect.width) / 2;
  const next = (Number(viewerEl.scrollLeft) || 0) + (shellOffsetInContent - desiredOffset);
  return Math.max(0, Math.min(max, next));
}

/**
 * When horizontal recenter is allowed. Open / fit / zoom / explicit reset only —
 * never sidebar animation, generic layout sync, or resize (preserves user pan).
 * @param {string|null|undefined} reason
 */
export function shouldCenterHorizontally(reason) {
  const r = String(reason || "").toLowerCase();
  return r === "open" || r === "fit" || r === "zoom" || r === "reset";
}

/**
 * Viewer scrollTop that aligns a page shell to the top of the visible content area.
 * Prefer this over scrollIntoView (which fights nested scrollers + immediate recenter).
 * @param {Pick<HTMLElement, "scrollTop"|"getBoundingClientRect"> & { clientTop?: number }} viewerEl
 * @param {Pick<HTMLElement, "getBoundingClientRect">} shell
 * @param {{ paddingTop?: number }} [opts]
 */
export function computeShellScrollTop(viewerEl, shell, opts = {}) {
  if (!viewerEl || !shell) return 0;
  const vRect = viewerEl.getBoundingClientRect?.();
  const sRect = shell.getBoundingClientRect?.();
  if (!vRect || !sRect) return Math.max(0, Number(viewerEl.scrollTop) || 0);

  let padTop = Number(opts.paddingTop);
  if (!Number.isFinite(padTop)) {
    try {
      const cs = typeof getComputedStyle === "function" ? getComputedStyle(viewerEl) : null;
      padTop = cs ? parseFloat(cs.paddingTop) || 0 : 0;
    } catch {
      padTop = 0;
    }
  }
  const next = (Number(viewerEl.scrollTop) || 0) + (sRect.top - vRect.top) - padTop;
  return Math.max(0, next);
}

/**
 * Keep the same relative vertical position after the viewer or page size changes.
 */
export function computePreservedScrollTop(scrollTop, oldScrollHeight, oldClientHeight, newScrollHeight, newClientHeight) {
  const oldMax = Math.max(0, (Number(oldScrollHeight) || 0) - (Number(oldClientHeight) || 0));
  const ratio = oldMax > 0 ? Math.max(0, Math.min(1, (Number(scrollTop) || 0) / oldMax)) : 0;
  const newMax = Math.max(0, (Number(newScrollHeight) || 0) - (Number(newClientHeight) || 0));
  return ratio * newMax;
}

/**
 * Zoom so a page (or two-page spread) fits entirely in the viewer.
 * `viewerWidth`/`viewerHeight` should be content-box sizes (padding already removed).
 */
export function computeFitPageZoom(
  viewerWidth,
  viewerHeight,
  pageWidthAtScale1,
  pageHeightAtScale1,
  { padding = 0, twoPage = false, gap = 0 } = {}
) {
  const pad = Number.isFinite(padding) ? Math.max(0, padding) : 0;
  const g = Number.isFinite(gap) ? Math.max(0, gap) : 0;
  const vw = Math.max(1, Number(viewerWidth) || 1);
  const vh = Math.max(1, Number(viewerHeight) || 1);
  const pw = Math.max(1, Number(pageWidthAtScale1) || 1);
  const ph = Math.max(1, Number(pageHeightAtScale1) || 1);
  const cols = twoPage ? 2 : 1;
  const gutters = twoPage ? g * (cols - 1) : 0;
  const usableW = Math.max(40, vw - pad - gutters);
  const usableH = Math.max(40, vh - pad);
  const zoom = Math.min(usableW / (pw * cols), usableH / ph);
  return Math.max(0.25, Math.min(3, zoom));
}

/** Sidebar thumb label: display position (1-based). */
export function thumbDisplayLabel(displayIndex) {
  const i = Math.max(1, Number(displayIndex) || 1);
  return `Page ${i}`;
}

/**
 * Cancelable render generation gate.
 * bump() starts a new generation; isCurrent(g) checks a captured token.
 */
export function createRenderGate() {
  let generation = 0;
  return {
    bump() {
      generation += 1;
      return generation;
    },
    current() {
      return generation;
    },
    isCurrent(token) {
      return token === generation;
    },
  };
}

/**
 * Append a node only if this render token is still current.
 * Returns false if stale (and removes the node if it was already attached).
 */
export function appendIfCurrent(gate, token, parent, child) {
  if (!gate?.isCurrent(token)) {
    child?.remove?.();
    return false;
  }
  parent.append(child);
  if (!gate.isCurrent(token)) {
    child.remove();
    return false;
  }
  return true;
}

/**
 * Coalesce overlapping async jobs onto a serial chain.
 * Newer scheduled runs invalidate older ones via isLatest(id).
 */
export function createLatestOnlyRunner() {
  let chain = Promise.resolve();
  let latestId = 0;
  return function runLatest(work) {
    const id = ++latestId;
    const job = async () => {
      if (id !== latestId) return { ran: false, id };
      const result = await work(id, () => id === latestId);
      return { ran: id === latestId, id, result };
    };
    chain = chain.then(job, job);
    return chain;
  };
}

/**
 * Library navigation: never block with confirm; keep session.
 * @returns {{ confirm: false, leaveBoard: boolean, canContinue: boolean, message: string }}
 */
export function planOpenLibrary({ isBoardMode = false, hasOpenPdf = false } = {}) {
  const canContinue = Boolean(hasOpenPdf || isBoardMode);
  return {
    confirm: false,
    leaveBoard: Boolean(isBoardMode),
    canContinue,
    message: canContinue
      ? "Workspace — document kept in session. Use Continue editing to resume."
      : "Workspace — choose a document to continue.",
  };
}

/**
 * Pick local vs Drive project sidecar by savedAt; empty Drive anns don't wipe newer/nonempty local.
 * @param {object|null} localProject
 * @param {object|null} driveProject
 */
export function resolveProjectMerge(localProject, driveProject) {
  const localAnns = Array.isArray(localProject?.annotations) ? localProject.annotations : null;
  const driveAnns = Array.isArray(driveProject?.annotations) ? driveProject.annotations : null;
  const localAt =
    Date.parse(localProject?.savedAt || "") ||
    Date.parse(localProject?.drive?.savedAt || "") ||
    0;
  const driveAt =
    Date.parse(driveProject?.savedAt || "") ||
    Date.parse(driveProject?.drive?.savedAt || "") ||
    0;

  if (localProject && driveProject && localAt && driveAt) {
    return localAt >= driveAt ? localProject : driveProject;
  }
  if (driveAnns && driveAnns.length === 0 && localAnns && localAnns.length > 0) {
    return localProject;
  }
  if (driveProject && driveAnns) return driveProject;
  if (localProject && localAnns) return localProject;
  return driveProject || localProject || null;
}

/**
 * Touch action for page overlays so select-mode pans smoothly.
 */
export function overlayTouchActionForTool(tool) {
  const t = String(tool || "select");
  if (t === "draw" || t === "shape" || t === "arrow" || t === "ellipse" || t === "erase") return "none";
  if (t === "redact" || t === "sticker" || t === "formtext" || t === "formcheck" || t === "sigfield" || t === "snip") {
    return "none";
  }
  // Highlight draws freeform strokes with pen/touch, so it can't hand drags to panning.
  if (t === "highlight") return "none";
  if (t === "changetext") return "pan-x pan-y";
  // select, text, note, image, signature — allow native pan/scroll
  return "pan-x pan-y";
}

export function shouldHideSidebarForLibraryHome({ libraryVisible = false, hasPdfDoc = false, isBoardMode = false } = {}) {
  // While library is the main view, hide the pages sidebar (doc may still be in memory).
  if (isBoardMode) return false;
  return Boolean(libraryVisible);
}

/**
 * Classify device cost for canvas/PDF work.
 * @returns {"low"|"medium"|"high"}
 */
export function resolvePerfTier({
  hardwareConcurrency = 8,
  deviceMemory = 8,
  isTabletLike = false,
  isPhoneLike = false,
  isNarrow = false,
  prefersReducedMotion = false,
  hasTouch = false,
  isCoarsePointer = false,
} = {}) {
  const cores = Number(hardwareConcurrency) || 4;
  const mem = Number.isFinite(Number(deviceMemory)) ? Number(deviceMemory) : 8;
  const constrainedHw = cores <= 4 || mem <= 4;
  const touchSurface = Boolean(hasTouch || isCoarsePointer);
  const mobileSurface = Boolean(isTabletLike || isPhoneLike || (touchSurface && isNarrow));

  if (isPhoneLike || (mobileSurface && constrainedHw) || (prefersReducedMotion && mobileSurface)) {
    return "low";
  }
  if (mobileSurface || constrainedHw) return "medium";
  return "high";
}

/** Cap for PDF.js canvas device-pixel ratio. */
export function resolveRenderDprCap({ perfTier = "high", isTabletLike = false, isPhoneLike = false } = {}) {
  if (perfTier === "low" || isPhoneLike) return 1.25;
  if (perfTier === "medium" || isTabletLike) return 1.5;
  return 2.5;
}

export function resolveRenderDpr(devicePixelRatio, profile = {}) {
  const cap = resolveRenderDprCap(profile);
  const dpr = Number(devicePixelRatio);
  return Math.max(1, Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, cap));
}

/** Smooth scroll fights large page canvases on tablets — prefer instant. */
export function shouldUseSmoothScroll(profile = {}) {
  if (profile.prefersReducedMotion || profile.perfTier === "low" || profile.perfTier === "medium") {
    return false;
  }
  if (profile.isTabletLike || profile.isPhoneLike || profile.isNarrow) return false;
  return true;
}

/** Prefer painting the visible page first, then neighbors, then the rest. */
export function pagePaintOrder(numPages, preferPage) {
  const n = Math.max(0, Number(numPages) || 0);
  if (n <= 0) return [];
  const focus = Math.max(1, Math.min(n, Number(preferPage) || 1));
  const ordered = [focus];
  for (let d = 1; ordered.length < n; d += 1) {
    if (focus - d >= 1) ordered.push(focus - d);
    if (focus + d <= n) ordered.push(focus + d);
  }
  return ordered;
}

/** Longer debounce = fewer full re-renders after pinch/wheel on slow devices. */
export function resolveZoomCommitDelayMs(profile = {}) {
  if (profile.perfTier === "low" || profile.isPhoneLike) return 220;
  if (profile.perfTier === "medium" || profile.isTabletLike) return 180;
  return 140;
}

export function resolveBoardMaxConcurrent(profile = {}) {
  if (profile.perfTier === "low" || profile.isPhoneLike) return 1;
  return 2;
}

/** Main viewer page raster concurrency (virtualized). Cap 2–3. */
export function resolveViewerMaxConcurrent(profile = {}) {
  if (profile.perfTier === "low" || profile.isPhoneLike) return 2;
  return 3;
}

/** Debounce before full-resolution upgrade after scroll settles (~110ms on desktop). */
export function resolveViewerFullSettleMs(profile = {}) {
  if (profile.perfTier === "low" || profile.isPhoneLike) return 170;
  if (profile.perfTier === "medium" || profile.isTabletLike) return 140;
  return 110;
}

/** @deprecated use resolveViewerFullSettleMs — kept for older call sites */
export function resolveViewerSettleMs(profile = {}) {
  return resolveViewerFullSettleMs(profile);
}

let yieldChannel = null;
const yieldWaiters = [];

/**
 * Yield so toolbar/scroll stay responsive during multi-page renders. A MessageChannel task
 * (not requestAnimationFrame) so background work keeps going while the window is hidden.
 */
export function yieldToMain(schedule = null) {
  return new Promise((resolve) => {
    if (typeof schedule === "function") {
      schedule(() => resolve());
      return;
    }
    if (typeof MessageChannel === "function") {
      if (!yieldChannel) {
        yieldChannel = new MessageChannel();
        yieldChannel.port1.onmessage = () => yieldWaiters.shift()?.();
        // Node: an open port would keep the process alive.
        yieldChannel.port1.unref?.();
        yieldChannel.port2.unref?.();
      }
      yieldWaiters.push(resolve);
      yieldChannel.port2.postMessage(0);
      return;
    }
    setTimeout(resolve, 0);
  });
}
