/**
 * Viewport-lazy PDF page rendering for board columns.
 * Caps concurrent pdf.js renders across all columns.
 */

import { getDeviceProfile } from "../deviceProfile.js";
import { resolveBoardMaxConcurrent, resolveRenderDpr } from "../core/viewerUx.js";
import { effectiveRotation } from "../core/rotation.js";

/** @type {{ key: string, run: () => Promise<void> }[]} */
const queue = [];
let active = 0;

function maxConcurrent() {
  return resolveBoardMaxConcurrent(getDeviceProfile());
}

function pumpQueue() {
  while (active < maxConcurrent() && queue.length) {
    const job = queue.shift();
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

function enqueueRender(key, run) {
  queue.push({ key, run });
  pumpQueue();
}

function cancelQueued(prefix) {
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].key.startsWith(prefix)) queue.splice(i, 1);
  }
}

/** Largest canvas side (device px); beyond this a page renders softer instead of eating memory. */
const MAX_CANVAS_SIDE = 4096;
/** Rendered resolution within this ratio of the camera scale counts as sharp. */
const SCALE_TOLERANCE = 0.03;

function closeScale(a, b) {
  return a > 0 && b > 0 && Math.abs(a - b) / b <= SCALE_TOLERANCE;
}

/**
 * @param {object} opts
 * @param {HTMLElement} opts.scrollEl
 * @param {HTMLElement} opts.pagesEl
 * @param {import('pdfjs-dist').PDFDocumentProxy} opts.pdfDoc
 * @param {number} opts.zoom
 * @param {number} opts.rotation
 * @param {string} opts.columnId
 * @param {(pageInfo: {page:number,width:number,height:number}[]) => void} opts.onPageInfo
 * @param {(page:number, overlay:HTMLElement) => void} opts.onOverlayReady
 * @param {() => number} [opts.getCameraScale] board camera scale; pages re-render at it once motion settles
 */
export async function mountColumnPages({
  scrollEl,
  pagesEl,
  pdfDoc,
  zoom,
  rotation,
  columnId,
  onPageInfo,
  onOverlayReady,
  getCameraScale,
}) {
  const renderDpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
  const cameraScale = () => Math.min(4, Math.max(0.25, Number(getCameraScale?.()) || 1));
  pagesEl.innerHTML = "";
  const pageInfo = [];
  /** @type {Map<number, { shell: HTMLElement, rendered: boolean, renderedScale: number, pendingScale: number, task: any, generation: number }>} */
  const entries = new Map();
  let destroyed = false;

  // Size every page from page 1 so a 500-page PDF appears at once; odd-sized pages are
  // corrected in the background below.
  const numPages = pdfDoc.numPages;
  const page1 = await pdfDoc.getPage(1);
  const first = page1.getViewport({ scale: zoom, rotation: effectiveRotation(page1, rotation) });
  for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
    const shell = document.createElement("div");
    shell.className = "pageShell boardPageShell";
    shell.dataset.page = String(pageNumber);
    shell.dataset.column = columnId;
    shell.style.width = `${first.width}px`;
    shell.style.height = `${first.height}px`;
    shell.innerHTML = `<div class="pageLabel">Page ${pageNumber}</div>`;

    const placeholder = document.createElement("div");
    placeholder.className = "boardPagePlaceholder";

    const overlay = document.createElement("div");
    overlay.className = "overlay";
    overlay.dataset.page = String(pageNumber);
    overlay.dataset.column = columnId;

    shell.append(placeholder, overlay);
    pagesEl.append(shell);
    pageInfo.push({ page: pageNumber, width: first.width, height: first.height });
    entries.set(pageNumber, { shell, rendered: false, renderedScale: 0, pendingScale: 0, task: null, generation: 0 });
    onOverlayReady?.(pageNumber, overlay);
  }
  onPageInfo?.(pageInfo);

  (async () => {
    let changed = false;
    for (let pageNumber = 2; pageNumber <= numPages; pageNumber += 1) {
      if (destroyed) return;
      let vp;
      try {
        const pg = await pdfDoc.getPage(pageNumber);
        vp = pg.getViewport({ scale: zoom, rotation: effectiveRotation(pg, rotation) });
      } catch {
        continue;
      }
      if (destroyed) return;
      const info = pageInfo[pageNumber - 1];
      if (Math.abs(info.width - vp.width) > 0.5 || Math.abs(info.height - vp.height) > 0.5) {
        info.width = vp.width;
        info.height = vp.height;
        const shell = entries.get(pageNumber)?.shell;
        if (shell) {
          shell.style.width = `${vp.width}px`;
          shell.style.height = `${vp.height}px`;
        }
        changed = true;
      }
      if (pageNumber % 40 === 0 || pageNumber === numPages) {
        if (changed) {
          onPageInfo?.(pageInfo);
          syncVisible({});
          changed = false;
        }
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  })();

  /** Nudge a canvas so its top-left lands on a whole device pixel (sub-pixel offsets blur text). */
  function snapCanvas(canvas, rect, scale) {
    const dpr = window.devicePixelRatio || 1;
    const snap = canvas._snap || { x: 0, y: 0 };
    snap.x += (Math.round(rect.left * dpr) / dpr - rect.left) / scale;
    snap.y += (Math.round(rect.top * dpr) / dpr - rect.top) / scale;
    canvas._snap = snap;
    canvas.style.transform = `translate(${snap.x}px, ${snap.y}px)`;
  }

  /** @param {number} [scale] render resolution (camera scale); lower = quick preview that sharpens on settle */
  function renderPage(pageNumber, scale = cameraScale()) {
    const entry = entries.get(pageNumber);
    if (!entry) return;
    if (entry.rendered && closeScale(entry.renderedScale, scale)) return;
    if (closeScale(entry.pendingScale, scale)) return;
    // A newer zoom supersedes any render still in flight for this page.
    if (entry.task) {
      try {
        entry.task.cancel();
      } catch {
        /* ignore */
      }
      entry.task = null;
    }
    cancelQueued(`${columnId}:${pageNumber}:`);
    const myGen = ++entry.generation;
    entry.pendingScale = scale;

    enqueueRender(`${columnId}:${pageNumber}:${myGen}`, async () => {
      if (entry.generation !== myGen || destroyed) return;
      try {
        await paint(entry, myGen, scale);
      } finally {
        if (entry.generation === myGen) entry.pendingScale = 0;
      }
    });

    async function paint(still, gen, targetScale) {
      const page = await pdfDoc.getPage(pageNumber);
      if (still.generation !== gen) return;
      const viewportCss = page.getViewport({ scale: zoom, rotation: effectiveRotation(page, rotation) });
      const longest = Math.max(viewportCss.width, viewportCss.height) || 1;
      // Device pixels per page point = zoom × camera scale × dpr → 1:1 with the screen.
      const renderScale = Math.min(zoom * renderDpr * targetScale, (MAX_CANVAS_SIDE / longest) * zoom);
      const viewportRender = page.getViewport({ scale: renderScale, rotation: effectiveRotation(page, rotation) });
      const canvas = document.createElement("canvas");
      canvas.className = "pdfCanvas";
      canvas.width = Math.floor(viewportRender.width);
      canvas.height = Math.floor(viewportRender.height);
      // CSS size from the whole-pixel canvas size (not the page size) keeps the mapping exactly 1:1.
      const cssPerPx = zoom / renderScale;
      canvas.style.width = `${canvas.width * cssPerPx}px`;
      canvas.style.height = `${canvas.height * cssPerPx}px`;

      const task = page.render({ canvasContext: canvas.getContext("2d"), viewport: viewportRender });
      still.task = task;
      try {
        await task.promise;
      } catch (err) {
        if (err?.name === "RenderingCancelledException") return;
        throw err;
      } finally {
        if (still.task === task) still.task = null;
      }
      if (still.generation !== gen || destroyed) return;

      // Swap in place: the old (softer) canvas stays visible until the sharp one is ready.
      still.shell.querySelector(".boardPagePlaceholder")?.remove();
      still.shell.querySelector("canvas.pdfCanvas")?.remove();
      still.shell.insertBefore(canvas, still.shell.querySelector(".overlay"));
      still.rendered = true;
      still.renderedScale = targetScale;
      if (closeScale(cameraScale(), targetScale)) snapCanvas(canvas, canvas.getBoundingClientRect(), targetScale);
    }
  }

  function unmountPage(pageNumber) {
    const entry = entries.get(pageNumber);
    if (!entry) return;
    // Cancel in-flight work even when the canvas never finished — otherwise
    // a late render can paint onto an off-screen page after a fast scroll.
    if (entry.task) {
      try {
        entry.task.cancel();
      } catch {
        /* ignore */
      }
      entry.task = null;
    }
    entry.generation += 1;
    entry.pendingScale = 0;
    cancelQueued(`${columnId}:${pageNumber}:`);
    if (!entry.rendered) return;
    entry.shell.querySelector("canvas.pdfCanvas")?.remove();
    if (!entry.shell.querySelector(".boardPagePlaceholder")) {
      const placeholder = document.createElement("div");
      placeholder.className = "boardPagePlaceholder";
      entry.shell.insertBefore(placeholder, entry.shell.querySelector(".overlay"));
    }
    entry.rendered = false;
  }

  /** @param {{ moving?: boolean }} [opts] moving: only fill blank pages — resolution upgrades wait for settle */
  function syncVisible({ moving = false } = {}) {
    if (destroyed) return;
    const rootRect = scrollEl.getBoundingClientRect();
    const cx = rootRect.left + rootRect.width / 2;
    const cy = rootRect.top + rootRect.height / 2;
    // Render within half a screen of the viewport; keep canvases until 1.5 screens away so
    // panning back and forth doesn't re-render the same pages.
    const near = (r, k) =>
      r.bottom >= rootRect.top - rootRect.height * k &&
      r.top <= rootRect.bottom + rootRect.height * k &&
      r.right >= rootRect.left - rootRect.width * k &&
      r.left <= rootRect.right + rootRect.width * k;

    // Read every rect first, then write — interleaving forces a layout per page.
    const toRender = [];
    const toDrop = [];
    const toSnap = [];
    const scale = cameraScale();
    for (const [pageNumber, entry] of entries) {
      if (moving && entry.rendered) continue;
      const rect = entry.shell.getBoundingClientRect();
      if (moving) {
        // Abandon jobs the fling already passed so the render slots go to pages coming into view.
        if (entry.pendingScale) {
          if (!near(rect, 1)) toDrop.push(pageNumber);
        } else if (near(rect, 0.5)) {
          toRender.push({ pageNumber, d: Math.hypot(rect.left + rect.width / 2 - cx, rect.top + rect.height / 2 - cy) });
        }
        continue;
      }
      if (near(rect, 0.5)) {
        const d = Math.hypot(rect.left + rect.width / 2 - cx, rect.top + rect.height / 2 - cy);
        toRender.push({ pageNumber, d });
        if (entry.rendered && closeScale(entry.renderedScale, scale)) {
          const canvas = entry.shell.querySelector("canvas.pdfCanvas");
          if (canvas) toSnap.push({ canvas, rect: canvas.getBoundingClientRect() });
        }
      } else if (!near(rect, 1.5)) {
        toDrop.push(pageNumber);
      }
    }
    toDrop.forEach(unmountPage);
    // In motion, blank pages get a fast low-res pass so a fling never shows white pages.
    const renderScale = moving ? Math.max(0.2, scale * 0.4) : scale;
    toRender.sort((a, b) => a.d - b.d).forEach(({ pageNumber }) => renderPage(pageNumber, renderScale));
    toSnap.forEach(({ canvas, rect }) => snapCanvas(canvas, rect, scale));
  }

  let scrollTimer = null;
  const scrollDebounceMs = getDeviceProfile().perfTier === "low" ? 72 : 48;
  const onScroll = () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => syncVisible(), scrollDebounceMs);
  };
  scrollEl.addEventListener("scroll", onScroll, { passive: true });
  const ro = new ResizeObserver(() => syncVisible());
  ro.observe(scrollEl);

  requestAnimationFrame(() => syncVisible());

  return {
    pageInfo,
    destroy() {
      destroyed = true;
      cancelQueued(`${columnId}:`);
      clearTimeout(scrollTimer);
      scrollEl.removeEventListener("scroll", onScroll);
      ro.disconnect();
      for (const [, entry] of entries) {
        if (entry.task) {
          try {
            entry.task.cancel();
          } catch {
            /* ignore */
          }
        }
      }
      entries.clear();
      pagesEl.innerHTML = "";
    },
    refreshVisible: syncVisible,
  };
}
