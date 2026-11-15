import { createNodeHarness } from "./node-harness.mjs";
import { FOCUS_CLASS, apply, canFocus, isOn, set, toggle } from "../js/core/focusMode.js";

const { test, finish, assert, assertEq } = createNodeHarness("focus-mode");

function fakeBody(...classes) {
  const values = new Set(classes);
  return {
    classList: {
      contains: (name) => values.has(name),
      toggle: (name, force) => {
        const next = force === undefined ? !values.has(name) : Boolean(force);
        if (next) values.add(name);
        else values.delete(name);
        return next;
      },
    },
  };
}

await test("focus is available for PDFs and boards away from Home", () => {
  assert(canFocus(fakeBody("has-doc")));
  assert(canFocus(fakeBody("has-doc", "boardMode")));
  assert(!canFocus(fakeBody()));
});

await test("plain Home rejects focus even when a PDF remains loaded", () => {
  const body = fakeBody("has-doc", "libraryHome");
  assertEq(toggle(body), false);
  assertEq(isOn(body), false);
});

await test("a note opened from Home can use focus", () => {
  const body = fakeBody("libraryHome", "note-doc-open");
  assert(canFocus(body));
  assertEq(set(true, body), true);
  assert(body.classList.contains(FOCUS_CLASS));
});

await test("toggle and apply are idempotent", () => {
  const body = fakeBody("has-doc");
  assertEq(toggle(body), true);
  assertEq(toggle(body), false);
  assertEq(apply(true, body), true);
  assertEq(apply(true, body), true);
  assertEq(apply(false, body), false);
  assertEq(isOn(body), false);
});

await test("losing the document clears focus on the next apply", () => {
  const body = fakeBody("has-doc");
  set(true, body);
  body.classList.toggle("has-doc", false);
  assertEq(apply(true, body), false);
  assertEq(isOn(body), false);
});

const summary = finish();
if (!summary.ok) process.exitCode = 1;
