import { createHarness } from "./harness.js";
import {
  movePageInOrder,
  computeFitWidthZoom,
  thumbDisplayLabel,
  createRenderGate,
  appendIfCurrent,
  createLatestOnlyRunner,
  planOpenLibrary,
  overlayTouchActionForTool,
  shouldHideSidebarForLibraryHome,
  resolvePerfTier,
  resolveRenderDpr,
  shouldUseSmoothScroll,
  resolveZoomCommitDelayMs,
  resolveBoardMaxConcurrent,
  yieldToMain,
} from "../js/core/viewerUx.js";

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
  const one = computeFitWidthZoom(870, 400, { twoPage: false, padding: 70 });
  const two = computeFitWidthZoom(870, 400, { twoPage: true, padding: 70 });
  assert(one > two, "two-page zoom should be smaller so both columns fit");
  assertApprox(one, (870 - 70) / 400, 0.02, "single column fit");
  assertApprox(two, (870 - 80) / 800, 0.02, "two column fit");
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
  assert(/kept in session/i.test(dirtyDoc.message));
  const board = planOpenLibrary({ isBoardMode: true, hasOpenPdf: false });
  assertEq(board.confirm, false);
  assertEq(board.leaveBoard, true);
});

await test("overlayTouchActionForTool allows pan in select mode", () => {
  assertEq(overlayTouchActionForTool("select"), "pan-x pan-y");
  assertEq(overlayTouchActionForTool("draw"), "none");
  assertEq(overlayTouchActionForTool("redact"), "none");
  assertEq(overlayTouchActionForTool("highlight"), "pan-x pan-y");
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

finish("viewer-ux");
