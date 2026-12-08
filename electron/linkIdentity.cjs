/**
 * Stable link identity for notes (frontmatter `id:`) and non-notes (content-hash index).
 * Resolve order: path → id → unique name. Never guess when the name is ambiguous.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { findVaultRoot } = require("./studyFiles.cjs");
const { shouldSkipDirName, isIgnored, findVaultRootSync } = require("./kulaIgnore.cjs");

const INDEX_NAME = "link-index.json";
const NOTE_MAX = 2 * 1024 * 1024;

function newId() {
  return crypto.randomBytes(8).toString("hex");
}

function indexPath(vaultRoot) {
  return path.join(vaultRoot, ".journal", INDEX_NAME);
}

function loadIndex(vaultRoot) {
  try {
    const raw = fs.readFileSync(indexPath(vaultRoot), "utf8");
    const data = JSON.parse(raw);
    if (data && typeof data === "object") return data;
  } catch {
    /* empty */
  }
  return { v: 1, byId: {}, byHash: {} };
}

function saveIndex(vaultRoot, data) {
  const file = indexPath(vaultRoot);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, file);
}

/** Read `id:` from note frontmatter (simple YAML, one line). */
function readNoteId(text) {
  if (!String(text || "").startsWith("---")) return "";
  const end = text.indexOf("\n---", 3);
  if (end < 0) return "";
  const fm = text.slice(3, end);
  const m = /^id:\s*["']?([A-Za-z0-9._-]+)["']?\s*$/m.exec(fm);
  return m ? m[1] : "";
}

/**
 * Ensure a note has frontmatter `id:`. Returns { id, changed, text }.
 * Does not write — caller writes when appropriate.
 */
function ensureIdInText(text) {
  const existing = readNoteId(text);
  if (existing) return { id: existing, changed: false, text };
  const id = newId();
  if (String(text || "").startsWith("---\n") || String(text || "").startsWith("---\r\n")) {
    const nl = text.startsWith("---\r\n") ? "\r\n" : "\n";
    const next = text.replace(/^---\r?\n/, `---${nl}id: ${id}${nl}`);
    return { id, changed: true, text: next };
  }
  return { id, changed: true, text: `---\nid: ${id}\n---\n\n${text || ""}` };
}

/**
 * Lazily add `id:` to a note on disk the first time a link to it is created.
 * @returns {Promise<string>} the id
 */
async function ensureNoteId(absPath) {
  const abs = path.resolve(absPath);
  if (!/\.md$/i.test(abs)) return "";
  const st = await fs.promises.stat(abs).catch(() => null);
  if (!st?.isFile() || st.size > NOTE_MAX) return "";
  const before = await fs.promises.readFile(abs, "utf8");
  const { id, changed, text } = ensureIdInText(before);
  if (changed) {
    await fs.promises.writeFile(abs, text, "utf8");
    const vault = (await findVaultRoot(abs).catch(() => null)) || findVaultRootSync(abs);
    if (vault) {
      const idx = loadIndex(vault);
      idx.byId[id] = { path: path.relative(vault, abs).split(path.sep).join("/"), kind: "md", at: new Date().toISOString() };
      saveIndex(vault, idx);
    }
  }
  return id;
}

/** Record a non-note file's content hash → path in the vault index. */
async function indexFileByHash(absPath, hash) {
  if (!absPath || !hash) return;
  const abs = path.resolve(absPath);
  const vault = (await findVaultRoot(abs).catch(() => null)) || findVaultRootSync(abs);
  if (!vault) return;
  const idx = loadIndex(vault);
  const rel = path.relative(vault, abs).split(path.sep).join("/");
  idx.byHash[hash] = { path: rel, kind: path.extname(abs).slice(1).toLowerCase() || "file", at: new Date().toISOString() };
  // Also expose a stable synthetic id for the hash.
  const sid = `h:${hash.slice(0, 16)}`;
  idx.byId[sid] = { path: rel, kind: idx.byHash[hash].kind, hash, at: idx.byHash[hash].at };
  saveIndex(vault, idx);
  return sid;
}

const BASENAME_TTL_MS = 30000;
const BASENAME_MAX_DIRS = 8000;
const BASENAME_BATCH = 32;
const basenameCache = new Map(); // vaultRoot (lower) → { at, promise }

/** One walk of the vault (directories read in parallel batches) → lower-case file name → paths. */
async function buildBasenameIndex(vaultRoot) {
  const byName = new Map();
  const queue = [vaultRoot];
  let dirs = 0;
  while (queue.length && dirs < BASENAME_MAX_DIRS) {
    const batch = queue.splice(0, Math.min(BASENAME_BATCH, BASENAME_MAX_DIRS - dirs));
    dirs += batch.length;
    const listings = await Promise.all(
      batch.map(async (dir) =>
        isIgnored(dir, vaultRoot, { isDir: true })
          ? { dir, entries: [] }
          : { dir, entries: await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []) },
      ),
    );
    for (const { dir, entries } of listings) {
      for (const ent of entries) {
        if (ent.name.startsWith(".")) continue;
        const abs = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (!shouldSkipDirName(ent.name, vaultRoot)) queue.push(abs);
        } else if (ent.isFile() && !isIgnored(abs, vaultRoot, { isDir: false })) {
          const key = ent.name.toLowerCase();
          const list = byName.get(key);
          if (!list) byName.set(key, [abs]);
          else if (list.length < 20) list.push(abs);
        }
      }
    }
  }
  return byName;
}

function basenameIndex(vaultRoot) {
  const key = path.resolve(vaultRoot).toLowerCase();
  const hit = basenameCache.get(key);
  if (hit && Date.now() - hit.at < BASENAME_TTL_MS) return hit.promise;
  const promise = buildBasenameIndex(vaultRoot);
  basenameCache.set(key, { at: Date.now(), promise });
  promise.catch(() => basenameCache.get(key)?.promise === promise && basenameCache.delete(key));
  return promise;
}

async function findAllByBasename(vaultRoot, basename) {
  const want = String(basename || "").toLowerCase();
  if (!want || !vaultRoot) return [];
  const index = await basenameIndex(vaultRoot);
  return [...(index.get(want) || [])];
}

/**
 * Look up by frontmatter id or index id / content hash.
 * @returns {Promise<{ path: string, kind: string, id: string } | null>}
 */
async function resolveById(vaultRoot, id) {
  if (!vaultRoot || !id) return null;
  const want = String(id);
  // Fast path: index
  const idx = loadIndex(vaultRoot);
  const hit = idx.byId[want] || (want.startsWith("h:") ? null : null);
  if (hit?.path) {
    const abs = path.join(vaultRoot, ...hit.path.split("/"));
    if (fs.existsSync(abs)) return { path: abs, kind: hit.kind || "md", id: want };
  }
  if (idx.byHash[want]?.path) {
    const abs = path.join(vaultRoot, ...idx.byHash[want].path.split("/"));
    if (fs.existsSync(abs)) return { path: abs, kind: idx.byHash[want].kind || "file", id: want };
  }
  // Slow path: scan notes for frontmatter id (capped)
  const queue = [vaultRoot];
  let dirs = 0;
  let notes = 0;
  while (queue.length && dirs++ < 4000 && notes < 8000) {
    const dir = queue.shift();
    if (isIgnored(dir, vaultRoot, { isDir: true })) continue;
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!shouldSkipDirName(ent.name, vaultRoot)) queue.push(abs);
      } else if (ent.isFile() && /\.md$/i.test(ent.name)) {
        notes += 1;
        const st = await fs.promises.stat(abs).catch(() => null);
        if (!st || st.size > NOTE_MAX) continue;
        const text = await fs.promises.readFile(abs, "utf8").catch(() => "");
        if (readNoteId(text) === want) {
          idx.byId[want] = { path: path.relative(vaultRoot, abs).split(path.sep).join("/"), kind: "md", at: new Date().toISOString() };
          saveIndex(vaultRoot, idx);
          return { path: abs, kind: "md", id: want };
        }
      }
    }
  }
  return null;
}

module.exports = {
  newId,
  readNoteId,
  ensureIdInText,
  ensureNoteId,
  indexFileByHash,
  findAllByBasename,
  resolveById,
  loadIndex,
  saveIndex,
};
