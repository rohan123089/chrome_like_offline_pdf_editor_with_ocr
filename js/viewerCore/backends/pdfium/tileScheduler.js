/**
 * Schedules tile renders on one async lane; bumps a generation to cancel stale work
 * after zoom/scroll.
 */

/**
 * @param {{
 *   concurrency?: number,
 *   renderTile: (req: object, gen: number) => Promise<object|null|undefined>,
 *   onTile?: (req: object, result: object, gen: number) => void,
 *   onError?: (req: object, error: Error, gen: number) => void,
 * }} opts
 */
export function createTileScheduler(opts) {
  const concurrency = Math.max(1, Math.min(4, Number(opts.concurrency) || 1));
  const renderTile = opts.renderTile;
  const onTile = typeof opts.onTile === "function" ? opts.onTile : null;
  const onError = typeof opts.onError === "function" ? opts.onError : null;

  let generation = 0;
  /** @type {object[]} */
  let queue = [];
  let active = 0;
  /** @type {Set<string>} */
  const inflightKeys = new Set();

  function bumpGeneration(reason = "view") {
    generation += 1;
    queue = [];
    inflightKeys.clear();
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
      if (key && inflightKeys.has(key)) continue;
      if (key) inflightKeys.add(key);
      active += 1;
      Promise.resolve()
        .then(() => renderTile(req, gen))
        .then((result) => {
          if (gen !== generation) return;
          if (result != null && onTile) onTile(req, result, gen);
        })
        .catch((err) => {
          if (gen !== generation) return;
          if (onError) onError(req, err instanceof Error ? err : new Error(String(err)), gen);
        })
        .finally(() => {
          active -= 1;
          if (key) inflightKeys.delete(key);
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
      if (key && (pending.has(key) || inflightKeys.has(key))) continue;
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
