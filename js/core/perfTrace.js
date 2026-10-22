/**
 * Opt-in viewer timing: open stages, first paint, full-paint latency, long tasks and what the
 * visible pages look like frame by frame while scrolling. Off unless `?perf=1`, the
 * `pdfEditor.perf` localStorage flag, or `__pdfPerf.enable()`; every entry point is a cheap
 * no-op when off.
 */

const STORE_KEY = "pdfEditor.perf";
const MAX_SAMPLES = 2000;

let enabled = (() => {
  try {
    if (new URLSearchParams(globalThis.location?.search || "").get("perf") === "1") return true;
    return globalThis.localStorage?.getItem(STORE_KEY) === "1";
  } catch {
    return false;
  }
})();

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** @type {Map<string, number[]>} */
const samples = new Map();
/** @type {Map<string, number>} */
const counters = new Map();
let longTasks = { count: 0, totalMs: 0, maxMs: 0 };
let longTaskObserver = null;

let openStart = 0;
let openFirstPaintDone = true;
let openFirstFullDone = true;

export function perfEnabled() {
  return enabled;
}

export function perfRecord(name, ms) {
  if (!enabled || !Number.isFinite(ms)) return;
  let list = samples.get(name);
  if (!list) samples.set(name, (list = []));
  list.push(ms);
  if (list.length > MAX_SAMPLES) list.shift();
}

export function perfCount(name, n = 1) {
  if (!enabled) return;
  counters.set(name, (counters.get(name) || 0) + n);
}

/** `const t = perfTimer("open"); ...; t.lap("parse"); ...; t.end();` records `open.parse` and `open.total`. */
export function perfTimer(name) {
  if (!enabled) return { lap() {}, end() {} };
  const t0 = now();
  let last = t0;
  return {
    lap(stage) {
      const t = now();
      perfRecord(`${name}.${stage}`, t - last);
      last = t;
    },
    end(stage = "total") {
      perfRecord(`${name}.${stage}`, now() - t0);
    },
  };
}

/**
 * A document open started. Watches the screen (not paint callbacks, so any renderer counts)
 * until the visible pages show something, then until they are all sharp.
 * @param {() => { blank: number, preview: number, partial: number, full: number }} classify
 */
export function perfOpenStarted(classify) {
  if (!enabled || typeof classify !== "function" || typeof requestAnimationFrame !== "function") return;
  const start = now();
  openStart = start;
  openFirstPaintDone = false;
  openFirstFullDone = false;
  const frame = () => {
    if (!enabled || openStart !== start) return;
    const t = now() - start;
    const c = classify();
    const shown = c.preview + c.partial + c.full;
    if (!openFirstPaintDone && shown > 0) {
      openFirstPaintDone = true;
      perfRecord("open.firstPaint", t);
    }
    if (!openFirstFullDone && c.full > 0 && !c.blank && !c.preview && !c.partial) {
      openFirstFullDone = true;
      perfRecord("open.allVisibleSharp", t);
    }
    if (openFirstFullDone || t > 20000) return;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function startLongTaskObserver() {
  if (longTaskObserver || typeof PerformanceObserver === "undefined") return;
  try {
    longTaskObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        longTasks.count += 1;
        longTasks.totalMs += entry.duration;
        longTasks.maxMs = Math.max(longTasks.maxMs, entry.duration);
      }
    });
    longTaskObserver.observe({ type: "longtask", buffered: false });
  } catch {
    longTaskObserver = null;
  }
}

/**
 * Frame sampler for scrolling. `classify()` returns how many visible pages are blank, showing
 * only a preview, partly sharp, or fully sharp. Runs while scrolling and for a second after,
 * which is where "the page fills in piece by piece" shows up.
 * @param {HTMLElement} scroller
 * @param {() => { blank: number, preview: number, partial: number, full: number }} classify
 */
export function perfWatchScroll(scroller, classify) {
  if (!scroller || typeof classify !== "function") return () => {};
  let raf = 0;
  let lastScroll = 0;
  let settleStart = 0;
  let settledSharp = true;
  const frame = () => {
    raf = 0;
    if (!enabled) return;
    const t = now();
    const c = classify();
    perfCount("scroll.frames");
    if (c.blank) perfCount("scroll.blankFrames");
    if (c.partial) perfCount("scroll.partialFrames");
    if (c.preview) perfCount("scroll.previewFrames");
    const scrolling = t - lastScroll < 120;
    if (!scrolling && !settledSharp) {
      if (!settleStart) settleStart = lastScroll;
      if (!c.blank && !c.partial && !c.preview) {
        settledSharp = true;
        perfRecord("scroll.settleToSharp", t - settleStart);
        settleStart = 0;
      }
    }
    if (t - lastScroll < 1500) raf = requestAnimationFrame(frame);
    else if (!settledSharp) {
      settledSharp = true;
      perfCount("scroll.neverSharp");
      settleStart = 0;
    }
  };
  const onScroll = () => {
    if (!enabled) return;
    lastScroll = now();
    settledSharp = false;
    settleStart = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  return () => {
    scroller.removeEventListener("scroll", onScroll);
    if (raf) cancelAnimationFrame(raf);
  };
}

function summarize(list) {
  const sorted = [...list].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const r = (v) => Math.round(v * 10) / 10;
  return { n: sorted.length, p50: r(pick(0.5)), p95: r(pick(0.95)), max: r(sorted[sorted.length - 1]) };
}

export function perfReport({ log = true } = {}) {
  const timings = {};
  for (const [name, list] of [...samples].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (list.length) timings[name] = summarize(list);
  }
  const report = {
    timings,
    counters: Object.fromEntries([...counters].sort((a, b) => a[0].localeCompare(b[0]))),
    longTasks: { ...longTasks, totalMs: Math.round(longTasks.totalMs), maxMs: Math.round(longTasks.maxMs) },
  };
  if (log && typeof console !== "undefined") {
    console.table(timings);
    console.log("[perf] counters", report.counters, "long tasks", report.longTasks);
  }
  return report;
}

export function perfReset() {
  samples.clear();
  counters.clear();
  longTasks = { count: 0, totalMs: 0, maxMs: 0 };
}

export function perfSetEnabled(on, { persist = false } = {}) {
  enabled = Boolean(on);
  if (enabled) startLongTaskObserver();
  if (persist) {
    try {
      if (enabled) globalThis.localStorage?.setItem(STORE_KEY, "1");
      else globalThis.localStorage?.removeItem(STORE_KEY);
    } catch {
      /* private mode */
    }
  }
}

if (enabled) startLongTaskObserver();

if (typeof window !== "undefined") {
  window.__pdfPerf = Object.freeze({
    report: (opts) => perfReport(opts),
    reset: perfReset,
    enable: (persist = false) => perfSetEnabled(true, { persist }),
    disable: (persist = false) => perfSetEnabled(false, { persist }),
    get enabled() {
      return enabled;
    },
  });
}
