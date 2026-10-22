/**
 * LRU cache for rendered PDF tiles and whole pages (RGBA buffers or ImageBitmaps), bounded by
 * entry count and by pixel bytes. Evicted ImageBitmaps are closed.
 */

/**
 * @typedef {{ key: string, width: number, height: number, data?: ArrayBuffer|Uint8ClampedArray, bitmap?: ImageBitmap, page?: number, gen?: number }} TileEntry
 */

const entryBytes = (e) => Math.max(0, (Number(e?.width) || 0) * (Number(e?.height) || 0) * 4);

function release(entry) {
  try {
    entry?.bitmap?.close?.();
  } catch {
    /* already closed */
  }
}

/**
 * @param {{ maxEntries?: number, maxBytes?: number }} [opts]
 */
export function createTileCache(opts = {}) {
  const maxEntries = Math.max(1, Number(opts.maxEntries) || 192);
  const maxBytes = Math.max(1, Number(opts.maxBytes) || Infinity);
  /** @type {Map<string, TileEntry>} */
  const map = new Map();
  let bytes = 0;

  function touch(key) {
    const entry = map.get(key);
    if (!entry) return null;
    map.delete(key);
    map.set(key, entry);
    return entry;
  }

  function drop(key) {
    const entry = map.get(key);
    if (!entry) return false;
    map.delete(key);
    bytes -= entryBytes(entry);
    release(entry);
    return true;
  }

  function evictIfNeeded() {
    // The newest entry always stays, even if it alone is over budget.
    while (map.size > 1 && (map.size > maxEntries || bytes > maxBytes)) {
      const oldest = map.keys().next().value;
      if (oldest == null) break;
      drop(oldest);
    }
  }

  return {
    get maxEntries() {
      return maxEntries;
    },
    get size() {
      return map.size;
    },
    get bytes() {
      return bytes;
    },
    has(key) {
      return map.has(String(key));
    },
    get(key) {
      return touch(String(key));
    },
    /**
     * @param {string} key
     * @param {Omit<TileEntry, "key">} value
     */
    set(key, value) {
      const k = String(key);
      const prior = map.get(k);
      if (prior) {
        map.delete(k);
        bytes -= entryBytes(prior);
        if (prior.bitmap && prior.bitmap !== value?.bitmap) release(prior);
      }
      const entry = { ...value, key: k };
      map.set(k, entry);
      bytes += entryBytes(entry);
      evictIfNeeded();
      return map.get(k);
    },
    delete(key) {
      return drop(String(key));
    },
    clear() {
      for (const entry of map.values()) release(entry);
      map.clear();
      bytes = 0;
    },
    /** Drop entries whose key does not match the current zoom/dpr quanta. */
    clearExceptScale(zoom, dpr) {
      const z = String(zoom);
      const d = String(dpr);
      for (const key of [...map.keys()]) {
        const parts = key.split(":");
        if (parts.length < 5 || parts[3] !== z || parts[4] !== d) drop(key);
      }
    },
    /**
     * Drop only tiles farther than `keepRungs` quantized zoom steps from current.
     * Retains a multi-scale pyramid for continuous zoom (Phase 2).
     */
    pruneFarScales(zoom, dpr, keepRungs = 3) {
      const z = Number(zoom);
      const d = String(dpr);
      const keep = Math.max(1, Number(keepRungs) || 3);
      for (const key of [...map.keys()]) {
        const parts = key.split(":");
        if (parts.length < 5 || parts[4] !== d) {
          drop(key);
          continue;
        }
        const kz = Number(parts[3]);
        if (!Number.isFinite(kz) || !Number.isFinite(z)) {
          drop(key);
          continue;
        }
        const ratio = kz > z ? kz / z : z / kz;
        // √2 ^ keep ≈ how far we retain
        if (ratio > Math.pow(Math.SQRT2, keep) + 0.01) drop(key);
      }
    },
    /**
     * Find a cached tile for the same page/tile indices at the nearest lower-or-equal zoom.
     * @param {string} exactKey page:tileX:tileY:zoom:dpr:size
     */
    getNearestLower(exactKey) {
      const parts = String(exactKey).split(":");
      if (parts.length < 6) return touch(exactKey);
      const exact = touch(exactKey);
      if (exact) return exact;
      const page = parts[0];
      const tileX = parts[1];
      const tileY = parts[2];
      const wantZ = Number(parts[3]);
      const dpr = parts[4];
      const size = parts[5];
      let best = null;
      let bestZ = -Infinity;
      for (const [key, entry] of map) {
        const p = key.split(":");
        if (p.length < 6) continue;
        if (p[0] !== page || p[1] !== tileX || p[2] !== tileY || p[4] !== dpr || p[5] !== size) {
          continue;
        }
        const kz = Number(p[3]);
        if (!Number.isFinite(kz) || kz > wantZ + 0.0001) continue;
        if (kz >= bestZ) {
          bestZ = kz;
          best = entry;
        }
      }
      if (best) touch(best.key);
      return best;
    },
    keys() {
      return [...map.keys()];
    },
  };
}
