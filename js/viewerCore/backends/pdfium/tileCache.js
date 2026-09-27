/**
 * LRU cache for rendered PDF tiles (RGBA buffers / ImageBitmap-ready payloads).
 */

/**
 * @typedef {{ key: string, width: number, height: number, data: ArrayBuffer|Uint8ClampedArray, page?: number, gen?: number }} TileEntry
 */

/**
 * @param {{ maxEntries?: number }} [opts]
 */
export function createTileCache(opts = {}) {
  const maxEntries = Math.max(1, Number(opts.maxEntries) || 192);
  /** @type {Map<string, TileEntry>} */
  const map = new Map();

  function touch(key) {
    const entry = map.get(key);
    if (!entry) return null;
    map.delete(key);
    map.set(key, entry);
    return entry;
  }

  function evictIfNeeded() {
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest == null) break;
      map.delete(oldest);
    }
  }

  return {
    get maxEntries() {
      return maxEntries;
    },
    get size() {
      return map.size;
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
      if (map.has(k)) map.delete(k);
      map.set(k, { ...value, key: k });
      evictIfNeeded();
      return map.get(k);
    },
    delete(key) {
      return map.delete(String(key));
    },
    clear() {
      map.clear();
    },
    /** Drop entries whose key does not match the current zoom/dpr quanta. */
    clearExceptScale(zoom, dpr) {
      const z = String(zoom);
      const d = String(dpr);
      for (const key of [...map.keys()]) {
        const parts = key.split(":");
        if (parts.length < 5) {
          map.delete(key);
          continue;
        }
        if (parts[3] !== z || parts[4] !== d) map.delete(key);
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
        if (parts.length < 5) {
          map.delete(key);
          continue;
        }
        if (parts[4] !== d) {
          map.delete(key);
          continue;
        }
        const kz = Number(parts[3]);
        if (!Number.isFinite(kz) || !Number.isFinite(z)) {
          map.delete(key);
          continue;
        }
        const ratio = kz > z ? kz / z : z / kz;
        // √2 ^ keep ≈ how far we retain
        if (ratio > Math.pow(Math.SQRT2, keep) + 0.01) map.delete(key);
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
