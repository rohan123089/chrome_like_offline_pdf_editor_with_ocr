/**
 * Underline / strikethrough / squiggly geometry and records (js/core/textMarkup.js).
 * Run: node tests/text-markup-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { isLineMarkup, markupKind, markupPath, markupSvg, markupThickness, normalizeMarkupKind } from "../js/core/textMarkup.js";
import { cleanAnnotation } from "../js/validation.js";
import { defaultToolPrefs, normalizeToolPrefs } from "../js/toolPrefs.js";

const { test, finish } = createNodeHarness("text-markup");

await test("kinds: only highlight records carry a markup kind", ({ assertEq, assert }) => {
  assertEq(markupKind({ type: "highlight" }), "highlight");
  assertEq(markupKind({ type: "highlight", markup: "squiggly" }), "squiggly");
  assertEq(markupKind({ type: "highlight", markup: "bogus" }), "highlight");
  assertEq(markupKind({ type: "drawing", markup: "underline" }), "highlight");
  assert(isLineMarkup({ type: "highlight", markup: "strikeout" }));
  assert(!isLineMarkup({ type: "highlight" }));
  assertEq(normalizeMarkupKind(undefined), "highlight");
});

await test("line width follows the text height within limits", ({ assertEq, assertApprox }) => {
  assertApprox(markupThickness(20), 1.4, 1e-9);
  assertEq(markupThickness(2), 0.6, "never vanishes on tiny text");
  assertEq(markupThickness(200), 3, "never a slab on huge text");
});

await test("underline sits low, strikethrough in the middle, both full width", ({ assertEq, assert }) => {
  const u = markupPath("underline", 100, 20);
  assertEq(u.points.length, 2);
  assertEq(u.points[0][0], 0);
  assertEq(u.points[1][0], 100);
  assert(u.points[0][1] > 16 && u.points[0][1] + u.width / 2 <= 20, "inside the bottom of the box");
  const s = markupPath("strikeout", 100, 20);
  assert(s.points[0][1] > 8 && s.points[0][1] < 13, "through the middle");
  assertEq(markupPath("highlight", 100, 20), null);
});

await test("squiggle zigzags along the bottom and ends exactly at the box edge", ({ assertEq, assert }) => {
  const q = markupPath("squiggly", 100, 20);
  assert(q.points.length > 10, "many teeth");
  assertEq(q.points.at(-1)[0], 100);
  const ys = q.points.map((p) => p[1]);
  assert(Math.min(...ys) > 14, "stays near the bottom");
  assert(Math.max(...ys) + q.width / 2 <= 20 + 1e-9, "stays inside the box");
  const short = markupPath("squiggly", 1, 20);
  assertEq(short.points.at(-1)[0], 1, "a tiny box still ends at its edge");
});

await test("svg: scales with the box and only accepts hex colors", ({ assert, assertEq }) => {
  const svg = markupSvg("underline", 100, 20, "#2563eb");
  assert(svg.includes('viewBox="0 0 100 20"'));
  assert(svg.includes('stroke="#2563eb"'));
  assert(markupSvg("underline", 100, 20, 'red" onload="x').includes('stroke="#dc2626"'), "bad color falls back");
  assertEq(markupSvg("highlight", 100, 20), "");
});

await test("validation keeps real kinds and drops the rest", ({ assertEq }) => {
  const base = { id: "a", type: "highlight", page: 1, x: 1, y: 1, w: 50, h: 12 };
  assertEq(cleanAnnotation({ ...base, markup: "underline" }).markup, "underline");
  assertEq("markup" in cleanAnnotation({ ...base, markup: "highlight" }), false);
  assertEq("markup" in cleanAnnotation({ ...base, markup: "wavy" }), false);
  assertEq("markup" in cleanAnnotation({ id: "b", type: "text", page: 1, markup: "underline" }), false);
});

await test("tool prefs remember the highlighter's mode and line color", ({ assertEq }) => {
  const d = defaultToolPrefs();
  assertEq(d.markup, "highlight");
  assertEq(d.colors.markup, "#dc2626");
  const back = normalizeToolPrefs(JSON.parse(JSON.stringify({ ...d, markup: "squiggly", colors: { ...d.colors, markup: "#2563EB" } })));
  assertEq(back.markup, "squiggly");
  assertEq(back.colors.markup, "#2563eb");
  assertEq(normalizeToolPrefs({ markup: "nope" }).markup, "highlight");
  assertEq("markup" in normalizeToolPrefs({}).sizes, false, "no size for line marks");
  assertEq(normalizeToolPrefs({}).palettes.markup.length > 0, true);
});

finish();
