/**
 * Pen settings kept across launches (js/toolPrefs.js) and box resizing from any handle
 * (js/core/boxResize.js).
 * Run: node tests/tool-prefs-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import {
  COLOR_GRID,
  MAX_FAVORITES,
  MAX_PALETTE,
  STORAGE_KEY,
  addFavorite,
  addPaletteColor,
  currentPen,
  defaultToolPrefs,
  hasFavorite,
  loadToolPrefs,
  normalizeHex,
  normalizeToolPrefs,
  removeFavorite,
  removePaletteColor,
  roleForTool,
  saveToolPrefs,
} from "../js/toolPrefs.js";
import { resizedBox } from "../js/core/boxResize.js";

const { test, finish, assert, assertEq, assertApprox } = createNodeHarness("tool-prefs");

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    raw: map,
  };
}

await test("the picker grid has 40 distinct colors", () => {
  const all = COLOR_GRID.flat();
  assertEq(all.length, 40);
  assertEq(new Set(all).size, 40);
});

await test("pen and highlighter keep separate colors and sizes", () => {
  const d = defaultToolPrefs();
  assertEq(roleForTool("draw"), "draw");
  assertEq(roleForTool("shape"), "draw");
  assertEq(roleForTool("highlight"), "highlight");
  assertEq(roleForTool("note"), "text");
  assertEq(roleForTool("erase"), null);
  assert(d.colors.draw !== d.colors.highlight, "different default colors");
  assert(d.sizes.draw !== d.sizes.highlight, "different default sizes");
});

await test("everything survives a save and reload", () => {
  const storage = memoryStorage();
  let p = defaultToolPrefs();
  p = { ...p, tool: "highlight", eraserSize: 22, eraserMode: "partial" };
  p = { ...p, colors: { ...p.colors, draw: "#2563eb", highlight: "#a3e635" }, sizes: { ...p.sizes, draw: 5, highlight: 20 } };
  p = addPaletteColor(p, "draw", "#123456");
  p = addFavorite(p, { tool: "draw", color: "#2563eb", size: 5 });
  assert(saveToolPrefs(p, storage));
  assert(storage.raw.has(STORAGE_KEY));
  const back = loadToolPrefs(storage);
  assertEq(back.tool, "highlight");
  assertEq(back.colors.draw, "#2563eb");
  assertEq(back.colors.highlight, "#a3e635");
  assertEq(back.sizes.draw, 5);
  assertEq(back.sizes.highlight, 20);
  assertEq(back.eraserSize, 22);
  assertEq(back.eraserMode, "partial");
  assert(back.palettes.draw.includes("#123456"));
  assertEq(back.favorites.length, 1);
  assertEq(back.favorites[0].color, "#2563eb");
});

await test("broken or hostile storage falls back to defaults", () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, "{not json");
  assertEq(loadToolPrefs(storage).tool, "select");
  const p = normalizeToolPrefs({
    tool: "redact",
    colors: { draw: "javascript:alert(1)", highlight: "#FFF" },
    sizes: { draw: 9999, highlight: "x" },
    eraserSize: -5,
    eraserMode: "nope",
    palettes: { draw: ["#zzzzzz", "red"], highlight: "#fff200" },
    favorites: [{ tool: "erase", color: "#000000", size: 2 }, { tool: "draw", color: "not-a-color", size: 2 }, null],
  });
  assertEq(p.tool, "select", "tools that shouldn't reopen start on Select");
  assertEq(p.colors.draw, defaultToolPrefs().colors.draw);
  assertEq(p.colors.highlight, "#ffffff", "#FFF expands");
  assertEq(p.sizes.draw, 96, "size clamps");
  assertEq(p.sizes.highlight, defaultToolPrefs().sizes.highlight);
  assertEq(p.eraserSize, 4);
  assertEq(p.eraserMode, "stroke");
  assertEq(p.palettes.draw.join(), defaultToolPrefs().palettes.draw.join(), "a palette with no valid colors resets");
  assertEq(p.favorites.length, 0);
});

await test("hex input accepts #abc, abc123 and mixed case", () => {
  assertEq(normalizeHex("abc"), "#aabbcc");
  assertEq(normalizeHex("#AbC123"), "#abc123");
  assertEq(normalizeHex(" 112233 "), "#112233");
  assertEq(normalizeHex("#12345"), "");
  assertEq(normalizeHex("red"), "");
});

await test("palettes: add moves to the end without duplicates, remove keeps at least one", () => {
  let p = defaultToolPrefs();
  const first = p.palettes.highlight[0];
  p = addPaletteColor(p, "highlight", first.toUpperCase());
  assertEq(p.palettes.highlight.filter((c) => c === first).length, 1);
  assertEq(p.palettes.highlight.at(-1), first);
  for (let i = 0; i < 30; i += 1) p = addPaletteColor(p, "draw", `#0000${String(i).padStart(2, "0")}`);
  assertEq(p.palettes.draw.length, MAX_PALETTE);
  p = { ...p, palettes: { ...p.palettes, text: ["#111827"] } };
  assertEq(removePaletteColor(p, "text", "#111827").palettes.text.length, 1, "last color stays");
  const before = p.palettes.draw.length;
  assertEq(removePaletteColor(p, "draw", p.palettes.draw[0]).palettes.draw.length, before - 1);
  assert(p.palettes.highlight.length > 0, "other roles untouched");
});

await test("favorites: one per tool+color+size, capped, removable", () => {
  let p = defaultToolPrefs();
  assertEq(currentPen(p, "erase"), null, "only pen and highlighter can be saved");
  const pen = currentPen(p, "draw");
  p = addFavorite(p, pen);
  p = addFavorite(p, { ...pen });
  assertEq(p.favorites.length, 1);
  assert(hasFavorite(p, pen));
  const hl = currentPen(p, "highlight");
  p = addFavorite(p, hl);
  assertEq(p.favorites[1].tool, "highlight");
  for (let i = 0; i < 20; i += 1) p = addFavorite(p, { tool: "draw", color: "#111111", size: i + 1 });
  assertEq(p.favorites.length, MAX_FAVORITES);
  const keep = p.favorites[0];
  p = removeFavorite(p, keep);
  assert(!hasFavorite(p, keep));
});

await test("resize from each handle keeps the opposite side fixed", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  assertEq(JSON.stringify(resizedBox(box, "se", 20, 10)), JSON.stringify({ x: 100, y: 100, w: 220, h: 110 }));
  assertEq(JSON.stringify(resizedBox(box, "nw", 20, 10)), JSON.stringify({ x: 120, y: 110, w: 180, h: 90 }));
  assertEq(JSON.stringify(resizedBox(box, "ne", 20, 10)), JSON.stringify({ x: 100, y: 110, w: 220, h: 90 }));
  assertEq(JSON.stringify(resizedBox(box, "sw", 20, 10)), JSON.stringify({ x: 120, y: 100, w: 180, h: 110 }));
  const e = resizedBox(box, "e", 50, 999);
  assertEq(e.w, 250);
  assertEq(e.h, 100, "side handle leaves height alone");
  const w = resizedBox(box, "w", -40, 0);
  assertEq(w.x, 60);
  assertEq(w.w, 240);
});

await test("resize never goes below the minimum and Shift keeps the shape", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };
  const tiny = resizedBox(box, "nw", 500, 500, { min: 20 });
  assertEq(tiny.w, 20);
  assertEq(tiny.h, 20);
  assertEq(tiny.x, 280, "right edge stays at 300");
  assertEq(tiny.y, 180, "bottom edge stays at 200");
  const kept = resizedBox(box, "se", 100, 0, { keepAspect: true });
  assertEq(kept.w / kept.h, 2);
  assertEq(kept.w, 300);
});

await test("dragging a handle past the page edge stops at the edge without moving the far side", () => {
  const box = { x: 10, y: 10, w: 100, h: 50 };
  const left = resizedBox(box, "w", -30, 0);
  assertEq(left.x, 0);
  assertEq(left.y, 10);
  assertEq(left.w, 110, "right edge stays at 110");
  assertEq(left.h, 50);
  const top = resizedBox(box, "n", 0, -40);
  assertEq(top.y, 0);
  assertEq(top.h, 60, "bottom edge stays at 60");
  const right = resizedBox(box, "se", 900, 900, { maxX: 200, maxY: 100 });
  assertEq(right.w, 190, "stops at maxX");
  assertEq(right.h, 90, "stops at maxY");
  const corner = resizedBox(box, "se", 900, 0, { keepAspect: true, maxX: 200, maxY: 1000 });
  assertApprox(corner.w / corner.h, 2, 1e-9, "Shift still keeps the shape at the edge");
  assert(corner.x + corner.w <= 200 + 1e-9);
  const nw = resizedBox(box, "nw", -50, -50, { keepAspect: true });
  assert(nw.x >= 0 && nw.y >= 0, "Shift + top-left corner stays on the page");
  assertApprox(nw.x + nw.w, 110, 1e-9);
  assertApprox(nw.y + nw.h, 60, 1e-9);
  assertApprox(nw.w / nw.h, 2, 1e-9);
});

finish();
