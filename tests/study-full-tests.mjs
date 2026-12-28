/** Study full screen logic. Run: node tests/study-full-tests.mjs */
import { createNodeHarness } from "./node-harness.mjs";
import { defaultLeft, clampLeft, fullKeyAction, nextRefsState, refsClasses, clampRefsWidth, REFS_MIN, MIN_LEFT, MIN_RIGHT } from "../js/core/studyFull.js";
import { readFileSync } from "node:fs";
const { test, finish, assert, assertEq } = createNodeHarness("study-full");

await test("default left is 40% of the window, within limits", () => {
  assertEq(defaultLeft(1500), 600);
  assertEq(defaultLeft(700), MIN_LEFT);
});
await test("clampLeft keeps both panes usable", () => {
  assertEq(clampLeft(100, 1400), MIN_LEFT);
  assertEq(clampLeft(1300, 1400), 1400 - MIN_RIGHT);
  assertEq(clampLeft(NaN, 1400), MIN_LEFT);
  assertEq(clampLeft(500, 1400), 500);
});
await test("keys: F10 toggles anywhere; Esc and S only in full screen", () => {
  const k = (key, extra = {}) => ({ key, ...extra });
  assertEq(fullKeyAction(k("F10"), { full: false, typing: false }), "toggle");
  assertEq(fullKeyAction(k("F10"), { full: true, typing: true }), "toggle");
  assertEq(fullKeyAction(k("Escape"), { full: false, typing: false }), "");
  assertEq(fullKeyAction(k("Escape"), { full: true, typing: true }), "exit");
  assertEq(fullKeyAction(k("s"), { full: true, typing: false }), "source");
  assertEq(fullKeyAction(k("s"), { full: true, typing: true }), "");
  assertEq(fullKeyAction(k("s"), { full: false, typing: false }), "");
  assertEq(fullKeyAction(k("s", { ctrlKey: true }), { full: true, typing: false }), "");
});
await test("References states: min and wide toggle back to docked; R toggles minimize", () => {
  assertEq(nextRefsState("docked", "wide"), "wide");
  assertEq(nextRefsState("wide", "wide"), "docked");
  assertEq(nextRefsState("docked", "min"), "min");
  assertEq(nextRefsState("min", "toggle"), "docked");
  assertEq(nextRefsState("docked", "toggle"), "min");
  assertEq(refsClasses("wide")["refs-wide"], true);
  assertEq(refsClasses("min")["refs-wide"], false);
  assertEq(fullKeyAction({ key: "r" }, { full: true, typing: false }), "refs");
});
await test("References width: dragged wider, but never past the questions or under the minimum", () => {
  assertEq(clampRefsWidth(900, 1400, 560), 830);
  assertEq(clampRefsWidth(100, 1400, 560), REFS_MIN);
  assertEq(clampRefsWidth(500, 1400, 560), 500);
  assertEq(clampRefsWidth(NaN, 1400, 560), REFS_MIN);
});
await test("bottom sheet: a hidden (mounted) quick-open overlay must not block click-outside / Esc closing", () => {
  const src = readFileSync(new URL("../js/docChromeNavPanel.js", import.meta.url), "utf8");
  assert(src.includes('.homeQO:not(.hidden)'), "overlayOpen only counts a visible quick-open");
  assert(!/querySelector\("\.homeQO"\)/.test(src), "no bare .homeQO check");
  assert(/key !== "Escape" \|\| !open/.test(src), "Esc closes the open sheet");
});
await test("the page has the button, divider and layout rules", () => {
  const html = readFileSync(new URL("../chrome_like_offline_pdf_editor.html", import.meta.url), "utf8");
  assert(!html.includes('id="quizChangeBtn"'), "Change… button is gone: the N notes pill opens the picker");
  for (const needle of ['id="studyFullBtn"', 'id="studyFullResizer"', "body.study-full.study-open #workspace", "body.narrow-ui.study-full #studyPanel", 'id="quizCountBtn"', 'id="quizRefsResizer"']) assert(html.includes(needle), needle);
});
finish();
