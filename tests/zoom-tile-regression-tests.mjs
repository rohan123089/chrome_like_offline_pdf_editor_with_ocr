/**
 * Zoom tile regression suite — drives the real PdfiumWasmBackend against a fake
 * worker + minimal DOM to catch zoom "mixing" bugs:
 *  - a lower-zoom tile with the same tileX/tileY must never stand in for a
 *    new-zoom tile (it covers a different page region);
 *  - old-zoom tiles must be rescaled in place while new tiles stream in;
 *  - placeholders are dropped only once every needed new-zoom tile has landed.
 */
import { createNodeHarness } from "./node-harness.mjs";

const { test, finish } = createNodeHarness("zoom-tile-regression");

// ─── Minimal DOM ─────────────────────────────────────────────────────────────

const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function parseSelector(sel) {
  const m = /^([a-z]+)?((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i.exec(sel.trim());
  if (!m) throw new Error(`unsupported selector: ${sel}`);
  const classes = (m[2] || "").split(".").filter(Boolean);
  const attrs = [...(m[3] || "").matchAll(/\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)].map(
    (a) => ({ name: a[1], value: a[2] }),
  );
  return { tag: m[1]?.toUpperCase() || null, classes, attrs };
}

class FakeEl {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parent = null;
    this.dataset = {};
    this.style = {};
    this.className = "";
    this.attrs = new Map();
    this.width = 0;
    this.height = 0;
  }
  setAttribute(n, v) {
    if (n.startsWith("data-")) this.dataset[camel(n.slice(5))] = String(v);
    else if (n === "class") this.className = String(v);
    else this.attrs.set(n, String(v));
  }
  getAttribute(n) {
    if (n.startsWith("data-")) return this.dataset[camel(n.slice(5))] ?? null;
    return this.attrs.get(n) ?? null;
  }
  append(c) {
    c.remove();
    c.parent = this;
    this.children.push(c);
  }
  insertBefore(c, ref) {
    c.remove();
    c.parent = this;
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c);
    else this.children.splice(i, 0, c);
  }
  remove() {
    if (!this.parent) return;
    const i = this.parent.children.indexOf(this);
    if (i >= 0) this.parent.children.splice(i, 1);
    this.parent = null;
  }
  set innerHTML(_v) {
    for (const c of [...this.children]) c.remove();
  }
  getContext() {
    return { putImageData: (img) => (this._img = img) };
  }
  matches(sel) {
    const p = parseSelector(sel);
    if (p.tag && p.tag !== this.tagName) return false;
    const cls = this.className.split(/\s+/);
    if (!p.classes.every((c) => cls.includes(c))) return false;
    return p.attrs.every(({ name, value }) => {
      const v = this.getAttribute(name);
      return value === undefined ? v != null : v === value;
    });
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (el) => {
      for (const c of el.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

globalThis.document = { createElement: (t) => new FakeEl(t) };
globalThis.getComputedStyle = () => ({ position: "relative" });
globalThis.ImageData = class {
  constructor(data, width, height) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
};

// ─── Fake Pdfium worker ──────────────────────────────────────────────────────

class FakeWorker {
  static hold = false;
  static last = null;
  constructor() {
    this.held = [];
    this.renders = [];
    this.onmessage = null;
    FakeWorker.last = this;
  }
  postMessage(msg) {
    const reply = () => this.onmessage?.({ data: { id: msg.id, ok: true, result: this.handle(msg) } });
    if (msg.type === "renderTile") {
      this.renders.push(msg);
      if (FakeWorker.hold) {
        this.held.push(reply);
        return;
      }
    }
    setTimeout(reply, 0);
  }
  handle(msg) {
    if (msg.type === "open") return { pages: [{ page: 1, width: 612, height: 792 }] };
    if (msg.type === "renderTile") {
      const buf = new ArrayBuffer(Math.max(4, msg.width * msg.height * 4));
      // Stamp the render scale so tests can tell which zoom produced a bitmap.
      new Uint32Array(buf, 0, 1)[0] = Math.round(msg.scale * 1000);
      return { width: msg.width, height: msg.height, data: buf, key: msg.key };
    }
    return {};
  }
  release() {
    const h = this.held;
    this.held = [];
    for (const r of h) setTimeout(r, 0);
  }
  terminate() {}
}
globalThis.Worker = FakeWorker;

const { createPdfiumWasmBackend } = await import(
  "../js/viewerCore/backends/pdfiumWasmBackend.js"
);
const { parseTileKey } = await import("../js/viewerCore/backends/pdfium/coords.js");

// ─── Helpers ─────────────────────────────────────────────────────────────────

const tick = () => new Promise((r) => setTimeout(r, 0));

async function drain(be, maxTicks = 4000) {
  for (let i = 0; i < maxTicks; i += 1) {
    await tick();
    if (be._scheduler.pendingCount === 0 && be._scheduler.activeCount === 0) {
      await tick();
      if (be._scheduler.pendingCount === 0 && be._scheduler.activeCount === 0) return;
    }
  }
  throw new Error("scheduler did not drain");
}

/** Tile mode by default (the 612×792 test page is far under the whole-page budget). */
async function makeBackend(opts = {}) {
  FakeWorker.hold = false;
  const pagesEl = new FakeEl("div");
  const shell = new FakeEl("div");
  shell.className = "pageShell";
  shell.setAttribute("data-page", "1");
  pagesEl.append(shell);
  const be = createPdfiumWasmBackend({
    host: { pagesEl, viewerEl: { scrollLeft: 0, scrollTop: 0 }, getShell: (p) => (p === 1 ? shell : null) },
    dpr: () => 1,
    workerUrl: "fake://worker",
    wholePageMaxPixels: 0,
    ...opts,
  });
  await be.open({ data: new Uint8Array(8) });
  return { be, shell, worker: FakeWorker.last };
}

const tileCanvases = (shell) => shell.querySelectorAll("canvas[data-tile-key]");
const px = (v) => Number(String(v).replace("px", ""));
const stamp = (entry) => new Uint32Array(entry.data, 0, 1)[0];

// ─── Tests ───────────────────────────────────────────────────────────────────

await test("zoom never reuses a lower-zoom tile for a new-zoom key", async ({ assert, assertEq }) => {
  const { be, worker } = await makeBackend();
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);
  const before = worker.renders.length;
  assert(before > 0, "zoom 1 rendered tiles");

  be.setViewTransform({ scale: 1.8 });
  await be.renderVisibleTiles({ zoom: 1.8, dpr: 1 });
  await drain(be);
  const zoom18 = worker.renders.slice(before).filter((r) => parseTileKey(r.key).zoom === 1.8);
  assert(zoom18.length > 0, "zoom 1.8 tiles went to the worker");

  for (const r of zoom18) {
    const hit = be._cache.get(r.key);
    assert(hit?.data, `cached ${r.key}`);
    assertEq(stamp(hit), 1800, `bitmap for ${r.key} must come from a 1.8 render`);
  }
  await be.destroy();
});

await test("old-zoom tiles rescale in place while new tiles are pending", async ({ assert, assertEq, assertApprox }) => {
  const { be, shell, worker } = await makeBackend();
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);

  const oldCanvases = tileCanvases(shell);
  assert(oldCanvases.length > 1, "zoom 1 painted multiple tiles");
  const probe = oldCanvases.find((c) => px(c.style.left) > 0 && px(c.style.top) > 0) || oldCanvases[1];
  const L = px(probe.style.left);
  const T = px(probe.style.top);
  const W = px(probe.style.width);
  const H = px(probe.style.height);

  FakeWorker.hold = true;
  be.setViewTransform({ scale: 2 });
  assertEq(probe.dataset.stale, "1", "old tile marked stale");
  assertApprox(px(probe.style.left), L * 2, 1e-6, "left scaled");
  assertApprox(px(probe.style.top), T * 2, 1e-6, "top scaled");
  assertApprox(px(probe.style.width), W * 2, 1e-6, "width scaled");
  assertApprox(px(probe.style.height), H * 2, 1e-6, "height scaled");
  assertEq(probe.style.zIndex, "0", "stale tile sits under fresh tiles");

  await be.renderVisibleTiles({ zoom: 2, dpr: 1 });
  for (let i = 0; i < 10; i += 1) await tick();
  assert(probe.parent, "placeholder survives until new tiles land");

  FakeWorker.hold = false;
  worker.release();
  await drain(be);

  const after = tileCanvases(shell);
  assert(after.length > 0, "new tiles painted");
  for (const c of after) {
    assertEq(c.dataset.zoom, "2", "only zoom-2 tiles remain");
    assert(c.dataset.stale !== "1", "no stale placeholders remain");
  }
  assert(!probe.parent, "old placeholder removed once page fully covered");
  await be.destroy();
});

await test("placeholders stay while only some new tiles have landed", async ({ assert }) => {
  const { be, shell, worker } = await makeBackend();
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);

  FakeWorker.hold = true;
  be.setViewTransform({ scale: 1.5 });
  await be.renderVisibleTiles({ zoom: 1.5, dpr: 1 });
  for (let i = 0; i < 10; i += 1) await tick();
  // Release just the first held reply (concurrency lane 1).
  const first = worker.held.shift();
  setTimeout(first, 0);
  for (let i = 0; i < 10; i += 1) await tick();

  const stale = shell.querySelectorAll("canvas[data-stale='1']");
  assert(stale.length > 0, "stale placeholders kept after partial arrival (no holes)");
  const fresh = tileCanvases(shell).filter((c) => c.dataset.stale !== "1");
  assert(fresh.length >= 1, "first fresh tile painted");
  for (const c of fresh) {
    if (c.style.zIndex !== "1") throw new Error("fresh tile must stack above placeholders");
  }
  FakeWorker.hold = false;
  worker.release();
  await drain(be);
  await be.destroy();
});

await test("zooming back restores same-zoom tiles to exact geometry", async ({ assert, assertEq }) => {
  const { be, shell } = await makeBackend();
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);
  const probe = tileCanvases(shell)[1];
  const base = { left: probe.style.left, top: probe.style.top, width: probe.style.width };

  FakeWorker.hold = true;
  be.setViewTransform({ scale: 2 });
  assertEq(probe.dataset.stale, "1");
  be.setViewTransform({ scale: 1 });
  assert(probe.dataset.stale !== "1", "same-zoom tile un-staled");
  assertEq(probe.style.left, base.left);
  assertEq(probe.style.top, base.top);
  assertEq(probe.style.width, base.width);
  assertEq(probe.style.zIndex, "1");
  FakeWorker.hold = false;
  await be.destroy();
});

await test("cache hits blit tiles at their own zoom geometry", async ({ assert, assertEq }) => {
  const { be, shell } = await makeBackend();
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);
  be.setViewTransform({ scale: 2 });
  await be.renderVisibleTiles({ zoom: 2, dpr: 1 });
  await drain(be);
  const renders = FakeWorker.last.renders.length;

  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);
  assertEq(FakeWorker.last.renders.length, renders, "zoom 1 served from cache");
  for (const c of tileCanvases(shell)) {
    assertEq(c.dataset.zoom, "1", "only zoom-1 tiles after returning");
  }
  assert(shell.querySelectorAll("canvas[data-stale='1']").length === 0);
  await be.destroy();
});

// ─── Page shown in one step ──────────────────────────────────────────────────

const hidden = (c) => c.style.visibility === "hidden";

await test("a page under the pixel budget renders as one whole-page bitmap", async ({ assert, assertEq }) => {
  const { be, shell, worker } = await makeBackend({ wholePageMaxPixels: 8_000_000 });
  const preview = new FakeEl("canvas");
  preview.className = "pdfCanvas";
  shell.append(preview);
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);
  assertEq(worker.renders.length, 1, "one render for the whole page");
  assertEq(worker.renders[0].width, 612);
  assertEq(worker.renders[0].height, 792);
  const canvases = tileCanvases(shell);
  assertEq(canvases.length, 1, "one canvas");
  assert(!hidden(canvases[0]), "shown");
  assert(!preview.parent, "low-res stand-in removed once the sharp page is up");
  assertEq(shell.dataset.renderQuality, "full");
  await be.destroy();
});

await test("tiles stay hidden until every visible tile has landed, then show together", async ({ assert }) => {
  const { be, shell, worker } = await makeBackend({ revealTimeoutMs: 10_000 });
  FakeWorker.hold = true;
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  for (let i = 0; i < 10; i += 1) await tick();
  setTimeout(worker.held.shift(), 0);
  for (let i = 0; i < 10; i += 1) await tick();
  const early = tileCanvases(shell);
  assert(early.length >= 1, "first tile drawn");
  assert(early.every(hidden), "nothing shown while the page is incomplete");

  FakeWorker.hold = false;
  worker.release();
  await drain(be);
  const all = tileCanvases(shell);
  assert(all.length > 1, "all tiles drawn");
  assert(!all.some(hidden), "whole page shown together");
  await be.destroy();
});

await test("an incomplete page is shown anyway after the reveal timeout", async ({ assert }) => {
  const { be, shell, worker } = await makeBackend({ revealTimeoutMs: 300 });
  FakeWorker.hold = true;
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  for (let i = 0; i < 10; i += 1) await tick();
  setTimeout(worker.held.shift(), 0);
  for (let i = 0; i < 10; i += 1) await tick();
  assert(tileCanvases(shell).every(hidden), "held back at first");
  await new Promise((r) => setTimeout(r, 400));
  assert(tileCanvases(shell).some((c) => !hidden(c)), "shown after the timeout");
  FakeWorker.hold = false;
  worker.release();
  await drain(be);
  await be.destroy();
});

await test("renders that land after the view moved on are cached, not thrown away", async ({ assert, assertEq }) => {
  const { be, worker } = await makeBackend({ wholePageMaxPixels: 8_000_000 });
  FakeWorker.hold = true;
  be.setViewTransform({ scale: 1 });
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  for (let i = 0; i < 10; i += 1) await tick();
  const key = worker.renders[0].key;
  be.setViewTransform({ scrollY: 500 });
  FakeWorker.hold = false;
  worker.release();
  for (let i = 0; i < 20; i += 1) await tick();
  assert(be._cache.get(key), "stale-generation render kept in the cache");

  const before = worker.renders.length;
  await be.renderVisibleTiles({ zoom: 1, dpr: 1 });
  await drain(be);
  assertEq(worker.renders.length, before, "served from cache, no second render");
  await be.destroy();
});

// ─── Zoom settle anchoring (no jump) ─────────────────────────────────────────

globalThis.window ??= globalThis;
const { recordZoomAnchor, scrollToKeepFocal, capturePageAnchor, restorePageAnchor } = await import(
  "../js/interactiveZoom.js"
);

/**
 * Fake viewer + page stack mirroring #pages CSS: fixed 26px gaps, pages
 * centered in a strip at least as wide as the viewport. `live` scales the whole
 * stack (gaps + centering) like the CSS transform during a gesture.
 */
function makeStack({ pages = 20, baseW = 612, baseH = 792, gap = 26, vw = 800, vh = 600 } = {}) {
  const env = { zoom: 1, live: 1, sl: 0, st: 0 };
  const layout = () => {
    const w = baseW * env.zoom;
    const h = baseH * env.zoom;
    const stripW = Math.max(vw, w);
    return { w, h, stripW, x: (stripW - w) / 2, contentH: pages * h + (pages - 1) * gap };
  };
  const maxScroll = () => {
    const L = layout();
    // Live zoom adds margins so the scaled stack stays scrollable.
    return {
      l: Math.max(0, L.stripW * env.live - vw),
      t: Math.max(0, L.contentH * env.live - vh),
    };
  };
  const viewer = {
    get scrollLeft() {
      return env.sl;
    },
    set scrollLeft(v) {
      env.sl = Math.max(0, Math.min(maxScroll().l, v));
    },
    get scrollTop() {
      return env.st;
    },
    set scrollTop(v) {
      env.st = Math.max(0, Math.min(maxScroll().t, v));
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: vw, bottom: vh, width: vw, height: vh }),
  };
  const shells = [];
  for (let i = 0; i < pages; i += 1) {
    shells.push({
      dataset: { page: String(i + 1) },
      getBoundingClientRect() {
        const L = layout();
        const s = env.live;
        const left = L.x * s - env.sl;
        const top = i * (L.h + gap) * s - env.st;
        return { left, top, width: L.w * s, height: L.h * s, right: left + L.w * s, bottom: top + L.h * s };
      },
    });
  }
  const pagesEl = {
    offsetLeft: 0,
    offsetTop: 0,
    querySelectorAll: () => shells,
    querySelector: (sel) => {
      const m = /data-page="(\d+)"/.exec(sel);
      return m ? shells[Number(m[1]) - 1] || null : null;
    },
  };
  return { env, viewer, pagesEl, layout, gap };
}

await test("settle keeps the pinch focal page point under the cursor (deep page)", async ({ assertApprox, assert }) => {
  const { env, viewer, pagesEl, layout, gap } = makeStack();
  const L1 = layout();
  viewer.scrollTop = 14 * (L1.h + gap) + L1.h / 2 - 300; // middle of page 15
  const cursor = { x: 420, y: 300 };
  const docBefore = capturePageAnchor(pagesEl, cursor.x, cursor.y);
  assert(docBefore.page === 15, "cursor starts on page 15");

  // Live gesture: CSS scale 1.5 while keeping the focal point fixed.
  const focal = recordZoomAnchor(viewer, pagesEl, cursor.x, cursor.y, 1);
  env.live = 1.5;
  scrollToKeepFocal(viewer, pagesEl, focal, 1.5);
  const liveAnchor = capturePageAnchor(pagesEl, cursor.x, cursor.y);
  assertApprox(liveAnchor.fy, docBefore.fy, 1e-6, "live zoom keeps the focal point");

  // Settle: real layout at 1.5 (gaps stay 26px), transform removed.
  env.live = 1;
  env.zoom = 1.5;
  const residual = restorePageAnchor(viewer, pagesEl, liveAnchor);
  const shell = pagesEl.querySelector('[data-page="15"]');
  const r = shell.getBoundingClientRect();
  assertApprox(r.left + liveAnchor.fx * r.width, cursor.x, 0.5, "no horizontal jump");
  assertApprox(r.top + liveAnchor.fy * r.height, cursor.y, 0.5, "no vertical jump");
  assertApprox(residual.dy, 0, 0.5, "no residual vertical offset");
});

await test("old ratio-based settle would jump by the unscaled gaps (documents the bug)", async ({ assert }) => {
  const { env, viewer, pagesEl, layout, gap } = makeStack();
  const L1 = layout();
  viewer.scrollTop = 14 * (L1.h + gap) + L1.h / 2 - 300;
  const focal = recordZoomAnchor(viewer, pagesEl, 420, 300, 1);
  const anchor = capturePageAnchor(pagesEl, 420, 300);
  env.zoom = 1.5;
  // Previous behaviour: content point × ratio.
  scrollToKeepFocal(viewer, pagesEl, { ...focal, x: focal.x * 1.5, y: focal.y * 1.5 }, 1);
  const r = pagesEl.querySelector('[data-page="15"]').getBoundingClientRect();
  const errY = r.top + anchor.fy * r.height - 300;
  assert(Math.abs(errY) > 100, `ratio method is off by ~14 gaps × 0.5 (got ${errY.toFixed(1)}px)`);
});

await test("zoom-out near the top reports a residual instead of drifting", async ({ assert }) => {
  const { env, viewer, pagesEl } = makeStack();
  viewer.scrollTop = 40;
  const focal = recordZoomAnchor(viewer, pagesEl, 400, 300, 1);
  env.live = 0.5;
  const res = scrollToKeepFocal(viewer, pagesEl, focal, 0.5);
  assert(viewer.scrollTop === 0, "scroll clamps at the top");
  assert(res.dy > 0, "positive residual → live translate keeps focal fixed");
});

const report = finish();
if (!report.ok) process.exit(1);
