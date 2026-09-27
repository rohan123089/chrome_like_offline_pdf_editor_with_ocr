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
  hitTestStroke,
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
});

await test("shapeDrawingFromDrag arrow/ellipse", () => {
  const arrow = shapeDrawingFromDrag("arrow", { id: "1", page: 1, stroke: 2 }, { x: 0, y: 0 }, { x: 40, y: 0 });
  assertEq(arrow.shape, "arrow");
  assert(arrow.points.length >= 3);
  const ell = shapeDrawingFromDrag("ellipse", { id: "2", page: 1, stroke: 2 }, { x: 0, y: 0 }, { x: 40, y: 20 });
  assertEq(ell.shape, "ellipse");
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
