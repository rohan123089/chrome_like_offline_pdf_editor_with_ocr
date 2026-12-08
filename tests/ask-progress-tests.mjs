/**
 * Shared Ask progress strip.
 * Run: node tests/ask-progress-tests.mjs
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const { test, finish, assert, assertEq } = createNodeHarness("ask-progress");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { mountAskProgress } = await import(pathToFileURL(path.join(root, "js", "core", "askProgress.js")).href);

function fakeHost() {
  const kids = [];
  return {
    querySelector(sel) {
      return kids.find((k) => (sel.startsWith(".") ? k.className === sel.slice(1) : false)) || null;
    },
    append(node) {
      kids.push(node);
    },
    _kids: kids,
  };
}

await test("mountAskProgress records steps and cancel", () => {
  globalThis.document = {
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(),
        className: "",
        hidden: false,
        textContent: "",
        childNodes: [],
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = String(v);
        },
        append(n) {
          this.childNodes.push(n);
        },
        replaceChildren(...n) {
          this.childNodes.length = 0;
          for (const x of n) this.childNodes.push(x);
        },
        removeChild(n) {
          const i = this.childNodes.indexOf(n);
          if (i >= 0) this.childNodes.splice(i, 1);
          return n;
        },
        get firstChild() {
          return this.childNodes[0] || null;
        },
        get children() {
          return this.childNodes;
        },
        onclick: null,
      };
      return el;
    },
  };
  const host = fakeHost();
  const prog = mountAskProgress(host);
  let cancelled = false;
  prog.setCancel(() => {
    cancelled = true;
  });
  prog.step({ step: "search", detail: "heart" });
  prog.step({ step: "answer" });
  const list = host._kids.find((k) => k.className === "askSteps");
  assert(list);
  assertEq(list.childNodes.length, 2);
  const btn = host._kids.find((k) => k.className.includes("askCancelBtn"));
  assert(btn && !btn.hidden);
  btn.onclick();
  assert(cancelled);
  prog.reset();
  assertEq(list.childNodes.length, 0);
});

finish();
