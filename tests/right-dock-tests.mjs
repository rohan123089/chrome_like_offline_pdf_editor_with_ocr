/**
 * P2 right dock: AI + Study tabs remember the last tab and fall back when Study refuses.
 * Run: node tests/right-dock-tests.mjs
 */
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const { test, finish, assert, assertEq } = createNodeHarness("right-dock");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { createRightDock } = await import(pathToFileURL(path.join(root, "js", "rightDock.js")).href);

function fakeDom() {
  const makePanel = (id) => ({
    id,
    hidden: true,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: () => null,
    prepend(node) {
      this._tabs = node;
    },
    firstElementChild: null,
    getBoundingClientRect: () => ({ width: 400 }),
  });
  const ai = makePanel("aiPanel");
  const study = makePanel("studyPanel");
  const body = {
    classList: {
      _s: new Set(),
      toggle(n, on) {
        if (on) this._s.add(n);
        else this._s.delete(n);
      },
      contains(n) {
        return this._s.has(n);
      },
    },
    dataset: {},
  };
  globalThis.document = {
    body,
    getElementById: (id) => (id === "aiPanel" ? ai : id === "studyPanel" ? study : null),
    querySelectorAll: () => {
      const out = [];
      for (const p of [ai, study]) {
        for (const c of p._tabs?.childNodes || []) {
          if (c.getAttribute?.("data-dock-tab")) out.push(c);
        }
      }
      return out;
    },
    createElement: (tag) => {
      const el = {
        tagName: tag.toUpperCase(),
        className: "",
        childNodes: [],
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = String(v);
        },
        getAttribute(k) {
          return this.attrs[k];
        },
        append(n) {
          this.childNodes.push(n);
        },
        prepend(n) {
          this.childNodes.unshift(n);
        },
        addEventListener() {},
        classList: { toggle() {} },
        querySelector() {
          return null;
        },
      };
      Object.defineProperty(el, "textContent", {
        set(v) {
          this._text = v;
        },
        get() {
          return this._text;
        },
      });
      return el;
    },
  };
  try {
    localStorage.clear();
  } catch {
    globalThis.localStorage = {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null;
      },
      setItem(k, v) {
        this._m.set(k, String(v));
      },
      clear() {
        this._m.clear();
      },
    };
  }
}

await test("open AI, switch to Study when Study accepts, remember tab", async () => {
  fakeDom();
  let aiOpen = false;
  let studyOpen = false;
  const dock = createRightDock({
    openAi: () => {
      aiOpen = true;
    },
    closeAi: () => {
      aiOpen = false;
    },
    isAiOpen: () => aiOpen,
    openStudy: () => {
      studyOpen = true;
    },
    closeStudy: () => {
      studyOpen = false;
    },
    isStudyOpen: () => studyOpen,
  }).install();
  await dock.open("ai");
  assert(aiOpen && !studyOpen);
  assertEq(dock.tab(), "ai");
  await dock.switchTo("study");
  assert(studyOpen && !aiOpen);
  assertEq(dock.tab(), "study");
  dock.close();
  assert(!aiOpen && !studyOpen);
});

await test("Study refuse keeps AI open", async () => {
  fakeDom();
  let aiOpen = false;
  const dock = createRightDock({
    openAi: () => {
      aiOpen = true;
    },
    closeAi: () => {
      aiOpen = false;
    },
    isAiOpen: () => aiOpen,
    openStudy: () => {},
    closeStudy: () => {},
    isStudyOpen: () => false,
  }).install();
  await dock.open("ai");
  const landed = await dock.switchTo("study");
  assertEq(landed, "ai");
  assert(aiOpen);
  assertEq(dock.tab(), "ai");
});

await test("Study refuse from closed dock does not open AI", async () => {
  fakeDom();
  let aiOpen = false;
  let openAiCalls = 0;
  const dock = createRightDock({
    openAi: () => {
      openAiCalls += 1;
      aiOpen = true;
    },
    closeAi: () => {
      aiOpen = false;
    },
    isAiOpen: () => aiOpen,
    openStudy: () => {},
    closeStudy: () => {},
    isStudyOpen: () => false,
  }).install();
  const landed = await dock.open("study");
  assertEq(landed, "ai");
  assertEq(openAiCalls, 0);
  assert(!aiOpen);
});

finish();
