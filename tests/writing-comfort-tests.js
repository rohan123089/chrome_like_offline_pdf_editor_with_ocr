/**
 * Browser suite for writing comfort CSS-var apply + font stacks.
 */
import { createHarness } from "./harness.js";
import {
  PRESETS,
  applyComfortCssVars,
  clearComfortCache,
  prefsFromPreset,
  resolveFontStack,
  setComfort,
  getComfort,
  resetComfort,
  STORAGE_KEY,
} from "../js/core/writingComfort.js";

const out = document.getElementById("out");
const { test, finish, assert, assertEq, assertApprox } = createHarness(out);

clearComfortCache();
try {
  localStorage.removeItem(STORAGE_KEY);
} catch {
  /* ignore */
}

await test("comfort preset defaults match the design brief", () => {
  assertApprox(PRESETS.comfort.lineHeight, 1.65, 0.001);
  assertEq(PRESETS.comfort.textColor.toLowerCase(), "#2b2620");
  assert(PRESETS.dim.brightness < PRESETS.standard.brightness);
});

await test("applyComfortCssVars writes onto documentElement", () => {
  const root = document.documentElement;
  const prefs = prefsFromPreset("dim", { fontId: "newsreader", fontSizePx: 18 });
  applyComfortCssVars(root, prefs);
  assertEq(root.getAttribute("data-comfort-preset"), "dim");
  assertEq(root.getAttribute("data-comfort-pdf-tint"), "dim");
  const style = getComputedStyle(root);
  // setProperty on style is readable via element.style
  assertEq(root.style.getPropertyValue("--comfort-font-size"), "18px");
  assert(root.style.getPropertyValue("--comfort-font-writing").includes("Newsreader"));
  assertEq(root.style.getPropertyValue("--comfort-brightness"), "0.85");
  void style;
});

await test("resolveFontStack and per-surface persist round-trip", () => {
  assert(resolveFontStack("lora").includes("Lora"));
  setComfort("note", { preset: "comfort", fontSizePx: 19 });
  assertEq(getComfort("note").preset, "comfort");
  assertEq(getComfort("note").fontSizePx, 19);
  resetComfort("note");
  assertEq(getComfort("note").preset, "standard");
});

clearComfortCache();
finish();
