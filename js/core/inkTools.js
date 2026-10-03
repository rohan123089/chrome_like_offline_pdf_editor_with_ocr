/**
 * Document-space ink helpers — Phase 3.
 * Stroke smoothing, partial erase, and shape constructors.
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

function lerpInk(a, b, t) {
  const out = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  if (Number.isFinite(a.p) && Number.isFinite(b.p)) out.p = a.p + (b.p - a.p) * t;
  else if (Number.isFinite(a.p)) out.p = a.p;
  return out;
}

/** Parameter range [t0, t1] of segment a→b that lies inside the circle, or null. */
function segmentInsideCircle(a, b, c, r2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const qa = dx * dx + dy * dy;
  if (!qa) return fx * fx + fy * fy <= r2 ? [0, 1] : null;
  const qb = 2 * (fx * dx + fy * dy);
  const disc = qb * qb - 4 * qa * (fx * fx + fy * fy - r2);
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  const t0 = Math.max(0, (-qb - s) / (2 * qa));
  const t1 = Math.min(1, (-qb + s) / (2 * qa));
  return t0 <= t1 ? [t0, t1] : null;
}

function runLength(run) {
  let len = 0;
  for (let i = 1; i < run.length; i += 1) len += Math.hypot(run[i].x - run[i - 1].x, run[i].y - run[i - 1].y);
  return len;
}

/**
 * Split / trim a polyline where it passes within `radius` of `center` (page points).
 * Cuts land on the circle's edge, so a long straight segment (an arrow shaft, a rectangle
 * side) is trimmed rather than skipped. Returns the remaining strokes (may be empty);
 * an untouched stroke comes back as a single run of the original points.
 * @param {Array<{x:number,y:number,p?:number}>} points
 * @param {{x:number,y:number}} center
 * @param {number} radius
 */
export function eraseStrokeNearPoint(points, center, radius) {
  if (!Array.isArray(points) || !points.length) return [];
  const r2 = Math.max(0.5, Number(radius) || 8) ** 2;
  if (points.length === 1) return [];
  const kept = [];
  const close = (run) => {
    if (run.length >= 2 && runLength(run) > 0.25) kept.push(run);
  };
  let run = dist2(points[0], center) <= r2 ? [] : [points[0]];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const span = segmentInsideCircle(a, b, center, r2);
    if (!span) {
      run.push(b);
      continue;
    }
    const [t0, t1] = span;
    if (t0 > 0 && run.length) run.push(lerpInk(a, b, t0));
    close(run);
    run = t1 < 1 ? [lerpInk(a, b, t1), b] : [];
  }
  close(run);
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

export const SHAPE_KINDS = ["line", "arrow", "doublearrow", "rect", "ellipse", "triangle", "diamond", "star"];

const LINE_SHAPES = new Set(["line", "arrow", "doublearrow"]);

/**
 * Extra points along straight edges so partial erase can trim a side instead of
 * deleting whole corners.
 */
function densify(corners, step = 4) {
  const out = [];
  for (let i = 0; i < corners.length - 1; i += 1) {
    const a = corners[i];
    const b = corners[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 0; k < n; k += 1) {
      out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, p: 0.55 });
    }
  }
  const last = corners[corners.length - 1];
  out.push({ x: last.x, y: last.y, p: 0.55 });
  return out;
}

function starCorners(cx, cy, rx, ry) {
  const pts = [];
  for (let i = 0; i <= 10; i += 1) {
    const t = -Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 === 0 ? 1 : 0.42;
    pts.push({ x: cx + rx * k * Math.cos(t), y: cy + ry * k * Math.sin(t) });
  }
  return pts;
}

/**
 * Shift-drag constraint: lines snap to 45° steps, box shapes become square.
 * @param {string} shape
 * @param {{x:number,y:number}} a
 * @param {{x:number,y:number}} b
 */
export function constrainShapeEnd(shape, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (LINE_SHAPES.has(shape)) {
    const len = Math.hypot(dx, dy);
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return { x: a.x + len * Math.cos(angle), y: a.y + len * Math.sin(angle) };
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + Math.sign(dx || 1) * side, y: a.y + Math.sign(dy || 1) * side };
}

/**
 * Build a drawing annotation from a drag.
 * @param {"line"|"arrow"|"doublearrow"|"rect"|"ellipse"|"triangle"|"diamond"|"star"} shape
 * @param {object} base { id, page, color, stroke, ... }
 * @param {{x:number,y:number}} a
 * @param {{x:number,y:number}} b
 */
export function shapeDrawingFromDrag(shape, base, a, b) {
  const kind = SHAPE_KINDS.includes(shape) ? shape : "arrow";
  const minX = Math.min(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxX = Math.max(a.x, b.x);
  const maxY = Math.max(a.y, b.y);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const stroke = Number(base.stroke) || 2;
  let points;
  if (kind === "ellipse") {
    points = ellipsePoints(cx, cy, Math.max(2, (maxX - minX) / 2), Math.max(2, (maxY - minY) / 2));
  } else if (kind === "line") {
    points = densify([a, b]);
  } else if (kind === "doublearrow") {
    // [wing, tip A, wing, tip A] then shaft to tip B and its wings.
    const back = arrowPoints(b.x, b.y, a.x, a.y);
    points = [...back.slice(2), back[1], ...arrowPoints(a.x, a.y, b.x, b.y).slice(1)];
  } else if (kind === "rect") {
    points = densify([
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
      { x: minX, y: minY },
    ]);
  } else if (kind === "triangle") {
    points = densify([{ x: cx, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }, { x: cx, y: minY }]);
  } else if (kind === "diamond") {
    points = densify([
      { x: cx, y: minY },
      { x: maxX, y: cy },
      { x: cx, y: maxY },
      { x: minX, y: cy },
      { x: cx, y: minY },
    ]);
  } else if (kind === "star") {
    points = densify(starCorners(cx, cy, Math.max(2, (maxX - minX) / 2), Math.max(2, (maxY - minY) / 2)));
  } else {
    points = arrowPoints(a.x, a.y, b.x, b.y);
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    ...base,
    type: "drawing",
    shape: kind,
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

function distToSegment2(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return dist2(p, { x: a.x + dx * t, y: a.y + dy * t });
}

/** True when `pt` is within `radius` of any segment of the polyline (not just its sample points). */
export function polylineNear(points, pt, radius) {
  if (!Array.isArray(points) || !points.length) return false;
  const r2 = Math.max(0, Number(radius) || 0) ** 2;
  if (points.length === 1) return dist2(points[0], pt) <= r2;
  for (let i = 1; i < points.length; i += 1) {
    if (distToSegment2(pt, points[i - 1], points[i]) <= r2) return true;
  }
  return false;
}

/**
 * Ids of annotations on `page` touched by an eraser at `pt` (page points).
 * Drawings hit on their actual stroke; everything else on its box.
 */
export function annotationIdsUnderEraser(annotations, page, pt, radius) {
  const ids = [];
  for (const ann of annotations || []) {
    // Watermarks span the page; erasing near anything would wipe them.
    if (!ann || ann.page !== page || ann.type === "watermark") continue;
    if (ann.type === "drawing" && Array.isArray(ann.points)) {
      if (polylineNear(ann.points, pt, radius + (Number(ann.stroke) || 3) / 2)) ids.push(ann.id);
    } else if (
      pt.x >= ann.x - radius &&
      pt.x <= ann.x + ann.w + radius &&
      pt.y >= ann.y - radius &&
      pt.y <= ann.y + ann.h + radius
    ) {
      ids.push(ann.id);
    }
  }
  return ids;
}
