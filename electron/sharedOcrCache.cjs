/**
 * Shared OCR cache (Projects/_Shared/Shared-OCR-Cache.md, Contract v1):
 * `%LOCALAPPDATA%\SharedOCR\v1\<first 2 hex>\<sha256>.json`, keyed by the SHA-256 of the file's
 * bytes. Organizer's hub is the background engine; this process reads and writes the same files
 * and sends it paths. A hit touches the entry's mtime (write rule 4).
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const http = require("node:http");
const { ipcMain } = require("electron");
const { isAllowed } = require("./fileSave.cjs");
const { insideHomeRoot } = require("./homeFileOps.cjs");

const SHA_RE = /^[0-9a-f]{64}$/;
const PAGE_TEXT_MAX = 20000;
const PAGE_KEY_RE = /^[1-9]\d*$/;
const ENGINES = new Set(["tesseract.js@7", "tesseract.js@5", "textdetector"]);
const RENAME_BACKOFF_MS = [50, 100, 200, 400, 800];
const RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

function cacheRoot() {
  const base = process.env.LOCALAPPDATA || path.join(require("node:os").homedir(), "AppData", "Local");
  return path.join(base, "SharedOCR");
}

function entryPath(sha, root = cacheRoot()) {
  return path.join(root, "v1", sha.slice(0, 2), `${sha}.json`);
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(filePath)
      .on("data", (d) => hash.update(d))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

const round4 = (n) => Math.round(Math.min(1, Math.max(0, Number(n) || 0)) * 10000) / 10000;

function validRaw(data, sha) {
  return Boolean(data && data.v === 1 && data.sha256 === sha && (data.kind === "pdf" || data.kind === "image") && data.pages && typeof data.pages === "object");
}

const COLOR_HEX = /^#[0-9a-f]{6}$/i;

function readBlocks(list) {
  if (!Array.isArray(list)) return null;
  const blocks = [];
  for (const b of list) {
    if (!b || (b.type !== "heading" && b.type !== "para") || typeof b.text !== "string" || !b.text.trim()) continue;
    const item = { type: b.type, text: b.text };
    if (b.bold === true) item.bold = true;
    if (b.underline === true) item.underline = true;
    if (typeof b.color === "string" && COLOR_HEX.test(b.color.trim())) item.color = b.color.trim().toLowerCase();
    blocks.push(item);
  }
  return blocks.length ? blocks : null;
}

/** The entry's pages as { "<n>": text } plus word boxes and paragraph blocks; null when it doesn't fit the contract. */
function parseEntry(raw, sha) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!validRaw(data, sha)) return null;
  const pages = {};
  const words = {};
  const blocks = {};
  for (const [key, page] of Object.entries(data.pages)) {
    const n = Number(key);
    if (!Number.isInteger(n) || n < 1 || typeof page?.text !== "string") continue;
    pages[n] = page.text.slice(0, PAGE_TEXT_MAX);
    if (Array.isArray(page.words) && page.words.length) words[n] = page.words;
    const kept = readBlocks(page.blocks);
    if (kept) blocks[n] = kept;
  }
  return { sha, kind: data.kind, pageCount: Number(data.pageCount) || 0, pages, words, blocks };
}

/** Optional `blocks`, still contract v1. `text` is those paragraphs joined by a blank line. */
function sanitizeBlocks(page) {
  if (!Array.isArray(page.blocks) || page.engine === "textdetector") return null;
  const blocks = [];
  let used = 0;
  for (const b of page.blocks) {
    if (!b || (b.type !== "heading" && b.type !== "para")) continue;
    let text = String(b.text || "").trim().replace(/\s+/g, " ");
    if (!text) continue;
    if (text.length > 2000) text = text.slice(0, 2000);
    const extra = blocks.length ? 2 : 0;
    if (used + extra >= PAGE_TEXT_MAX) break;
    if (used + extra + text.length > PAGE_TEXT_MAX) text = text.slice(0, PAGE_TEXT_MAX - used - extra);
    const item = { type: b.type, text };
    if (b.bold === true) item.bold = true;
    if (b.underline === true) item.underline = true;
    if (typeof b.color === "string" && COLOR_HEX.test(b.color.trim())) item.color = b.color.trim().toLowerCase();
    blocks.push(item);
    used += extra + text.length;
    if (blocks.length >= 200) break;
  }
  return blocks.length ? blocks : null;
}

function normalizePage(page) {
  if (!page || typeof page !== "object") throw new Error("page must be an object");
  if (!ENGINES.has(page.engine)) throw new Error(`unknown engine: ${page.engine}`);
  const blocks = sanitizeBlocks(page);
  const out = { text: blocks ? blocks.map((b) => b.text.replace(/<\/?u>/gi, "")).join("\n\n") : String(page.text ?? "").slice(0, PAGE_TEXT_MAX) };
  if (blocks) out.blocks = blocks;
  if (Array.isArray(page.words) && page.engine !== "textdetector") {
    out.words = page.words
      .filter((w) => Array.isArray(w) && w.length >= 5 && String(w[0]).length)
      .map((w) => [String(w[0]), round4(w[1]), round4(w[2]), round4(w[3]), round4(w[4])]);
  }
  out.engine = page.engine;
  out.lang = String(page.lang || "eng");
  out.t = Number.isFinite(page.t) ? page.t : Date.now();
  return out;
}

async function readRaw(file, sha) {
  try {
    const data = JSON.parse(await fs.promises.readFile(file, "utf8"));
    return validRaw(data, sha) ? data : null;
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(from, to) {
  for (let i = 0; ; i += 1) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error) {
      if (!RETRY_CODES.has(error.code) || i >= RENAME_BACKOFF_MS.length) throw error;
      await sleep(RENAME_BACKOFF_MS[i]);
    }
  }
}

/**
 * Merge `pages` into the entry (incoming page replaces the same page number).
 * `<sha>.json.<pid>.tmp` then rename. No locking. Never call for a password-protected PDF.
 */
async function writePages(sha, { kind, pageCount, pages }, root = cacheRoot()) {
  if (!SHA_RE.test(sha)) throw new Error("invalid sha256");
  if (kind !== "pdf" && kind !== "image") throw new Error("kind must be pdf or image");
  const incoming = {};
  for (const [key, page] of Object.entries(pages || {})) {
    if (!PAGE_KEY_RE.test(String(key))) throw new Error(`bad page key: ${key}`);
    if (kind === "image" && String(key) !== "1") throw new Error("images always use page 1");
    incoming[String(key)] = normalizePage(page);
  }
  if (!Object.keys(incoming).length) return null;
  const file = entryPath(sha, root);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const existing = await readRaw(file, sha);
  const count = Number.isInteger(pageCount) && pageCount > 0
    ? pageCount
    : Number.isInteger(existing?.pageCount)
      ? existing.pageCount
      : kind === "image"
        ? 1
        : undefined;
  const entry = {
    v: 1,
    sha256: sha,
    kind,
    ...(count ? { pageCount: count } : {}),
    pages: { ...(existing?.kind === kind ? existing.pages : {}), ...incoming },
  };
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(entry));
    await renameWithRetry(tmp, file);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
  return entry;
}

function miss(sha) {
  return { sha, hit: false, pages: {}, words: {}, blocks: {} };
}

async function readEntryAt(sha, root) {
  const file = entryPath(sha, root);
  const raw = await fs.promises.readFile(file, "utf8").catch(() => null);
  if (raw == null) return miss(sha);
  const entry = parseEntry(raw, sha);
  if (!entry) return miss(sha);
  const now = new Date();
  await fs.promises.utimes(file, now, now).catch(() => {});
  return { ...entry, hit: true };
}

/** OCR text for a PDF the user opened, or null (unreadable, not allowed). */
async function readSharedOcr({ filePath, root = cacheRoot() } = {}) {
  if (!filePath || !/\.pdf$/i.test(String(filePath)) || !isAllowed(filePath)) return null;
  const sha = await sha256File(path.resolve(filePath)).catch(() => "");
  if (!SHA_RE.test(sha)) return null;
  return readEntryAt(sha, root);
}

/** Same lookup when the caller already hashed the bytes it read. */
async function readSharedOcrBySha({ sha, root = cacheRoot() } = {}) {
  if (!SHA_RE.test(String(sha || ""))) return null;
  return readEntryAt(String(sha), root);
}

function pdfAllowed(filePath) {
  if (!filePath || !/\.pdf$/i.test(String(filePath))) return false;
  const abs = path.resolve(filePath);
  return isAllowed(abs) || insideHomeRoot(abs);
}

/** Write one or more pages for the file's current bytes. Refuses password-protected PDFs. */
async function writeSharedOcr({ filePath, pages, pageCount, kind = "pdf", encrypted = false, root = cacheRoot() } = {}) {
  if (encrypted) return { ok: false, reason: "encrypted" };
  if (!pdfAllowed(filePath)) return { ok: false, reason: "path" };
  const sha = await sha256File(path.resolve(filePath)).catch(() => "");
  if (!SHA_RE.test(sha)) return { ok: false, reason: "hash" };
  const entry = await writePages(sha, { kind, pageCount, pages }, root);
  if (!entry) return { ok: false, reason: "empty" };
  return { ok: true, sha };
}

/**
 * Copy a cache entry onto a file whose bytes just changed, skipping pages that were
 * burned by redaction or rotated. No-op when the hash didn't change or the PDF is encrypted.
 */
async function carrySharedOcr({ fromSha, filePath, skipPages = [], encrypted = false, root = cacheRoot() } = {}) {
  if (encrypted) return { ok: false, reason: "encrypted" };
  if (!SHA_RE.test(String(fromSha || "")) || !pdfAllowed(filePath)) return { ok: false, reason: "path" };
  const sha = await sha256File(path.resolve(filePath)).catch(() => "");
  if (!SHA_RE.test(sha)) return { ok: false, reason: "hash" };
  if (sha === fromSha) return { ok: true, sha, carried: 0 };
  const existing = await readRaw(entryPath(fromSha, root), fromSha);
  if (!existing) return { ok: true, sha, carried: 0 };
  const skip = new Set((skipPages || []).map(Number));
  const pages = {};
  for (const [key, page] of Object.entries(existing.pages || {})) {
    if (skip.has(Number(key))) continue;
    pages[key] = page;
  }
  const keys = Object.keys(pages);
  if (!keys.length) return { ok: true, sha, carried: 0 };
  await writePages(sha, { kind: existing.kind || "pdf", pageCount: existing.pageCount, pages }, root);
  return { ok: true, sha, carried: keys.length };
}

function isIgnoredSyncPath(p) {
  const base = path.basename(String(p || ""));
  return base.startsWith("~syncthing~") || base.startsWith(".syncthing.") || base.includes(".sync-conflict-") || base === ".stfolder" || base === ".stversions";
}

function httpJson({ port, method, pathname, body }) {
  return new Promise((resolve) => {
    const data = body == null ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathname,
        method,
        timeout: 2500,
        headers: data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, json });
        });
      },
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    if (data) req.write(data);
    req.end();
  });
}

async function discoverHub(root = cacheRoot()) {
  let info;
  try {
    info = JSON.parse(await fs.promises.readFile(path.join(root, "hub.json"), "utf8"));
  } catch {
    return null;
  }
  const port = Number(info?.port);
  if (info?.v !== 1 || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  const ping = await httpJson({ port, method: "GET", pathname: "/api/ping" });
  if (ping?.json?.app !== "organizer") return null;
  return { port };
}

async function ocrHubEnqueue({ paths, priority = 1, root = cacheRoot() } = {}) {
  const hub = await discoverHub(root);
  if (!hub) return null;
  const candidates = (paths || []).filter((p) => typeof p === "string" && p && !isIgnoredSyncPath(p));
  if (!candidates.length) return { queued: 0 };
  const list = [];
  for (const p of candidates) {
    const abs = path.resolve(p);
    if (!pdfAllowed(abs)) continue;
    list.push(abs);
  }
  // Paths the editor can't vouch for: tell the caller so it can OCR locally.
  if (!list.length) return null;
  const pri = priority === 0 ? 0 : 1;
  const res = await httpJson({
    port: hub.port,
    method: "POST",
    pathname: "/api/ocr/enqueue",
    body: { paths: list, priority: pri, from: "editor" },
  });
  if (!res || res.status >= 400) return null;
  return { queued: Number(res.json?.queued) || 0 };
}

async function ocrHubRoots({ roots, root = cacheRoot() } = {}) {
  const hub = await discoverHub(root);
  if (!hub) return null;
  const list = [];
  for (const p of roots || []) {
    if (typeof p !== "string" || !p) continue;
    const abs = path.resolve(p);
    if (!insideHomeRoot(abs)) continue;
    list.push(abs);
  }
  const res = await httpJson({
    port: hub.port,
    method: "POST",
    pathname: "/api/ocr/roots",
    body: { from: "editor", roots: list },
  });
  if (!res || res.status >= 400) return null;
  return res.json || { roots: list };
}

async function ocrHubStatus({ root = cacheRoot() } = {}) {
  const hub = await discoverHub(root);
  if (!hub) return null;
  const res = await httpJson({ port: hub.port, method: "GET", pathname: "/api/ocr/status" });
  if (!res || res.status >= 400) return null;
  return res.json;
}

function registerSharedOcrCache() {
  ipcMain.handle("ocr-cache-read", (_event, payload = {}) => readSharedOcr({ filePath: payload.filePath }).catch(() => null));
  ipcMain.handle("ocr-cache-read-sha", (_event, payload = {}) => readSharedOcrBySha({ sha: payload.sha }).catch(() => null));
  ipcMain.handle("ocr-cache-write", (_event, payload = {}) => writeSharedOcr(payload).catch((error) => ({ ok: false, reason: error?.message || "write" })));
  ipcMain.handle("ocr-cache-carry", (_event, payload = {}) => carrySharedOcr(payload).catch((error) => ({ ok: false, reason: error?.message || "carry" })));
  ipcMain.handle("ocr-hub-enqueue", (_event, payload = {}) => ocrHubEnqueue(payload).catch(() => null));
  ipcMain.handle("ocr-hub-roots", (_event, payload = {}) => ocrHubRoots(payload).catch(() => null));
  ipcMain.handle("ocr-hub-status", () => ocrHubStatus().catch(() => null));
}

module.exports = {
  registerSharedOcrCache,
  readSharedOcr,
  readSharedOcrBySha,
  writeSharedOcr,
  carrySharedOcr,
  writePages,
  parseEntry,
  entryPath,
  sha256File,
  cacheRoot,
};
