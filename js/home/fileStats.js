/**
 * Per-file facts Home shows on cards: opens (frecency), reading progress,
 * annotation / unsaved / OCR / Drive flags. Keyed by pinned-folder id +
 * relative path; the content fingerprint links identical copies so they share
 * progress and dots. Everything is held in memory and written to the Home DB
 * in small batches.
 */

import { homeEntries, homePut, homeDelete } from "./homeDb.js";

const OPENS_MAX = 24;
const OPEN_DEDUPE_MS = 3000;
const WRITE_DELAY_MS = 400;
/** Fields identical copies share (the most recently touched copy wins). */
const SHARED_FIELDS = ["pageCount", "lastPage", "annotationCount", "unsaved", "ocrPages", "driveId"];

/** @type {Map<string, object>} */
const records = new Map();
/** fingerprint → Set of record keys */
const byFp = new Map();
const listeners = new Set();
const pendingWrites = new Set();
let writeTimer = 0;
let loading = null;
let loaded = false;

export function statsKey(rootId, rel) {
  return `${rootId}|${rel}`;
}

function unindex(key, fp) {
  if (!fp) return;
  const set = byFp.get(fp);
  if (!set) return;
  set.delete(key);
  if (!set.size) byFp.delete(fp);
}

function index(key, fp) {
  if (!fp) return;
  if (!byFp.has(fp)) byFp.set(fp, new Set());
  byFp.get(fp).add(key);
}

function flushWrites() {
  writeTimer = 0;
  // Until the stored records are in, a write could clobber one with a partial early record.
  if (!loaded) {
    loadStats();
    writeTimer = setTimeout(flushWrites, WRITE_DELAY_MS);
    return;
  }
  writePending();
}

function writePending() {
  const keys = [...pendingWrites];
  pendingWrites.clear();
  return Promise.all(
    keys.map((k) => {
      const value = records.get(k);
      return value ? homePut("stats", k, value).catch(() => {}) : null;
    }),
  );
}

/** Write everything pending right away (the app is closing). */
export async function flushStats() {
  clearTimeout(writeTimer);
  writeTimer = 0;
  await loadStats();
  clearTimeout(writeTimer);
  writeTimer = 0;
  await writePending();
}

function put(key, rec) {
  const prev = records.get(key);
  if (prev?.fingerprint !== rec.fingerprint) {
    unindex(key, prev?.fingerprint);
    index(key, rec.fingerprint);
  }
  records.set(key, rec);
  pendingWrites.add(key);
  if (!writeTimer) writeTimer = setTimeout(flushWrites, WRITE_DELAY_MS);
  for (const fn of listeners) {
    try {
      fn(rec);
    } catch {
      /* listener errors never block stats */
    }
  }
}

/** A stored record plus whatever was written in memory before loading finished (newer facts win). */
function mergeLoaded(stored, early) {
  const opens = [...new Set([...(stored.opens || []), ...(early.opens || [])])].sort((a, b) => a - b).slice(-OPENS_MAX);
  const merged = { ...stored, ...early, opens };
  if (!early.touchedAt && stored.touchedAt) merged.touchedAt = stored.touchedAt;
  if (!early.lastOpenedAt && stored.lastOpenedAt) merged.lastOpenedAt = stored.lastOpenedAt;
  return merged;
}

/** Load every record once; later calls share the same promise. */
export function loadStats() {
  if (!loading) {
    loading = homeEntries("stats")
      .then((entries) => {
        for (const [key, value] of entries) {
          if (!value || typeof key !== "string") continue;
          const early = records.get(key);
          if (!early) {
            records.set(key, value);
            index(key, value.fingerprint);
            continue;
          }
          const merged = mergeLoaded(value, early);
          unindex(key, early.fingerprint);
          index(key, merged.fingerprint);
          records.set(key, merged);
          pendingWrites.add(key);
        }
        if (pendingWrites.size && !writeTimer) {
          writeTimer = setTimeout(flushWrites, WRITE_DELAY_MS);
        }
      })
      .catch(() => {})
      .finally(() => {
        loaded = true;
      });
  }
  return loading;
}

export function onStatsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * What a card should show for a file. Copies with the same fingerprint lend
 * their progress / flags when they were touched more recently. A record whose
 * size no longer matches the file on disk keeps its own facts but stops
 * linking copies (its fingerprint is stale).
 * @param {{ size?: number }} [file]
 */
export function getStats(rootId, rel, file = null) {
  const own = records.get(statsKey(rootId, rel)) || null;
  const fpUsable = own?.fingerprint && (!file || !own.size || own.size === file.size);
  if (!fpUsable) return own;
  const keys = byFp.get(own.fingerprint);
  if (!keys || keys.size < 2) return own;
  const view = { ...own, copies: keys.size };
  for (const field of SHARED_FIELDS) {
    let best = own[field] != null ? own : null;
    for (const k of keys) {
      const other = records.get(k);
      if (!other || other === own || other[field] == null) continue;
      if (!best || (other.touchedAt || 0) > (best.touchedAt || 0)) best = other;
    }
    if (best) view[field] = best[field];
  }
  return view;
}

export function updateStats(rootId, rel, patch, { touch = true } = {}) {
  if (!rootId || !rel) return null;
  const key = statsKey(rootId, rel);
  const prev = records.get(key) || { rootId, rel, opens: [] };
  const next = { ...prev, ...patch, rootId, rel };
  if (touch) next.touchedAt = Date.now();
  const changed = Object.keys(patch).some((k) => prev[k] !== next[k]) || touch !== false;
  if (!changed) return prev;
  put(key, next);
  return next;
}

/** An open from the editor. Reopens within a few seconds count once. */
export function recordOpen(rootId, rel, { fingerprint = "", pageCount = 0, size = 0, mtime = 0, now = Date.now() } = {}) {
  if (!rootId || !rel) return null;
  const prev = records.get(statsKey(rootId, rel));
  const opens = (prev?.opens || []).slice();
  if (!opens.length || now - opens[opens.length - 1] > OPEN_DEDUPE_MS) opens.push(now);
  while (opens.length > OPENS_MAX) opens.shift();
  const patch = { opens, lastOpenedAt: now };
  if (fingerprint) patch.fingerprint = fingerprint;
  if (pageCount) patch.pageCount = pageCount;
  if (size) patch.size = size;
  if (mtime) patch.mtime = mtime;
  return updateStats(rootId, rel, patch);
}

/** Fingerprint learned in the background (thumbnail pass); doesn't count as activity. */
export function noteFingerprint(rootId, rel, fingerprint, { size = 0, pageCount = 0 } = {}) {
  if (!fingerprint) return;
  const prev = records.get(statsKey(rootId, rel));
  if (prev?.fingerprint === fingerprint && (!size || prev.size === size)) return;
  const patch = { fingerprint };
  if (size) patch.size = size;
  if (pageCount && !prev?.pageCount) patch.pageCount = pageCount;
  updateStats(rootId, rel, patch, { touch: false });
}

export function allStats() {
  return [...records.values()];
}

/** Fingerprints of files known to exist in pinned folders on this device. */
export function localFingerprints() {
  return new Set(byFp.keys());
}

export function keysForFingerprint(fingerprint) {
  return [...(byFp.get(fingerprint) || [])];
}

/** `rel` itself or anything inside it when it's a folder → the matching path under `toRel`, else null. */
export function movedRel(rel, fromRel, toRel) {
  if (rel === fromRel) return toRel;
  return rel.startsWith(`${fromRel}/`) ? toRel + rel.slice(fromRel.length) : null;
}

/** A file or folder moved (possibly into another pinned folder): its records follow it. */
export async function renameStatsKeys(fromRootId, fromRel, toRootId, toRel) {
  await loadStats();
  for (const [key, rec] of [...records]) {
    if (rec.rootId !== fromRootId) continue;
    const rel = movedRel(rec.rel, fromRel, toRel);
    if (rel == null) continue;
    records.delete(key);
    unindex(key, rec.fingerprint);
    pendingWrites.delete(key);
    homeDelete("stats", key).catch(() => {});
    put(statsKey(toRootId, rel), { ...rec, rootId: toRootId, rel });
  }
}

/** A file or folder was deleted: forget its records. */
export async function dropStatsKeys(rootId, rel) {
  await loadStats();
  for (const [key, rec] of [...records]) {
    if (rec.rootId !== rootId || movedRel(rec.rel, rel, rel) == null) continue;
    records.delete(key);
    unindex(key, rec.fingerprint);
    pendingWrites.delete(key);
    homeDelete("stats", key).catch(() => {});
  }
}
