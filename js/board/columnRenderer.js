/**
 * Viewport-lazy PDF page rendering for board columns.
 * Caps concurrent pdf.js renders across all columns.
 */

import { getDeviceProfile } from "../deviceProfile.js";
import { resolveBoardMaxConcurrent, resolveRenderDpr } from "../core/viewerUx.js";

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
  // Drop stale jobs for same page key
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].key === key) queue.splice(i, 1);
  }
  queue.push({ key, run });
  pumpQueue();
}

function cancelQueued(prefix) {
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    if (queue[i].key.startsWith(prefix)) queue.splice(i, 1);
  }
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
 * @param {() => void} [opts.onVisibleChange]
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
  onVisibleChange,
}) {
  const dpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
  pagesEl.innerHTML = "";
  const pageInfo = [];
  /** @type {Map<number, { shell: HTMLElement, rendered: boolean, task: any, generation: number }>} */
  const entries = new Map();
  let generation = 0;

  const numPages = pdfDoc.numPages;
  for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
    const page = await pdfDoc.getPage(pageNumber);
    const viewportCss = page.getViewport({ scale: zoom, rotation });
    const shell = document.createElement("div");
    shell.className = "pageShell boardPageShell";
    shell.dataset.page = String(pageNumber);
    shell.dataset.column = columnId;
    shell.style.width = `${viewportCss.width}px`;
    shell.style.height = `${viewportCss.height}px`;
    shell.innerHTML = `<div class="pageLabel">Page ${pageNumber}</div>`;

    const placeholder = document.createElement("div");
    placeholder.className = "boardPagePlaceholder";
    placeholder.textContent = "…";

    const overlay = document.createElement("div");
    overlay.className = "overlay";
    overlay.dataset.page = String(pageNumber);
    overlay.dataset.column = columnId;

    shell.append(placeholder, overlay);
    pagesEl.append(shell);
    pageInfo.push({ page: pageNumber, width: viewportCss.width, height: viewportCss.height });
    entries.set(pageNumber, { shell, rendered: false, task: null, generation: 0 });
    onOverlayReady?.(pageNumber, overlay);
  }
  onPageInfo?.(pageInfo);

  async function renderPage(pageNumber) {
    const entry = entries.get(pageNumber);
    if (!entry || entry.rendered) return;
    const myGen = ++entry.generation;
    const key = `${columnId}:${pageNumber}:${myGen}`;

    enqueueRender(key, async () => {
      const still = entries.get(pageNumber);
      if (!still || still.generation !== myGen) return;
      const page = await pdfDoc.getPage(pageNumber);
      if (still.generation !== myGen) return;
      const viewportCss = page.getViewport({ scale: zoom, rotation });
      const viewportRender = page.getViewport({ scale: zoom * dpr, rotation });
      const canvas = document.createElement("canvas");
      canvas.className = "pdfCanvas";
      canvas.width = Math.floor(viewportRender.width);
      canvas.height = Math.floor(viewportRender.height);
      canvas.style.width = `${viewportCss.width}px`;
      canvas.style.height = `${viewportCss.height}px`;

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
      if (still.generation !== myGen) {
        canvas.remove();
        return;
      }

      const placeholder = still.shell.querySelector(".boardPagePlaceholder");
      if (placeholder) placeholder.remove();
      const existing = still.shell.querySelector("canvas.pdfCanvas");
      if (existing) existing.remove();
      const overlay = still.shell.querySelector(".overlay");
      still.shell.insertBefore(canvas, overlay || null);
      still.rendered = true;
      onVisibleChange?.();
    });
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
    cancelQueued(`${columnId}:${pageNumber}:`);
    if (!entry.rendered) return;
    const canvas = entry.shell.querySelector("canvas.pdfCanvas");
    if (canvas) canvas.remove();
    if (!entry.shell.querySelector(".boardPagePlaceholder")) {
      const placeholder = document.createElement("div");
      placeholder.className = "boardPagePlaceholder";
      placeholder.textContent = "…";
      const overlay = entry.shell.querySelector(".overlay");
      entry.shell.insertBefore(placeholder, overlay || null);
    }
    entry.rendered = false;
  }

  function syncVisible() {
    const rootRect = scrollEl.getBoundingClientRect();
    const pad = rootRect.height * 0.5;
    for (const [pageNumber, entry] of entries) {
      const rect = entry.shell.getBoundingClientRect();
      const visible =
        rect.bottom >= rootRect.top - pad && rect.top <= rootRect.bottom + pad;
      if (visible) renderPage(pageNumber);
      else unmountPage(pageNumber);
    }
  }

  let scrollTimer = null;
  const scrollDebounceMs = getDeviceProfile().perfTier === "low" ? 72 : 48;
  const onScroll = () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(syncVisible, scrollDebounceMs);
  };
  scrollEl.addEventListener("scroll", onScroll, { passive: true });
  const ro = new ResizeObserver(() => syncVisible());
  ro.observe(scrollEl);

  // Initial
  requestAnimationFrame(syncVisible);

  return {
    pageInfo,
    destroy() {
      generation += 1;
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
