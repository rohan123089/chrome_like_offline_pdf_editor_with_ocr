/**
 * First-page thumbnails for Home cards. Rendered with pdf.js (global pdfjsLib),
 * a couple at a time, and cached as WebP blobs keyed by rootId|rel|size|mtime so
 * an unchanged file is never rendered twice.
 */

import { homeGet, homePut, homeEntries, homeDelete } from "./homeDb.js";

const MAX_CONCURRENT = 2;
const MAX_BYTES = 80 * 1024 * 1024;
const RENDER_WIDTH = 360;

/** @type {Map<string, { url: string|null, pages: number, fp: string }>} */
const memo = new Map();
/** @type {Map<string, Promise<{ url: string|null, pages: number, fp: string }|null>>} */
const pending = new Map();
const queue = [];
let active = 0;

export function thumbKey(rootId, file) {
  return `${rootId}|${file.rel}|${file.size}|${file.mtime}`;
}

export function peekThumb(key) {
  return memo.get(key) || null;
}

let memoPreloaded = null;

/** Fill the in-memory thumbnail and note memos from IndexedDB in one read (before Home's first paint). */
export function preloadThumbMemo() {
  memoPreloaded ||= homeEntries("thumbs").then((entries) => {
    for (const [key, record] of entries || []) {
      if (typeof key !== "string" || !record) continue;
      if (key.startsWith("md|")) {
        if (record.title && !noteMemo.has(key.slice(3))) noteMemo.set(key.slice(3), record);
      } else if (!memo.has(key)) {
        remember(key, record);
      }
    }
  });
  return memoPreloaded;
}

function remember(key, record) {
  const value = { url: record?.blob ? URL.createObjectURL(record.blob) : null, pages: record?.pages || 0, fp: record?.fp || "" };
  memo.set(key, value);
  return value;
}

/** Same hex SHA-256 the editor uses as a PDF's fingerprint. */
async function fingerprintOf(bytes) {
  if (!globalThis.crypto?.subtle) return "";
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function renderFirstPage(bytes) {
  const pdfjs = globalThis.pdfjsLib;
  if (!pdfjs) throw new Error("pdf.js not loaded");
  const fp = await fingerprintOf(bytes).catch(() => "");
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, RENDER_WIDTH / Math.max(1, base.width));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
    return { blob, pages: doc.numPages, fp };
  } finally {
    doc.destroy().catch?.(() => {});
  }
}

function pump() {
  while (active < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    if (job.cancelled) continue;
    active += 1;
    job
      .run()
      .then(job.resolve, () => job.resolve(null))
      .finally(() => {
        active -= 1;
        pump();
      });
  }
}

/**
 * Thumbnail for a file, from memory, the IndexedDB cache, or a fresh render.
 * @param {string} key thumbKey()
 * @param {() => Promise<ArrayBuffer>} loadBytes
 * @param {{ size?: number }} [meta]
 * @returns {Promise<{ url: string|null, pages: number }|null>}
 */
export function requestThumb(key, loadBytes, { size = 0 } = {}) {
  if (memo.has(key)) return Promise.resolve(memo.get(key));
  if (pending.has(key)) return pending.get(key);
  const promise = new Promise((resolve) => {
    const job = {
      cancelled: false,
      resolve,
      run: async () => {
        const cached = await homeGet("thumbs", key).catch(() => null);
        if (cached) return remember(key, cached);
        if (size > MAX_BYTES) return remember(key, { blob: null, pages: 0 });
        let record;
        try {
          const bytes = await loadBytes();
          record = await renderFirstPage(bytes);
        } catch {
          record = { blob: null, pages: 0, failed: true };
        }
        await homePut("thumbs", key, record).catch(() => {});
        return remember(key, record);
      },
    };
    job.key = key;
    queue.push(job);
    pump();
  }).finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}

const NOTE_HEAD_BYTES = 16 * 1024;
/** @type {Map<string, { title: string, excerpt: string[], tags: string[] }>} */
const noteMemo = new Map();
const notePending = new Map();

export function peekNoteMeta(key) {
  return noteMemo.get(key) || null;
}

/**
 * Card metadata for a Markdown note (title / excerpt / tags), cached in the
 * same IndexedDB store as thumbnails under "md|" + key.
 * @param {(maxBytes: number) => Promise<{ text: string }>} loadText
 * @param {(text: string) => { title: string, excerpt: string[], tags: string[] }} parse
 */
export function requestNoteMeta(key, loadText, parse) {
  if (noteMemo.has(key)) return Promise.resolve(noteMemo.get(key));
  if (notePending.has(key)) return notePending.get(key);
  const promise = (async () => {
    const cached = await homeGet("thumbs", `md|${key}`).catch(() => null);
    if (cached?.title) {
      noteMemo.set(key, cached);
      return cached;
    }
    try {
      const { text } = await loadText(NOTE_HEAD_BYTES);
      const meta = parse(text);
      noteMemo.set(key, meta);
      await homePut("thumbs", `md|${key}`, meta).catch(() => {});
      return meta;
    } catch {
      return null;
    }
  })().finally(() => notePending.delete(key));
  notePending.set(key, promise);
  return promise;
}

/** thumbKey → [rel, "|size|mtime"] for keys of this pinned folder. */
function splitKey(key, rootId) {
  if (!key.startsWith(`${rootId}|`)) return null;
  const body = key.slice(rootId.length + 1);
  const cut = body.lastIndexOf("|", body.lastIndexOf("|") - 1);
  return cut < 0 ? null : [body.slice(0, cut), body.slice(cut)];
}

function keysUnder(map, rootId, rel) {
  const out = [];
  for (const key of map.keys()) {
    const parts = splitKey(key, rootId);
    if (parts && (parts[0] === rel || parts[0].startsWith(`${rel}/`))) out.push([key, parts]);
  }
  return out;
}

/** A file or folder moved: its cached pictures and note previews follow it (same size and date). */
export async function renameThumbKeys(fromRootId, fromRel, toRootId, toRel) {
  await preloadThumbMemo().catch(() => {});
  for (const [map, dbPrefix] of [[memo, ""], [noteMemo, "md|"]]) {
    for (const [key, [rel, tail]] of keysUnder(map, fromRootId, fromRel)) {
      const next = `${toRootId}|${toRel}${rel.slice(fromRel.length)}${tail}`;
      map.set(next, map.get(key));
      map.delete(key);
      const record = await homeGet("thumbs", dbPrefix + key).catch(() => null);
      if (record) await homePut("thumbs", dbPrefix + next, record).catch(() => {});
      await homeDelete("thumbs", dbPrefix + key).catch(() => {});
    }
  }
}

/** A file or folder was deleted: drop its cached pictures. */
export async function dropThumbKeys(rootId, rel) {
  await preloadThumbMemo().catch(() => {});
  for (const [map, dbPrefix] of [[memo, ""], [noteMemo, "md|"]]) {
    for (const [key] of keysUnder(map, rootId, rel)) {
      if (map === memo && map.get(key)?.url) URL.revokeObjectURL(map.get(key).url);
      map.delete(key);
      await homeDelete("thumbs", dbPrefix + key).catch(() => {});
    }
  }
}

/** Drop queued (not yet started) work for cards that scrolled away. */
export function cancelThumb(key) {
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    const job = queue[i];
    if (job.key !== key) continue;
    job.cancelled = true;
    queue.splice(i, 1);
    job.resolve(null);
  }
}
