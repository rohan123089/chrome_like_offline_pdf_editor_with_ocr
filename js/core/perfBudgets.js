/**
 * Device-class perf budgets — Phase 5.
 * Tune tile cache, virtualization buffer, concurrency, and prefetch.
 */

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
      softRetainPages: 4,
      tileCacheEntries: 128,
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
      softRetainPages: 6,
      tileCacheEntries: 256,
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
    softRetainPages: 8,
    tileCacheEntries: 384,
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
