/**
 * Where the movable edit bar lands and where its popovers open (js/core/editBarLayout.js).
 * Run: node tests/edit-bar-layout-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import {
  DEFAULT_POSITION,
  SNAP_PX,
  edgePreviewRect,
  normalizePosition,
  placeBar,
  placePopover,
  popoverSide,
  pulledOut,
  resolveDrop,
} from "../js/core/editBarLayout.js";

const { test, finish } = createNodeHarness("edit-bar-layout");

const VIEWER = { left: 0, top: 48, right: 1200, bottom: 900 };
const TOP_BAR_BOTTOM = 48;
const bar = (left, top, width = 400, height = 40) => ({ left, top, right: left + width, bottom: top + height });

await test("a short wiggle on the grip is not a drag", ({ assert }) => {
  assert(!pulledOut(3, 4), "5px stays docked");
  assert(!pulledOut(0, 8), "exactly the threshold stays docked");
  assert(pulledOut(6, 6), "8.5px pulls it out");
  assert(pulledOut(-20, 0), "direction doesn't matter");
});

await test("dropping just under the top bar docks it back into the top bar", ({ assertEq }) => {
  assertEq(resolveDrop(bar(300, 60), VIEWER, { topBarBottom: TOP_BAR_BOTTOM }).dock, "topbar");
  assertEq(resolveDrop(bar(300, TOP_BAR_BOTTOM + SNAP_PX), VIEWER, { topBarBottom: TOP_BAR_BOTTOM }).dock, "topbar");
  assertEq(resolveDrop(bar(300, TOP_BAR_BOTTOM + SNAP_PX + 1), VIEWER, { topBarBottom: TOP_BAR_BOTTOM }).dock, "float");
});

await test("the top bar wins over a side edge in the top corner", ({ assertEq }) => {
  assertEq(resolveDrop(bar(2, 70), VIEWER, { topBarBottom: TOP_BAR_BOTTOM }).dock, "topbar");
});

await test("near the bottom, left or right edge it docks there and remembers its center", ({ assertEq }) => {
  const bottom = resolveDrop(bar(300, 830), VIEWER, { topBarBottom: TOP_BAR_BOTTOM });
  assertEq(bottom.dock, "bottom");
  assertEq(bottom.x, 500);
  const left = resolveDrop(bar(20, 400, 40, 300), VIEWER, { topBarBottom: TOP_BAR_BOTTOM });
  assertEq(left.dock, "left");
  assertEq(left.y, 550);
  const right = resolveDrop(bar(1140, 400, 40, 300), VIEWER, { topBarBottom: TOP_BAR_BOTTOM });
  assertEq(right.dock, "right");
});

await test("in a bottom corner the closer edge wins", ({ assertEq }) => {
  // 30px from the left, 10px from the bottom: bottom is closer.
  assertEq(resolveDrop(bar(30, 850, 400, 40), VIEWER, { topBarBottom: TOP_BAR_BOTTOM }).dock, "bottom");
  // 5px from the left, 40px from the bottom: left is closer.
  assertEq(resolveDrop(bar(5, 820, 400, 40), VIEWER, { topBarBottom: TOP_BAR_BOTTOM }).dock, "left");
});

await test("dropped in the middle it floats where it was dropped", ({ assertEq }) => {
  const drop = resolveDrop(bar(300, 400), VIEWER, { topBarBottom: TOP_BAR_BOTTOM });
  assertEq(drop.dock, "float");
  assertEq(drop.x, 300);
  assertEq(drop.y, 400);
});

await test("placed bars stay inside the viewer", ({ assertEq }) => {
  const size = { width: 400, height: 40 };
  assertEq(placeBar({ dock: "bottom", x: 5 }, size, VIEWER, 10).left, 10, "bottom clamps left");
  assertEq(placeBar({ dock: "bottom", x: 5000 }, size, VIEWER, 10).left, 790, "bottom clamps right");
  assertEq(placeBar({ dock: "bottom", x: 600 }, size, VIEWER, 10).top, 850, "bottom sits on the edge");
  const tall = { width: 40, height: 400 };
  assertEq(placeBar({ dock: "left", y: 0 }, tall, VIEWER, 10).top, 58, "left clamps to the top");
  assertEq(placeBar({ dock: "right", y: 500 }, tall, VIEWER, 10).left, 1150, "right sits on the edge");
  const floated = placeBar({ dock: "float", x: -100, y: 2000 }, size, VIEWER, 10);
  assertEq(floated.left, 10, "float clamps x");
  assertEq(floated.top, 850, "float clamps y");
});

await test("saved positions are validated", ({ assertEq }) => {
  assertEq(normalizePosition(null).dock, DEFAULT_POSITION.dock);
  assertEq(normalizePosition({ dock: "top" }).dock, "topbar", "unknown dock falls back");
  assertEq(normalizePosition({ dock: "float", x: "12", y: "nope" }).y, 0);
  assertEq(JSON.stringify(normalizePosition({ dock: "left", y: 30, x: 99 })), JSON.stringify({ dock: "left", y: 30 }));
});

await test("edge preview strip only for edge docks", ({ assert, assertEq }) => {
  assertEq(edgePreviewRect("left", VIEWER, 8).width, 8);
  assertEq(edgePreviewRect("bottom", VIEWER, 8).top, 892);
  assert(edgePreviewRect("float", VIEWER) === null);
  assert(edgePreviewRect("topbar", VIEWER) === null);
});

await test("popovers open toward the page", ({ assertEq }) => {
  const low = { left: 100, top: 800, right: 130, bottom: 830 };
  const high = { left: 100, top: 100, right: 130, bottom: 130 };
  assertEq(popoverSide("topbar", high, 900), "below");
  assertEq(popoverSide("bottom", low, 900), "above");
  assertEq(popoverSide("left", high, 900), "right");
  assertEq(popoverSide("right", high, 900), "left");
  assertEq(popoverSide("float", low, 900), "above");
  assertEq(popoverSide("float", high, 900), "below");
});

await test("popovers flip and stay on screen", ({ assert, assertEq }) => {
  const viewport = { width: 1200, height: 900 };
  const size = { width: 200, height: 300 };
  const nearBottom = { left: 100, top: 820, right: 130, bottom: 850 };
  const below = placePopover("below", nearBottom, size, viewport);
  assert(below.top + size.height <= 900, "flipped above when there's no room below");
  const above = placePopover("above", { left: 100, top: 60, right: 130, bottom: 90 }, size, viewport);
  assertEq(above.top, 96, "flipped below when there's no room above");
  const right = placePopover("right", { left: 1150, top: 200, right: 1190, bottom: 240 }, size, viewport);
  assert(right.left + size.width <= 1192, "right side flips left at the screen edge");
  const centered = placePopover("below", { left: 500, top: 50, right: 540, bottom: 90 }, size, viewport, { align: "center" });
  assertEq(centered.left, 420);
});

finish();
