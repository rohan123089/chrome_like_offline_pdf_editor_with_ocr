/**
 * Document-space ink helpers — Phase 3.
 * Stroke smoothing, partial erase, and shape constructors (arrow / ellipse).
 */

import { mapInkPoint } from "./stylus.js";

/**
 * Chaikin-ish smoothing for ink polylines (keeps pressure).
 * @param {Array<{x:number,y:number,p?:number}>} points
 * @param {number} [passes=1]
 */
export function smoothStroke(points, passes = 1) {
  if (!Array.isArray(points) || points.length < 3) return points ? [...points] : [];
  let pts = points.map((p) => mapInkPoint(p, (pt) => ({ x: pt.x, y: pt.y })));
  const n = Math.max(1, Math.min(3, Number(passes) || 1));
  for (let pass = 0; pass < n; pass += 1) {
    if (pts.length < 3) break;
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i += 1) {
      const a = pts[i];
      const b = pts[i + 1];
      next.push({
        x: a.x * 0.75 + b.x * 0.25,
        y: a.y * 0.75 + b.y * 0.25,
        p: a.p,
      });
      next.push({
        x: a.x * 0.25 + b.x * 0.75,
        y: a.y * 0.25 + b.y * 0.75,
        p: b.p,
      });
    }
    next.push(pts[pts.length - 1]);
    pts = next;
  }
  return pts;
}

function dist2(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/**
 * Split / trim a polyline by erasing points near (x,y) within radius (page points).
 * Returns one or more remaining strokes (may be empty).
 * @param {Array<{x:number,y:number,p?:number}>} points
 * @param {{x:number,y:number}} center
 * @param {number} radius
 */
export function eraseStrokeNearPoint(points, center, radius) {
  if (!Array.isArray(points) || !points.length) return [];
  const r2 = Math.max(0.5, Number(radius) || 8) ** 2;
  const kept = [];
  let run = [];
  for (const raw of points) {
    const pt = mapInkPoint(raw, (p) => ({ x: p.x, y: p.y }));
    if (dist2(pt, center) <= r2) {
      if (run.length >= 2) kept.push(run);
      run = [];
    } else {
      run.push(raw);
    }
  }
  if (run.length >= 2) kept.push(run);
  return kept;
}

/**
 * Axis-aligned ellipse polyline in page points (for SVG path / bake).
 * @param {number} cx
 * @param {number} cy
 * @param {number} rx
 * @param {number} ry
 * @param {number} [segments=48]
 */
export function ellipsePoints(cx, cy, rx, ry, segments = 48) {
  const n = Math.max(8, Number(segments) || 48);
  const pts = [];
  for (let i = 0; i <= n; i += 1) {
    const t = (i / n) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t), p: 0.5 });
  }
  return pts;
}

/**
 * Arrow as three segments: shaft + two head wings (page points).
 * @param {number} x0
 * @param {number} y0
 * @param {number} x1
 * @param {number} y1
 * @param {number} [headLen=14]
 */
export function arrowPoints(x0, y0, x1, y1, headLen = 14) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const hl = Math.min(Math.max(6, Number(headLen) || 14), len * 0.45);
  const bx = x1 - ux * hl;
  const by = y1 - uy * hl;
  const px = -uy;
  const py = ux;
  const wing = hl * 0.45;
  return [
    { x: x0, y: y0, p: 0.55 },
    { x: x1, y: y1, p: 0.55 },
    { x: bx + px * wing, y: by + py * wing, p: 0.55 },
    { x: x1, y: y1, p: 0.55 },
    { x: bx - px * wing, y: by - py * wing, p: 0.55 },
  ];
}

/**
 * Build a drawing annotation from a rect drag (ellipse or arrow).
 * @param {"ellipse"|"arrow"} shape
 * @param {object} base { id, page, color, stroke, ... }
 * @param {{x:number,y:number}} a
 * @param {{x:number,y:number}} b
 */
export function shapeDrawingFromDrag(shape, base, a, b) {
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxX = Math.max(a.x, b.x);
  const maxY = Math.max(a.y, b.y);
  const stroke = Number(base.stroke) || 2;
  let points;
  if (shape === "ellipse") {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = Math.max(2, (maxX - minX) / 2);
    const ry = Math.max(2, (maxY - minY) / 2);
    points = ellipsePoints(cx, cy, rx, ry);
  } else {
    points = arrowPoints(a.x, a.y, b.x, b.y);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    ...base,
    type: "drawing",
    shape: shape === "ellipse" ? "ellipse" : "arrow",
    x: Math.min(...xs) - stroke - 2,
    y: Math.min(...ys) - stroke - 2,
    w: Math.max(...xs) - Math.min(...xs) + stroke * 2 + 4,
    h: Math.max(...ys) - Math.min(...ys) + stroke * 2 + 4,
    points,
    color: base.color || "#111827",
    stroke,
  };
}

/** Hit-test a point against a drawing stroke (page space). */
export function hitTestStroke(points, pt, threshold = 8) {
  if (!Array.isArray(points) || !points.length) return false;
  const t2 = Math.max(1, Number(threshold) || 8) ** 2;
  for (const raw of points) {
    const p = mapInkPoint(raw, (q) => ({ x: q.x, y: q.y }));
    if (dist2(p, pt) <= t2) return true;
  }
  return false;
}
