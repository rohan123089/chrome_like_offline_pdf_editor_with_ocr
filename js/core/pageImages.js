/**
 * Pictures placed on a PDF page (figures, photos, diagrams), found from the page's drawing
 * commands rather than by looking at pixels: every image is drawn into the unit square of the
 * current transform, so following save/restore/transform gives its box. Cheap — no rendering.
 *
 * Input is pdf.js's operator list ({ fnArray, argsArray }) and its OPS table; boxes come out in
 * PDF user space, and `toPageBoxes` maps them into the editor's page space.
 * Diagrams drawn with vector paths (pathways, schematics) have no image; `clusterDrawings`
 * groups neighbouring painted paths into one box per diagram instead.
 */

const IDENTITY = [1, 0, 0, 1, 0, 0];

function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function unitBox(m) {
  const pts = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 0, 1), apply(m, 1, 1)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/**
 * @param {{ fnArray: number[], argsArray: any[] }} opList
 * @param {Record<string, number>} OPS pdfjsLib.OPS
 * @returns {{ x0: number, y0: number, x1: number, y1: number, pixelWidth: number, pixelHeight: number, mask: boolean }[]}
 */
export function imageBoxesFromOperatorList(opList, OPS) {
  const out = [];
  const stack = [];
  let ctm = IDENTITY.slice();
  const fns = opList?.fnArray || [];
  const args = opList?.argsArray || [];
  const push = (m, w = 0, h = 0, mask = false) => out.push({ ...unitBox(m), pixelWidth: Number(w) || 0, pixelHeight: Number(h) || 0, mask });
  for (let i = 0; i < fns.length; i += 1) {
    const fn = fns[i];
    const a = args[i] || [];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = multiply(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (Array.isArray(a[0]) && a[0].length === 6) ctm = multiply(ctm, a[0]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject) push(ctm, a[1], a[2]);
    else if (fn === OPS.paintInlineImageXObject) push(ctm, a[0]?.width, a[0]?.height);
    else if (fn === OPS.paintImageMaskXObject) push(ctm, a[0]?.width, a[0]?.height, true);
    else if (fn === OPS.paintImageXObjectRepeat) {
      // [objId, scaleX, scaleY, positions]: the same image stamped at several spots.
      const [, sx, sy, pos] = a;
      for (let k = 0; pos && k + 1 < pos.length; k += 2) push(multiply(ctm, [sx, 0, 0, sy, pos[k], pos[k + 1]]));
    } else if (fn === OPS.paintInlineImageXObjectGroup) {
      for (const m of a[1] || []) if (Array.isArray(m?.transform)) push(multiply(ctm, m.transform), m.w, m.h);
    }
  }
  return out;
}

/**
 * User-space boxes → page-space boxes ({ x, y, w, h } at zoom 1, rotation applied, y down),
 * dropping specks and duplicates; numbered top-to-bottom, left-to-right.
 * `toView(x, y)` is viewport.convertToViewportPoint at scale 1.
 */
export function toPageBoxes(boxes, toView, { pageWidth, pageHeight, minSize = 18 } = {}) {
  const mapped = [];
  for (const b of boxes) {
    const pts = [toView(b.x0, b.y0), toView(b.x1, b.y0), toView(b.x0, b.y1), toView(b.x1, b.y1)];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.max(0, Math.min(...xs));
    const y = Math.max(0, Math.min(...ys));
    const right = pageWidth ? Math.min(pageWidth, Math.max(...xs)) : Math.max(...xs);
    const bottom = pageHeight ? Math.min(pageHeight, Math.max(...ys)) : Math.max(...ys);
    const w = right - x;
    const h = bottom - y;
    if (w < minSize || h < minSize) continue;
    if (mapped.some((m) => Math.abs(m.x - x) < 1 && Math.abs(m.y - y) < 1 && Math.abs(m.w - w) < 1 && Math.abs(m.h - h) < 1)) continue;
    const area = pageWidth && pageHeight ? (w * h) / (pageWidth * pageHeight) : 0;
    mapped.push({ x, y, w, h, pixelWidth: b.pixelWidth, pixelHeight: b.pixelHeight, mask: b.mask, fullPage: area > 0.85 });
  }
  mapped.sort((p, q) => (Math.abs(p.y - q.y) > 12 ? p.y - q.y : p.x - q.x));
  return mapped.map((m, i) => ({ index: i + 1, ...m }));
}

const PATH_MAX = 4000;

/**
 * Boxes of filled or stroked vector paths (user space), the raw material of drawn diagrams.
 * Clipping paths (ended without painting) are skipped. Handles pdf.js 3 operator lists
 * (constructPath [ops, args, [minX, maxX, minY, maxY]] then a paint op) and pdf.js 4+
 * (constructPath [paintOp, data, [minX, minY, maxX, maxY]]).
 * @returns {{ x0: number, y0: number, x1: number, y1: number }[]}
 */
export function drawingBoxesFromOperatorList(opList, OPS) {
  const out = [];
  const stack = [];
  let ctm = IDENTITY.slice();
  let pending = null;
  const fns = opList?.fnArray || [];
  const args = opList?.argsArray || [];
  const paints = new Set(
    ["stroke", "closeStroke", "fill", "eoFill", "fillStroke", "eoFillStroke", "closeFillStroke", "closeEOFillStroke"].map((k) => OPS[k]).filter((v) => v != null),
  );
  const record = (bx) => {
    if (!bx || out.length >= PATH_MAX) return;
    const [minX, minY, maxX, maxY] = bx;
    if (![minX, minY, maxX, maxY].every(Number.isFinite)) return;
    const pts = [apply(ctm, minX, minY), apply(ctm, maxX, minY), apply(ctm, minX, maxY), apply(ctm, maxX, maxY)];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    out.push({ x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
  };
  for (let i = 0; i < fns.length; i += 1) {
    const fn = fns[i];
    const a = args[i] || [];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() || ctm;
    else if (fn === OPS.transform) ctm = multiply(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (Array.isArray(a[0]) && a[0].length === 6) ctm = multiply(ctm, a[0]);
    } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() || ctm;
    else if (fn === OPS.constructPath) {
      const mm = a[2];
      if (Array.isArray(a[0])) {
        pending = mm && mm.length === 4 ? [mm[0], mm[2], mm[1], mm[3]] : null;
      } else {
        const box = mm && mm.length === 4 ? [mm[0], mm[1], mm[2], mm[3]] : null;
        if (paints.has(a[0])) record(box);
        pending = null;
      }
    } else if (paints.has(fn)) {
      record(pending);
      pending = null;
    } else if (fn === OPS.endPath) pending = null;
  }
  return out;
}

function near(a, b, gap) {
  return a.x - gap <= b.x + b.w && b.x - gap <= a.x + a.w && a.y - gap <= b.y + b.h && b.y - gap <= a.y + a.h;
}

function union(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, parts: (a.parts || 1) + (b.parts || 1) };
}

/**
 * Path boxes (user space) → drawn diagrams in page space: neighbouring paths are grouped, and
 * groups that are too small, too simple (under `minParts` paths), page backgrounds, or inside a
 * picture are dropped. Each comes out as { x, y, w, h, parts, drawing: true }.
 */
export function clusterDrawings(boxes, toView, { pageWidth, pageHeight, images = [], gap = 6, minSize = 40, minParts = 3 } = {}) {
  const pageArea = pageWidth && pageHeight ? pageWidth * pageHeight : 0;
  let items = [];
  for (const b of boxes) {
    const pts = [toView(b.x0, b.y0), toView(b.x1, b.y0), toView(b.x0, b.y1), toView(b.x1, b.y1)];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.max(0, Math.min(...xs));
    const y = Math.max(0, Math.min(...ys));
    const w = (pageWidth ? Math.min(pageWidth, Math.max(...xs)) : Math.max(...xs)) - x;
    const h = (pageHeight ? Math.min(pageHeight, Math.max(...ys)) : Math.max(...ys)) - y;
    if (w < 0 || h < 0) continue;
    if (pageArea && (w * h) / pageArea > 0.85) continue;
    if (pageWidth && w > pageWidth * 0.6 && h < 3) continue;
    if (pageHeight && h > pageHeight * 0.6 && w < 3) continue;
    items.push({ x, y, w, h, parts: 1 });
  }
  let merged = true;
  while (merged) {
    merged = false;
    const next = [];
    for (const it of items) {
      let target = null;
      for (const n of next) {
        if (near(n, it, gap)) {
          target = n;
          break;
        }
      }
      if (target) {
        Object.assign(target, union(target, it));
        merged = true;
      } else next.push({ ...it });
    }
    items = next;
  }
  const inside = (d, img) => d.x >= img.x - 2 && d.y >= img.y - 2 && d.x + d.w <= img.x + img.w + 2 && d.y + d.h <= img.y + img.h + 2;
  return items
    .filter((d) => d.w >= minSize && d.h >= minSize && d.parts >= minParts)
    .filter((d) => !(pageArea && (d.w * d.h) / pageArea > 0.85))
    .filter((d) => !images.some((img) => inside(d, img)))
    .map((d) => ({ x: d.x, y: d.y, w: d.w, h: d.h, parts: d.parts, drawing: true }));
}

/** Pictures and drawn diagrams together, numbered top-to-bottom, left-to-right. */
export function pagePictures(images, drawings = []) {
  const all = [...images.map((b) => ({ ...b, kind: "raster" })), ...drawings.map((d) => ({ ...d, kind: "drawing" }))];
  all.sort((p, q) => (Math.abs(p.y - q.y) > 12 ? p.y - q.y : p.x - q.x));
  return all.map((m, i) => ({ ...m, index: i + 1 }));
}
