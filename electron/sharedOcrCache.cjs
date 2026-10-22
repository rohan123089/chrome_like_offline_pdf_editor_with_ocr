/**
 * Read side of the shared OCR cache (Projects/_Shared/Shared-OCR-Cache.md, Contract v1):
 * `%LOCALAPPDATA%\SharedOCR\v1\<first 2 hex>\<sha256>.json`, keyed by the SHA-256 of the file's
 * bytes and filled by Organizer's OCR hub. A hit touches the entry's mtime (write rule 4) so the
 * hub's 180-day prune keeps it. Writing and enqueueing are separate checklist items.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { ipcMain } = require("electron");
const { isAllowed } = require("./fileSave.cjs");

const SHA_RE = /^[0-9a-f]{64}$/;
const PAGE_TEXT_MAX = 20000;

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

/** The entry's pages as { "<n>": text }, validated against the contract; null when it doesn't fit. */
function parseEntry(raw, sha) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || data.v !== 1 || data.sha256 !== sha || typeof data.pages !== "object" || !data.pages) return null;
  const pages = {};
  for (const [key, page] of Object.entries(data.pages)) {
    const n = Number(key);
    if (!Number.isInteger(n) || n < 1 || typeof page?.text !== "string") continue;
    pages[n] = page.text.slice(0, PAGE_TEXT_MAX);
  }
  return { sha, kind: data.kind === "image" ? "image" : "pdf", pageCount: Number(data.pageCount) || 0, pages };
}

/** OCR text for a PDF the user opened, or null (no entry, unreadable, not allowed). */
async function readSharedOcr({ filePath, root = cacheRoot() } = {}) {
  if (!filePath || !/\.pdf$/i.test(String(filePath)) || !isAllowed(filePath)) return null;
  const sha = await sha256File(path.resolve(filePath)).catch(() => "");
  if (!SHA_RE.test(sha)) return null;
  const file = entryPath(sha, root);
  const raw = await fs.promises.readFile(file, "utf8").catch(() => null);
  if (raw == null) return { sha, hit: false, pages: {} };
  const entry = parseEntry(raw, sha);
  if (!entry) return { sha, hit: false, pages: {} };
  const now = new Date();
  await fs.promises.utimes(file, now, now).catch(() => {});
  return { ...entry, hit: true };
}

function registerSharedOcrCache() {
  ipcMain.handle("ocr-cache-read", (_event, payload = {}) => readSharedOcr({ filePath: payload.filePath }).catch(() => null));
}

module.exports = { registerSharedOcrCache, readSharedOcr, parseEntry, entryPath, sha256File, cacheRoot };
