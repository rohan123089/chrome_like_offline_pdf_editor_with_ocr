/**
 * Smoke tests for Pdfium tile math / coords (no WASM / Electron required).
 * Run: node tests/pdfium-tile-math-tests.mjs
 */
import {
  TILE_SIZE,
  tileKey,
  parseTileKey,
  tileGrid,
  pageDeviceSize,
  tilesForVisiblePage,
  tileRenderMatrix,
  quantizeScale,
  deviceScale,
  tileClipRect,
} from "../js/viewerCore/backends/pdfium/coords.js";
import { createTileCache } from "../js/viewerCore/backends/pdfium/tileCache.js";
import { createTileScheduler } from "../js/viewerCore/backends/pdfium/tileScheduler.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

assert(TILE_SIZE === 256, "TILE_SIZE");
assert(quantizeScale(1.23456) === 1.235, `quantize ${quantizeScale(1.23456)}`);
assert(deviceScale(2, 2) === 4, "deviceScale");

{
  const d = pageDeviceSize(612, 792, 1, 1);
  assert(d.width === 612 && d.height === 792, "pageDeviceSize 1x");
  const d2 = pageDeviceSize(100, 200, 2, 2);
  assert(d2.width === 400 && d2.height === 800, "pageDeviceSize zoom*dpr");
}

{
  const g = tileGrid(512, 512, 256);
  assert(g.tilesX === 2 && g.tilesY === 2, "tileGrid exact");
  const g2 = tileGrid(257, 100, 256);
  assert(g2.tilesX === 2 && g2.tilesY === 1, "tileGrid ceil");
}

{
  const key = tileKey(3, 1, 2, 1.5, 2);
  const parsed = parseTileKey(key);
  assert(parsed.page === 3 && parsed.tileX === 1 && parsed.tileY === 2, "parseTileKey");
  assert(parsed.zoom === 1.5 && parsed.dpr === 2, "parseTileKey scales");
}

{
  // Full page at 1×1 → 612×792 → 3×4 tiles of 256
  const tiles = tilesForVisiblePage({
    page: 1,
    pageWidthPts: 612,
    pageHeightPts: 792,
    zoom: 1,
    dpr: 1,
    visibleCss: null,
  });
  assert(tiles.length === 3 * 4, `expected 12 tiles got ${tiles.length}`);
  assert(tiles[0].key === tileKey(1, 0, 0, 1, 1), "first tile key");
  assert(tiles[0].width === 256 && tiles[0].height === 256, "full tile size");
  const last = tiles[tiles.length - 1];
  assert(last.tileX === 2 && last.tileY === 3, "last tile index");
  assert(last.width === 612 - 512, `edge width ${last.width}`);
  assert(last.height === 792 - 768, `edge height ${last.height}`);
}

{
  // Only top-left CSS region
  const tiles = tilesForVisiblePage({
    page: 2,
    pageWidthPts: 612,
    pageHeightPts: 792,
    zoom: 1,
    dpr: 1,
    visibleCss: { left: 0, top: 0, right: 100, bottom: 100 },
    padTiles: 0,
  });
  assert(tiles.length === 1, `viewport tiles ${tiles.length}`);
  assert(tiles[0].tileX === 0 && tiles[0].tileY === 0, "only (0,0)");
}

{
  const m = tileRenderMatrix({
    pageWidthPts: 100,
    pageHeightPts: 200,
    scale: 2,
    originX: 256,
    originY: 128,
  });
  assert(m.a === 2 && m.d === -2, "Y-flip scale");
  assert(m.e === -256, "originX translate");
  // f = 200*2 - 128 = 272
  assert(m.f === 272, `f Y translate got ${m.f}`);
  const clip = tileClipRect(256, 128);
  assert(clip.right === 256 && clip.bottom === 128, "clip");
}

{
  // Corner tile: PDF top-left (x=0,y=pageH) must land at device (0,0) under Y-flip.
  const pageH = 100;
  const scale = 1;
  const m = tileRenderMatrix({
    pageWidthPts: 50,
    pageHeightPts: pageH,
    scale,
    originX: 0,
    originY: 0,
  });
  // Device y = d*pdfY + f = -scale*pdfY + pageH*scale
  const deviceYAtTop = m.d * pageH + m.f;
  const deviceYAtBottom = m.d * 0 + m.f;
  assert(deviceYAtTop === 0, `PDF top → device 0 got ${deviceYAtTop}`);
  assert(deviceYAtBottom === pageH * scale, `PDF bottom → device pageH got ${deviceYAtBottom}`);
}

{
  // Mid-page tile origin shifts device window via e/f.
  const m = tileRenderMatrix({
    pageWidthPts: 612,
    pageHeightPts: 792,
    scale: 1,
    originX: 256,
    originY: 512,
  });
  assert(m.e === -256 && m.f === 792 - 512, `mid tile e/f got ${m.e},${m.f}`);
}

{
  const cache = createTileCache({ maxEntries: 3 });
  cache.set("a", { width: 1, height: 1, data: new ArrayBuffer(4) });
  cache.set("b", { width: 1, height: 1, data: new ArrayBuffer(4) });
  cache.set("c", { width: 1, height: 1, data: new ArrayBuffer(4) });
  cache.get("a"); // touch → LRU survivor
  cache.set("d", { width: 1, height: 1, data: new ArrayBuffer(4) });
  assert(!cache.has("b"), "LRU evicted b");
  assert(cache.has("a") && cache.has("c") && cache.has("d"), "LRU kept touched");
}

{
  let renders = 0;
  const sch = createTileScheduler({
    concurrency: 1,
    renderTile: async (req, gen) => {
      renders += 1;
      return { key: req.key, gen };
    },
  });
  const g0 = sch.getGeneration();
  sch.schedule([{ key: "t1" }, { key: "t1" }, { key: "t2" }]);
  await new Promise((r) => setTimeout(r, 30));
  assert(renders === 2, `dedupe in-flight/queue got ${renders}`);
  sch.bumpGeneration("zoom");
  assert(sch.getGeneration() === g0 + 1, "gen bump");
  sch.schedule([{ key: "stale-should-run" }]);
  await new Promise((r) => setTimeout(r, 30));
  assert(renders === 3, "new gen still renders");
  sch.destroy();
}

console.log("pdfium tile math OK");
