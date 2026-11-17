/**
 * Hotkeys: combo parsing, what can be bound, built-in conflicts, and the binding store.
 * Run: node tests/hotkeys-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import {
  BUILT_IN_SHORTCUTS,
  builtInOwner,
  comboForAction,
  comboFromEvent,
  comboProblem,
  normalizeCombo,
  parseBindings,
  withBinding,
  withoutAction,
} from "../js/hotkeys.js";

const { test, finish, assertEq } = createNodeHarness("hotkeys");
const ev = (code, key, mods = {}) => ({ code, key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

try {
  await test("comboFromEvent reads layout-stable keys and ignores bare modifiers", () => {
    assertEq(comboFromEvent(ev("KeyK", "k", { ctrlKey: true, shiftKey: true })), "Ctrl+Shift+K");
    assertEq(comboFromEvent(ev("Digit1", "!", { altKey: true, shiftKey: true })), "Alt+Shift+1");
    assertEq(comboFromEvent(ev("F9", "F9")), "F9");
    assertEq(comboFromEvent(ev("Backslash", "\\", { ctrlKey: true })), "Ctrl+\\");
    assertEq(comboFromEvent(ev("ArrowUp", "ArrowUp", { ctrlKey: true, altKey: true })), "Ctrl+Alt+Up");
    assertEq(comboFromEvent(ev("ControlLeft", "Control", { ctrlKey: true })), "");
    assertEq(comboFromEvent(ev("KeyJ", "j", { metaKey: true })), "Ctrl+J");
  });

  await test("normalizeCombo orders modifiers and accepts loose spellings", () => {
    assertEq(normalizeCombo("shift+ctrl+k"), "Ctrl+Shift+K");
    assertEq(normalizeCombo("Mod+Alt+f9"), "Ctrl+Alt+F9");
    assertEq(normalizeCombo("Ctrl++"), "Ctrl++");
    assertEq(normalizeCombo(""), "");
  });

  await test("comboProblem allows Ctrl/Alt combos and F keys, refuses typing keys and Esc", () => {
    assertEq(comboProblem("Ctrl+Alt+R"), "");
    assertEq(comboProblem("Alt+J"), "");
    assertEq(comboProblem("F9"), "");
    assertEq(comboProblem("Shift+F9"), "");
    assertEq(Boolean(comboProblem("K")), true);
    assertEq(Boolean(comboProblem("Shift+K")), true);
    assertEq(Boolean(comboProblem("Escape")), true);
    assertEq(Boolean(comboProblem("Ctrl+Escape")), true);
    assertEq(Boolean(comboProblem("Alt+Tab")), true);
  });

  await test("built-in shortcuts are recognised and named", () => {
    assertEq(builtInOwner("ctrl+s"), "Save");
    assertEq(builtInOwner("Ctrl+Shift+P"), "Command palette");
    assertEq(builtInOwner("F8"), "Focus mode");
    assertEq(builtInOwner("Ctrl+Alt+R"), "");
    assertEq(BUILT_IN_SHORTCUTS.every((s) => s.combo === normalizeCombo(s.combo)), true);
  });

  await test("withBinding keeps one combo per action and reports what it took over", () => {
    let b = {};
    ({ bindings: b } = withBinding(b, "Ctrl+Alt+R", "btn:rotateBtn", "Rotate"));
    ({ bindings: b } = withBinding(b, "Ctrl+Alt+T", "btn:rotateBtn", "Rotate"));
    assertEq(Object.keys(b).join(","), "Ctrl+Alt+T");
    const res = withBinding(b, "Ctrl+Alt+T", "cmd:comfort", "Comfort");
    assertEq(res.replaced.label, "Rotate");
    assertEq(comboForAction(res.bindings, "cmd:comfort"), "Ctrl+Alt+T");
    assertEq(comboForAction(res.bindings, "btn:rotateBtn"), "");
    assertEq(Object.keys(withoutAction(res.bindings, "cmd:comfort")).length, 0);
  });

  await test("parseBindings drops junk and unbindable combos", () => {
    const raw = JSON.stringify({
      bindings: {
        "alt+shift+n": { action: "cmd:new-plan", label: "New plan" },
        K: { action: "btn:x", label: "X" },
        "Ctrl+Alt+Q": { label: "no action" },
      },
    });
    assertEq(JSON.stringify(parseBindings(raw)), JSON.stringify({ "Alt+Shift+N": { action: "cmd:new-plan", label: "New plan" } }));
    assertEq(JSON.stringify(parseBindings("not json")), "{}");
  });
} finally {
  finish();
}
