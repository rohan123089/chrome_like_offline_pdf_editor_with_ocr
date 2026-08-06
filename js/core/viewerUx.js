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
 */
export function computeFitWidthZoom(viewerWidth, pageWidthAtScale1, { twoPage = false, padding = 70 } = {}) {
  const vw = Math.max(1, Number(viewerWidth) || 1);
  const pw = Math.max(1, Number(pageWidthAtScale1) || 1);
  const pad = Number.isFinite(padding) ? padding : 70;
  const cols = twoPage ? 2 : 1;
  const usable = Math.max(40, vw - (twoPage ? Math.max(pad, 80) : pad));
  const zoom = usable / (pw * cols);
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
 * @returns {{ confirm: false, leaveBoard: boolean, message: string }}
 */
export function planOpenLibrary({ isBoardMode = false, hasOpenPdf = false } = {}) {
  return {
    confirm: false,
    leaveBoard: Boolean(isBoardMode),
    message: hasOpenPdf || isBoardMode
      ? "Library — document kept in session."
      : "Drive library — pick a PDF or board.",
  };
}

/**
 * Touch action for page overlays so select-mode pans smoothly.
 */
export function overlayTouchActionForTool(tool) {
  const t = String(tool || "select");
  if (t === "draw" || t === "erase") return "none";
  if (t === "redact" || t === "sticker" || t === "formtext" || t === "formcheck" || t === "sigfield") {
    return "none";
  }
  if (t === "highlight" || t === "changetext") return "pan-x pan-y";
  // select, text, note, image, signature — allow native pan/scroll
  return "pan-x pan-y";
}

export function shouldHideSidebarForLibraryHome({ libraryVisible = false, hasPdfDoc = false, isBoardMode = false } = {}) {
  // While library is the main view, hide the pages sidebar (doc may still be in memory).
  if (isBoardMode) return false;
  return Boolean(libraryVisible);
}
