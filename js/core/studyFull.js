/**
 * Study full screen: questions on the left, the source document on the right. This file holds the
 * plain logic (class name, keys, widths); app.js does the DOM and fullscreen calls.
 */

export const FULL_CLASS = "study-full";
export const WIDTH_KEY = "pdfEditor.studyFullWidth";
export const MIN_LEFT = 320;
export const MIN_RIGHT = 320;

/** Default left width: 40% of the window, kept inside the limits. */
export function defaultLeft(viewport) {
  return clampLeft(Math.round(viewport * 0.4), viewport);
}

/** Keep both panes usable: at least MIN_LEFT / MIN_RIGHT wide (left wins on tiny windows). */
export function clampLeft(px, viewport) {
  const max = Math.max(MIN_LEFT, viewport - MIN_RIGHT);
  const n = Number(px);
  return Math.round(Math.min(max, Math.max(MIN_LEFT, Number.isFinite(n) ? n : MIN_LEFT)));
}

/** What a key press means in Study full screen, or "" for nothing. */
export function fullKeyAction(e, { full, typing }) {
  if (e.ctrlKey || e.metaKey || e.altKey) return "";
  if (e.key === "F10" && !e.shiftKey) return "toggle";
  if (!full) return "";
  if (e.key === "Escape") return "exit";
  if (typing) return "";
  if (e.key === "s" || e.key === "S") return "source";
  if (e.key === "r" || e.key === "R") return "refs";
  return "";
}

/** References states in full screen: docked beside the page, wide (the whole right side) or minimized. */
export function refsClasses(state) {
  return { "refs-min": state === "min", "refs-wide": state === "wide" };
}
export function nextRefsState(state, action) {
  if (action === "wide") return state === "wide" ? "docked" : "wide";
  if (action === "min") return state === "min" ? "docked" : "min";
  return state === "min" ? "docked" : "min"; // "toggle" (R key)
}

export const REFS_WIDTH_KEY = "pdfEditor.studyRefsWidth";
export const REFS_MIN = 280;
/** Width for the References overlay: at least REFS_MIN, at most what leaves `leftEdge` px for the questions. */
export function clampRefsWidth(px, viewport, leftEdge) {
  const max = Math.max(REFS_MIN, viewport - 10 - Math.max(0, Number(leftEdge) || 0));
  const n = Number(px);
  return Math.round(Math.min(max, Math.max(REFS_MIN, Number.isFinite(n) ? n : REFS_MIN)));
}
