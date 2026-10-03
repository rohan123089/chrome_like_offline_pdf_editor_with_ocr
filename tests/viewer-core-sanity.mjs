/**
 * Wave 0/A import sanity — run with: node tests/viewer-core-sanity.mjs
 * (package.json is "type":"commonjs"; .mjs forces ESM like the browser module graph.)
 */
import {
  planOpenRecenter,
  planHorizontalRecenter,
  createViewerHost,
  flattenOutlineItems,
  expandPageBuffer,
  sizesAtScale,
  computePreviewRenderScale,
  computeCenteredScrollLeft,
  computeShellScrollTop,
  shouldCenterHorizontally,
  createVirtualizationController,
  attachInteractiveZoom,
  scrollToPage,
  waitForPageShell,
  centerViewerHorizontally,
  buildOutline,
  resolveOutlineDestPage,
  shouldExpandOutlineDepth,
  DEFAULT_OUTLINE_COLLAPSE_BELOW,
  pageLocalFromClient,
  clientFromPageLocal,
  contentPointFromClientScroll,
  layoutSizeAtScale,
  hitTestPageAtContentY,
  normalizeOpenSource,
  createPdfJsBackend,
} from "../js/viewerCore/index.js";
import { featureFlags, isFeatureEnabled } from "../js/core/featureFlags.js";

const policy = planOpenRecenter("width");
if (policy.fit !== "width" || !policy.centerOnOpen) throw new Error("planOpenRecenter width failed");

const host = createViewerHost({});
if (typeof host.getShell !== "function") throw new Error("createViewerHost missing getShell");

const flat = flattenOutlineItems([{ title: "A", items: [{ title: "B", items: [{ title: "C" }] }] }]);
if (flat.length !== 3 || flat[2].depth !== 2) throw new Error("flattenOutlineItems failed");

if (computePreviewRenderScale(2) <= 0) throw new Error("computePreviewRenderScale failed");
if (sizesAtScale([{ page: 1, width: 10, height: 20 }], 2)[0].width !== 20) {
  throw new Error("sizesAtScale failed");
}
const buf = expandPageBuffer([2], 5, 1);
if (!buf.has(1) || !buf.has(2) || !buf.has(3) || buf.size !== 3) throw new Error("expandPageBuffer failed");
if (computeCenteredScrollLeft(1000, 400) !== 300) throw new Error("computeCenteredScrollLeft failed");

if (!shouldCenterHorizontally("open") || !shouldCenterHorizontally("fit") || !shouldCenterHorizontally("zoom")) {
  throw new Error("shouldCenterHorizontally should allow open/fit/zoom");
}
if (shouldCenterHorizontally("sidebar") || shouldCenterHorizontally("layout") || shouldCenterHorizontally("resize")) {
  throw new Error("shouldCenterHorizontally must block sidebar/layout/resize");
}
if (planHorizontalRecenter("sidebar") || !planHorizontalRecenter("reset")) {
  throw new Error("planHorizontalRecenter mismatch");
}

{
  const viewer = {
    scrollTop: 100,
    getBoundingClientRect: () => ({ top: 50, left: 0, bottom: 450, right: 400 }),
  };
  const shell = {
    getBoundingClientRect: () => ({ top: 200, left: 0, bottom: 500, right: 300 }),
  };
  // 100 + (200 - 50) - 26 = 224
  const top = computeShellScrollTop(viewer, shell, { paddingTop: 26 });
  if (top !== 224) throw new Error(`computeShellScrollTop expected 224 got ${top}`);
}

if (DEFAULT_OUTLINE_COLLAPSE_BELOW !== 2) throw new Error("collapse below default");
if (!shouldExpandOutlineDepth(0) || !shouldExpandOutlineDepth(1) || shouldExpandOutlineDepth(2)) {
  throw new Error("shouldExpandOutlineDepth depth policy failed");
}

// Hardened dest → page
{
  const pdfDoc = {
    numPages: 10,
    async getDestination(name) {
      if (name === "ch1") return [{ num: 3, gen: 0 }, { name: "XYZ" }, 0, 0, null];
      return null;
    },
    async getPageIndex(ref) {
      if (ref && ref.num === 3) return 2;
      if (typeof ref === "object" && ref.bad) throw new Error("bad ref");
      throw new Error("unknown ref");
    },
  };
  const named = await resolveOutlineDestPage(pdfDoc, "ch1");
  if (named !== 3) throw new Error(`named dest → page 3 got ${named}`);
  const explicit = await resolveOutlineDestPage(pdfDoc, [{ num: 3, gen: 0 }, { name: "Fit" }]);
  if (explicit !== 3) throw new Error(`explicit dest → page 3 got ${explicit}`);
  const byIndex = await resolveOutlineDestPage(pdfDoc, [4, { name: "Fit" }]);
  if (byIndex !== 5) throw new Error(`numeric page index → 5 got ${byIndex}`);
  const bad = await resolveOutlineDestPage(pdfDoc, "missing");
  if (bad !== null) throw new Error("missing dest should be null");
  const boom = await resolveOutlineDestPage(pdfDoc, [{ bad: true }]);
  if (boom !== null) throw new Error("throwing getPageIndex should yield null");
}

// buildOutline: empty + collapse/lazy (no synthetic TOC)
{
  // Node has no DOM; outline.js only needs this element surface.
  const installedShim = typeof globalThis.document === "undefined";
  if (installedShim) {
    class ShimEl {
      constructor(tag) {
        this.tagName = tag.toUpperCase();
        this.children = [];
        this.attrs = {};
        this.dataset = {};
        this.style = {};
        this.hidden = false;
        this.disabled = false;
        this._text = "";
        this._html = "";
        const cls = new Set();
        this.classList = { add: (c) => cls.add(c), contains: (c) => cls.has(c) };
        Object.defineProperty(this, "className", {
          get: () => [...cls].join(" "),
          set: (v) => { cls.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => cls.add(c)); },
        });
      }
      append(...nodes) { this.children.push(...nodes); }
      setAttribute(k, v) { this.attrs[k] = String(v); }
      getAttribute(k) { return this.attrs[k] ?? null; }
      get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
      set textContent(v) { this._text = String(v); this.children = []; }
      get innerHTML() { return this._html; }
      set innerHTML(v) { this._html = String(v); this.children = []; this._text = ""; }
      querySelectorAll(sel) {
        const want = sel.replace(/^\./, "");
        const out = [];
        const walk = (n) => n.children.forEach((c) => { if (c.classList.contains(want)) out.push(c); walk(c); });
        walk(this);
        return out;
      }
    }
    globalThis.document = { createElement: (tag) => new ShimEl(tag) };
  }
  try {
    const el = document.createElement("div");
    const empty = await buildOutline({
      pdfDoc: { async getOutline() { return null; }, numPages: 1 },
      containerEl: el,
    });
    if (!empty.empty || !/No document outline/i.test(el.innerHTML)) {
      throw new Error("empty outline state failed");
    }

    const tree = [
      {
        title: "Ch1",
        dest: [0, { name: "Fit" }],
        items: [
          {
            title: "Sec1",
            dest: [1, { name: "Fit" }],
            items: [
              {
                title: "Leaf",
                dest: [2, { name: "Fit" }],
                items: Array.from({ length: 50 }, (_, i) => ({
                  title: `L${i}`,
                  dest: [2, { name: "Fit" }],
                  items: [],
                })),
              },
            ],
          },
        ],
      },
    ];
    const pdfDoc = {
      numPages: 5,
      async getOutline() {
        return tree;
      },
      async getPageIndex() {
        return 0;
      },
    };
    const box = document.createElement("div");
    const built = await buildOutline({ pdfDoc, containerEl: box, collapseBelow: 2 });
    if (built.empty) throw new Error("outline should not be empty");
    // Depth-2 node "Leaf" starts collapsed → 50 grandchildren not mounted yet.
    if (/L49/.test(box.textContent)) throw new Error("collapsed leaves should not be mounted");
    if (!/Ch1/.test(box.textContent) || !/Sec1/.test(box.textContent) || !/Leaf/.test(box.textContent)) {
      throw new Error("depth 0–2 titles should be visible");
    }
    if (built.count !== 3) throw new Error(`3 rows mounted before expand, got ${built.count}`);

    const twists = box.querySelectorAll(".outlineTwist");
    const leafTwist = twists[2];
    if (leafTwist.getAttribute("aria-expanded") !== "false") throw new Error("Leaf should start collapsed");
    const ev = { preventDefault() {}, stopPropagation() {} };
    leafTwist.onclick(ev);
    if (!/L49/.test(box.textContent)) throw new Error("expanding Leaf should mount its children");
    if (leafTwist.getAttribute("aria-expanded") !== "true") throw new Error("aria-expanded should flip to true");
    leafTwist.onclick(ev);
    const leafKids = box.querySelectorAll(".outlineChildren")[2];
    if (!leafKids.hidden) throw new Error("second click should collapse again");
    leafTwist.onclick(ev);
    if (leafKids.children.length !== 50) throw new Error(`re-expand must not remount twice, got ${leafKids.children.length}`);

    const navigated = [];
    const errors = [];
    const navBox = document.createElement("div");
    await buildOutline({
      pdfDoc: {
        numPages: 5,
        async getOutline() {
          return [
            { title: "Good", dest: [3, { name: "Fit" }], items: [] },
            { title: "Web", url: "https://x.test", dest: null, items: [] },
            { title: "Broken", dest: "nope", items: [] },
          ];
        },
        async getDestination() { return null; },
      },
      containerEl: navBox,
      onNavigate: (p) => navigated.push(p),
      onNavigateError: (m) => errors.push(m),
    });
    const [good, web, broken] = navBox.querySelectorAll(".outlineItem");
    await good.onclick();
    await web.onclick();
    await broken.onclick();
    if (navigated.length !== 1 || navigated[0] !== 4) throw new Error(`Good → page 4, got ${navigated}`);
    if (errors.length !== 2) throw new Error(`URI and broken items should each report an error, got ${errors.length}`);

    const throwBox = document.createElement("div");
    const thrown = await buildOutline({
      pdfDoc: { async getOutline() { throw new Error("corrupt"); } },
      containerEl: throwBox,
    });
    if (!thrown.empty || !/No document outline/i.test(throwBox.innerHTML)) {
      throw new Error("getOutline failure should show the empty state");
    }
  } finally {
    if (installedShim) delete globalThis.document;
  }
}

if (typeof createVirtualizationController !== "function") throw new Error("missing virtualizer");
if (typeof attachInteractiveZoom !== "function") throw new Error("missing attachInteractiveZoom");
if (typeof scrollToPage !== "function" || typeof centerViewerHorizontally !== "function") {
  throw new Error("missing navigation exports");
}
if (typeof waitForPageShell !== "function") throw new Error("missing waitForPageShell");
if (typeof buildOutline !== "function" || typeof resolveOutlineDestPage !== "function") {
  throw new Error("missing outline exports");
}

{
  const kindMod = await import("../js/viewerCore/backendKind.js");
  if (typeof kindMod.resolveViewerBackendKind !== "function") {
    throw new Error("missing resolveViewerBackendKind");
  }
  if (kindMod.resolveViewerBackendKind({ nativeViewer: true }) !== "pdfjs") {
    throw new Error("backendKind pdfjs path broken");
  }
}

// centerViewerHorizontally no-ops for sidebar/layout
{
  let left = 42;
  const fakeHost = createViewerHost({
    viewerEl: {
      get scrollWidth() {
        return 1000;
      },
      get clientWidth() {
        return 400;
      },
      get scrollLeft() {
        return left;
      },
      set scrollLeft(v) {
        left = v;
      },
    },
  });
  centerViewerHorizontally(fakeHost, { reason: "sidebar" });
  if (left !== 42) throw new Error("sidebar recenter must be no-op");
  centerViewerHorizontally(fakeHost, { reason: "fit" });
  if (left !== 300) throw new Error("fit recenter should apply");
}

// ViewerBackend coordinate helpers
{
  const local = pageLocalFromClient(150, 80, { left: 100, top: 50 });
  if (local.x !== 50 || local.y !== 30) throw new Error("pageLocalFromClient failed");
  const client = clientFromPageLocal(50, 30, { left: 100, top: 50 });
  if (client.x !== 150 || client.y !== 80) throw new Error("clientFromPageLocal failed");
  const content = contentPointFromClientScroll(200, 100, { left: 0, top: 0 }, 40, 20, 10, 5, 2);
  // ((200-0+40-10)/2, (100-0+20-5)/2) = (115, 57.5)
  if (content.x !== 115 || content.y !== 57.5) throw new Error("contentPointFromClientScroll failed");
  const sized = layoutSizeAtScale({ width: 100, height: 200 }, 1.5);
  if (sized.width !== 150 || sized.height !== 300) throw new Error("layoutSizeAtScale failed");
  const hit = hitTestPageAtContentY(250, [
    { page: 1, top: 0, height: 200 },
    { page: 2, top: 200, height: 200 },
  ]);
  if (hit !== 2) throw new Error(`hitTestPageAtContentY expected 2 got ${hit}`);
  const src = normalizeOpenSource({ data: new Uint8Array([1]), password: "x" });
  if (!src.data || src.password !== "x") throw new Error("normalizeOpenSource object failed");
  if (normalizeOpenSource("https://example.com/a.pdf").url !== "https://example.com/a.pdf") {
    throw new Error("normalizeOpenSource url string failed");
  }
}

if (featureFlags.nativeViewer !== false) throw new Error("nativeViewer should default false");
if (isFeatureEnabled("nativeViewer")) throw new Error("nativeViewer must be off by default");

// createPdfJsBackend with mock pdf.js (no DOM paint required for open/size/transform)
{
  const pages = [
    { width: 200, height: 300 },
    { width: 200, height: 400 },
  ];
  const mockPdfjs = {
    getDocument() {
      return {
        promise: Promise.resolve({
          numPages: pages.length,
          async getPage(n) {
            const p = pages[n - 1];
            return {
              getViewport({ scale = 1 }) {
                return { width: p.width * scale, height: p.height * scale };
              },
            };
          },
          async destroy() {},
        }),
      };
    },
  };
  const be = createPdfJsBackend({ pdfjsLib: mockPdfjs, host: createViewerHost({}) });
  await be.open(new Uint8Array([37, 80, 68, 70])); // %PDF
  if (be.getPageCount() !== 2) throw new Error("PdfJsBackend page count");
  const base = be.getBasePageSize(1);
  if (!base || base.width !== 200 || base.height !== 300) throw new Error("getBasePageSize");
  be.setViewTransform({ scale: 2 });
  const layout = be.getPageSize(1);
  if (!layout || layout.width !== 400 || layout.height !== 600) throw new Error("getPageSize at scale");
  let painted = 0;
  const unsub = be.subscribePaint(() => {
    painted += 1;
  });
  be.requestPaint({ reason: "test" });
  if (painted < 1) throw new Error("subscribePaint/requestPaint");
  unsub();
  await be.destroy();
}

if (typeof createPdfJsBackend !== "function") throw new Error("missing createPdfJsBackend");

console.log("viewerCore sanity OK");
