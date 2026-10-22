/**
 * Moving and deleting files and folders inside Home's pinned folders.
 * - Both ends must be inside a folder Home scanned or watched this session (a pinned folder).
 * - A move never overwrites: a taken name comes back as `exists`, or becomes "name (2).pdf" on request.
 *   Companion files (e.g. "<pdf> - Study.md") move with their PDF and follow its new name.
 * - Across drives a move is copy + delete with timestamps kept. If a file's original can't be
 *   removed the copy is undone; a folder's copy is kept rather than risk losing files.
 * - Deletes go to the Recycle Bin (never permanent).
 * - Touched paths are marked as the app's own writes so the folder watcher doesn't react to them,
 *   and a PDF opened this session stays writable at its new path.
 */

const fs = require("node:fs");
const path = require("node:path");
const { markSelfWrite, movePathKeys } = require("./fileSave.cjs");

const INFO_MAX_ENTRIES = 100_000;
const LOCK_RETRY_DELAYS_MS = [200, 600, 1500];
const LOCK_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

const roots = new Set();

function rootKey(p) {
  return path.resolve(String(p)).toLowerCase();
}

/** A folder Home shows (scan-doc-folder / watch-folder); only these can be changed. */
function registerHomeRoot(p) {
  if (typeof p === "string" && p) roots.add(rootKey(p));
}

function isHomeRoot(p) {
  return typeof p === "string" && Boolean(p) && roots.has(rootKey(p));
}

/** `p` is a pinned folder or somewhere inside one. */
function insideHomeRoot(p) {
  if (typeof p !== "string" || !p || !path.isAbsolute(p)) return false;
  const key = rootKey(p);
  for (const r of roots) if (key === r || key.startsWith(`${r}${path.sep}`)) return true;
  return false;
}

/** Absolute path of `rel` inside `rootPath`; `rel` "" is the folder itself. Throws when it would leave it. */
function resolveInside(rootPath, rel) {
  if (typeof rootPath !== "string" || !rootPath || typeof rel !== "string") throw new Error("Missing folder or path.");
  const base = path.resolve(rootPath);
  if (rel === "") return base;
  const parts = rel.split(/[\\/]/);
  if (parts.some((p) => !p || p === "." || p === ".." || p.includes(":"))) throw new Error("That path is outside the folder.");
  const abs = path.resolve(base, ...parts);
  if (!abs.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`)) throw new Error("That path is outside the folder.");
  return abs;
}

function relOf(rootAbs, abs) {
  return path.relative(rootAbs, abs).split(path.sep).join("/");
}

function isInside(child, parent) {
  const c = child.toLowerCase();
  const p = parent.toLowerCase();
  return c === p || c.startsWith(`${p}${path.sep}`);
}

async function exists(p) {
  try {
    await fs.promises.lstat(p);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

/** "Lecture.pdf" → "Lecture (2).pdf"; folders get the number at the end. */
function numberedName(name, n, isDir = false) {
  if (n < 2) return name;
  const ext = isDir ? "" : path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  return `${stem} (${n})${ext}`;
}

function stemOf(name, isDir) {
  const ext = isDir ? "" : path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withLockRetry(fn) {
  let lastError = null;
  for (let attempt = 0; attempt <= LOCK_RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (!LOCK_CODES.has(error?.code) || attempt === LOCK_RETRY_DELAYS_MS.length) break;
      await sleep(LOCK_RETRY_DELAYS_MS[attempt]);
    }
  }
  throw lastError;
}

function friendlyError(error, abs) {
  const code = error?.code || "";
  const name = path.basename(abs);
  if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return `${name} is open in another program or can't be changed. Close it there and try again.`;
  if (code === "ENOENT") return `${name} isn't there anymore.`;
  if (code === "ENOSPC") return "The disk is full.";
  return error?.message || String(error);
}

async function copyAcrossDrives(src, dst, isDir) {
  if (await exists(dst)) {
    const taken = new Error(`“${path.basename(dst)}” already exists in that folder.`);
    taken.code = "EEXIST";
    throw taken;
  }
  try {
    if (isDir) {
      await fs.promises.cp(src, dst, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true });
    } else {
      await fs.promises.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
      const st = await fs.promises.stat(src);
      await fs.promises.utimes(dst, st.atime, st.mtime);
    }
  } catch (error) {
    await fs.promises.rm(dst, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  try {
    await withLockRetry(() => fs.promises.rm(src, { recursive: isDir }));
  } catch (error) {
    if (isDir) {
      const out = new Error(`Copied “${path.basename(src)}” to the new place, but some files couldn't be removed from the old one.`);
      out.partial = true;
      throw out;
    }
    await fs.promises.rm(dst, { force: true }).catch(() => {});
    throw error;
  }
}

async function moveOne(src, dst, isDir) {
  markSelfWrite(src);
  markSelfWrite(dst);
  try {
    await withLockRetry(() => fs.promises.rename(src, dst));
  } catch (error) {
    if (error?.code !== "EXDEV") throw error;
    await copyAcrossDrives(src, dst, isDir);
  }
  markSelfWrite(src);
  markSelfWrite(dst);
  movePathKeys(src, dst);
}

/**
 * Move files/folders from one pinned folder into a folder of the same or another pinned folder.
 * @param {{ rootPath: string, items: { rel: string, companions?: string[] }[], destRootPath?: string, destDirRel?: string, onConflict?: "ask"|"rename" }} payload
 * @returns {Promise<{ results: object[] }>} one result per item, in order:
 *   `{ rel, ok: true, isDir, toRel, fromPath, toPath, renamed, companions: [{ rel, toRel, fromPath, toPath }] }`
 *   or `{ rel, ok: false, exists?: true, name?, error }`.
 */
async function moveEntries({ rootPath, items, destRootPath = rootPath, destDirRel = "", onConflict = "ask" } = {}, { requireRoot = true } = {}) {
  if (requireRoot && (!isHomeRoot(rootPath) || !isHomeRoot(destRootPath))) throw new Error("Only files in folders shown on Home can be moved.");
  if (!Array.isArray(items) || !items.length) return { results: [] };
  const srcRoot = path.resolve(rootPath);
  const dstRoot = path.resolve(destRootPath);
  const destDir = resolveInside(dstRoot, String(destDirRel || ""));
  const destStat = await fs.promises.stat(destDir).catch(() => null);
  if (!destStat?.isDirectory()) throw new Error("That folder isn't there anymore.");

  const results = [];
  for (const item of items) {
    const rel = String(item?.rel || "");
    try {
      if (!rel) throw new Error("A pinned folder itself can't be moved.");
      const src = resolveInside(srcRoot, rel);
      const st = await fs.promises.lstat(src).catch(() => null);
      if (!st || st.isSymbolicLink() || !(st.isFile() || st.isDirectory())) throw new Error(`${path.basename(src)} isn't there anymore.`);
      const isDir = st.isDirectory();
      if (path.dirname(src).toLowerCase() === destDir.toLowerCase()) throw new Error(`${path.basename(src)} is already in that folder.`);
      if (isDir && isInside(destDir, src)) throw new Error(`A folder can't be moved into itself.`);

      const name = path.basename(src);
      const stem = stemOf(name, isDir);
      const companions = [];
      for (const cRel of Array.isArray(item.companions) ? item.companions : []) {
        const cSrc = resolveInside(srcRoot, String(cRel || ""));
        const cName = path.basename(cSrc);
        if (path.dirname(cSrc).toLowerCase() !== path.dirname(src).toLowerCase() || !cName.startsWith(stem) || cName === name) continue;
        const cSt = await fs.promises.lstat(cSrc).catch(() => null);
        if (cSt?.isFile()) companions.push({ rel: cRel, src: cSrc, suffix: cName.slice(stem.length) });
      }

      let n = 1;
      let target = "";
      for (;;) {
        const candidate = numberedName(name, n, isDir);
        const candStem = stemOf(candidate, isDir);
        const taken = (await exists(path.join(destDir, candidate))) || (await anyExists(companions.map((c) => path.join(destDir, candStem + c.suffix))));
        if (!taken) {
          target = candidate;
          break;
        }
        if (onConflict !== "rename") {
          results.push({ rel, ok: false, exists: true, name, error: `“${name}” already exists in that folder.` });
          break;
        }
        n += 1;
        if (n > 999) throw new Error(`Couldn't find a free name for ${name}.`);
      }
      if (!target) continue;

      const dst = path.join(destDir, target);
      await moveOne(src, dst, isDir);
      const targetStem = stemOf(target, isDir);
      const movedCompanions = [];
      for (const c of companions) {
        const cDst = path.join(destDir, targetStem + c.suffix);
        try {
          await moveOne(c.src, cDst, false);
          movedCompanions.push({ rel: c.rel, toRel: relOf(dstRoot, cDst), fromPath: c.src, toPath: cDst });
        } catch {
          /* the PDF moved; a companion that stayed behind is reported by its absence */
        }
      }
      results.push({ rel, ok: true, isDir, toRel: relOf(dstRoot, dst), fromPath: src, toPath: dst, renamed: target !== name, companions: movedCompanions });
    } catch (error) {
      results.push({ rel, ok: false, error: error?.partial ? error.message : friendlyError(error, rel), partial: Boolean(error?.partial) });
    }
  }
  return { results };
}

async function anyExists(paths) {
  for (const p of paths) if (await exists(p)) return true;
  return false;
}

/**
 * Send files/folders of a pinned folder to the Recycle Bin.
 * @param {{ rootPath: string, rels: string[] }} payload
 * @param {{ trash: (abs: string) => Promise<void>, requireRoot?: boolean }} deps
 */
async function trashEntries({ rootPath, rels } = {}, { trash, requireRoot = true } = {}) {
  if (requireRoot && !isHomeRoot(rootPath)) throw new Error("Only files in folders shown on Home can be deleted.");
  if (typeof trash !== "function") throw new Error("The Recycle Bin isn't available.");
  const base = path.resolve(rootPath);
  const results = [];
  for (const raw of Array.isArray(rels) ? rels : []) {
    const rel = String(raw || "");
    try {
      if (!rel) throw new Error("A pinned folder itself can't be deleted here. Use Remove from Home.");
      const abs = resolveInside(base, rel);
      const st = await fs.promises.lstat(abs).catch(() => null);
      if (!st) throw new Error(`${path.basename(abs)} isn't there anymore.`);
      markSelfWrite(abs);
      await withLockRetry(() => trash(abs));
      markSelfWrite(abs);
      results.push({ rel, ok: true, isDir: st.isDirectory(), path: abs });
    } catch (error) {
      results.push({ rel, ok: false, error: friendlyError(error, rel) });
    }
  }
  return { results };
}

/** What a delete confirm needs to say: file or folder, and how much is inside a folder. */
async function entryInfo({ rootPath, rel } = {}, { requireRoot = true } = {}) {
  if (requireRoot && !isHomeRoot(rootPath)) throw new Error("Only folders shown on Home can be checked.");
  const abs = resolveInside(path.resolve(rootPath), String(rel || ""));
  const st = await fs.promises.lstat(abs).catch(() => null);
  if (!st) return { exists: false };
  if (!st.isDirectory()) return { exists: true, kind: "file", files: 1, folders: 0, bytes: st.size, truncated: false };
  let files = 0;
  let folders = 0;
  let bytes = 0;
  let truncated = false;
  const stack = [abs];
  while (stack.length && !truncated) {
    const dir = stack.pop();
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (files + folders >= INFO_MAX_ENTRIES) {
        truncated = true;
        break;
      }
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        folders += 1;
        stack.push(p);
      } else {
        files += 1;
        bytes += (await fs.promises.lstat(p).catch(() => null))?.size || 0;
      }
    }
  }
  return { exists: true, kind: "folder", files, folders, bytes, truncated };
}

/** Test/e2e stand-in for the Recycle Bin: items are moved into `dir` instead. */
function trashIntoFolder(dir) {
  return async (abs) => {
    await fs.promises.mkdir(dir, { recursive: true });
    const dst = path.join(dir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${path.basename(abs)}`);
    try {
      await fs.promises.rename(abs, dst);
    } catch (error) {
      if (error?.code !== "EXDEV") throw error;
      await fs.promises.cp(abs, dst, { recursive: true });
      await fs.promises.rm(abs, { recursive: true });
    }
  };
}

/** IPC strips `.code` off thrown errors, so failures come back as data. */
async function asResult(fn) {
  try {
    return await fn();
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

function registerHomeFileOps({ trash }) {
  const { ipcMain } = require("electron");
  ipcMain.handle("home-move-entries", (_event, payload = {}) => asResult(() => moveEntries(payload)));
  ipcMain.handle("home-trash-entries", (_event, payload = {}) => asResult(() => trashEntries(payload, { trash })));
  ipcMain.handle("home-entry-info", (_event, payload = {}) => asResult(() => entryInfo(payload)));
}

module.exports = {
  registerHomeFileOps,
  registerHomeRoot,
  isHomeRoot,
  insideHomeRoot,
  resolveInside,
  numberedName,
  moveEntries,
  trashEntries,
  entryInfo,
  trashIntoFolder,
  copyAcrossDrives,
};
