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
  const moved = results.filter((r) => r.ok);
  let batchId = "";
  if (moved.length) {
    const entries = moved.flatMap((r) => [
      { fromAbs: r.fromPath, toAbs: r.toPath },
      ...(r.companions || []).map((c) => ({ fromAbs: c.fromPath, toAbs: c.toPath })),
    ]);
    batchId = await journalHomeBatch({
      entries,
      op: "move",
      reason: "home move",
      undo: async () => {
        for (const r of [...moved].reverse()) {
          try {
            for (const c of [...(r.companions || [])].reverse()) {
              await fs.promises.mkdir(path.dirname(c.fromPath), { recursive: true });
              await fs.promises.rename(c.toPath, c.fromPath);
            }
            await fs.promises.mkdir(path.dirname(r.fromPath), { recursive: true });
            await fs.promises.rename(r.toPath, r.fromPath);
          } catch {
            /* best-effort */
          }
        }
      },
    });
  }
  return { results, batchId };
}

/** The Obsidian vault (folder with `.obsidian`) at or above `dir`, or "". */
async function vaultAbove(dir) {
  let d = dir;
  for (let i = 0; i < 12; i += 1) {
    if (await fs.promises.stat(path.join(d, ".obsidian")).then((st) => st.isDirectory(), () => false)) return d;
    const up = path.dirname(d);
    if (up === d) return "";
    d = up;
  }
  return "";
}

/**
 * C7: journal Home move/rename/trash so History can show them.
 * `entries`: `{ fromAbs, toAbs? }` absolute paths. Returns batchId or "" outside a vault.
 * Throws after reversing `undo` if journal fails (move/rename).
 */
async function journalHomeBatch({ entries, op, tool = "home", reason = "", undo } = {}) {
  const list = (entries || []).filter((e) => e && e.fromAbs);
  if (!list.length) return "";
  const vw = require("./vaultWrite.cjs");
  const vault = await vaultAbove(path.dirname(list[0].fromAbs));
  if (!vault) return "";
  const batchId = vw.newBatchId();
  const j = vw.getJournal();
  try {
    for (const e of list) {
      const rel = path.relative(vault, e.fromAbs).split(path.sep).join("/");
      const toRel = e.toAbs ? path.relative(vault, e.toAbs).split(path.sep).join("/") : "";
      await j.append(vault, {
        v: 1,
        id: vw.newBatchId(),
        batch_id: batchId,
        actor: vw.humanActor("home"),
        kind: "note",
        tool,
        op,
        path: rel,
        path_from: rel,
        ...(toRel ? { path_to: toRel, moved_to: toRel } : {}),
        ...(op === "delete" ? { removed: true } : {}),
        created: false,
        reason: String(reason || `home ${op}`).slice(0, 300),
        approval: { state: "auto" },
      });
    }
    return batchId;
  } catch (error) {
    if (typeof undo === "function") await undo().catch(() => {});
    throw new Error(
      "Couldn't record that in History. Nothing was changed." +
        (error?.message ? ` (${String(error.message).slice(0, 120)})` : ""),
    );
  }
}

/**
 * Inbox triage move: like moveEntries (never overwrites, a taken name is numbered) but it makes the
 * destination folder, and writes one journal line per moved file (actor human/inbox, op "move" or
 * "quarantine", the reason) in one batch, so History shows it and journalUndo can reverse it.
 * Quarantine is a move into `_Quarantine/<same folders>`, the layout journalUndo.quarantineTarget uses.
 * No file is ever deleted. If History cannot record the move, files are put back and the call fails
 * (C5: do not leave a silent History gap).
 */
async function inboxMoveEntries({ rootPath, items, destDirRel = "", quarantine = false, reason = "" } = {}) {
  if (!isHomeRoot(rootPath)) throw new Error("Only files in folders shown on Home can be moved.");
  const dest = resolveInside(rootPath, String(destDirRel || ""));
  await fs.promises.mkdir(dest, { recursive: true });
  const { results } = await moveEntries({ rootPath, items, destRootPath: rootPath, destDirRel, onConflict: "rename" });
  const moved = results.filter((r) => r.ok);
  let batchId = "";
  if (moved.length) {
    try {
      const vw = require("./vaultWrite.cjs");
      const vault = await vaultAbove(path.resolve(rootPath));
      if (!vault) {
        // Not inside an Obsidian vault — nothing to journal; move still stands.
        return { results, batchId: "" };
      }
      batchId = vw.newBatchId();
      const j = vw.getJournal();
      const op = quarantine ? "quarantine" : "move";
      const entries = moved.flatMap((r) => [{ from: r.rel, to: r.toRel }, ...(r.companions || []).map((c) => ({ from: c.rel, to: c.toRel }))]);
      for (const e of entries) {
        const rel = path.relative(vault, path.resolve(rootPath, ...e.from.split("/"))).split(path.sep).join("/");
        const toRel = path.relative(vault, path.resolve(rootPath, ...e.to.split("/"))).split(path.sep).join("/");
        await j.append(vault, {
          v: 1,
          id: vw.newBatchId(),
          batch_id: batchId,
          actor: vw.humanActor("inbox"),
          kind: "note",
          tool: "inbox",
          op,
          path: rel,
          path_from: rel,
          path_to: toRel,
          moved_to: toRel,
          created: false,
          ...(reason ? { reason: String(reason).slice(0, 300) } : {}),
          approval: { state: "auto" },
        });
      }
    } catch (error) {
      // Put every moved file back so disk and History stay aligned.
      for (const r of [...moved].reverse()) {
        try {
          const companions = [...(r.companions || [])].reverse();
          for (const c of companions) {
            const fromAbs = path.resolve(rootPath, ...String(c.toRel).split("/"));
            const toAbs = path.resolve(rootPath, ...String(c.rel).split("/"));
            await fs.promises.mkdir(path.dirname(toAbs), { recursive: true });
            await fs.promises.rename(fromAbs, toAbs);
          }
          const fromAbs = path.resolve(rootPath, ...String(r.toRel).split("/"));
          const toAbs = path.resolve(rootPath, ...String(r.rel).split("/"));
          await fs.promises.mkdir(path.dirname(toAbs), { recursive: true });
          await fs.promises.rename(fromAbs, toAbs);
        } catch {
          /* best-effort restore */
        }
      }
      const msg = "Couldn't record that in History. Nothing was changed.";
      throw new Error(msg + (error?.message ? ` (${String(error.message).slice(0, 120)})` : ""));
    }
  }
  return { results, batchId };
}

const IMAGE_MAGIC = [
  [0x89, 0x50, 0x4e, 0x47], // png
  [0xff, 0xd8, 0xff], // jpeg
  [0x47, 0x49, 0x46, 0x38], // gif
  [0x52, 0x49, 0x46, 0x46], // webp (RIFF)
];

/**
 * Save one link-preview picture under `Inbox/_attachments/<id>/`. Narrow on purpose: that folder only,
 * png/jpg/gif/webp whose first bytes match, 4 MB at most, never overwrites. Previews are a cache (the
 * link is the source), so this is not a journaled vault write.
 */
async function saveInboxAttachment({ rootPath, rel, bytes } = {}) {
  if (!isHomeRoot(rootPath)) throw new Error("Only files in folders shown on Home can be written.");
  if (!/^Inbox\/_attachments\/[^/\:]+\/[^/\:]+\.(png|jpe?g|gif|webp)$/i.test(String(rel || "")) || String(rel).includes("..")) {
    throw new Error("Pictures can only be saved under Inbox/_attachments/.");
  }
  const buf = Buffer.from(bytes || []);
  if (!buf.length || buf.length > 4 * 1024 * 1024) throw new Error("That picture is empty or too large.");
  if (!IMAGE_MAGIC.some((m) => m.every((b, i) => buf[i] === b))) throw new Error("That isn't a picture.");
  const abs = resolveInside(rootPath, rel);
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  try {
    await fs.promises.writeFile(abs, buf, { flag: "wx" });
  } catch (error) {
    if (error?.code === "EEXIST") return { saved: false, exists: true };
    throw error;
  }
  markSelfWrite(abs);
  return { saved: true };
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
  const gone = results.filter((r) => r.ok);
  let batchId = "";
  if (gone.length) {
    // Recycle Bin can't be reversed here; still stamp History (C7). Failure does not resurrect files.
    try {
      batchId = await journalHomeBatch({
        entries: gone.map((r) => ({ fromAbs: r.path })),
        op: "delete",
        reason: "home trash",
      });
    } catch {
      batchId = "";
    }
  }
  return { results, batchId };
}

/** A file or folder name the user typed: trimmed, no path characters, no trailing dots/spaces (Windows drops them). */
function cleanEntryName(name) {
  const clean = String(name || "").trim().replace(/[. ]+$/, "");
  if (!clean || clean === "..") throw new Error("Give it a name.");
  if (/[\\/:*?"<>|]/.test(clean)) throw new Error('A name can\'t contain \\ / : * ? " < > |');
  return clean;
}

/**
 * Rename a file or folder in place. For files `newName` is the name without its extension
 * (the extension is kept); companions ("<stem> - Study.md") follow the new stem.
 * Never overwrites. Returns a move-shaped result so callers can reuse their move bookkeeping.
 * @returns {Promise<{ ok: true, rel, toRel, isDir, fromPath, toPath, companions: { rel, toRel, fromPath, toPath }[] }>}
 */
async function renameEntry({ rootPath, rel, newName, companions = [] } = {}, { requireRoot = true } = {}) {
  if (requireRoot && !isHomeRoot(rootPath)) throw new Error("Only files in folders shown on Home can be renamed.");
  if (!rel) throw new Error("A pinned folder itself can't be renamed here.");
  const base = path.resolve(rootPath);
  const src = resolveInside(base, String(rel));
  const st = await fs.promises.lstat(src).catch(() => null);
  if (!st || st.isSymbolicLink() || !(st.isFile() || st.isDirectory())) throw new Error(`${path.basename(src)} isn't there anymore.`);
  const isDir = st.isDirectory();
  const name = path.basename(src);
  const stem = stemOf(name, isDir);
  const ext = isDir ? "" : path.extname(name);
  let wanted = cleanEntryName(newName);
  if (ext && wanted.toLowerCase().endsWith(ext.toLowerCase())) wanted = wanted.slice(0, -ext.length).trim();
  if (!wanted) throw new Error("Give it a name.");
  const target = wanted + ext;
  const dir = path.dirname(src);
  const dst = path.join(dir, target);
  const caseOnly = dst.toLowerCase() === src.toLowerCase();
  if (dst === src) return { ok: true, rel, toRel: rel, isDir, fromPath: src, toPath: src, companions: [] };
  if (!caseOnly && (await exists(dst))) throw new Error(`“${target}” already exists in that folder.`);

  const riders = [];
  for (const cRel of Array.isArray(companions) ? companions : []) {
    const cSrc = resolveInside(base, String(cRel || ""));
    const cName = path.basename(cSrc);
    if (path.dirname(cSrc).toLowerCase() !== dir.toLowerCase() || !cName.startsWith(stem) || cName === name) continue;
    const cDst = path.join(dir, wanted + cName.slice(stem.length));
    if ((await fs.promises.lstat(cSrc).catch(() => null))?.isFile() && (cDst.toLowerCase() === cSrc.toLowerCase() || !(await exists(cDst)))) {
      riders.push({ rel: cRel, src: cSrc, dst: cDst });
    }
  }
  try {
    await moveOne(src, dst, isDir);
  } catch (error) {
    throw new Error(friendlyError(error, src));
  }
  const moved = [];
  for (const c of riders) {
    try {
      await moveOne(c.src, c.dst, false);
      moved.push({ rel: c.rel, toRel: relOf(base, c.dst), fromPath: c.src, toPath: c.dst });
    } catch {
      /* the main file is renamed; a companion that couldn't follow keeps its old name */
    }
  }
  const result = { ok: true, rel, toRel: relOf(base, dst), isDir, fromPath: src, toPath: dst, companions: moved };
  const batchId = await journalHomeBatch({
    entries: [
      { fromAbs: src, toAbs: dst },
      ...moved.map((c) => ({ fromAbs: c.fromPath, toAbs: c.toPath })),
    ],
    op: "rename",
    reason: "home rename",
    undo: async () => {
      try {
        for (const c of [...moved].reverse()) {
          await fs.promises.rename(c.toPath, c.fromPath);
        }
        await fs.promises.rename(dst, src);
      } catch {
        /* best-effort */
      }
    },
  });
  return { ...result, batchId };
}

/**
 * Copy a file next to itself as "name (copy).ext", "name (copy 2).ext", … Files only.
 * @returns {Promise<{ ok: true, rel, toRel, path }>}
 */
async function duplicateEntry({ rootPath, rel } = {}, { requireRoot = true } = {}) {
  if (requireRoot && !isHomeRoot(rootPath)) throw new Error("Only files in folders shown on Home can be duplicated.");
  const base = path.resolve(rootPath);
  const src = resolveInside(base, String(rel || ""));
  const st = await fs.promises.lstat(src).catch(() => null);
  if (!st?.isFile()) throw new Error(st ? "Only files can be duplicated." : `${path.basename(src)} isn't there anymore.`);
  const ext = path.extname(src);
  const stem = path.basename(src, ext);
  for (let n = 1; n < 1000; n += 1) {
    const dst = path.join(path.dirname(src), `${stem} (copy${n > 1 ? ` ${n}` : ""})${ext}`);
    try {
      markSelfWrite(dst);
      await fs.promises.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
      markSelfWrite(dst);
      return { ok: true, rel, toRel: relOf(base, dst), path: dst };
    } catch (error) {
      if (error?.code !== "EEXIST") throw new Error(friendlyError(error, src));
    }
  }
  throw new Error("Too many copies with that name.");
}

/**
 * Create a new empty folder `name` inside `parentRel` of a pinned folder. Never reuses an
 * existing name: a taken name becomes "name (2)". Returns the new folder's rel and path.
 */
async function makeFolder({ rootPath, parentRel = "", name = "" } = {}, { requireRoot = true } = {}) {
  if (requireRoot && !isHomeRoot(rootPath)) throw new Error("Only folders shown on Home can get new folders.");
  const clean = String(name || "").trim().replace(/[. ]+$/, "");
  if (!clean) throw new Error("Give the folder a name.");
  if (/[\\/:*?"<>|]/.test(clean) || clean === "." || clean === "..") throw new Error('A folder name can\'t contain \\ / : * ? " < > |');
  const base = path.resolve(rootPath);
  const parent = resolveInside(base, String(parentRel || ""));
  const st = await fs.promises.stat(parent).catch(() => null);
  if (!st?.isDirectory()) throw new Error("That folder isn't there anymore.");
  for (let n = 1; n < 1000; n += 1) {
    const target = path.join(parent, numberedName(clean, n, true));
    try {
      markSelfWrite(target);
      await fs.promises.mkdir(target);
      return { ok: true, rel: relOf(base, target), path: target, name: path.basename(target) };
    } catch (error) {
      if (error?.code !== "EEXIST") throw new Error(friendlyError(error, clean));
    }
  }
  throw new Error("Too many folders with that name.");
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
  ipcMain.handle("inbox-move-entries", (_event, payload = {}) => asResult(() => inboxMoveEntries(payload)));
  ipcMain.handle("inbox-save-attachment", (_event, payload = {}) => asResult(() => saveInboxAttachment(payload)));
  ipcMain.handle("home-trash-entries", (_event, payload = {}) => asResult(() => trashEntries(payload, { trash })));
  ipcMain.handle("home-rename-entry", (_event, payload = {}) => asResult(() => renameEntry(payload)));
  ipcMain.handle("home-duplicate-entry", (_event, payload = {}) => asResult(() => duplicateEntry(payload)));
  ipcMain.handle("home-make-folder", (_event, payload = {}) => asResult(() => makeFolder(payload)));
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
  inboxMoveEntries,
  saveInboxAttachment,
  trashEntries,
  makeFolder,
  renameEntry,
  duplicateEntry,
  entryInfo,
  trashIntoFolder,
  copyAcrossDrives,
};
