/**
 * Sketch pad logic that needs no screen: a sketch is a list of strokes, a stroke is a colour, a width and points.
 * Pure, so it is tested without a canvas.
 */

export const PEN_SIZES = [2, 5, 10];
export const MAX_POINTS = 4000; // per stroke; a longer scribble is cut here

/** @typedef {{ color: string, size: number, pts: { x: number, y: number }[] }} Stroke */

export function newStroke(color, size, x, y) {
  return { color, size: PEN_SIZES.includes(size) ? size : PEN_SIZES[1], pts: [{ x, y }] };
}

/** Adds a point unless it is on top of the last one. Returns true when the stroke changed. */
export function addPoint(stroke, x, y, minDist = 0.8) {
  const last = stroke.pts[stroke.pts.length - 1];
  if (stroke.pts.length >= MAX_POINTS) return false;
  if (last && Math.hypot(x - last.x, y - last.y) < minDist) return false;
  stroke.pts.push({ x, y });
  return true;
}

/**
 * Drawing steps for a stroke: smooth curves through the midpoints of the points.
 * [{ op: "dot", x, y } ] for one point, or [{ op: "move", x, y }, { op: "quad", cx, cy, x, y }..., { op: "line", x, y }].
 */
export function strokePath(stroke) {
  const p = stroke.pts;
  if (!p.length) return [];
  if (p.length === 1) return [{ op: "dot", x: p[0].x, y: p[0].y }];
  const out = [{ op: "move", x: p[0].x, y: p[0].y }];
  for (let i = 1; i < p.length - 1; i++) {
    out.push({ op: "quad", cx: p[i].x, cy: p[i].y, x: (p[i].x + p[i + 1].x) / 2, y: (p[i].y + p[i + 1].y) / 2 });
  }
  const end = p[p.length - 1];
  out.push({ op: "line", x: end.x, y: end.y });
  return out;
}

/** Nothing drawn yet. */
export const isBlank = (strokes) => !strokes.some((s) => s.pts.length > 0);

/** The sketch without its last stroke (a new list; the old one is not changed). */
export const undone = (strokes) => strokes.slice(0, -1);
