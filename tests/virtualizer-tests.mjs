/**
 * Page virtualizer: scroll work once per frame, only nearby pages measured, and pages ahead in
 * the direction of travel kept ready. Also the visible-page lookup, which runs on every scroll.
 */
import { createNodeHarness } from "./node-harness.mjs";

const { test, finish } = createNodeHarness("virtualizer");

const frames = [];
globalThis.requestAnimationFrame = (fn) => frames.push(fn);
globalThis.cancelAnimationFrame = () => {};
const runFrame = () => {
  const due = frames.splice(0);
  for (const fn of due) fn(performance.now());
};

class FakeObserver {
  constructor(cb) {
    this.cb = cb;
    FakeObserver.last = this;
  }
  observe() {}
  disconnect() {}
}
globalThis.IntersectionObserver = FakeObserver;

const { createVirtualizationController } = await import("../js/viewerCore/virtualizationController.js");

const PAGE_H = 1000;

function makeDoc(numPages = 50) {
  let rectReads = 0;
  const listeners = {};
  const viewer = {
    scrollTop: 0,
    addEventListener: (type, fn) => (listeners[type] = fn),
    removeEventListener: () => {},
    getBoundingClientRect: () => ({ top: 0, bottom: 800, left: 0, right: 800 }),
  };
  const shells = Array.from({ length: numPages }, (_, i) => ({
    dataset: { page: String(i + 1) },
    getBoundingClientRect() {
      rectReads += 1;
      const top = i * PAGE_H - viewer.scrollTop;
      return { top, bottom: top + PAGE_H, left: 0, right: 800 };
    },
  }));
  const pagesEl = {
    querySelectorAll: () => shells,
    querySelector: (sel) => {
      const m = /data-page="(\d+)"/.exec(sel);
      return m ? shells[Number(m[1]) - 1] || null : null;
    },
  };
  const mounted = { preview: [], full: [] };
  const v = createVirtualizationController({
    viewer,
    pagesEl,
    bufferPages: 1,
    aheadPages: 2,
    fullSettleMs: 10_000,
    getNumPages: () => numPages,
    mountPreview: async (p) => mounted.preview.push(p),
    mountFull: async (p) => mounted.full.push(p),
    unmountPage: () => {},
  });
  /** Scroll so these pages intersect, firing one scroll event per call. */
  const scrollTo = (top, visible) => {
    viewer.scrollTop = top;
    FakeObserver.last.cb(
      shells.map((s) => ({ target: s, isIntersecting: visible.includes(Number(s.dataset.page)) })),
    );
    listeners.scroll?.();
  };
  return { v, viewer, scrollTo, mounted, reads: () => rectReads, resetReads: () => (rectReads = 0), listeners };
}

await test("many scroll events in one frame do the work once", async ({ assertEq }) => {
  const { v, viewer, listeners, resetReads, reads } = makeDoc();
  v.refresh({ immediate: true });
  runFrame();
  resetReads();
  for (let i = 0; i < 10; i += 1) {
    viewer.scrollTop += 5;
    listeners.scroll();
  }
  assertEq(frames.length, 1, "one frame queued");
  assertEq(reads(), 0, "nothing measured before the frame");
  runFrame();
  v.destroy();
});

await test("ordering measures only the pages it schedules, not every shell", async ({ assert }) => {
  const { v, viewer, listeners, resetReads, reads } = makeDoc(300);
  v.refresh({ immediate: true });
  resetReads();
  viewer.scrollTop = 20 * PAGE_H;
  listeners.scroll();
  runFrame();
  assert(reads() < 20, `read ${reads()} rects (a 300-page doc used to read 300 per scroll)`);
  v.destroy();
});

await test("scrolling down keeps extra pages ahead ready", async ({ assert }) => {
  const { v, scrollTo, mounted } = makeDoc();
  v.refresh({ immediate: true });
  runFrame();
  scrollTo(10 * PAGE_H + 1, [11]);
  runFrame();
  await new Promise((r) => setTimeout(r, 0));
  // Buffer is ±1 (10–12); ahead adds 13 and 14 below, nothing extra above 10.
  assert(mounted.preview.includes(13) && mounted.preview.includes(14), `ahead pages: ${mounted.preview}`);
  assert(!mounted.preview.includes(9), "no extra pages behind");

  mounted.preview.length = 0;
  scrollTo(5 * PAGE_H - 1, [5]);
  runFrame();
  await new Promise((r) => setTimeout(r, 0));
  assert(mounted.preview.includes(3) && mounted.preview.includes(2), `pages above when scrolling up: ${mounted.preview}`);
  v.destroy();
});

const { getVisiblePage, shellsInView } = await import("../js/viewerCore/navigation.js");

await test("the visible page is found without measuring every shell", async ({ assert, assertEq }) => {
  const viewer = { scrollTop: 0, getBoundingClientRect: () => ({ top: 0, bottom: 800, left: 0, right: 800 }) };
  let reads = 0;
  const shells = Array.from({ length: 300 }, (_, i) => ({
    dataset: { page: String(i + 1) },
    getBoundingClientRect() {
      reads += 1;
      const top = i * PAGE_H - viewer.scrollTop;
      return { top, bottom: top + PAGE_H, left: 0, right: 800, width: 800, height: PAGE_H };
    },
  }));
  const host = { viewerEl: viewer, pagesEl: { querySelectorAll: () => shells, querySelector: () => shells[0] } };
  // Page 142 shows its last 300px, page 143 its first 500px.
  viewer.scrollTop = 141 * PAGE_H + 700;
  assertEq(getVisiblePage(host), 143, "page mostly in view");
  assert(reads < 25, `measured ${reads} shells`);
  assertEq(shellsInView(host).list.map((e) => Number(e.shell.dataset.page)).join(","), "142,143", "pages overlapping the viewer");
  viewer.scrollTop = 0;
  assertEq(getVisiblePage(host), 1, "top of the document");
});

const report = finish();
if (!report.ok) process.exit(1);
