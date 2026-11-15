/**
 * Main-thread bridge for the vault paragraph index.
 * SQLite / FTS ingest runs in studyWorker.js so Home stays clickable while a
 * new vault is indexed. Falls back to a yielding main-thread store only if
 * Workers are unavailable.
 */

import { openVaultStore } from "./vaultStore.js";
import { ingestPages, retrieve, searchStudyDb } from "./retrieve.js";

let storePromise = null;
let paused = 0;
const queue = [];
let pumping = false;

/** @type {Worker | null} */
let worker = null;
/** @type {Promise<Worker | null> | null} */
let workerBoot = null;
let msgId = 1;
const pending = new Map();

function canUseWorker() {
  return typeof Worker !== "undefined" && typeof import.meta !== "undefined" && import.meta.url;
}

function bootWorker() {
  if (workerBoot) return workerBoot;
  if (!canUseWorker()) {
    workerBoot = Promise.resolve(null);
    return workerBoot;
  }
  workerBoot = (async () => {
    try {
      const w = new Worker(new URL("./studyWorker.js", import.meta.url), { type: "module" });
      w.onmessage = (ev) => {
        const msg = ev.data || {};
        const wait = pending.get(msg.id);
        if (!wait) return;
        pending.delete(msg.id);
        if (msg.ok) wait.resolve(msg.result);
        else wait.reject(new Error(msg.error || "vault worker error"));
      };
      w.onerror = () => {
        /* open() will reject; we fall back */
      };
      worker = w;
      await workerCall(w, "open", { memory: false });
      return w;
    } catch {
      try {
        worker?.terminate();
      } catch {
        /* ignore */
      }
      worker = null;
      return null;
    }
  })();
  return workerBoot;
}

function workerCall(w, op, params = {}) {
  return new Promise((resolve, reject) => {
    const id = msgId++;
    pending.set(id, { resolve, reject });
    try {
      w.postMessage({ id, op, ...params });
    } catch (err) {
      pending.delete(id);
      reject(err);
    }
  });
}

function getStore() {
  if (!storePromise) {
    const preferMemory = typeof process !== "undefined" && process.versions?.node;
    storePromise = openVaultStore({ memory: preferMemory }).catch(() => openVaultStore({ memory: true }));
  }
  return storePromise;
}

async function withBackend(op, params, mainFn) {
  const w = await bootWorker();
  if (w) return workerCall(w, op, params);
  return mainFn();
}

/** Pause background ingest (recorder busy, user active). */
export function pauseVaultIndex(reason = "") {
  paused += 1;
  return () => {
    paused = Math.max(0, paused - 1);
    if (paused === 0) pump();
  };
}

export function vaultIndexPaused() {
  return paused > 0;
}

/**
 * Enqueue a document for paragraph ingest. `pages` / `ocr` / `markdown` mirror textIndex.
 * Returns a promise for the ingest result (or null when skipped while paused forever — still queued).
 */
export function enqueueVaultIngest(doc, payload = {}) {
  return new Promise((resolve, reject) => {
    queue.push({ doc, payload, resolve, reject });
    pump();
  });
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length && paused === 0) {
      const job = queue.shift();
      try {
        const result = await withBackend(
          "ingest",
          { doc: job.doc, payload: job.payload, memory: false },
          async () => {
            const store = await getStore();
            const out = ingestPages(store, job.doc, job.payload);
            await idle(0);
            return out;
          },
        );
        job.resolve(result);
      } catch (err) {
        job.reject(err);
      }
      // Give the UI a frame even when the worker is fast / fallback is sync-ish.
      await idle(paused ? 50 : 16);
    }
  } finally {
    pumping = false;
    if (queue.length && paused === 0) pump();
  }
}

function idle(ms = 0) {
  return new Promise((r) => {
    if (ms > 0) setTimeout(r, ms);
    else if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => r());
    else setTimeout(r, 0);
  });
}

export async function vaultRetrieve(query, opts = {}) {
  return withBackend("retrieve", { query, opts }, async () => {
    const store = await getStore();
    return retrieve(store, query, opts);
  });
}

export async function vaultSearchStudyDb(term, ctx = {}) {
  return withBackend("searchStudyDb", { term, ctx }, async () => {
    const store = await getStore();
    return searchStudyDb(store, term, ctx);
  });
}

export async function vaultIndexStats() {
  return withBackend("stats", {}, async () => {
    const store = await getStore();
    return store.stats();
  });
}

/** Test helper: replace the store (e.g. after close). */
export function resetVaultIndexForTests() {
  storePromise = null;
  queue.length = 0;
  paused = 0;
  pumping = false;
  try {
    worker?.terminate();
  } catch {
    /* ignore */
  }
  worker = null;
  workerBoot = null;
  pending.clear();
}

/**
 * Pause vault ingest (and optional text-index pause) while the user is
 * clicking / typing / scrolling. Resumes ~1.5s after the last input so basic
 * navigation never fights a full-vault reindex.
 *
 * @param {{ pauseTextIndex?: (reason?: string) => () => void }} [opts]
 */
export function wireUiActivityPause(opts = {}) {
  if (typeof document === "undefined") return () => {};
  let releaseVault = null;
  let releaseText = null;
  let timer = 0;
  const bump = () => {
    if (!releaseVault) releaseVault = pauseVaultIndex("ui");
    if (typeof opts.pauseTextIndex === "function" && !releaseText) {
      releaseText = opts.pauseTextIndex("ui");
    }
    clearTimeout(timer);
    timer = setTimeout(() => {
      releaseVault?.();
      releaseVault = null;
      releaseText?.();
      releaseText = null;
    }, 1500);
  };
  const events = ["pointerdown", "keydown", "wheel", "touchstart"];
  for (const type of events) document.addEventListener(type, bump, { capture: true, passive: true });
  return () => {
    clearTimeout(timer);
    for (const type of events) document.removeEventListener(type, bump, { capture: true });
    releaseVault?.();
    releaseText?.();
  };
}

/** Pause while the recorder is active (Study contract). Safe no-op outside the browser. */
export function wireRecorderPause(getPhase) {
  if (typeof getPhase !== "function") return () => {};
  let release = null;
  const tick = () => {
    const phase = String(getPhase() || "");
    const busy = /^(starting|recording|paused|finishing|refining|tidying)$/.test(phase);
    if (busy && !release) release = pauseVaultIndex("recorder");
    if (!busy && release) {
      release();
      release = null;
    }
  };
  const id = setInterval(tick, 1500);
  tick();
  return () => {
    clearInterval(id);
    if (release) release();
    release = null;
  };
}
