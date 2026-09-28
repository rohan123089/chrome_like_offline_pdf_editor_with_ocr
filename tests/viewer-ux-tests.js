import { createHarness } from "./harness.js";
import {
  movePageInOrder,
  computeFitWidthZoom,
  computeFitPageZoom,
  computeCenteredScrollLeft,
  computeShellCenterScrollLeft,
  computeShellScrollTop,
  shouldCenterHorizontally,
  computePreservedScrollTop,
  thumbDisplayLabel,
  createRenderGate,
  appendIfCurrent,
  createLatestOnlyRunner,
  planOpenLibrary,
  resolveProjectMerge,
  overlayTouchActionForTool,
  shouldHideSidebarForLibraryHome,
  resolvePerfTier,
  resolveRenderDpr,
  shouldUseSmoothScroll,
  resolveZoomCommitDelayMs,
  resolveBoardMaxConcurrent,
  resolveViewerMaxConcurrent,
  resolveViewerSettleMs,
  resolveViewerFullSettleMs,
  yieldToMain,
  resolveMostVisiblePage,
  pagePaintOrder,
} from "../js/core/viewerUx.js";
import {
  shouldExpandOutlineDepth,
  DEFAULT_OUTLINE_COLLAPSE_BELOW,
  resolveOutlineDestPage,
  flattenOutlineItems,
} from "../js/viewerCore/outline.js";
import { planHorizontalRecenter } from "../js/viewerCore/openPolicy.js";
import { expandPageBuffer, sizesAtScale, orderPagesByCenterPriority, isFastScrollVelocity } from "../js/viewerCore/pageLayout.js";
import { computePreviewRenderScale } from "../js/viewerCore/pageRenderer.js";
import {
  notePenActivity,
  notePenPointerDown,
  notePenPointerUp,
  clearPalmGuard,
  shouldAcceptInkPointer,
  normalizePressure,
  strokeWidthForPressure,
  shouldIgnorePointerForPinch,
  mapInkPoint,
  maxPointStroke,
  hasActivePenPointer,
} from "../js/core/stylus.js";
import { resolveTabletLike } from "../js/deviceProfile.js";
import {
  createEmptyBoard,
  createColumn,
  pushBoardHistory,
  undoBoard,
  scaleAnnotationList,
  rememberColumnPayload,
  clearDetachedColumnPayloads,
} from "../js/board/boardState.js";
import { boardSpaceFromClient, setHitTestCamera } from "../js/board/hitTest.js";

const out = document.getElementById("out");
const { test, finish, assert, assertEq, assertApprox } = createHarness(out);

await test("movePageInOrder moves a page and leaves others stable", () => {
  const order = movePageInOrder(5, 2, 4);
  assert(order, "should return order");
  assertEq(order.join(","), "0,2,3,1,4", "page 2 (idx1) moves to slot 4");
});

await test("movePageInOrder rejects no-ops and bad input", () => {
  assertEq(movePageInOrder(3, 2, 2), null, "same from/to");
  assertEq(movePageInOrder(3, 0, 2), null, "from too low");
  assertEq(movePageInOrder(3, 2, 9), null, "to too high");
  assertEq(movePageInOrder(0, 1, 2), null, "empty doc");
});

await test("computeFitWidthZoom halves width in two-page mode", () => {
  const one = computeFitWidthZoom(800, 400, { twoPage: false, padding: 8, gap: 26 });
  const two = computeFitWidthZoom(800, 400, { twoPage: true, padding: 8, gap: 26 });
  assert(one > two, "two-page zoom should be smaller so both columns fit");
  assertApprox(one, (800 - 8) / 400, 0.02, "single column fit");
  assertApprox(two, (800 - 8 - 26) / 800, 0.02, "two column fit with gap");
});

await test("resolveMostVisiblePage picks largest vertical overlap", () => {
  const page = resolveMostVisiblePage(
    [
      { page: 1, top: 0, bottom: 200 },
      { page: 2, top: 180, bottom: 500 },
      { page: 3, top: 480, bottom: 800 },
    ],
    100,
    400
  );
  assertEq(page, 2, "page 2 overlaps the viewer band most");
  assertEq(resolveMostVisiblePage([], 0, 100), 1, "empty → 1");
});

await test("computeCenteredScrollLeft centers overflow and no-ops when content fits", () => {
  assertEq(computeCenteredScrollLeft(800, 1000), 0, "fits → no scroll");
  assertEq(computeCenteredScrollLeft(1200, 800), 200, "overflow → mid");
  assertEq(computeCenteredScrollLeft(NaN, 800), 0, "bad scrollWidth");
  assertEq(computeCenteredScrollLeft(1200, NaN), 0, "bad clientWidth");
});

await test("computeShellCenterScrollLeft no-ops when content fits", () => {
  const viewer = {
    scrollLeft: 0,
    scrollWidth: 800,
    clientWidth: 800,
    getBoundingClientRect: () => ({ left: 0, right: 800, width: 800, top: 0, bottom: 600 }),
  };
  const shell = {
    getBoundingClientRect: () => ({ left: 100, right: 500, width: 400, top: 0, bottom: 200 }),
  };
  assertEq(computeShellCenterScrollLeft(viewer, shell), 0, "fits → scrollLeft stays 0");
});

await test("computeShellCenterScrollLeft scrolls to center wide shell", () => {
  const viewer = {
    scrollLeft: 0,
    scrollWidth: 1200,
    clientWidth: 800,
    getBoundingClientRect: () => ({ left: 0, right: 800, width: 800, top: 0, bottom: 600 }),
  };
  // Shell currently flush-left in content box (no padding); want it centered → scroll by 200
  const shell = {
    getBoundingClientRect: () => ({ left: 0, right: 1200, width: 1200, top: 0, bottom: 200 }),
  };
  assertEq(computeShellCenterScrollLeft(viewer, shell), 200, "overflow → mid via shell geometry");
});

await test("pagePaintOrder prioritizes visible page then neighbors", () => {
  assertEq(pagePaintOrder(5, 3).join(","), "3,2,4,1,5");
  assertEq(pagePaintOrder(1, 1).join(","), "1");
  assertEq(pagePaintOrder(0, 1).join(","), "");
});

await test("computePreservedScrollTop keeps relative position across size changes", () => {
  assertEq(computePreservedScrollTop(50, 200, 100, 400, 100), 150, "midpoint scales");
  assertEq(computePreservedScrollTop(0, 200, 100, 400, 100), 0, "top stays top");
  assertEq(computePreservedScrollTop(100, 200, 100, 300, 300), 0, "no overflow → 0");
});

await test("computeFitPageZoom picks the tighter axis", () => {
  const z = computeFitPageZoom(800, 500, 400, 600, { padding: 8 });
  assertApprox(z, Math.min((800 - 8) / 400, (500 - 8) / 600), 0.02, "min of width/height fit");
});

await test("computeFitPageZoom accounts for two-page width", () => {
  const one = computeFitPageZoom(800, 900, 400, 500, { padding: 8, twoPage: false, gap: 26 });
  const two = computeFitPageZoom(800, 900, 400, 500, { padding: 8, twoPage: true, gap: 26 });
  assert(one > two, "two-page fit-page zoom should be smaller");
  assertApprox(two, Math.min((800 - 8 - 26) / 800, (900 - 8) / 500), 0.02, "two-column width budget");
});

await test("thumbDisplayLabel uses display index", () => {
  assertEq(thumbDisplayLabel(1), "Page 1");
  assertEq(thumbDisplayLabel(14), "Page 14");
  assertEq(thumbDisplayLabel(0), "Page 1");
});

await test("render gate invalidates stale generations", () => {
  const gate = createRenderGate();
  const a = gate.bump();
  assert(gate.isCurrent(a), "first token current");
  const b = gate.bump();
  assert(!gate.isCurrent(a), "old token stale after bump");
  assert(gate.isCurrent(b), "new token current");
});

await test("appendIfCurrent blocks stale DOM appends", () => {
  const gate = createRenderGate();
  const token = gate.bump();
  const parent = document.createElement("div");
  const child = document.createElement("div");
  assert(appendIfCurrent(gate, token, parent, child), "fresh append ok");
  assertEq(parent.childNodes.length, 1);
  gate.bump();
  const child2 = document.createElement("div");
  assert(!appendIfCurrent(gate, token, parent, child2), "stale append rejected");
  assertEq(parent.childNodes.length, 1, "stale child not added");
});

await test("createLatestOnlyRunner only keeps latest work", async () => {
  const run = createLatestOnlyRunner();
  const seen = [];
  const p1 = run(async (id, isLatest) => {
    await new Promise((r) => setTimeout(r, 40));
    if (!isLatest()) return "skipped";
    seen.push("a");
    return "a";
  });
  const p2 = run(async (id, isLatest) => {
    if (!isLatest()) return "skipped";
    seen.push("b");
    return "b";
  });
  await p1;
  const last = await p2;
  assert(!seen.includes("a"), "superseded work should not finish side effects");
  assert(seen.includes("b"), "latest work should run");
  assertEq(last.ran, true);
  assertEq(last.result, "b");
});

await test("planOpenLibrary never asks for confirm", () => {
  const dirtyDoc = planOpenLibrary({ isBoardMode: false, hasOpenPdf: true });
  assertEq(dirtyDoc.confirm, false);
  assertEq(dirtyDoc.canContinue, true);
  assert(/Continue editing/i.test(dirtyDoc.message));
  const board = planOpenLibrary({ isBoardMode: true, hasOpenPdf: false });
  assertEq(board.confirm, false);
  assertEq(board.leaveBoard, true);
  assertEq(board.canContinue, true);
  const empty = planOpenLibrary({ isBoardMode: false, hasOpenPdf: false });
  assertEq(empty.canContinue, false);
});

await test("resolveProjectMerge prefers newer savedAt and keeps local over empty Drive", () => {
  const local = { savedAt: "2026-08-07T12:00:00.000Z", annotations: [{ id: "a" }] };
  const driveOlder = { savedAt: "2026-08-06T12:00:00.000Z", annotations: [] };
  const driveNewer = { savedAt: "2026-08-08T12:00:00.000Z", annotations: [{ id: "b" }] };
  assertEq(resolveProjectMerge(local, driveOlder), local);
  assertEq(resolveProjectMerge(local, driveNewer), driveNewer);
  assertEq(resolveProjectMerge(local, { annotations: [] }), local);
});

await test("overlayTouchActionForTool allows pan in select mode", () => {
  assertEq(overlayTouchActionForTool("select"), "pan-x pan-y");
  assertEq(overlayTouchActionForTool("draw"), "none");
  assertEq(overlayTouchActionForTool("redact"), "none");
  assertEq(overlayTouchActionForTool("highlight"), "none");
});

await test("shouldHideSidebarForLibraryHome when library is showing", () => {
  assert(shouldHideSidebarForLibraryHome({ libraryVisible: true, hasPdfDoc: false, isBoardMode: false }));
  assert(shouldHideSidebarForLibraryHome({ libraryVisible: true, hasPdfDoc: true, isBoardMode: false }));
  assert(!shouldHideSidebarForLibraryHome({ libraryVisible: true, hasPdfDoc: false, isBoardMode: true }));
  assert(!shouldHideSidebarForLibraryHome({ libraryVisible: false, hasPdfDoc: false, isBoardMode: false }));
});

await test("resolvePerfTier marks constrained tablets as low", () => {
  assertEq(
    resolvePerfTier({
      hardwareConcurrency: 4,
      deviceMemory: 2,
      isTabletLike: true,
      hasTouch: true,
    }),
    "low",
  );
  assertEq(
    resolvePerfTier({
      hardwareConcurrency: 8,
      deviceMemory: 8,
      isTabletLike: true,
      hasTouch: true,
    }),
    "medium",
  );
  assertEq(resolvePerfTier({ hardwareConcurrency: 12, deviceMemory: 16 }), "high");
});

await test("resolveRenderDpr caps by perf tier", () => {
  assertEq(resolveRenderDpr(3, { perfTier: "high" }), 2.5);
  assertEq(resolveRenderDpr(3, { perfTier: "medium", isTabletLike: true }), 1.5);
  assertEq(resolveRenderDpr(3, { perfTier: "low" }), 1.25);
  assertEq(resolveRenderDpr(1.1, { perfTier: "high" }), 1.1);
});

await test("shouldUseSmoothScroll is off on tablet/low-power", () => {
  assert(!shouldUseSmoothScroll({ perfTier: "medium", isTabletLike: true }));
  assert(!shouldUseSmoothScroll({ prefersReducedMotion: true }));
  assert(shouldUseSmoothScroll({ perfTier: "high" }));
});

await test("resolveZoomCommitDelayMs and board concurrency scale down", () => {
  assertEq(resolveZoomCommitDelayMs({ perfTier: "high" }), 140);
  assertEq(resolveZoomCommitDelayMs({ perfTier: "medium", isTabletLike: true }), 180);
  assertEq(resolveZoomCommitDelayMs({ perfTier: "low" }), 220);
  assertEq(resolveBoardMaxConcurrent({ perfTier: "high" }), 2);
  assertEq(resolveBoardMaxConcurrent({ perfTier: "low" }), 1);
});

await test("yieldToMain resolves", async () => {
  let ran = false;
  await yieldToMain((cb) => {
    ran = true;
    cb();
  });
  assert(ran, "scheduler should run");
});

await test("stylus pressure and palm rejection", () => {
  clearPalmGuard();
  assertEq(normalizePressure({ pointerType: "mouse", pressure: 0 }), 0.5);
  assertEq(normalizePressure({ pointerType: "pen", pressure: 0.8 }), 0.8);
  assert(strokeWidthForPressure(10, 0) < strokeWidthForPressure(10, 1), "firmer press wider");
  assertEq(maxPointStroke([{ x: 0, y: 0, p: 1 }], 4), strokeWidthForPressure(4, 1));

  const mapped = mapInkPoint({ x: 1, y: 2, p: 0.7 }, (pt) => ({ x: pt.x * 2, y: pt.y * 2 }));
  assertEq(mapped.x, 2);
  assertEq(mapped.y, 4);
  assertEq(mapped.p, 0.7);

  assert(shouldAcceptInkPointer({ pointerType: "pen", pointerId: 1, pressure: 0.5 }));
  notePenActivity(500);
  assert(!shouldAcceptInkPointer({ pointerType: "touch", pointerId: 2 }, { now: Date.now() }), "palm blocked");
  assert(shouldIgnorePointerForPinch({ pointerType: "pen" }), "pen not for pinch");
  clearPalmGuard();
  assert(shouldAcceptInkPointer({ pointerType: "touch", pointerId: 2 }));

  // While pen is down, touch is rejected even after activity window would expire.
  notePenPointerDown(9, 0);
  assert(hasActivePenPointer());
  assert(!shouldAcceptInkPointer({ pointerType: "touch", pointerId: 3 }, { now: Date.now() + 10_000 }), "pen-down blocks touch");
  notePenPointerUp(9, 0);
  assert(!hasActivePenPointer());
  clearPalmGuard();
  assert(shouldAcceptInkPointer({ pointerType: "touch", pointerId: 3 }));
});

await test("resolveTabletLike: large iPad vs touch laptop", () => {
  assert(
    resolveTabletLike({
      width: 1366,
      height: 1024,
      hasTouch: true,
      isCoarsePointer: true,
      hasFineHover: false,
      isNarrow: false,
    }),
    "landscape iPad short-edge ≤1024",
  );
  assert(
    resolveTabletLike({
      width: 820,
      height: 1180,
      hasTouch: true,
      isCoarsePointer: true,
      hasFineHover: false,
      isNarrow: true,
    }),
    "portrait iPad narrow",
  );
  assert(
    !resolveTabletLike({
      width: 1280,
      height: 800,
      hasTouch: true,
      isCoarsePointer: false,
      hasFineHover: true,
      isNarrow: false,
    }),
    "fine-hover touch laptop is not tablet",
  );
  assert(
    !resolveTabletLike({
      width: 1920,
      height: 1080,
      hasTouch: false,
      isCoarsePointer: false,
      hasFineHover: true,
      isNarrow: false,
    }),
    "desktop mouse",
  );
});

await test("scaleAnnotationList is camera-only (no geom mutation)", () => {
  const input = [{ id: "a", type: "text", page: 1, x: 10, y: 20, w: 30, h: 40, fontSize: 12 }];
  const scaled = scaleAnnotationList(input, 2);
  assertEq(scaled[0].x, 10, "page-point model must not scale on zoom");
});

await test("board undo restores closed column via detached payload", () => {
  clearDetachedColumnPayloads();
  const board = createEmptyBoard("t");
  const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
  const col = createColumn({
    id: "col-restore",
    pdfName: "doc.pdf",
    pdfBytes: bytes,
    annotations: [{ id: "n1", type: "note", page: 1, x: 1, y: 2, w: 10, h: 10, text: "hi" }],
  });
  board.columns = [col];
  rememberColumnPayload(col);
  pushBoardHistory(board);
  board.columns = [];
  assert(undoBoard(board), "undo should succeed");
  assertEq(board.columns.length, 1, "column restored");
  assertEq(board.columns[0].id, "col-restore");
  assertEq(board.columns[0].annotations.length, 1);
  assert(board.columns[0].pdfBytes, "pdf bytes restored from archive");
  clearDetachedColumnPayloads();
});

await test("boardSpaceFromClient maps client → world through the inverse camera", () => {
  const boardEl = {
    // Board is a fixed viewport now; scroll offsets must be ignored.
    scrollLeft: 10,
    scrollTop: 20,
    getBoundingClientRect: () => ({ left: 100, top: 50, right: 500, bottom: 400 }),
  };
  const identity = boardSpaceFromClient(150, 90, boardEl);
  assertEq(identity.kind, "board");
  assertEq(identity.x, 50, "default camera: client − viewport origin");
  assertEq(identity.y, 40);

  setHitTestCamera(boardEl, { x: 20, y: 10, scale: 2 });
  const panned = boardSpaceFromClient(150, 90, boardEl);
  assertEq(panned.x, 15, "(150 − 100 − 20) / 2");
  assertEq(panned.y, 15, "(90 − 50 − 10) / 2");
});

await test("interactive zoom focal scroll keeps cursor content point stable", async () => {
  const {
    contentPointFromClient,
    scrollToKeepFocal,
    restoreZoomAnchorAfterResize,
    recordZoomAnchor,
  } = await import("../js/interactiveZoom.js");
  const viewer = {
    scrollLeft: 40,
    scrollTop: 10,
    getBoundingClientRect: () => ({ left: 100, top: 50, right: 500, bottom: 400 }),
  };
  const pagesEl = { offsetLeft: 20, offsetTop: 5 };
  const pt = contentPointFromClient(viewer, pagesEl, 180, 90, 1);
  assertEq(pt.x, 100);
  assertEq(pt.y, 45);
  const focal = { ...pt, clientX: 180, clientY: 90 };
  scrollToKeepFocal(viewer, pagesEl, focal, 2);
  assertEq(viewer.scrollLeft, 140);
  assertEq(viewer.scrollTop, 55);
  const pt2 = contentPointFromClient(viewer, pagesEl, 180, 90, 2);
  assertApprox(pt2.x, 100, 0.01, "content x stable under cursor after scale");
  assertApprox(pt2.y, 45, 0.01, "content y stable under cursor after scale");

  // After placeholder resize by 2×, restore old-layout anchor under the cursor.
  viewer.scrollLeft = 0;
  viewer.scrollTop = 0;
  const anchor = recordZoomAnchor(viewer, pagesEl, 180, 90, 1);
  restoreZoomAnchorAfterResize(viewer, pagesEl, anchor, 2);
  const after = contentPointFromClient(viewer, pagesEl, 180, 90, 1);
  assertApprox(after.x, anchor.x * 2, 0.01, "resized content x under cursor");
  assertApprox(after.y, anchor.y * 2, 0.01, "resized content y under cursor");
});

await test("expandPageBuffer includes ±N neighbors", () => {
  const set = expandPageBuffer([5], 20, 2);
  assertEq([...set].sort((a, b) => a - b).join(","), "3,4,5,6,7");
  const edge = expandPageBuffer([1, 20], 20, 2);
  assert(edge.has(1) && edge.has(3) && edge.has(18) && edge.has(20), "clamps at ends");
  assert(!edge.has(0) && !edge.has(21), "no out-of-range pages");
  const one = expandPageBuffer([5], 20, 1);
  assertEq([...one].sort((a, b) => a - b).join(","), "4,5,6", "Phase 4 ±1 prerender");
});

await test("orderPagesByCenterPriority prefers page closest to viewport center", () => {
  const metrics = new Map([
    [1, { top: 0, bottom: 100 }],
    [2, { top: 100, bottom: 200 }],
    [3, { top: 200, bottom: 300 }],
  ]);
  // Viewport center at y=150 → page 2 center is 150
  assertEq(orderPagesByCenterPriority([1, 2, 3], metrics, 150).join(","), "2,1,3");
  assertEq(orderPagesByCenterPriority([3, 1], metrics, 250).join(","), "3,1");
});

await test("isFastScrollVelocity flags flings", () => {
  assert(isFastScrollVelocity(2.0), "fast");
  assert(!isFastScrollVelocity(0.2), "slow");
  assert(!isFastScrollVelocity(1.25), "at threshold not fast");
});

await test("sizesAtScale multiplies base page dimensions", () => {
  const sized = sizesAtScale(
    [
      { page: 1, width: 100, height: 200 },
      { page: 2, width: 80, height: 120 },
    ],
    1.5
  );
  assertApprox(sized[0].width, 150, 0.01);
  assertApprox(sized[0].height, 300, 0.01);
  assertApprox(sized[1].width, 120, 0.01);
});

await test("resolveViewerMaxConcurrent stays in 2–3 range", () => {
  assertEq(resolveViewerMaxConcurrent({ perfTier: "low", isPhoneLike: true }), 2);
  assertEq(resolveViewerMaxConcurrent({ perfTier: "high" }), 3);
  assert(resolveViewerSettleMs({ perfTier: "high" }) > 0, "settle ms positive");
});

await test("two-pass preview scale is cheap and full settle is ~150ms", () => {
  assertApprox(computePreviewRenderScale(1), 0.22, 0.05);
  assertApprox(computePreviewRenderScale(2), 0.35, 0.05, "clamped at high zoom");
  assert(computePreviewRenderScale(0.5) >= 0.2, "floor at low zoom");
  const fullMs = resolveViewerFullSettleMs({ perfTier: "high" });
  assert(fullMs >= 140 && fullMs <= 200, `full settle ~150ms, got ${fullMs}`);
});

await test("shouldCenterHorizontally only allows open/fit/zoom/reset", () => {
  assert(shouldCenterHorizontally("open"));
  assert(shouldCenterHorizontally("fit"));
  assert(shouldCenterHorizontally("zoom"));
  assert(shouldCenterHorizontally("reset"));
  assert(!shouldCenterHorizontally("sidebar"));
  assert(!shouldCenterHorizontally("layout"));
  assert(!shouldCenterHorizontally("resize"));
  assertEq(planHorizontalRecenter("sidebar"), false);
  assertEq(planHorizontalRecenter("fit"), true);
});

await test("computeShellScrollTop uses rect delta minus padding", () => {
  const viewer = {
    scrollTop: 40,
    getBoundingClientRect: () => ({ top: 10, left: 0, bottom: 410, right: 400 }),
  };
  const shell = {
    getBoundingClientRect: () => ({ top: 110, left: 0, bottom: 310, right: 300 }),
  };
  assertEq(computeShellScrollTop(viewer, shell, { paddingTop: 20 }), 120);
  assertEq(computeShellScrollTop(null, shell), 0);
});

await test("outline collapse defaults below depth 2; dest resolve hardens", async () => {
  assertEq(DEFAULT_OUTLINE_COLLAPSE_BELOW, 2);
  assert(shouldExpandOutlineDepth(0));
  assert(shouldExpandOutlineDepth(1));
  assert(!shouldExpandOutlineDepth(2));
  const flat = flattenOutlineItems([{ title: "A", items: [{ title: "B" }] }]);
  assertEq(flat.length, 2);
  assertEq(flat[1].depth, 1);

  const pdfDoc = {
    numPages: 8,
    async getDestination(name) {
      return name === "x" ? [{ num: 1, gen: 0 }, { name: "XYZ" }, null, null, null] : null;
    },
    async getPageIndex(ref) {
      if (ref?.num === 1) return 0;
      throw new Error("bad");
    },
  };
  assertEq(await resolveOutlineDestPage(pdfDoc, "x"), 1);
  assertEq(await resolveOutlineDestPage(pdfDoc, [2, { name: "Fit" }]), 3);
  assertEq(await resolveOutlineDestPage(pdfDoc, null), null);
  assertEq(await resolveOutlineDestPage(pdfDoc, [{ num: 99, gen: 0 }]), null);
});

finish("viewer-ux");
