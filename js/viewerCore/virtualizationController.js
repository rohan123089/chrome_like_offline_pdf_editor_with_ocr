/**
 * Virtualization controller — Phase 4 polish:
 * (1) Cancel in-flight work when a page leaves the viewport/buffer
 * (2) Skip full-res while fast-scrolling; full only after settle
 * (3) Prerender ±1 outside the viewport (bufferPages)
 * (4) Center-most page paints first
 * (5) Scroll handling runs at most once per frame, measures only the pages it is about to
 *     order, and keeps `aheadPages` extra pages ready in the direction of travel
 */

import {
  expandPageBuffer,
  orderPagesByCenterPriority,
  isFastScrollVelocity,
} from "./pageLayout.js";

// A whole page renders in one cheap step, so moderate scrolling (≈30px/frame) still gets sharp
// pages; only real flings switch to stand-ins.
const FAST_SCROLL_PX_PER_MS = 1.8;

/**
 * @param {{
 *   viewer: HTMLElement,
 *   pagesEl: HTMLElement,
 *   bufferPages?: number,
 *   aheadPages?: number,
 *   maxConcurrent?: number,
 *   fullSettleMs?: number,
 *   fastScrollPxPerMs?: number,
 *   getNumPages: () => number,
 *   mountPreview: (pageNumber: number, ctx: { isCurrent: () => boolean, setTask: (task: { cancel?: () => void } | null) => void }) => Promise<void>,
 *   mountFull: (pageNumber: number, ctx: { isCurrent: () => boolean, setTask: (task: { cancel?: () => void } | null) => void }) => Promise<void>,
 *   unmountPage: (pageNumber: number) => void,
 *   onAfterSync?: (desired: Set<number>, meta?: { intersecting: Set<number>, scrollingFast: boolean, phase: "preview"|"full" }) => void,
 *   mountPage?: (pageNumber: number, ctx: any) => Promise<void>,
 * }} opts
 */
export function createVirtualizationController(opts) {
  const {
    viewer,
    pagesEl,
    bufferPages = 1,
    aheadPages = 0,
    maxConcurrent = 3,
    fullSettleMs = 150,
    fastScrollPxPerMs = FAST_SCROLL_PX_PER_MS,
    getNumPages,
    mountPreview,
    mountFull,
    unmountPage,
    onAfterSync = null,
    mountPage = null,
  } = opts;

  const mountPreviewFn = typeof mountPreview === "function" ? mountPreview : mountPage;
  const mountFullFn = typeof mountFull === "function" ? mountFull : mountPage;
  if (typeof mountPreviewFn !== "function" || typeof mountFullFn !== "function") {
    throw new Error("createVirtualizationController requires mountPreview/mountFull (or mountPage)");
  }

  /** @type {Set<number>} */
  const intersecting = new Set();
  /** @type {Map<number, { generation: number, task: { cancel?: () => void } | null, quality: "none"|"preview"|"full", pendingKind: null|"preview"|"full" }>} */
  const entries = new Map();
  /** @type {{ page: number, generation: number, kind: "preview"|"full", run: () => Promise<void> }[]} */
  const queue = [];
  let active = 0;
  let fullTimer = 0;
  let destroyed = false;
  let observer = null;
  /** @type {Set<number>} */
  let latestDesired = new Set();
  let lastScrollTop = viewer?.scrollTop || 0;
  let lastScrollTs = typeof performance !== "undefined" ? performance.now() : Date.now();
  let scrollVelocity = 0;
  let scrollingFast = false;
  /** Last direction of travel: 1 down, -1 up, 0 not scrolled yet. */
  let scrollDir = 0;
  let scrollFrame = 0;

  function maxJobs() {
    return Math.max(1, Math.min(4, Number(maxConcurrent) || 3));
  }

  function ensureEntry(pageNumber) {
    let entry = entries.get(pageNumber);
    if (!entry) {
      entry = { generation: 0, task: null, quality: "none", pendingKind: null };
      entries.set(pageNumber, entry);
    }
    return entry;
  }

  function cancelTask(entry) {
    if (!entry?.task) return;
    try {
      entry.task.cancel?.();
    } catch {
      /* ignore */
    }
    entry.task = null;
  }

  function dropQueued(pageNumber, kind = null) {
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      if (queue[i].page !== pageNumber) continue;
      if (kind && queue[i].kind !== kind) continue;
      queue.splice(i, 1);
    }
  }

  function dropAllQueued(kind) {
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      if (queue[i].kind === kind) queue.splice(i, 1);
    }
  }

  /** Cancel queued + in-flight full-res jobs (keep previews). */
  function cancelFullJobs() {
    dropAllQueued("full");
    for (const entry of entries.values()) {
      if (entry.pendingKind === "full") {
        entry.generation += 1;
        cancelTask(entry);
        entry.pendingKind = null;
      }
    }
  }

  function pumpQueue() {
    while (!destroyed && active < maxJobs() && queue.length) {
      // Preview first, then full — both already center-priority sorted within kind.
      let idx = queue.findIndex((j) => j.kind === "preview");
      if (idx < 0) {
        if (scrollingFast) return; // never start full-res mid-fling
        idx = 0;
      }
      const [job] = queue.splice(idx, 1);
      if (job.kind === "full" && scrollingFast) continue;
      active += 1;
      job
        .run()
        .catch(() => {})
        .finally(() => {
          active -= 1;
          pumpQueue();
        });
    }
  }

  function requestUnmount(pageNumber) {
    dropQueued(pageNumber);
    const entry = entries.get(pageNumber);
    if (entry) {
      entry.generation += 1;
      entry.pendingKind = null;
      entry.quality = "none";
      cancelTask(entry);
    }
    unmountPage(pageNumber);
  }

  /** Cancel in-flight work for a page that left the viewport (may still be in ±1 buffer). */
  function cancelInFlightIfLeftViewport(pageNumber) {
    if (intersecting.has(pageNumber)) return;
    const entry = entries.get(pageNumber);
    if (!entry) return;
    // Always cancel full-res when leaving the viewport.
    if (entry.pendingKind === "full") {
      dropQueued(pageNumber, "full");
      entry.generation += 1;
      cancelTask(entry);
      entry.pendingKind = null;
    }
    // If also outside the buffer, full unmount.
    if (!latestDesired.has(pageNumber)) {
      requestUnmount(pageNumber);
    }
  }

  /** Rects of just these pages (a long document has hundreds of shells; measuring all is slow). */
  function collectShellMetrics(pages) {
    /** @type {Map<number, { top: number, bottom: number }>} */
    const metrics = new Map();
    if (!pagesEl) return metrics;
    for (const page of pages) {
      const shell =
        pagesEl.querySelector(`.pageShell[data-page="${page}"]:not([data-stale])`) ||
        pagesEl.querySelector(`.pageShell[data-page="${page}"]`);
      if (!shell) continue;
      const r = shell.getBoundingClientRect();
      metrics.set(page, { top: r.top, bottom: r.bottom });
    }
    return metrics;
  }

  function viewerCenterY() {
    if (!viewer) return 0;
    const r = viewer.getBoundingClientRect();
    return (r.top + r.bottom) / 2;
  }

  function orderedDesired(desired) {
    const pages = [...desired];
    return orderPagesByCenterPriority(pages, collectShellMetrics(pages), viewerCenterY());
  }

  function enqueue(kind, pageNumber) {
    if (destroyed) return;
    if (kind === "full" && scrollingFast) return;
    const entry = ensureEntry(pageNumber);
    if (kind === "preview") {
      if (entry.quality === "preview" || entry.quality === "full") return;
      if (entry.pendingKind === "preview" || entry.pendingKind === "full") return;
    } else {
      if (entry.quality === "full") return;
      if (entry.pendingKind === "full") return;
      if (entry.pendingKind === "preview") {
        dropQueued(pageNumber, "preview");
        entry.generation += 1;
        cancelTask(entry);
        entry.pendingKind = null;
      }
    }

    const myGen = ++entry.generation;
    entry.pendingKind = kind;
    dropQueued(pageNumber, kind);
    queue.push({
      page: pageNumber,
      generation: myGen,
      kind,
      run: async () => {
        if (destroyed) {
          if (entry.generation === myGen) entry.pendingKind = null;
          return;
        }
        if (kind === "full" && scrollingFast) {
          if (entry.generation === myGen) entry.pendingKind = null;
          return;
        }
        const still = entries.get(pageNumber);
        if (!still || still.generation !== myGen || !latestDesired.has(pageNumber)) {
          if (still && still.generation === myGen) still.pendingKind = null;
          return;
        }
        // Full-res only for pages that are still relevant; abort if left viewport mid-flight
        // when scrolling fast (isCurrent also checks generation).
        const isCurrent = () => {
          if (destroyed || still.generation !== myGen || !latestDesired.has(pageNumber)) return false;
          if (kind === "full" && scrollingFast) return false;
          return true;
        };
        const mount = kind === "preview" ? mountPreviewFn : mountFullFn;
        try {
          await mount(pageNumber, {
            isCurrent,
            setTask: (task) => {
              if (still.generation === myGen) still.task = task;
            },
          });
        } finally {
          if (still.generation === myGen) {
            still.pendingKind = null;
            still.task = null;
          }
        }
        if (!isCurrent()) {
          if (!latestDesired.has(pageNumber)) {
            unmountPage(pageNumber);
            if (still.generation === myGen) still.quality = "none";
          }
          return;
        }
        if (kind === "full") still.quality = "full";
        else if (still.quality !== "full") still.quality = "preview";
      },
    });
    pumpQueue();
  }

  function computeDesired() {
    const numPages = getNumPages() || 0;
    let desired = expandPageBuffer(intersecting, numPages, bufferPages);
    if (desired.size === 0 && numPages > 0) {
      desired = expandPageBuffer([1], numPages, bufferPages);
    }
    const ahead = Math.max(0, Number(aheadPages) || 0);
    if (ahead && scrollDir && intersecting.size) {
      const edge = scrollDir > 0 ? Math.max(...intersecting) : Math.min(...intersecting);
      for (let i = 1; i <= bufferPages + ahead; i += 1) {
        const page = edge + scrollDir * i;
        if (page >= 1 && page <= numPages) desired.add(page);
      }
    }
    return desired;
  }

  function syncPreviews() {
    if (destroyed) return;
    latestDesired = computeDesired();

    // (1) Cancel / unmount pages that left the buffer; cancel full if left viewport.
    for (const pageNumber of [...entries.keys()]) {
      if (!latestDesired.has(pageNumber)) {
        requestUnmount(pageNumber);
      } else if (!intersecting.has(pageNumber)) {
        cancelInFlightIfLeftViewport(pageNumber);
      }
    }

    for (const pageNumber of orderedDesired(latestDesired)) {
      enqueue("preview", pageNumber);
    }
    onAfterSync?.(latestDesired, {
      intersecting: new Set(intersecting),
      scrollingFast,
      phase: "preview",
    });
  }

  function syncFullUpgrades() {
    if (destroyed) return;
    if (scrollingFast) return;
    latestDesired = computeDesired();
    // Full-res: intersecting first (center-priority), then ±1 buffer prerender.
    const visibleFirst = orderedDesired([...intersecting].filter((p) => latestDesired.has(p)));
    const rest = orderedDesired([...latestDesired].filter((p) => !intersecting.has(p)));
    for (const pageNumber of [...visibleFirst, ...rest]) {
      enqueue("full", pageNumber);
    }
    onAfterSync?.(latestDesired, {
      intersecting: new Set(intersecting),
      scrollingFast,
      phase: "full",
    });
  }

  function scheduleFullUpgrade() {
    if (destroyed) return;
    if (fullTimer) clearTimeout(fullTimer);
    fullTimer = setTimeout(() => {
      fullTimer = 0;
      // Settle only if we're no longer flinging.
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (now - lastScrollTs < Math.min(80, Number(fullSettleMs) || 150) * 0.5) {
        scheduleFullUpgrade();
        return;
      }
      scrollingFast = false;
      scrollVelocity = 0;
      syncFullUpgrades();
    }, Math.max(0, Number(fullSettleMs) || 150));
  }

  function updateScrollVelocity() {
    if (!viewer) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const top = viewer.scrollTop;
    const dt = Math.max(1, now - lastScrollTs);
    if (top !== lastScrollTop) scrollDir = top > lastScrollTop ? 1 : -1;
    scrollVelocity = Math.abs(top - lastScrollTop) / dt;
    lastScrollTop = top;
    lastScrollTs = now;
    scrollingFast = isFastScrollVelocity(scrollVelocity, fastScrollPxPerMs);
  }

  function onVisibilityOrScroll({ fromScroll = false } = {}) {
    if (destroyed) return;
    if (fromScroll) updateScrollVelocity();
    syncPreviews();
    if (scrollingFast) {
      // (2) Skip / cancel full-res during fast scroll.
      cancelFullJobs();
    }
    scheduleFullUpgrade();
  }

  function seedIntersectingFromGeometry() {
    if (!viewer || !pagesEl) return;
    const vRect = viewer.getBoundingClientRect();
    pagesEl.querySelectorAll(".pageShell").forEach((shell) => {
      const page = Number(shell.dataset.page);
      if (!Number.isFinite(page)) return;
      const r = shell.getBoundingClientRect();
      const overlaps = r.bottom >= vRect.top && r.top <= vRect.bottom;
      if (overlaps) intersecting.add(page);
      else intersecting.delete(page);
    });
  }

  function readIntersectingFromObserver(entriesList) {
    for (const entry of entriesList) {
      const page = Number(entry.target?.dataset?.page);
      if (!Number.isFinite(page) || page < 1) continue;
      if (entry.isIntersecting) intersecting.add(page);
      else {
        intersecting.delete(page);
        // (1) Leaving viewport — cancel in-flight immediately.
        cancelInFlightIfLeftViewport(page);
      }
    }
  }

  function observeShells() {
    if (observer) observer.disconnect();
    if (!viewer || !pagesEl) return;
    observer = new IntersectionObserver(
      (entriesList) => {
        if (destroyed) return;
        readIntersectingFromObserver(entriesList);
        onVisibilityOrScroll({ fromScroll: false });
      },
      {
        root: viewer,
        // Small margin so ±1 neighbors enter "near" zone slightly early.
        rootMargin: "10% 0px 10% 0px",
        threshold: 0,
      }
    );
    pagesEl.querySelectorAll(".pageShell").forEach((shell) => observer.observe(shell));
  }

  const nextFrame =
    typeof requestAnimationFrame === "function" ? (fn) => requestAnimationFrame(fn) : (fn) => setTimeout(fn, 16);
  const cancelFrame =
    typeof cancelAnimationFrame === "function" ? (id) => cancelAnimationFrame(id) : (id) => clearTimeout(id);

  // Several scroll events can fire per frame; the work only needs doing once per frame.
  function onScroll() {
    if (scrollFrame) return;
    scrollFrame = nextFrame(() => {
      scrollFrame = 0;
      onVisibilityOrScroll({ fromScroll: true });
    });
  }

  if (viewer) {
    lastScrollTop = viewer.scrollTop;
    viewer.addEventListener("scroll", onScroll, { passive: true });
  }

  return {
    refresh({ immediate = false, preservePaint = false } = {}) {
      if (destroyed) return;
      intersecting.clear();
      queue.length = 0;
      scrollingFast = false;
      scrollVelocity = 0;
      scrollDir = 0;
      if (preservePaint) {
        for (const entry of entries.values()) {
          entry.generation += 1;
          entry.pendingKind = null;
          entry.quality = "none";
          cancelTask(entry);
        }
      } else {
        for (const pageNumber of [...entries.keys()]) {
          requestUnmount(pageNumber);
        }
        for (const entry of entries.values()) {
          entry.generation += 1;
          entry.pendingKind = null;
          entry.quality = "none";
          cancelTask(entry);
        }
      }
      observeShells();
      if (immediate) {
        if (fullTimer) {
          clearTimeout(fullTimer);
          fullTimer = 0;
        }
        seedIntersectingFromGeometry();
        syncPreviews();
        syncFullUpgrades();
      } else {
        onVisibilityOrScroll();
      }
    },

    invalidate() {
      onVisibilityOrScroll();
    },

    cancelAll() {
      queue.length = 0;
      for (const entry of entries.values()) {
        entry.generation += 1;
        entry.pendingKind = null;
        cancelTask(entry);
      }
    },

    getMountedPages() {
      const mounted = new Set();
      for (const [page, entry] of entries) {
        if (entry.quality === "preview" || entry.quality === "full") mounted.add(page);
      }
      return mounted;
    },

    getPageQuality(pageNumber) {
      return entries.get(pageNumber)?.quality || "none";
    },

    isScrollingFast() {
      return scrollingFast;
    },

    destroy() {
      destroyed = true;
      if (fullTimer) clearTimeout(fullTimer);
      fullTimer = 0;
      if (scrollFrame) cancelFrame(scrollFrame);
      scrollFrame = 0;
      if (viewer) viewer.removeEventListener("scroll", onScroll);
      if (observer) observer.disconnect();
      observer = null;
      queue.length = 0;
      for (const pageNumber of [...entries.keys()]) {
        const entry = entries.get(pageNumber);
        cancelTask(entry);
        unmountPage(pageNumber);
      }
      intersecting.clear();
      entries.clear();
    },
  };
}
