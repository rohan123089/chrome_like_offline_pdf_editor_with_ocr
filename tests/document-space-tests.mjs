/**
 * Unit checks for document-space + ink + perf budgets (Phases 1/3/5).
 * Run: node --input-type=module tests/document-space-tests.mjs
 */

import {
  migrateProjectToV5,
  buildV5ProjectData,
  annotationToLayout,
  annotationToPage,
  layoutPointToPage,
  PROJECT_VERSION_V5,
  COORD_SPACE_PAGE_POINTS,
} from "../js/core/documentSpace.js";
import {
  smoothStroke,
  eraseStrokeNearPoint,
  shapeDrawingFromDrag,
  constrainShapeEnd,
  SHAPE_KINDS,
  hitTestStroke,
  annotationIdsUnderEraser,
} from "../js/core/inkTools.js";
import {
  resolvePerfBudgets,
  nearestPyramidZoom,
  pyramidZoomRungs,
} from "../js/core/perfBudgets.js";
import { createTileCache } from "../js/viewerCore/backends/pdfium/tileCache.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

function assertEq(a, b, msg) {
  if (a !== b) throw new Error(`${msg || "eq"}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
}

function assertNear(a, b, msg, eps = 1e-9) {
  if (!Number.isFinite(a) || Math.abs(a - b) > eps) throw new Error(`${msg || "near"}: ${a} !~ ${b}`);
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (e) {
    console.error(`FAIL - ${name}:`, e.message || e);
    process.exitCode = 1;
  }
}

await test("migrate v4 CSS-px project to page points", () => {
  const v4 = {
    version: 4,
    zoom: 2,
    annotations: [{ id: "a", type: "text", page: 1, x: 100, y: 50, w: 40, h: 20, fontSize: 16 }],
  };
  const v5 = migrateProjectToV5(v4);
  assertEq(v5.version, PROJECT_VERSION_V5);
  assertEq(v5.coordSpace, COORD_SPACE_PAGE_POINTS);
  assertEq(v5.annotations[0].x, 50);
  assertEq(v5.annotations[0].fontSize, 8);
});

await test("round-trip layout ↔ page", () => {
  const pageAnn = { id: "1", type: "text", page: 1, x: 10, y: 20, w: 30, h: 40, fontSize: 12 };
  const layout = annotationToLayout(pageAnn, 1.5);
  assertEq(layout.x, 15);
  const back = annotationToPage(layout, 1.5);
  assertEq(back.x, 10);
  assertEq(layoutPointToPage({ x: 30, y: 45 }, 1.5).x, 20);
});

await test("buildV5ProjectData", () => {
  const p = buildV5ProjectData({ pdfName: "a.pdf", annotations: [] });
  assertEq(p.version, 5);
  assertEq(p.coordSpace, "pagePoints");
});

await test("smoothStroke reduces jitter", () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 1 },
    { x: 20, y: 0 },
    { x: 30, y: 1 },
  ];
  const sm = smoothStroke(pts, 1);
  assert(sm.length > pts.length, "smoothed should add points");
});

await test("eraseStrokeNearPoint splits stroke", () => {
  const pts = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 20, y: 0 },
    { x: 30, y: 0 },
    { x: 40, y: 0 },
  ];
  const parts = eraseStrokeNearPoint(pts, { x: 20, y: 0 }, 5);
  assert(parts.length === 2, "expect two remaining segments");
  assert(hitTestStroke(pts, { x: 10, y: 0 }, 3));
  assertNear(parts[0].at(-1).x, 15, "cut lands on the eraser edge");
  assertNear(parts[1][0].x, 25);
});

await test("partial erase trims a long two-point segment (arrow shaft, rectangle side)", () => {
  const shaft = [
    { x: 0, y: 0, p: 0.2 },
    { x: 100, y: 0, p: 0.6 },
  ];
  assert(annotationIdsUnderEraser([{ id: "a", page: 1, type: "drawing", points: shaft, stroke: 2 }], 1, { x: 50, y: 0 }, 4).length === 1);
  const parts = eraseStrokeNearPoint(shaft, { x: 50, y: 0 }, 5);
  assertEq(parts.length, 2, "the middle is cut out");
  assertEq(parts[0][0].x, 0);
  assertNear(parts[0][1].x, 45);
  assertNear(parts[1][0].x, 55);
  assertEq(parts[1][1].x, 100);
  assertNear(parts[0][1].p, 0.38, "pressure interpolates at the cut");
  const tip = eraseStrokeNearPoint(shaft, { x: 100, y: 0 }, 5);
  assertEq(tip.length, 1, "erasing an end trims it");
  assertNear(tip[0][1].x, 95);
  const untouched = eraseStrokeNearPoint(shaft, { x: 50, y: 30 }, 5);
  assertEq(untouched.length, 1);
  assertEq(untouched[0].length, 2, "untouched stroke comes back whole");
  assert(untouched[0][0] === shaft[0] && untouched[0][1] === shaft[1], "same point objects, so the app sees no change");
  assertEq(eraseStrokeNearPoint(shaft, { x: 50, y: 0 }, 80).length, 0, "an eraser bigger than the stroke removes it");
  assertEq(eraseStrokeNearPoint([{ x: 0, y: 0 }], { x: 50, y: 0 }, 5).length, 0);
});

await test("shapeDrawingFromDrag arrow/ellipse", () => {
  const arrow = shapeDrawingFromDrag("arrow", { id: "1", page: 1, stroke: 2 }, { x: 0, y: 0 }, { x: 40, y: 0 });
  assertEq(arrow.shape, "arrow");
  assert(arrow.points.length >= 3);
  const ell = shapeDrawingFromDrag("ellipse", { id: "2", page: 1, stroke: 2 }, { x: 0, y: 0 }, { x: 40, y: 20 });
  assertEq(ell.shape, "ellipse");
});

await test("shapeDrawingFromDrag covers every shape kind with finite bounds", () => {
  for (const kind of SHAPE_KINDS) {
    const d = shapeDrawingFromDrag(kind, { id: kind, page: 1, stroke: 2 }, { x: 10, y: 10 }, { x: 90, y: 50 });
    assertEq(d.shape, kind);
    assert(d.points.length >= 2, `${kind} has points`);
    assert(d.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), `${kind} finite`);
    assert(d.w > 0 && d.h > 0, `${kind} bounds`);
  }
  const rect = shapeDrawingFromDrag("rect", { id: "r", page: 1, stroke: 2 }, { x: 0, y: 0 }, { x: 40, y: 20 });
  assert(rect.points.length > 5, "straight edges are densified for partial erase");
});

await test("annotationIdsUnderEraser hits strokes between sample points, not their empty box", () => {
  const anns = [
    { id: "line", type: "drawing", page: 1, stroke: 2, x: 0, y: 0, w: 100, h: 100, points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] },
    { id: "note", type: "text", page: 1, x: 200, y: 200, w: 50, h: 20 },
    { id: "wm", type: "watermark", page: 1, x: 0, y: 0, w: 600, h: 800 },
    { id: "other", type: "drawing", page: 2, stroke: 2, points: [{ x: 0, y: 0 }, { x: 100, y: 100 }] },
  ];
  assertEq(annotationIdsUnderEraser(anns, 1, { x: 50, y: 52 }, 4).join(), "line");
  assertEq(annotationIdsUnderEraser(anns, 1, { x: 80, y: 20 }, 4).length, 0, "empty corner of the box is a miss");
  assertEq(annotationIdsUnderEraser(anns, 1, { x: 220, y: 210 }, 4).join(), "note");
});

await test("constrainShapeEnd snaps lines to 45° and boxes to squares", () => {
  const line = constrainShapeEnd("line", { x: 0, y: 0 }, { x: 100, y: 8 });
  assert(Math.abs(line.y) < 1e-9 && Math.abs(line.x - Math.hypot(100, 8)) < 1e-9);
  const box = constrainShapeEnd("rect", { x: 0, y: 0 }, { x: -30, y: 10 });
  assertEq(box.x, -30);
  assertEq(box.y, 30);
});

await test("perf budgets expose buffer + cache", () => {
  const high = resolvePerfBudgets({ perfTier: "high" });
  assert(high.bufferPages >= 2);
  assert(high.tileCacheEntries >= 256);
  const rungs = pyramidZoomRungs();
  assert(nearestPyramidZoom(1.2, rungs) <= 1.2);
});

await test("tile cache nearest lower + pruneFarScales", () => {
  const cache = createTileCache({ maxEntries: 32 });
  cache.set("1:0:0:1:1:256", { width: 256, height: 256, data: new ArrayBuffer(4) });
  cache.set("1:0:0:1.414:1:256", { width: 256, height: 256, data: new ArrayBuffer(4) });
  const near = cache.getNearestLower("1:0:0:2:1:256");
  assert(near, "should find lower zoom tile");
  cache.pruneFarScales(1, 1, 1);
  assert(cache.has("1:0:0:1:1:256"));
});

console.log("document-space tests done");
