/**
 * Device-class perf budgets — Phase 5.
 * Tune tile cache, virtualization buffer, concurrency, and prefetch.
 *
 * `wholePageMaxPixels`: pages up to this many device pixels render as one bitmap (shown in one
 * step); bigger ones (high zoom) are tiled. `tileCacheBytes` bounds the rendered-pixel cache.
 * `previewCacheBytes` bounds the low-res page previews that stand in while scrolling fast.
 */

const MB = 1024 * 1024;

/**
 * @param {{ perfTier?: string, isTabletLike?: boolean, isPhoneLike?: boolean }} [profile]
 */
export function resolvePerfBudgets(profile = {}) {
  const tier = profile?.perfTier || "high";
  const tablet = Boolean(profile?.isTabletLike || profile?.isPhoneLike);

  if (tier === "low" || profile?.isPhoneLike) {
    return {
      tier: "low",
      bufferPages: 1,
      aheadPages: 1,
      softRetainPages: 4,
      softRetainMs: 2800,
      tileCacheEntries: 128,
      tileCacheBytes: 96 * MB,
      wholePageMaxPixels: 3_000_000,
      previewCacheBytes: 24 * MB,
      tileConcurrency: 1,
      maxConcurrentPages: 2,
      prefetchFirstScreen: true,
      timeToFirstTileMs: 500,
      strokeLatencyMs: 24,
    };
  }
  if (tier === "medium" || tablet) {
    return {
      tier: "medium",
      bufferPages: 2,
      aheadPages: 1,
      softRetainPages: 6,
      softRetainMs: 4000,
      tileCacheEntries: 256,
      tileCacheBytes: 160 * MB,
      wholePageMaxPixels: 5_000_000,
      previewCacheBytes: 40 * MB,
      tileConcurrency: 2,
      maxConcurrentPages: 3,
      prefetchFirstScreen: true,
      timeToFirstTileMs: 350,
      strokeLatencyMs: 16,
    };
  }
  return {
    tier: "high",
    bufferPages: 2,
    aheadPages: 2,
    softRetainPages: 10,
    softRetainMs: 5000,
    tileCacheEntries: 384,
    tileCacheBytes: 256 * MB,
    wholePageMaxPixels: 8_000_000,
    previewCacheBytes: 64 * MB,
    tileConcurrency: 2,
    maxConcurrentPages: 3,
    prefetchFirstScreen: true,
    timeToFirstTileMs: 300,
    strokeLatencyMs: 12,
  };
}

/** Pyramid zoom rungs (√2 steps) for retained multi-scale tiles. */
export function pyramidZoomRungs(min = 0.25, max = 3) {
  const rungs = [];
  let z = min;
  const step = Math.SQRT2;
  while (z <= max + 0.001) {
    rungs.push(Math.round(z * 1000) / 1000);
    z *= step;
  }
  if (rungs[rungs.length - 1] < max) rungs.push(max);
  return rungs;
}

/** Nearest pyramid rung at or below `zoom`. */
export function nearestPyramidZoom(zoom, rungs = pyramidZoomRungs()) {
  const z = Number(zoom) || 1;
  let best = rungs[0];
  for (const r of rungs) {
    if (r <= z + 0.001) best = r;
  }
  return best;
}
