/**
 * Viewer backend workflow tests (Node / no Electron / no WASM render).
 * Run: node tests/viewer-backend-workflow-tests.mjs
 * Also hooked from tests/run-all.cjs (Node phase before Electron suites).
 */
import {
  resolveViewerBackendKind,
  createViewerBackendForFlags,
  layoutSizeAtScale,
  pageLocalFromClient,
  clientFromPageLocal,
  normalizeOpenSource,
  sizesAtScale,
  TILE_SIZE,
  tileKey,
  parseTileKey,
  tileRenderMatrix,
  pageDeviceSize,
  createPdfJsBackend,
  createPdfiumWasmBackend,
  createViewerHost,
  planOpenRecenter,
} from "../js/viewerCore/index.js";
import { featureFlags, isFeatureEnabled, setFeatureFlag, applyDesktopPdfiumFlags } from "../js/core/featureFlags.js";

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

function test(name, fn) {
  try {
    const ret = fn();
    if (ret && typeof ret.then === "function") {
      return ret.then(
        () => {
          passed += 1;
          console.log(`  ✔ ${name}`);
        },
        (err) => {
          failed += 1;
          console.error(`  ✖ ${name}: ${err?.message || err}`);
        },
      );
    }
    passed += 1;
    console.log(`  ✔ ${name}`);
    return Promise.resolve();
  } catch (err) {
    failed += 1;
    console.error(`  ✖ ${name}: ${err?.message || err}`);
    return Promise.resolve();
  }
}

async function run() {
  console.log("\n▶ viewer-backend-workflow (node)");

  // --- 1. Backend selection ---
  await test("flags default → legacy (no nativeViewer)", () => {
    assert(featureFlags.nativeViewer === false, "nativeViewer default false");
    assert(featureFlags.pdfiumViewer === false, "pdfiumViewer default false");
    assert(!isFeatureEnabled("nativeViewer"), "isFeatureEnabled nativeViewer");
    assert(resolveViewerBackendKind(featureFlags) === "legacy", "kind legacy");
  });

  await test("nativeViewer only → pdfjs", () => {
    assert(resolveViewerBackendKind({ nativeViewer: true, pdfiumViewer: false }) === "pdfjs");
  });

  await test("nativeViewer + pdfiumViewer → pdfium", () => {
    assert(resolveViewerBackendKind({ nativeViewer: true, pdfiumViewer: true }) === "pdfium");
  });

  await test("pdfiumViewer alone (native off) still legacy", () => {
    assert(resolveViewerBackendKind({ nativeViewer: false, pdfiumViewer: true }) === "legacy");
  });

  await test("createViewerBackendForFlags uses factories (mocked)", () => {
    const calls = { pdfjs: 0, pdfium: 0 };
    const factories = {
      createPdfJs: (opts) => {
        calls.pdfjs += 1;
        return { kind: "pdfjs", opts };
      },
      createPdfium: (opts) => {
        calls.pdfium += 1;
        return { kind: "pdfium", opts };
      },
    };
    assert(createViewerBackendForFlags({ nativeViewer: false }, factories) === null, "legacy null");
    assert(calls.pdfjs === 0 && calls.pdfium === 0, "legacy no factory call");

    const js = createViewerBackendForFlags({ nativeViewer: true }, factories, { host: 1 });
    assert(js?.kind === "pdfjs" && calls.pdfjs === 1, "pdfjs factory");
    assert(js.opts.host === 1, "common opts passed");

    const pd = createViewerBackendForFlags(
      { nativeViewer: true, pdfiumViewer: true },
      factories,
      { a: 2 },
    );
    assert(pd?.kind === "pdfium" && calls.pdfium === 1, "pdfium factory");
  });

  await test("setFeatureFlag toggles selection kind", () => {
    const prevN = featureFlags.nativeViewer;
    const prevP = featureFlags.pdfiumViewer;
    try {
      setFeatureFlag("nativeViewer", true);
      setFeatureFlag("pdfiumViewer", false);
      assert(resolveViewerBackendKind(featureFlags) === "pdfjs");
      setFeatureFlag("pdfiumViewer", true);
      assert(resolveViewerBackendKind(featureFlags) === "pdfium");
      setFeatureFlag("nativeViewer", false);
      assert(resolveViewerBackendKind(featureFlags) === "legacy");
    } finally {
      setFeatureFlag("nativeViewer", prevN);
      setFeatureFlag("pdfiumViewer", prevP);
    }
  });

  await test("applyDesktopPdfiumFlags: Electron on, browser off, opt-out", () => {
    const prevN = featureFlags.nativeViewer;
    const prevP = featureFlags.pdfiumViewer;
    const mem = new Map();
    const storage = {
      getItem: (k) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
    };
    try {
      setFeatureFlag("nativeViewer", false);
      setFeatureFlag("pdfiumViewer", false);
      assert(applyDesktopPdfiumFlags({ isElectron: false, search: "", storage }) === false);
      assert(featureFlags.nativeViewer === false && featureFlags.pdfiumViewer === false);

      assert(applyDesktopPdfiumFlags({ isElectron: true, search: "", storage }) === true);
      assert(featureFlags.nativeViewer === true && featureFlags.pdfiumViewer === true);

      setFeatureFlag("nativeViewer", false);
      setFeatureFlag("pdfiumViewer", false);
      mem.set("pdfEditor.pdfiumOptOut", "1");
      assert(applyDesktopPdfiumFlags({ isElectron: true, search: "", storage }) === false);

      mem.delete("pdfEditor.pdfiumOptOut");
      assert(applyDesktopPdfiumFlags({ isElectron: false, search: "?pdfium=1", storage }) === true);
      assert(applyDesktopPdfiumFlags({ isElectron: true, search: "?pdfium=0", storage }) === false);
    } finally {
      setFeatureFlag("nativeViewer", prevN);
      setFeatureFlag("pdfiumViewer", prevP);
    }
  });

  // --- 2. Coords / tile key / Y-flip ---
  await test("tileKey round-trip + quantize", () => {
    const key = tileKey(5, 2, 3, 1.23456, 2);
    const p = parseTileKey(key);
    assert(p.page === 5 && p.tileX === 2 && p.tileY === 3, "indices");
    assert(p.zoom === 1.235 && p.dpr === 2 && p.tileSize === TILE_SIZE, "scales");
  });

  await test("tileRenderMatrix uses positive-d scale (no double Y-flip)", () => {
    // Empirically FPDF_RenderPageBitmapWithMatrix matches top-left Y-down with d=+scale
    // (manual PDF Y-flip double-flips). See coords.js header + pdfium-render-tests.mjs.
    const m = tileRenderMatrix({
      pageWidthPts: 612,
      pageHeightPts: 792,
      scale: 1,
      originX: 0,
      originY: 0,
    });
    assert(m.a === 1 && m.d === 1 && m.b === 0 && m.c === 0, "uniform +scale");
    assert(m.e === 0 && m.f === 0, "origin0 translation zero");
    const m2 = tileRenderMatrix({
      pageWidthPts: 612,
      pageHeightPts: 792,
      scale: 2,
      originX: 256,
      originY: 128,
    });
    assert(m2.a === 2 && m2.d === 2, "scale 2");
    assert(m2.e === -256 && m2.f === -128, "origin offset");
  });

  await test("pageDeviceSize matches zoom×dpr", () => {
    const d = pageDeviceSize(100, 200, 1.5, 2);
    assert(d.width === 300 && d.height === 600, `got ${d.width}x${d.height}`);
  });

  // --- 3. ViewerCore barrel sanity (subset; full suite in viewer-core-sanity.mjs) ---
  await test("barrel exports backend factories + host", () => {
    assert(typeof createPdfJsBackend === "function", "createPdfJsBackend");
    assert(typeof createPdfiumWasmBackend === "function", "createPdfiumWasmBackend");
    assert(typeof createViewerHost === "function", "createViewerHost");
    assert(typeof planOpenRecenter === "function", "planOpenRecenter");
    const host = createViewerHost({});
    assert(typeof host.getShell === "function", "host.getShell");
  });

  // --- 4. Page size / overlay contract ---
  // Documented invariant: base sizes are CSS points at scale=1;
  // layout / getPageSize CSS = pts × zoom (layoutSizeAtScale / sizesAtScale).
  await test("layoutSizeAtScale: CSS = pts × zoom", () => {
    const base = { width: 612, height: 792 }; // letter points
    const at1 = layoutSizeAtScale(base, 1);
    assert(at1.width === 612 && at1.height === 792, "scale 1 = points");
    const at2 = layoutSizeAtScale(base, 2);
    assert(at2.width === 1224 && at2.height === 1584, "scale 2 = 2× points");
    const atHalf = layoutSizeAtScale(base, 0.5);
    assert(atHalf.width === 306 && atHalf.height === 396, "scale 0.5");
  });

  await test("sizesAtScale matches layoutSizeAtScale per page", () => {
    const bases = [
      { page: 1, width: 612, height: 792 },
      { page: 2, width: 100, height: 200 },
    ];
    const zoom = 1.25;
    const sized = sizesAtScale(bases, zoom);
    assert(sized.length === 2, "len");
    for (let i = 0; i < bases.length; i += 1) {
      const expected = layoutSizeAtScale(bases[i], zoom);
      assert(sized[i].width === expected.width && sized[i].height === expected.height, `page ${bases[i].page}`);
      assert(sized[i].page === bases[i].page, "page id");
    }
  });

  await test("overlay page-local coords round-trip (Y down)", () => {
    const rect = { left: 40, top: 80 };
    const local = pageLocalFromClient(140, 180, rect);
    assert(local.x === 100 && local.y === 100, "page-local from client");
    const client = clientFromPageLocal(local.x, local.y, rect);
    assert(client.x === 140 && client.y === 180, "round-trip");
  });

  await test("normalizeOpenSource shapes", () => {
    assert(normalizeOpenSource("https://x/a.pdf").url === "https://x/a.pdf");
    const buf = new ArrayBuffer(8);
    assert(normalizeOpenSource(buf).data === buf);
    assert(normalizeOpenSource({ data: buf, password: "p" }).password === "p");
  });

  // Contract mirror of both backends' getPageSize without opening a PDF:
  await test("getPageSize contract: layout CSS = basePts × transform.scale", () => {
    function mockGetPageSize(basePts, scale) {
      if (!basePts) return null;
      return layoutSizeAtScale(basePts, scale);
    }
    const base = { width: 612, height: 792 };
    assert(mockGetPageSize(base, 1).width === 612, "points at zoom 1");
    assert(mockGetPageSize(base, 2).height === 1584, "CSS at zoom 2");
    assert(mockGetPageSize(null, 2) === null, "missing page");
  });

  console.log(`\nviewer-backend-workflow: ${passed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

await run();
