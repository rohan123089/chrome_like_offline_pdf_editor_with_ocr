/**
 * Search inside files on Home. Text of every PDF and note in the pinned
 * folders is extracted in idle time and kept in IndexedDB: "text" holds page
 * texts plus OCR, "textMeta" a small record per file with its word list, which
 * stays in memory so a query only opens the files that can match.
 */

import { homeGet, homePut, homeDelete, homeEntries } from "./homeDb.js";
import * as model from "./homeModel.js";
import { createRecognizer, renderPageToCanvas } from "../ocr.js";
import { mergeCachedOcr } from "../core/sharedOcrCache.js";

const MAX_PDF_BYTES = 200 * 1024 * 1024;
const MAX_PAGES = 2000;
const MAX_CHARS = 4_000_000;
const MD_MAX_BYTES = 2 * 1024 * 1024;
const FILE_GAP_MS = 200;
const BUSY_RETRY_MS = 2000;
/** While a big first-time vault scan is queued, leave more air between files. */
const FILE_GAP_HEAVY_MS = 450;
const CANDIDATES = 40;
const TEXT_CACHE = 16;
const OCR_FLUSH_MS = 800;

const keyOf = (rootId, rel) => `${rootId}|${rel}`;

const cfg = {
  /** (root, file) => Promise<ArrayBuffer> */
  readPdf: null,
  /** (root, file, maxBytes) => Promise<string> */
  readText: null,
  isBusy: () => false,
  /** (root, file) => number — higher is indexed sooner */
  priorityOf: () => 0,
  /** (root, file) => absolute path, when the desktop API can see the file */
  pathOf: null,
  /** () => absolute paths of pinned folders */
  rootsOf: null,
  /** window.electronAPI, or null in the browser */
  sharedOcr: null,
  /**
   * Optional S5 vault-index sink. Called after a file's text is stored.
   * ({ key, rootId, rel, name, kind, size, mtime, sha, pages, ocr, pageCount }) => void
   */
  onIndexed: null,
};
/** key → meta: { rootId, rel, name, kind, size, mtime, pageCount, v, failed, scanned, sparse, ocrCount, needOcr, terms } */
const metas = new Map();
let loading = null;
/** key → { root, file, kind } */
const queue = new Map();
let pumping = false;
let paused = 0;
const progress = { done: 0, total: 0, current: "" };
const listeners = new Set();
/** key → { pages, ocr } (LRU) */
const textCache = new Map();
/** key → record with OCR text not yet written */
const pendingOcr = new Map();
let ocrFlushTimer = 0;
/** Roots whose files couldn't be read this session (browser folder permission, unplugged drive). */
const unreadableRoots = new Set();
const readFailures = new Map();
let publishedRoots = null;
let hubReachable = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function idle(ms = 0) {
  return new Promise((resolve) => {
    const go = () => (typeof requestIdleCallback === "function" ? requestIdleCallback(() => resolve(), { timeout: 1000 }) : setTimeout(resolve, 0));
    if (ms) setTimeout(go, ms);
    else go();
  });
}

export function configureTextIndex(options) {
  Object.assign(cfg, options);
}

export function onTextIndexChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  const p = textIndexProgress();
  for (const fn of listeners) {
    try {
      fn(p);
    } catch {
      /* a listener's problem */
    }
  }
}

export function textIndexProgress() {
  return { pending: queue.size, done: progress.done, total: progress.total, current: progress.current, docs: metas.size, paused: paused > 0 };
}

/**
 * Pause background PDF/note text extraction (UI activity, OCR, etc.).
 * Call the returned function to resume. Nested pauses are counted.
 */
export function pauseTextIndex(_reason = "") {
  paused += 1;
  emit();
  return () => {
    paused = Math.max(0, paused - 1);
    emit();
    if (paused === 0) pump();
  };
}

export function loadTextIndex() {
  if (!loading) {
    loading = homeEntries("textMeta")
      .then((entries) => {
        for (const [key, meta] of entries) if (!metas.has(key)) metas.set(key, meta);
      })
      .catch(() => {});
  }
  return loading;
}

function kindOf(name) {
  return model.isPdfName(name) ? "pdf" : model.isNoteName(name) ? "md" : null;
}

function isCurrent(meta, file) {
  return meta.v === model.TEXT_INDEX_VERSION && meta.size === file.size && (!meta.mtime || !file.mtime || meta.mtime === file.mtime);
}

/**
 * Bring one pinned folder's index in line with its latest scan: queue new or
 * changed files, forget deleted ones. Cloud-only files keep their entry (if
 * they were ever opened) but are never read from Drive for indexing.
 */
export async function syncRootText(root, files) {
  await loadTextIndex();
  const prefix = `${root.id}|`;
  const keep = new Set();
  let added = 0;
  if (files.length) {
    unreadableRoots.delete(root.id);
    readFailures.delete(root.id);
  }
  for (const file of files) {
    const key = keyOf(root.id, file.rel);
    keep.add(key);
    const kind = kindOf(file.name);
    if (!kind || file.cloud) continue;
    const meta = metas.get(key);
    if (meta && isCurrent(meta, file)) {
      if (!meta.mtime && file.mtime) {
        meta.mtime = file.mtime;
        homePut("textMeta", key, meta).catch(() => {});
      }
      continue;
    }
    if (kind === "pdf" && file.size > MAX_PDF_BYTES) continue;
    const job = queue.get(key);
    if (job) job.file = file;
    else {
      queue.set(key, { root, file, kind });
      added += 1;
    }
  }
  for (const key of [...metas.keys()]) if (key.startsWith(prefix) && !keep.has(key)) removeDoc(key);
  for (const key of [...queue.keys()]) {
    if (key.startsWith(prefix) && !keep.has(key)) {
      queue.delete(key);
      progress.total = Math.max(progress.done, progress.total - 1);
    }
  }
  if (added) {
    progress.total += added;
    pump();
  }
  publishOcrRoots();
  emit();
}

function removeDoc(key) {
  metas.delete(key);
  textCache.delete(key);
  pendingOcr.delete(key);
  homeDelete("textMeta", key).catch(() => {});
  homeDelete("text", key).catch(() => {});
}

function nextJob() {
  let best = null;
  let bestP = -Infinity;
  for (const entry of queue) {
    const p = Number(cfg.priorityOf(entry[1].root, entry[1].file)) || 0;
    if (p > bestP) {
      best = entry;
      bestP = p;
    }
  }
  return best;
}

async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.size) {
      if (paused || cfg.isBusy()) {
        await sleep(BUSY_RETRY_MS);
        continue;
      }
      const [key, job] = nextJob();
      queue.delete(key);
      if (unreadableRoots.has(job.root.id)) {
        progress.done += 1;
        continue;
      }
      progress.current = job.file.name;
      emit();
      await indexJob(key, job).catch(() => {});
      progress.done += 1;
      emit();
      const gap = queue.size > 12 ? FILE_GAP_HEAVY_MS : FILE_GAP_MS;
      await idle(gap);
    }
  } finally {
    pumping = false;
    progress.done = 0;
    progress.total = 0;
    progress.current = "";
    emit();
  }
}

async function indexJob(key, { root, file, kind }, { urgent = false } = {}) {
  let data;
  try {
    data = kind === "pdf" ? await cfg.readPdf(root, file) : await cfg.readText(root, file, MD_MAX_BYTES);
    readFailures.delete(root.id);
  } catch (error) {
    const fails = (readFailures.get(root.id) || 0) + 1;
    readFailures.set(root.id, fails);
    if (error?.name === "FolderPermissionError" || fails >= 5) unreadableRoots.add(root.id);
    return;
  }
  const already = metas.get(key);
  if (already && isCurrent(already, file)) return;
  let pages = [];
  let pageCount = 0;
  let failed = false;
  try {
    if (kind === "pdf") ({ pages, pageCount } = await extractPdfPages(data, { urgent }));
    else {
      pages = String(data || "").split(/\r?\n/);
      pageCount = pages.length;
    }
  } catch {
    failed = true;
  }
  let sha = "";
  let cachedOcr = null;
  if (kind === "pdf" && data && cfg.sharedOcr?.ocrCacheReadSha) {
    sha = await sha256Bytes(data).catch(() => "");
    if (sha) {
      const hit = await cfg.sharedOcr.ocrCacheReadSha(sha).catch(() => null);
      if (hit?.hit) cachedOcr = hit.pages;
    }
  }
  await storeDoc(key, { rootId: root.id, rel: file.rel, name: file.name, kind, size: file.size, mtime: file.mtime || null, pages, pageCount, failed, sha, cachedOcr });
}

function pageText(items) {
  let out = "";
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    out += item.str;
    out += item.hasEOL ? "\n" : " ";
  }
  return out.replace(/[ \t]+/g, " ").trim();
}

/** `urgent`: the user is waiting on this file, so don't pause for the app being busy. */
async function extractPdfPages(bytes, { urgent = false } = {}) {
  const pdfjs = globalThis.pdfjsLib;
  if (!pdfjs) throw new Error("pdf.js not loaded");
  const doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  try {
    const n = Math.min(doc.numPages, MAX_PAGES);
    const pages = [];
    let chars = 0;
    for (let p = 1; p <= n; p += 1) {
      let text = "";
      if (chars < MAX_CHARS) {
        try {
          text = pageText((await (await doc.getPage(p)).getTextContent()).items);
        } catch {
          text = "";
        }
      }
      chars += text.length;
      pages.push(text);
      // Yield every page so a 200+ page PDF cannot freeze clicks/resize mid-extract.
      if (p % 2 === 0) await idle();
      while (!urgent && (paused || cfg.isBusy())) await sleep(BUSY_RETRY_MS);
    }
    return { pages, pageCount: doc.numPages };
  } finally {
    doc.destroy().catch?.(() => {});
  }
}

function buildMeta(info, record) {
  const kind = info.kind;
  const ocr = record.ocr || {};
  const sparse = kind === "pdf" ? model.sparsePages(record.pages) : [];
  const ocrTexts = Object.values(ocr).filter((t) => String(t || "").trim());
  return {
    rootId: info.rootId,
    rel: info.rel,
    name: info.name,
    kind,
    size: info.size,
    mtime: info.mtime || null,
    pageCount: info.pageCount || record.pages.length,
    v: model.TEXT_INDEX_VERSION,
    indexedAt: Date.now(),
    failed: Boolean(info.failed),
    scanned: kind === "pdf" && model.looksScanned(record.pages),
    sparse,
    ocrCount: ocrTexts.length,
    needOcr: sparse.filter((p) => !(p in ocr)).length,
    terms: info.failed ? " " : model.termsOf(record.pages.concat(ocrTexts)),
    ...(info.sha ? { sha: info.sha } : {}),
  };
}

export async function sha256Bytes(data) {
  const u8 = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const digest = await crypto.subtle.digest("SHA-256", u8);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function ocrHubReachable() {
  return hubReachable;
}

export async function probeOcrHub() {
  if (!cfg.sharedOcr?.ocrHubStatus) {
    hubReachable = false;
    return false;
  }
  const status = await cfg.sharedOcr.ocrHubStatus().catch(() => null);
  hubReachable = Boolean(status && (status.mode || status.queuedFiles != null));
  return hubReachable;
}

function publishOcrRoots() {
  if (typeof cfg.rootsOf !== "function" || !cfg.sharedOcr?.ocrHubRoots) return;
  const roots = [...new Set((cfg.rootsOf() || []).filter((p) => typeof p === "string" && p))];
  const key = roots.join("\n");
  if (key === publishedRoots) return;
  publishedRoots = key;
  cfg.sharedOcr.ocrHubRoots({ roots }).catch(() => {});
}

function cacheRecord(key, record) {
  textCache.delete(key);
  textCache.set(key, record);
  while (textCache.size > TEXT_CACHE) textCache.delete(textCache.keys().next().value);
}

async function readRecord(key) {
  if (pendingOcr.has(key)) return pendingOcr.get(key);
  if (textCache.has(key)) {
    const hit = textCache.get(key);
    cacheRecord(key, hit);
    return hit;
  }
  const record = await homeGet("text", key).catch(() => null);
  if (!record) return null;
  record.ocr = record.ocr || {};
  cacheRecord(key, record);
  return record;
}

async function writeDoc(key, info, record) {
  const meta = buildMeta(info, record);
  metas.set(key, meta);
  cacheRecord(key, record);
  await homePut("text", key, record);
  await homePut("textMeta", key, meta);
  try {
    cfg.onIndexed?.({
      key,
      rootId: info.rootId,
      rel: info.rel,
      name: info.name,
      kind: info.kind,
      size: info.size,
      mtime: info.mtime ?? null,
      sha: meta.sha || info.sha || "",
      pages: record.pages,
      ocr: record.ocr || {},
      pageCount: meta.pageCount,
    });
  } catch {
    /* vault index must not break Home search */
  }
  return meta;
}

/** Store fresh text for a file; OCR survives when the file itself didn't change, and a cache hit fills the rest. */
async function storeDoc(key, info) {
  const prev = metas.get(key);
  let ocr = {};
  if (prev && prev.size === info.size && prev.pageCount === info.pageCount) ocr = (await readRecord(key))?.ocr || {};
  if (info.cachedOcr) ocr = mergeCachedOcr(ocr, info.cachedOcr);
  const sha = info.sha || (prev && prev.size === info.size ? prev.sha : "") || "";
  return writeDoc(key, { ...info, sha }, { pages: info.pages, ocr });
}

/**
 * Page texts of a PDF in a pinned folder, with OCR text for pages that had none. Uses the index
 * when it's current, otherwise extracts the file now. `[{ page, text }]`.
 */
export async function documentPages(root, file) {
  await loadTextIndex();
  const key = keyOf(root.id, file.rel);
  let meta = metas.get(key);
  if (!meta || !isCurrent(meta, file)) {
    queue.delete(key);
    await indexJob(key, { root, file, kind: "pdf" }, { urgent: true });
    meta = metas.get(key);
  }
  const record = meta && !meta.failed ? await readRecord(key) : null;
  if (!record) throw new Error(`Couldn't read the text of “${file.name}”.`);
  return record.pages.map((t, i) => ({ page: i + 1, text: String(t || "").trim() || String(record.ocr?.[i + 1] || "").trim() }));
}

/**
 * A pinned-folder PDF was just opened in the editor: use the text it already
 * extracted (no second read), and hand back OCR done earlier so in-document
 * search sees it too. Returns `{ [page]: text }`.
 */
export async function captureDocument(rootId, rel, { name, pages, pageCount, size }) {
  await loadTextIndex();
  const key = keyOf(rootId, rel);
  queue.delete(key);
  const prev = metas.get(key);
  if (prev && prev.v === model.TEXT_INDEX_VERSION && !prev.failed && prev.size === size && prev.pageCount === pageCount) {
    return { ...((await readRecord(key))?.ocr || {}) };
  }
  const trimmed = pages.slice(0, MAX_PAGES).map((t) => String(t || "").replace(/[ \t]+/g, " ").trim());
  const meta = await storeDoc(key, { rootId, rel, name, kind: "pdf", size, mtime: null, pages: trimmed, pageCount, failed: false });
  emit();
  return meta ? { ...((await readRecord(key))?.ocr || {}) } : {};
}

/** The editor moved/removed pages of this file: its per-page text no longer lines up, so re-index it later. */
export async function forgetDocumentText(rootId, rel) {
  await loadTextIndex();
  const key = keyOf(rootId, rel);
  pendingOcr.delete(key);
  textCache.delete(key);
  if (!metas.delete(key)) return;
  await homeDelete("text", key).catch(() => {});
  await homeDelete("textMeta", key).catch(() => {});
  emit();
}

function movedRel(rel, fromRel, toRel) {
  if (rel === fromRel) return toRel;
  return String(rel).startsWith(`${fromRel}/`) ? toRel + rel.slice(fromRel.length) : null;
}

/** A file or folder moved: its text and OCR follow it instead of being extracted again. */
export async function renameTextKeys(fromRootId, fromRel, toRootId, toRel) {
  await loadTextIndex();
  for (const [key, meta] of [...metas]) {
    if (meta.rootId !== fromRootId) continue;
    const rel = movedRel(meta.rel, fromRel, toRel);
    if (rel == null) continue;
    const next = keyOf(toRootId, rel);
    const record = await readRecord(key);
    const moved = { ...meta, rootId: toRootId, rel, name: model.baseName(rel) };
    metas.delete(key);
    textCache.delete(key);
    pendingOcr.delete(key);
    queue.delete(key);
    metas.set(next, moved);
    if (record) {
      cacheRecord(next, record);
      await homePut("text", next, record).catch(() => {});
    }
    await homePut("textMeta", next, moved).catch(() => {});
    await homeDelete("text", key).catch(() => {});
    await homeDelete("textMeta", key).catch(() => {});
  }
  emit();
}

/** A file or folder was deleted: drop its text. */
export async function dropTextKeys(rootId, rel) {
  await loadTextIndex();
  for (const [key, meta] of [...metas]) {
    if (meta.rootId === rootId && movedRel(meta.rel, rel, rel) != null) removeDoc(key);
  }
  for (const [key, job] of [...queue]) {
    if (job.root.id === rootId && movedRel(job.file.rel, rel, rel) != null) queue.delete(key);
  }
  emit();
}

/** OCR text for one page of an indexed file (from the editor's OCR buttons). */
export async function addOcrText(rootId, rel, page, text) {
  await loadTextIndex();
  const key = keyOf(rootId, rel);
  if (!metas.has(key)) return;
  const record = await readRecord(key);
  if (!record) return;
  record.ocr[page] = String(text || "").trim();
  pendingOcr.set(key, record);
  clearTimeout(ocrFlushTimer);
  ocrFlushTimer = setTimeout(flushOcr, OCR_FLUSH_MS);
}

async function flushOcr() {
  const batch = [...pendingOcr];
  pendingOcr.clear();
  for (const [key, record] of batch) {
    const meta = metas.get(key);
    if (meta) await writeDoc(key, meta, record).catch(() => {});
  }
  emit();
}

function pagesForSearch(meta, record) {
  if (meta.kind !== "pdf") return record.pages;
  return record.pages.map((t, i) => {
    const o = record.ocr[i + 1];
    return o ? (t ? `${t}\n${o}` : o) : t;
  });
}

/**
 * Files whose text matches every word of the query, best first, each with up
 * to three page hits `{ page, segments }`. `scope(meta)` limits which files
 * count; `boostOf(meta)` nudges often-used files up.
 */
/**
 * Words used across indexed PDFs (OCR included) and notes, with how many of each kind of
 * document use them: `Map<word, { pdf, md }>`, lowercase letters only (3–40 chars).
 * Used by the spellchecker as "your vocabulary". Never blocks: returns the last build
 * (empty at first) and rebuilds in idle time when the index has grown or changed,
 * at most every VOCAB_MIN_AGE_MS.
 */
const VOCAB_MIN_AGE_MS = 3 * 60 * 1000;
let vocabCache = new Map();
let vocabBuiltAt = 0;
let vocabDocs = -1;
let vocabPending = false;
export function textVocabulary() {
  const age = Date.now() - vocabBuiltAt;
  const neverBuilt = vocabDocs < 0;
  // Empty right after startup while the index loads: try again soon. Otherwise only when it changed.
  const due = neverBuilt || (!vocabCache.size && age > 5000) || (vocabDocs !== metas.size && age > VOCAB_MIN_AGE_MS);
  if (due && !vocabPending) {
    vocabPending = true;
    const run = () => {
      vocabPending = false;
      loadTextIndex().then(() => {
        vocabCache = buildVocabulary();
        vocabBuiltAt = Date.now();
        vocabDocs = metas.size;
      });
    };
    if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 4000 });
    else setTimeout(run, 50);
  }
  return vocabCache;
}

function buildVocabulary() {
  const out = new Map();
  for (const meta of metas.values()) {
    if (meta.failed || !meta.terms || meta.terms.length < 3) continue;
    const kind = meta.kind === "pdf" ? "pdf" : "md";
    for (const w of meta.terms.split(" ")) {
      if (w.length < 3 || w.length > 40 || !/^[a-z][a-z'-]*[a-z]$/.test(w)) continue;
      const hit = out.get(w);
      if (hit) hit[kind] += 1;
      else out.set(w, kind === "pdf" ? { pdf: 1, md: 0 } : { pdf: 0, md: 1 });
    }
  }
  return out;
}

export async function searchText(query, { scope = null, boostOf = null, limit = 30 } = {}) {
  const tokens = model.searchTokens(query);
  if (!tokens.length || tokens.join("").length < 2) return { results: [], matched: 0 };
  await loadTextIndex();
  const nameTokens = tokens.filter((t) => t.length > 1);
  const candidates = [];
  for (const [key, meta] of metas) {
    if (meta.failed || !meta.terms || (scope && !scope(meta))) continue;
    if (!model.docMatchesTerms(meta.terms, tokens)) continue;
    const lowerName = String(meta.name || "").toLowerCase();
    const nameHit = nameTokens.length && nameTokens.every((t) => lowerName.includes(t)) ? 15 : 0;
    candidates.push({ key, meta, pre: (Number(boostOf?.(meta)) || 0) + nameHit });
  }
  candidates.sort((a, b) => b.pre - a.pre);
  const results = [];
  for (const c of candidates.slice(0, CANDIDATES)) {
    const record = await readRecord(c.key);
    if (!record) continue;
    const found = model.findPageHits(pagesForSearch(c.meta, record), query, { limit: 3 });
    if (!found.hits.length) continue;
    results.push({
      key: c.key,
      rootId: c.meta.rootId,
      rel: c.meta.rel,
      name: c.meta.name,
      kind: c.meta.kind,
      hits: found.hits.map((h) => ({ ...h, ocr: c.meta.kind === "pdf" && Boolean(record.ocr[h.page]) })),
      pageCount: found.pageCount,
      score: found.hits[0].score + c.pre,
    });
  }
  results.sort((a, b) => b.score - a.score || model.naturalCompare(a.name, b.name));
  return { results: results.slice(0, limit), matched: candidates.length };
}

/** Indexed PDFs with image-only pages nobody has OCR'd yet. */
export function scannedDocs(scope = null) {
  const out = [];
  for (const meta of metas.values()) {
    if (meta.kind !== "pdf" || meta.failed || !meta.needOcr) continue;
    if (!meta.scanned && meta.needOcr < 3) continue;
    if (scope && !scope(meta)) continue;
    out.push(meta);
  }
  return out;
}

/**
 * OCR the image-only pages of several files, one engine kept warm for all of
 * them. Background indexing waits meanwhile. `items`: [{ root, file }].
 */
export async function ocrDocuments(items, { onProgress = () => {}, isCancelled = () => false, onDocDone = () => {}, lang = "eng" } = {}) {
  await loadTextIndex();
  const plan = items
    .map(({ root, file }) => ({ root, file, key: keyOf(root.id, file.rel) }))
    .filter((it) => metas.get(it.key)?.needOcr);
  const totalPages = plan.reduce((n, it) => n + metas.get(it.key).needOcr, 0);
  if (cfg.sharedOcr?.ocrHubEnqueue && typeof cfg.pathOf === "function") {
    const paths = plan.map((it) => cfg.pathOf(it.root, it.file)).filter(Boolean);
    const queued = await cfg.sharedOcr.ocrHubEnqueue({ paths, priority: 0 }).catch(() => null);
    if (queued) {
      hubReachable = true;
      return { pagesDone: 0, totalPages, filesDone: 0, cancelled: false, via: "hub", queued: queued.queued };
    }
    hubReachable = false;
  }
  let pagesDone = 0;
  let filesDone = 0;
  paused += 1;
  emit();
  const recognizer = await createRecognizer(lang, { boxes: true });
  try {
    for (const it of plan) {
      if (isCancelled()) break;
      const meta = metas.get(it.key);
      const record = await readRecord(it.key);
      if (!meta || !record) continue;
      const todo = meta.sparse.filter((p) => !(p in record.ocr));
      if (!todo.length) continue;
      const doc = await globalThis.pdfjsLib.getDocument({ data: await cfg.readPdf(it.root, it.file), isEvalSupported: false }).promise;
      const filePath = typeof cfg.pathOf === "function" ? cfg.pathOf(it.root, it.file) : "";
      try {
        for (const page of todo) {
          if (isCancelled()) break;
          onProgress({ file: it.file, page, pagesDone, totalPages, filesDone, files: plan.length });
          const pdfPage = await doc.getPage(page);
          const rotate = ((Number(pdfPage.rotate) || 0) % 360 + 360) % 360;
          const canvas = await renderPageToCanvas(doc, page, 2);
          const found = await recognizer.recognize(canvas, rotate);
          const text = typeof found === "string" ? found : found?.text || "";
          record.ocr[page] = text;
          if (filePath && cfg.sharedOcr?.ocrCacheWrite) {
            await cfg.sharedOcr.ocrCacheWrite({
              filePath,
              pageCount: doc.numPages,
              pages: {
                [page]: {
                  text,
                  words: found?.words || [],
                  ...(Array.isArray(found?.blocks) && found.blocks.length ? { blocks: found.blocks } : {}),
                  engine: found?.engine || "tesseract.js@5",
                  lang,
                },
              },
            }).catch(() => {});
          }
          canvas.width = 0;
          canvas.height = 0;
          pagesDone += 1;
          if (pagesDone % 5 === 0) await writeDoc(it.key, meta, record);
        }
      } finally {
        doc.destroy().catch?.(() => {});
        const saved = await writeDoc(it.key, meta, record);
        filesDone += 1;
        onDocDone(it, saved);
      }
    }
  } finally {
    await recognizer.close();
    paused -= 1;
    emit();
  }
  return { pagesDone, totalPages, filesDone, cancelled: isCancelled() };
}
