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
    keys() {
      return [...map.keys()];
    },
  };
}
