/**
 * Where the edit bar sits: docked in the top bar, docked to the bottom/left/right edge of the
 * viewer, or floating. Pure geometry so it can be tested without a DOM (js/editBar.js draws it).
 *
 * Rects are viewport pixels: { left, top, right, bottom }; sizes are { width, height }.
 */

export const DOCKS = ["topbar", "bottom", "left", "right", "float"];
/** How close (px) a dropped bar must be to an edge, or below the top bar, to dock there. */
export const SNAP_PX = 48;
/** How far (px) the grip must travel before a press becomes a drag. */
export const PULL_OUT_PX = 8;
/** Gap (px) kept between a docked/floating bar and the viewer edge. */
export const EDGE_MARGIN = 10;

export const DEFAULT_POSITION = Object.freeze({ dock: "topbar" });

export function pulledOut(dx, dy, threshold = PULL_OUT_PX) {
  return Math.hypot(Number(dx) || 0, Number(dy) || 0) > threshold;
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(value, hi));
}

/** Coerce a saved position into a valid one; anything unknown falls back to the top bar. */
export function normalizePosition(raw) {
  if (!raw || typeof raw !== "object" || !DOCKS.includes(raw.dock)) return { ...DEFAULT_POSITION };
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  if (raw.dock === "topbar") return { dock: "topbar" };
  if (raw.dock === "bottom") return { dock: "bottom", x: num(raw.x) };
  if (raw.dock === "left" || raw.dock === "right") return { dock: raw.dock, y: num(raw.y) };
  return { dock: "float", x: num(raw.x), y: num(raw.y) };
}

/**
 * Where a bar dropped at `bar` (its current rect) lands.
 * - Top edge at or above `topBarBottom + snap`: back into the top bar.
 * - Within `snap` of the viewer's bottom, left or right edge: docked there (closest edge wins),
 *   remembering the bar's center along that edge.
 * - Otherwise: floating where it was dropped.
 */
export function resolveDrop(bar, viewer, { topBarBottom = 0, snap = SNAP_PX } = {}) {
  if (bar.top <= topBarBottom + snap) return { dock: "topbar" };
  const width = bar.right - bar.left;
  const height = bar.bottom - bar.top;
  const dist = {
    bottom: viewer.bottom - bar.bottom,
    left: bar.left - viewer.left,
    right: viewer.right - bar.right,
  };
  let edge = null;
  for (const name of ["bottom", "left", "right"]) {
    if (dist[name] <= snap && (edge === null || dist[name] < dist[edge])) edge = name;
  }
  if (edge === "bottom") return { dock: "bottom", x: bar.left + width / 2 };
  if (edge === "left" || edge === "right") return { dock: edge, y: bar.top + height / 2 };
  return { dock: "float", x: bar.left, y: bar.top };
}

/** Top-left (viewport px) for a bar of `size` at `pos`, kept inside `viewer`. Not used for the top bar. */
export function placeBar(pos, size, viewer, margin = EDGE_MARGIN) {
  const minLeft = viewer.left + margin;
  const maxLeft = viewer.right - size.width - margin;
  const minTop = viewer.top + margin;
  const maxTop = viewer.bottom - size.height - margin;
  switch (pos.dock) {
    case "bottom":
      return { left: clamp(pos.x - size.width / 2, minLeft, maxLeft), top: Math.max(minTop, maxTop) };
    case "left":
      return { left: minLeft, top: clamp(pos.y - size.height / 2, minTop, maxTop) };
    case "right":
      return { left: Math.max(minLeft, maxLeft), top: clamp(pos.y - size.height / 2, minTop, maxTop) };
    default:
      return { left: clamp(pos.x, minLeft, maxLeft), top: clamp(pos.y, minTop, maxTop) };
  }
}

/** The strip to highlight while dragging, for a drop that would dock to a viewer edge. */
export function edgePreviewRect(dock, viewer, thickness = 8) {
  const width = viewer.right - viewer.left;
  const height = viewer.bottom - viewer.top;
  if (dock === "bottom") return { left: viewer.left, top: viewer.bottom - thickness, width, height: thickness };
  if (dock === "left") return { left: viewer.left, top: viewer.top, width: thickness, height };
  if (dock === "right") return { left: viewer.right - thickness, top: viewer.top, width: thickness, height };
  return null;
}

/**
 * Which side of `anchor` a popover opens on, given where the bar is.
 * Top bar: below. Bottom: above. Left dock: to the right. Right dock: to the left.
 * Floating: above when the anchor is in the lower half of the viewport, else below.
 */
export function popoverSide(dock, anchor, viewportHeight) {
  if (dock === "bottom") return "above";
  if (dock === "left") return "right";
  if (dock === "right") return "left";
  if (dock === "float") return (anchor.top + anchor.bottom) / 2 > viewportHeight / 2 ? "above" : "below";
  return "below";
}

/**
 * Top-left and max height for a popover of `size` next to `anchor`, kept on screen.
 * Flips above/below when the preferred side doesn't fit.
 */
export function placePopover(side, anchor, size, viewport, { gap = 6, margin = 8, align = "start" } = {}) {
  const vw = viewport.width;
  const vh = viewport.height;
  if (side === "left" || side === "right") {
    let left = side === "right" ? anchor.right + gap : anchor.left - size.width - gap;
    if (side === "right" && left + size.width > vw - margin) left = anchor.left - size.width - gap;
    if (side === "left" && left < margin) left = anchor.right + gap;
    const top = clamp(anchor.top, margin, vh - size.height - margin);
    return { left: clamp(left, margin, vw - size.width - margin), top: Math.max(margin, top), maxHeight: vh - 2 * margin };
  }
  const roomBelow = vh - anchor.bottom - gap - margin;
  const roomAbove = anchor.top - gap - margin;
  let below = side !== "above";
  if (below && size.height > roomBelow && roomAbove > roomBelow) below = false;
  else if (!below && size.height > roomAbove && roomBelow > roomAbove) below = true;
  const want = align === "center" ? anchor.left + (anchor.right - anchor.left) / 2 - size.width / 2 : anchor.left;
  const left = clamp(want, margin, vw - size.width - margin);
  const maxHeight = Math.max(120, below ? roomBelow : roomAbove);
  const top = below ? anchor.bottom + gap : Math.max(margin, anchor.top - gap - Math.min(size.height, maxHeight));
  return { left, top, maxHeight };
}
