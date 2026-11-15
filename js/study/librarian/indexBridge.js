/**
 * Main-thread bridge: owns one vault store and accepts pages from textIndex.
 * Does not touch app.js — Home wires `setVaultIndexSink` from textIndex.
 */

import { openVaultStore } from "./vaultStore.js";
import { ingestPages, retrieve, searchStudyDb } from "./retrieve.js";

let storePromise = null;
let paused = 0;
const queue = [];
let pumping = false;

function getStore() {
  if (!storePromise) {
    const preferMemory = typeof process !== "undefined" && process.versions?.node;
    storePromise = openVaultStore({ memory: preferMemory }).catch(() => openVaultStore({ memory: true }));
  }
  return storePromise;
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
        const store = await getStore();
        const result = ingestPages(store, job.doc, job.payload);
        job.resolve(result);
      } catch (err) {
        job.reject(err);
      }
      await idle();
    }
  } finally {
    pumping = false;
  }
}

function idle() {
  return new Promise((r) => setTimeout(r, 0));
}

export async function vaultRetrieve(query, opts = {}) {
  const store = await getStore();
  return retrieve(store, query, opts);
}

export async function vaultSearchStudyDb(term, ctx = {}) {
  const store = await getStore();
  return searchStudyDb(store, term, ctx);
}

export async function vaultIndexStats() {
  const store = await getStore();
  return store.stats();
}

/** Test helper: replace the store (e.g. after close). */
export function resetVaultIndexForTests() {
  storePromise = null;
  queue.length = 0;
  paused = 0;
  pumping = false;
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
