/**
 * Schedules tile renders on one async lane; bumps a generation to cancel stale work
 * after zoom/scroll.
 */

/**
 * @param {{
 *   concurrency?: number,
 *   renderTile: (req: object, gen: number) => Promise<object|null|undefined>,
 *   onTile?: (req: object, result: object, gen: number) => void,
 *   onStale?: (req: object, result: object, gen: number) => void,
 *   onError?: (req: object, error: Error, gen: number) => void,
 * }} opts
 */
export function createTileScheduler(opts) {
  const concurrency = Math.max(1, Math.min(4, Number(opts.concurrency) || 1));
  const renderTile = opts.renderTile;
  const onTile = typeof opts.onTile === "function" ? opts.onTile : null;
  const onStale = typeof opts.onStale === "function" ? opts.onStale : null;
  const onError = typeof opts.onError === "function" ? opts.onError : null;

  let generation = 0;
  /** @type {object[]} */
  let queue = [];
  let active = 0;
  /**
   * Tile key → generation of the render in flight for it. An older generation's render
   * doesn't block a fresh one (its result is dropped), and finishing must not clear the
   * fresh one's entry.
   * @type {Map<string, number>}
   */
  const inflight = new Map();
  const isInflight = (key) => inflight.get(key) === generation;

  function bumpGeneration(reason = "view") {
    generation += 1;
    queue = [];
    return generation;
  }

  function getGeneration() {
    return generation;
  }

  function pump() {
    while (active < concurrency && queue.length) {
      const req = queue.shift();
      if (!req) break;
      const gen = req._gen;
      if (gen !== generation) continue;
      const key = String(req.key || "");
      if (key && isInflight(key)) continue;
      if (key) inflight.set(key, gen);
      active += 1;
      Promise.resolve()
        .then(() => renderTile(req, gen))
        .then((result) => {
          if (result == null) return;
          // A finished render from an older generation is off-screen now, but its pixels
          // are still right for its key; the owner may keep them.
          if (gen !== generation) onStale?.(req, result, gen);
          else onTile?.(req, result, gen);
        })
        .catch((err) => {
          if (gen !== generation) return;
          if (onError) onError(req, err instanceof Error ? err : new Error(String(err)), gen);
        })
        .finally(() => {
          active -= 1;
          if (key && inflight.get(key) === gen) inflight.delete(key);
          pump();
        });
    }
  }

  /**
   * Enqueue tile requests for the current generation. Dedupes by key against
   * queue + in-flight.
   * @param {object[]} requests
   */
  function schedule(requests) {
    const gen = generation;
    const pending = new Set(queue.map((r) => r.key).filter(Boolean));
    for (const raw of requests || []) {
      if (!raw) continue;
      const key = String(raw.key || "");
      if (key && (pending.has(key) || isInflight(key))) continue;
      const req = { ...raw, _gen: gen };
      queue.push(req);
      if (key) pending.add(key);
    }
    pump();
    return gen;
  }

  function cancelPending() {
    queue = [];
  }

  function destroy() {
    bumpGeneration("destroy");
    queue = [];
  }

  return {
    bumpGeneration,
    getGeneration,
    schedule,
    cancelPending,
    destroy,
    get pendingCount() {
      return queue.length;
    },
    get activeCount() {
      return active;
    },
  };
}
