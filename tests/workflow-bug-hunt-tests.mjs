/**
 * Workflow / bug-hunt suite — exercises document-space, tiles, ink, zoom camera,
 * project migration, virtualization math, validation, and redact burn prep.
 *
 * Run: node tests/workflow-bug-hunt-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  migrateProjectToV5,
  buildV5ProjectData,
  annotationToLayout,
  annotationToPage,
  layoutPointToPage,
  layoutToPage,
  pageToLayout,
  rotateAnnotationClockwise90,
  scaleAnnotationGeom,
  PROJECT_VERSION_V5,
  COORD_SPACE_PAGE_POINTS,
  safeZoom,
} from "../js/core/documentSpace.js";
import {
  smoothStroke,
  eraseStrokeNearPoint,
  shapeDrawingFromDrag,
  hitTestStroke,
  ellipsePoints,
  arrowPoints,
} from "../js/core/inkTools.js";
import {
  resolvePerfBudgets,
  nearestPyramidZoom,
  pyramidZoomRungs,
} from "../js/core/perfBudgets.js";
import { createTileCache } from "../js/viewerCore/backends/pdfium/tileCache.js";
import { createTileScheduler } from "../js/viewerCore/backends/pdfium/tileScheduler.js";
import {
  tileKey,
  parseTileKey,
  quantizeScale,
  tilesForVisiblePage,
  pageDeviceSize,
  TILE_SIZE,
} from "../js/viewerCore/backends/pdfium/coords.js";
import {
  expandPageBuffer,
  sizesAtScale,
  orderPagesByCenterPriority,
  isFastScrollVelocity,
} from "../js/viewerCore/pageLayout.js";
import {
  computeFitWidthZoom,
  computeFitPageZoom,
  computeCenteredScrollLeft,
  computePreservedScrollTop,
  computeShellCenterScrollLeft,
  shouldCenterHorizontally,
  resolveProjectMerge,
  planOpenLibrary,
  overlayTouchActionForTool,
  pagePaintOrder,
  resolveRenderDpr,
  resolveViewerMaxConcurrent,
  createRenderGate,
  createLatestOnlyRunner,
} from "../js/core/viewerUx.js";
import { planOpenRecenter, planHorizontalRecenter } from "../js/viewerCore/openPolicy.js";
import {
  pageLocalFromClient,
  clientFromPageLocal,
  layoutSizeAtScale,
  hitTestPageAtContentY,
  normalizeOpenSource,
} from "../js/viewerCore/backend.js";
import { computePreviewRenderScale } from "../js/viewerCore/pageRenderer.js";
import { scaleRedactAnnsForBurn } from "../js/core/secureRedact.js";
import { cleanAnnotation, validateImportedProject } from "../js/validation.js";
import { scaleAnnotationList } from "../js/board/boardState.js";
import { mapInkPoint } from "../js/core/stylus.js";

const { test, finish, assert, assertEq, assertApprox } = createNodeHarness("workflow-bug-hunt");

console.log("\n▶ workflow-bug-hunt (node)");

// ─── Document-space camera workflows ─────────────────────────────────────────

await test("zoom camera: annotation geom immutable across zooms", () => {
  const pageAnn = {
    id: "d1",
    type: "drawing",
    page: 1,
    x: 40,
    y: 50,
    w: 100,
    h: 20,
    stroke: 2,
    points: [
      { x: 40, y: 60, p: 0.4 },
      { x: 140, y: 60, p: 0.8 },
    ],
  };
  const at125 = annotationToLayout(pageAnn, 1.25);
  const at200 = annotationToLayout(pageAnn, 2);
  assertApprox(at125.x, 50);
  assertApprox(at200.x, 80);
  // Source never mutates
  assertEq(pageAnn.x, 40);
  assertEq(pageAnn.points[0].x, 40);
  // Round-trip layout → page recovers original
  const back = annotationToPage(at200, 2);
  assertApprox(back.x, 40);
  assertApprox(back.points[1].x, 140);
});

await test("workflow: draw at zoom A, view at zoom B — page point stable", () => {
  // User draws at 150% layout coords, stored as page points
  const layoutStroke = { x: 150, y: 75, w: 60, h: 10, stroke: 4.5, points: [{ x: 150, y: 80 }, { x: 210, y: 80 }] };
  const stored = annotationToPage({ id: "1", type: "drawing", page: 1, ...layoutStroke }, 1.5);
  assertApprox(stored.x, 100);
  assertApprox(stored.stroke, 3);
  // Later open at 75% — layout projection
  const shown = annotationToLayout(stored, 0.75);
  assertApprox(shown.x, 75);
  assertApprox(shown.stroke, 2.25);
});

await test("migrate v3/v4 projects repeatedly is idempotent", () => {
  const v3 = {
    version: 3,
    zoom: 1.25,
    annotations: [{ id: "t", type: "text", page: 1, x: 125, y: 50, w: 100, h: 40, fontSize: 20 }],
  };
  const once = migrateProjectToV5(v3);
  const twice = migrateProjectToV5(once);
  assertEq(once.version, PROJECT_VERSION_V5);
  assertEq(once.coordSpace, COORD_SPACE_PAGE_POINTS);
  assertApprox(once.annotations[0].x, 100);
  assertApprox(once.annotations[0].fontSize, 16);
  assertEq(twice.annotations[0].x, once.annotations[0].x);
  assertEq(twice.annotations[0].fontSize, once.annotations[0].fontSize);
});

await test("migrate missing zoom defaults to 1 (no divide-by-zero / NaN)", () => {
  const raw = {
    version: 4,
    annotations: [{ id: "a", type: "note", page: 2, x: 10, y: 20, w: 30, h: 40 }],
  };
  const v5 = migrateProjectToV5(raw);
  assertEq(v5.annotations[0].x, 10);
  assert(Number.isFinite(v5.annotations[0].w));
});

await test("buildV5 + migrate round-trip preserves page points", () => {
  const anns = [
    { id: "1", type: "text", page: 1, x: 12, y: 34, w: 56, h: 18, fontSize: 11, text: "hi" },
    {
      id: "2",
      type: "drawing",
      page: 1,
      x: 0,
      y: 0,
      w: 40,
      h: 10,
      stroke: 2,
      shape: "arrow",
      points: arrowPoints(0, 5, 40, 5),
    },
  ];
  const proj = buildV5ProjectData({
    pdfName: "lec.pdf",
    pdfFingerprint: "abc",
    zoom: 1.8,
    rotation: 90,
    twoPage: false,
    annotations: anns,
  });
  const again = migrateProjectToV5(proj);
  assertEq(again.annotations[0].x, 12);
  assertEq(again.annotations[1].shape, "arrow");
  assert(again.annotations[1].points.length >= 3);
});

await test("rotate 90° CW then ×4 returns near-original bbox", () => {
  const page = { width: 200, height: 300 };
  let ann = { id: "r", type: "highlight", page: 1, x: 20, y: 40, w: 50, h: 30 };
  for (let i = 0; i < 4; i += 1) {
    const size = i % 2 === 0 ? page : { width: page.height, height: page.width };
    ann = rotateAnnotationClockwise90(ann, size);
  }
  assertApprox(ann.x, 20, 1e-6);
  assertApprox(ann.y, 40, 1e-6);
  assertApprox(ann.w, 50, 1e-6);
  assertApprox(ann.h, 30, 1e-6);
});

await test("safeZoom guards zero/NaN/negative", () => {
  assertEq(safeZoom(0), 1);
  assertEq(safeZoom(-2), 1);
  assertEq(safeZoom(NaN), 1);
  assertEq(safeZoom(undefined), 1);
  assertEq(layoutToPage(100, 0), 100);
  assertEq(pageToLayout(50, NaN), 50);
});

await test("scaleAnnotationGeom factor 1 returns copy without shared points array", () => {
  const pts = [{ x: 1, y: 2 }];
  const ann = { id: "1", type: "drawing", page: 1, x: 0, y: 0, w: 1, h: 1, points: pts };
  const copy = scaleAnnotationGeom(ann, 1);
  assert(copy !== ann);
  assert(copy.points !== pts, "points array is a copy");
  assert(copy.points[0] !== pts[0], "point objects are copies");
  copy.points[0].x = 99;
  assertEq(pts[0].x, 1, "editing the copy leaves the original alone");
});

await test("scaleAnnotationGeom never invents NaN for missing or broken fields", () => {
  const note = scaleAnnotationGeom({ id: "n", type: "note", page: 1, x: 10, y: 20 }, 2);
  assertEq(note.x, 20);
  assertEq(note.y, 40);
  assert(!("w" in note) && !("h" in note), "missing w/h stay missing");
  const junk = scaleAnnotationGeom({ id: "d", type: "drawing", x: "5", y: null, w: 4, h: 4, points: [{ x: 1, y: 1 }, { x: NaN, y: 2 }, null] }, 3);
  assertEq(junk.x, 15, "numeric strings scale");
  assertEq(junk.y, null, "null stays null");
  assertEq(junk.points.length, 1, "broken points dropped");
  assertEq(junk.points[0].x, 3);
  const bad = scaleAnnotationGeom({ x: 1, y: 1, w: 1, h: 1 }, NaN);
  assertEq(bad.w, 1, "a NaN factor is treated as 1");
});

// ─── Ink / shapes ────────────────────────────────────────────────────────────

await test("ink: smooth → erase → hit-test workflow", () => {
  const raw = [
    { x: 0, y: 0, p: 0.3 },
    { x: 5, y: 1, p: 0.5 },
    { x: 10, y: 0, p: 0.5 },
    { x: 15, y: 1, p: 0.6 },
    { x: 20, y: 0, p: 0.4 },
    { x: 25, y: 0, p: 0.4 },
    { x: 30, y: 0, p: 0.4 },
  ];
  const smooth = smoothStroke(raw, 1);
  assert(smooth.length > raw.length);
  assert(hitTestStroke(smooth, { x: 10, y: 0 }, 4));
  const parts = eraseStrokeNearPoint(smooth, { x: 15, y: 0 }, 3);
  assert(parts.length >= 1);
  for (const part of parts) {
    assert(part.length >= 2, "remainder segments need ≥2 points");
  }
});

await test("shapes: arrow and ellipse produce finite page-point bounds", () => {
  const arrow = shapeDrawingFromDrag(
    "arrow",
    { id: "a", page: 1, color: "#f00", stroke: 2 },
    { x: 10, y: 10 },
    { x: 110, y: 60 },
  );
  const ell = shapeDrawingFromDrag(
    "ellipse",
    { id: "e", page: 1, color: "#0f0", stroke: 1.5 },
    { x: 0, y: 0 },
    { x: 80, y: 40 },
  );
  assertEq(arrow.shape, "arrow");
  assertEq(ell.shape, "ellipse");
  assert(Number.isFinite(arrow.w) && arrow.w > 0);
  assert(Number.isFinite(ell.h) && ell.h > 0);
  assert(ellipsePoints(40, 20, 40, 20).length > 8);
  assert(arrowPoints(0, 0, 100, 0).length >= 5);
});

await test("mapInkPoint preserves pressure through geom scale", () => {
  const p = mapInkPoint({ x: 10, y: 20, p: 0.77 }, (pt) => ({ x: pt.x * 2, y: pt.y * 2 }));
  assertEq(p.x, 20);
  assertEq(p.y, 40);
  assertEq(p.p, 0.77);
});

// ─── Tile pyramid / scheduler ────────────────────────────────────────────────

await test("tile cache: multi-zoom pyramid nearest + prune", () => {
  const cache = createTileCache({ maxEntries: 16 });
  const buf = () => new ArrayBuffer(8);
  cache.set(tileKey(1, 0, 0, 1, 1), { width: 256, height: 256, data: buf(), page: 1 });
  cache.set(tileKey(1, 0, 0, 1.414, 1), { width: 256, height: 256, data: buf(), page: 1 });
  cache.set(tileKey(1, 0, 0, 2, 1), { width: 256, height: 256, data: buf(), page: 1 });
  const want = tileKey(1, 0, 0, 1.8, 1);
  const near = cache.getNearestLower(want);
  assert(near, "nearest lower must exist");
  assert(Number(parseTileKey(near.key).zoom) <= 1.8 + 1e-6);
  cache.set(tileKey(1, 0, 0, 1, 2), { width: 256, height: 256, data: buf(), page: 1 });
  cache.pruneFarScales(1, 1, 1);
  assert(cache.has(tileKey(1, 0, 0, 1, 1)), "current zoom rung kept");
  assert(cache.has(tileKey(1, 0, 0, 1.414, 1)), "one √2 rung away kept");
  assert(!cache.has(tileKey(1, 0, 0, 2, 1)), "two rungs away dropped");
  assert(!cache.has(tileKey(1, 0, 0, 1, 2)), "other devicePixelRatio dropped");
  assertEq(cache.size, 2);
});

await test("tile cache LRU evicts oldest beyond maxEntries", () => {
  const cache = createTileCache({ maxEntries: 3 });
  for (let i = 0; i < 5; i += 1) {
    cache.set(`1:${i}:0:1:1:256`, { width: 1, height: 1, data: new ArrayBuffer(4) });
  }
  assertEq(cache.size, 3);
  assert(!cache.has("1:0:0:1:1:256"));
  assert(cache.has("1:4:0:1:1:256"));
});

await test("tile scheduler: bumpGeneration cancels stale in-flight results", async () => {
  const painted = [];
  let resolveSlow;
  const slow = new Promise((r) => {
    resolveSlow = r;
  });
  const scheduler = createTileScheduler({
    concurrency: 1,
    renderTile: async (req, gen) => {
      if (req.key === "slow") {
        await slow;
        return { data: new ArrayBuffer(4), width: 1, height: 1, gen };
      }
      return { data: new ArrayBuffer(4), width: 1, height: 1, gen };
    },
    onTile: (req) => painted.push(req.key),
  });
  scheduler.schedule([{ key: "slow", page: 1 }]);
  const gen2 = scheduler.bumpGeneration("zoom");
  assert(gen2 >= 1);
  scheduler.schedule([{ key: "fast", page: 1 }]);
  resolveSlow({ ok: true });
  await new Promise((r) => setTimeout(r, 30));
  assert(!painted.includes("slow"), "stale slow tile must not paint after bump");
  assert(painted.includes("fast"), "fresh tile after bump should paint");
});

await test("tile scheduler: a stale render finishing doesn't let the same tile render twice", async () => {
  const calls = [];
  const gates = [];
  const scheduler = createTileScheduler({
    concurrency: 2,
    renderTile: (req, gen) => {
      calls.push(`${req.key}@${gen}`);
      return new Promise((resolve) => gates.push(() => resolve({ data: new ArrayBuffer(4), width: 1, height: 1 })));
    },
  });
  scheduler.schedule([{ key: "k", page: 1 }]);
  await Promise.resolve();
  const gen2 = scheduler.bumpGeneration("zoom");
  scheduler.schedule([{ key: "k", page: 1 }]);
  await new Promise((r) => setTimeout(r, 0));
  assertEq(calls.length, 2, "fresh render starts while the stale one is still running");
  gates[0]();
  await new Promise((r) => setTimeout(r, 0));
  scheduler.schedule([{ key: "k", page: 1 }]);
  await new Promise((r) => setTimeout(r, 0));
  assertEq(calls.filter((c) => c === `k@${gen2}`).length, 1, `still one render of k for the current view (${calls.join(", ")})`);
  gates.slice(1).forEach((open) => open());
});

await test("tilesForVisiblePage returns keys with quantized zoom", () => {
  const reqs = tilesForVisiblePage({
    page: 1,
    pageWidthPts: 612,
    pageHeightPts: 792,
    zoom: 1.234567,
    dpr: 2,
    visibleCss: { left: 0, top: 0, right: 400, bottom: 500 },
    padTiles: 1,
  });
  assert(reqs.length > 0, "need at least one tile");
  for (const r of reqs) {
    const parsed = parseTileKey(r.key);
    assertEq(parsed.page, 1);
    assertEq(quantizeScale(1.234567), parsed.zoom);
  }
  const dev = pageDeviceSize(612, 792, 1, 1);
  assertEq(dev.width, 612);
  assertEq(dev.height, 792);
  const hi = pageDeviceSize(612, 792, 1.5, 2);
  assertEq(hi.width, 1836);
  assertEq(hi.height, 2376);
  const all = tilesForVisiblePage({ page: 1, pageWidthPts: 612, pageHeightPts: 792, zoom: 1.5, dpr: 2, padTiles: 0 });
  const cols = Math.ceil(1836 / TILE_SIZE);
  const rows = Math.ceil(2376 / TILE_SIZE);
  assertEq(all.length, cols * rows, "no visible rect: the whole page is tiled");
  const corner = all.find((t) => t.tileX === cols - 1 && t.tileY === rows - 1);
  assertEq(corner.width, 1836 - (cols - 1) * TILE_SIZE, "right-edge tile is cut to the page");
  assertEq(corner.height, 2376 - (rows - 1) * TILE_SIZE, "bottom-edge tile is cut to the page");
  const covered = all.reduce((sum, t) => sum + t.width * t.height, 0);
  assertEq(covered, 1836 * 2376, "tiles cover the page exactly once");
});

await test("perf budgets: low tier tighter than high", () => {
  const low = resolvePerfBudgets({ perfTier: "low", isPhoneLike: true });
  const high = resolvePerfBudgets({ perfTier: "high" });
  assert(low.tileCacheEntries < high.tileCacheEntries);
  assert(low.bufferPages <= high.bufferPages);
  assert(high.bufferPages >= 2);
  const rungs = pyramidZoomRungs();
  assert(nearestPyramidZoom(1.0, rungs) <= 1.0 + 1e-6);
  assert(nearestPyramidZoom(3, rungs) <= 3 + 1e-6);
});

// ─── Virtualization / layout math ────────────────────────────────────────────

await test("expandPageBuffer ±1 and ±2 edges", () => {
  const one = [...expandPageBuffer([5], 20, 1)].sort((a, b) => a - b);
  assertEq(one.join(","), "4,5,6");
  const two = [...expandPageBuffer([1], 10, 2)].sort((a, b) => a - b);
  assertEq(two.join(","), "1,2,3");
  const end = [...expandPageBuffer([10], 10, 2)].sort((a, b) => a - b);
  assertEq(end.join(","), "8,9,10");
});

await test("sizesAtScale + pagePaintOrder prioritize focus", () => {
  const sizes = sizesAtScale(
    [
      { page: 1, width: 100, height: 200 },
      { page: 2, width: 100, height: 200 },
    ],
    1.5,
  );
  assertApprox(sizes[0].width, 150);
  const order = pagePaintOrder(5, 3);
  assertEq(order[0], 3);
  assertEq(order.length, 5);
});

await test("orderPagesByCenterPriority prefers nearer page", () => {
  const ordered = orderPagesByCenterPriority(
    [1, 2, 3],
    {
      1: { top: 0, bottom: 100 },
      2: { top: 110, bottom: 210 },
      3: { top: 220, bottom: 320 },
    },
    160,
  );
  assertEq(ordered[0], 2);
});

await test("fast scroll velocity gate", () => {
  assert(isFastScrollVelocity(2.0, 1.25));
  assert(!isFastScrollVelocity(0.5, 1.25));
});

// ─── Viewer UX / open / fit ──────────────────────────────────────────────────

await test("fit width/page zoom clamps and two-page accounts for gap", () => {
  const w = computeFitWidthZoom(800, 400, { twoPage: false, padding: 0, gap: 0 });
  assertApprox(w, 2, 0.01);
  const two = computeFitWidthZoom(800, 400, { twoPage: true, padding: 0, gap: 20 });
  assert(two < w, "two-page fit should be smaller zoom");
  const page = computeFitPageZoom(600, 800, 400, 500, { padding: 0 });
  assert(page > 0 && page <= 3);
});

await test("scroll preserve + center math", () => {
  assertEq(computeCenteredScrollLeft(2000, 800), 600);
  assertEq(computeCenteredScrollLeft(500, 800), 0);
  const preserved = computePreservedScrollTop(400, 2000, 800, 4000, 800);
  assert(preserved > 400, "taller content should push scroll down proportionally");
  assert(shouldCenterHorizontally("fit"));
  assert(shouldCenterHorizontally("zoom"));
  assert(!shouldCenterHorizontally("sidebar"));
  assert(!shouldCenterHorizontally("scroll"));
});

await test("open recenter policy matrix", () => {
  assertEq(planOpenRecenter("width").fit, "width");
  assert(planOpenRecenter("width").centerOnOpen);
  assertEq(planOpenRecenter("page").fit, "page");
  assertEq(planOpenRecenter("manual").fit, null);
  assert(planOpenRecenter("manual").centerScroll);
  assertEq(planHorizontalRecenter("fit"), true);
  assertEq(planHorizontalRecenter("sidebar"), false);
});

await test("project merge prefers newer savedAt", () => {
  const local = { savedAt: "2026-01-01T00:00:00.000Z", annotations: [{ id: "l" }] };
  const drive = { savedAt: "2026-06-01T00:00:00.000Z", annotations: [{ id: "d" }] };
  const win = resolveProjectMerge(local, drive);
  assertEq(win.annotations[0].id, "d");
  const onlyLocal = resolveProjectMerge(local, null);
  assertEq(onlyLocal.annotations[0].id, "l");
});

await test("overlay touch actions for new shape tools", () => {
  assertEq(overlayTouchActionForTool("arrow"), "none");
  assertEq(overlayTouchActionForTool("ellipse"), "none");
  assertEq(overlayTouchActionForTool("draw"), "none");
  assertEq(overlayTouchActionForTool("select"), "pan-x pan-y");
});

await test("render gate + latest-only runner drop stale work", async () => {
  const gate = createRenderGate();
  const t1 = gate.bump();
  const t2 = gate.bump();
  assert(!gate.isCurrent(t1));
  assert(gate.isCurrent(t2));
  const run = createLatestOnlyRunner();
  let ran = 0;
  const p1 = run(async (_id, isLatest) => {
    await new Promise((r) => setTimeout(r, 25));
    if (isLatest()) ran += 1;
  });
  const p2 = run(async (_id, isLatest) => {
    if (isLatest()) ran += 10;
  });
  await Promise.all([p1, p2]);
  assertEq(ran, 10, "only latest job body should commit");
});

await test("DPR + concurrency caps by tier", () => {
  assertEq(resolveRenderDpr(3, { perfTier: "low", isPhoneLike: true }), 1.25);
  assert(resolveRenderDpr(3, { perfTier: "high" }) <= 2.5);
  assertEq(resolveViewerMaxConcurrent({ perfTier: "low", isPhoneLike: true }), 2);
  assertEq(resolveViewerMaxConcurrent({ perfTier: "high" }), 3);
});

await test("preview render scale stays below full zoom", () => {
  const p = computePreviewRenderScale(2);
  assert(p < 2 && p >= 0.2);
});

// ─── Backend coords ──────────────────────────────────────────────────────────

await test("pageLocal ↔ client round-trip", () => {
  const rect = { left: 100, top: 50, width: 400, height: 600 };
  const local = pageLocalFromClient(150, 80, rect);
  assertApprox(local.x, 50);
  assertApprox(local.y, 30);
  const client = clientFromPageLocal(local.x, local.y, rect);
  assertApprox(client.x, 150);
  assertApprox(client.y, 80);
  const layout = layoutSizeAtScale({ width: 200, height: 300 }, 1.5);
  assertApprox(layout.width, 300);
  assertApprox(layout.height, 450);
});

await test("hitTestPageAtContentY finds page mid-stack", () => {
  const hit = hitTestPageAtContentY(250, [
    { page: 1, top: 0, height: 200 },
    { page: 2, top: 210, height: 200 },
  ]);
  assertEq(hit, 2);
  const stack = [
    { page: 1, top: 0, height: 200 },
    { page: 2, top: 210, height: 200 },
    { page: 3, top: 420, height: 200 },
  ];
  assertEq(hitTestPageAtContentY(202, stack), 1, "gap just below page 1 → page 1, not the last page");
  assertEq(hitTestPageAtContentY(208, stack), 2, "gap just above page 2 → page 2");
  assertEq(hitTestPageAtContentY(-50, stack), 1, "above the first page");
  assertEq(hitTestPageAtContentY(9999, stack), 3, "below the last page");
  assertEq(hitTestPageAtContentY(250, []), null);
  assertEq(hitTestPageAtContentY(NaN, stack), null);
  const open = normalizeOpenSource({ data: new Uint8Array([1, 2]), password: "x" });
  assert(open.data);
  assertEq(open.password, "x");
});

await test("layoutPointToPage used by pointer capture", () => {
  const pt = layoutPointToPage({ x: 90, y: 45, p: 0.5 }, 1.5);
  assertApprox(pt.x, 60);
  assertApprox(pt.y, 30);
  assertEq(pt.p, 0.5);
});

// ─── Validation / board / redact ─────────────────────────────────────────────

await test("validation accepts sticker (regression)", () => {
  const cleaned = cleanAnnotation({ id: "s1", type: "sticker", page: 1, x: 0, y: 0, w: 80, h: 40 });
  assert(cleaned, "sticker must be an allowed annotation type");
  assertEq(cleaned.type, "sticker");
  assertEq(cleaned.covered, true, "covered defaults to true");
  assertEq(cleaned.label, "Tap to reveal");
  assertEq(cleanAnnotation({ ...cleaned, covered: false }).covered, false, "revealed stays revealed");
});

await test("project import: one bad entry does not sink the rest", () => {
  const raw = {
    annotations: [
      null,
      { id: "t", type: "text", page: 1, x: 10, y: 10, w: 100, h: 20, text: 5, bold: 0, italic: "y", align: "left" },
      { id: "d", type: "drawing", page: 2, x: 0, y: 0, w: 50, h: 50, points: [{ x: 1, y: 1 }, null, { x: NaN, y: 2 }, { x: 3, y: 4, p: 0.5 }] },
      { id: "dead", type: "drawing", page: 1, points: [{ x: "a", y: 1 }] },
      { id: "shape", type: "drawing", page: 1, shape: "rect", x: 5, y: 5, w: 30, h: 30 },
      "garbage",
    ],
  };
  const { annotations } = validateImportedProject(raw);
  const cleaned = annotations.map(cleanAnnotation).filter(Boolean);
  assertEq(cleaned.map((a) => a.id).join(","), "t,d,shape");
  const [t, d] = cleaned;
  assertEq(t.text, "5");
  assert(!("bold" in t) && t.italic === true && !("align" in t), "text style flags normalized");
  assertEq(d.points.length, 2, "invalid stroke points dropped");
  assertEq(d.points[1].p, 0.5, "pressure kept");
  assertEq(raw.annotations[2].points.length, 4, "import data not mutated");
  const pts = [{ x: 1, y: 1 }];
  assert(cleanAnnotation({ id: "z", type: "drawing", page: 1, points: pts }).points === pts, "valid points array reused");
});

await test("sw.js precache list only names files that exist", async () => {
  const { readFileSync, existsSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const src = readFileSync(new URL("sw.js", root), "utf8");
  const list = src.slice(src.indexOf("SHELL_URLS"), src.indexOf("];"));
  const urls = [...list.matchAll(/"\.\/([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
  assert(urls.length > 50, `parsed ${urls.length} urls`);
  const missing = urls.filter((u) => !existsSync(new URL(u, root)));
  assertEq(missing.join(", "), "", "cache.addAll fails all-or-nothing on a missing file");
});

await test("sw.js precaches every module the editor imports statically", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
  const cached = new Set([...sw.slice(sw.indexOf("SHELL_URLS"), sw.indexOf("];")).matchAll(/"\.\/([^"]*)"/g)].map((m) => m[1]));
  const seen = new Set();
  const todo = ["js/app.js"];
  while (todo.length) {
    const rel = todo.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    for (const m of src.matchAll(/^\s*(?:import|export)\b[^"'`;]*?\bfrom\s*["'](\.{1,2}\/[^"']+)["']|^\s*import\s*["'](\.{1,2}\/[^"']+)["']/gm)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1] || m[2]));
      if (fs.existsSync(path.join(root, target))) todo.push(target);
    }
  }
  const missing = [...seen].filter((f) => !cached.has(f));
  assertEq(missing.join(", "), "", "modules the offline web app would fail to load");
});

await test("tablet/Pages www/ has every file the pages and modules load", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const os = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const root = fileURLToPath(new URL("../", import.meta.url));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "pe-www-"));
  try {
    execFileSync(process.execPath, [path.join(root, "scripts/prepare-www.cjs")], { env: { ...process.env, PREPARE_WWW_OUT: out }, stdio: "pipe" });
    const missing = new Set();
    const need = (rel, from) => {
      const clean = decodeURIComponent(rel.split(/[?#]/)[0]);
      if (clean && !fs.existsSync(path.join(out, clean))) missing.add(`${clean} (from ${from})`);
    };
    const sw = fs.readFileSync(path.join(root, "sw.js"), "utf8");
    for (const m of sw.slice(sw.indexOf("SHELL_URLS"), sw.indexOf("];")).matchAll(/"\.\/([^"]*)"/g)) need(m[1], "sw.js");
    for (const page of ["chrome_like_offline_pdf_editor.html", "index.html", "note.html", "phone-draw.html"]) {
      const html = fs.readFileSync(path.join(root, page), "utf8");
      for (const m of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
        if (!/^(?:[a-z][\w+.-]*:|#|\/\/)/i.test(m[1])) need(m[1].replace(/^\.\//, ""), page);
      }
    }
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    for (const file of walk(path.join(root, "js")).filter((f) => /\.m?js$/.test(f))) {
      const src = fs.readFileSync(file, "utf8");
      for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g)) {
        const target = path.relative(root, path.resolve(path.dirname(file), m[1]));
        if (!target.startsWith("..")) need(target.split(path.sep).join("/"), path.relative(root, file));
      }
    }
    assertEq([...missing].join(", "), "", "files the APK and Pages builds would 404 on");
    assert(fs.existsSync(path.join(out, "theme.css")), "theme.css (every colour variable) must ship");
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

await test("validation rejects garbage project", () => {
  let threw = false;
  try {
    validateImportedProject({ nope: true });
  } catch {
    threw = true;
  }
  assert(threw);
  const ok = validateImportedProject({ annotations: [], pdfFingerprint: "f" });
  assertEq(ok.annotations.length, 0);
});

await test("board scaleAnnotationList is camera-only no-op", () => {
  const list = [{ id: "a", type: "text", page: 1, x: 5, y: 6, w: 7, h: 8 }];
  const out = scaleAnnotationList(list, 2);
  assertEq(out[0].x, 5);
});

await test("redact burn prep: page-point path uses editorZoom=1", () => {
  const anns = [{ id: "r", type: "redact", page: 1, x: 10, y: 20, w: 30, h: 40 }];
  const scaled = scaleRedactAnnsForBurn(anns, 1, 2);
  assertApprox(scaled[0]._burnX, 20);
  assertApprox(scaled[0]._burnW, 60);
  // Non-redact ignored
  assertEq(scaleRedactAnnsForBurn([{ type: "text" }], 1, 2).length, 0);
});

await test("planOpenLibrary surfaces", () => {
  const a = planOpenLibrary({ isBoardMode: false, hasOpenPdf: false });
  assertEq(a.confirm, false);
  assertEq(a.canContinue, false);
  const b = planOpenLibrary({ isBoardMode: true, hasOpenPdf: false });
  assert(b.leaveBoard);
  assert(b.canContinue);
});

await test("computeShellCenterScrollLeft null-safe", () => {
  assertEq(computeShellCenterScrollLeft(null, null), 0);
});

const report = finish();
if (!report.ok) {
  process.exit(1);
}
