/**
 * Write-back to the PDF the user opened.
 * - Only paths read or picked this session can be overwritten (allow-list).
 * - Temp file + fsync + rename, so a crash mid-write never truncates the original.
 * - mtime/size check against what the renderer last saw; a mismatch is a conflict, not an overwrite.
 * - First save per path per session copies the original into userData/backups (newest 5 kept).
 * - Paths we write are remembered for a few seconds so the folder watcher can ignore our own writes.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { app, ipcMain, dialog } = require("electron");

const BACKUPS_KEPT = 5;
const SELF_WRITE_TTL_MS = 4000;
const LOCK_RETRY_DELAYS_MS = [200, 600, 1500];
const LOCK_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

const allowed = new Set();
const backedUp = new Set();
const selfWrites = new Map();

function keyOf(p) {
  return path.resolve(String(p)).toLowerCase();
}

function allowPath(p) {
  if (typeof p === "string" && p) allowed.add(keyOf(p));
}

function isAllowed(p) {
  return allowed.has(keyOf(p));
}

/** A file or folder was moved: files opened under it stay writable at their new path. */
function movePathKeys(from, to) {
  const a = keyOf(from);
  const b = keyOf(to);
  for (const set of [allowed, backedUp]) {
    for (const k of [...set]) {
      if (k !== a && !k.startsWith(`${a}${path.sep}`)) continue;
      set.delete(k);
      set.add(b + k.slice(a.length));
    }
  }
}

function markSelfWrite(p) {
  selfWrites.set(keyOf(p), Date.now() + SELF_WRITE_TTL_MS);
}

function isSelfWrite(p) {
  const k = keyOf(p);
  const until = selfWrites.get(k);
  if (!until) return false;
  if (Date.now() > until) {
    selfWrites.delete(k);
    return false;
  }
  return true;
}

async function statFile(p) {
  try {
    const st = await fs.promises.stat(path.resolve(p));
    return { exists: true, mtimeMs: st.mtimeMs, size: st.size, readOnly: !(st.mode & 0o200) };
  } catch (error) {
    if (error?.code === "ENOENT") return { exists: false, mtimeMs: 0, size: 0, readOnly: false };
    throw error;
  }
}

function backupDirFor(abs, docId) {
  const id = /^[\w-]{6,64}$/.test(String(docId || ""))
    ? docId
    : crypto.createHash("sha1").update(keyOf(abs)).digest("hex").slice(0, 16);
  return path.join(app.getPath("userData"), "backups", id);
}

async function backupOnce(abs, docId) {
  const k = keyOf(abs);
  if (backedUp.has(k)) return null;
  const st = await fs.promises.stat(abs).catch(() => null);
  if (!st?.isFile()) {
    backedUp.add(k);
    return null;
  }
  const dir = backupDirFor(abs, docId);
  await fs.promises.mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = path.join(dir, `${stamp} ${path.basename(abs)}`);
  await fs.promises.copyFile(abs, dest);
  backedUp.add(k);
  const entries = (await fs.promises.readdir(dir)).filter((n) => /\.pdf$/i.test(n)).sort();
  for (const old of entries.slice(0, Math.max(0, entries.length - BACKUPS_KEPT))) {
    await fs.promises.unlink(path.join(dir, old)).catch(() => {});
  }
  return dest;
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

function friendlyWriteError(error, abs) {
  const code = error?.code || "";
  let message = error?.message || "Could not save the file.";
  if (code === "EBUSY") message = `${path.basename(abs)} is open in another program. Close it there — saving retries on its own.`;
  else if (code === "EPERM" || code === "EACCES") message = `${path.basename(abs)} is read-only. Use Save As to keep your changes.`;
  else if (code === "ENOENT") message = `The folder for ${path.basename(abs)} no longer exists. Use Save As.`;
  else if (code === "ENOSPC") message = "The disk is full.";
  const out = new Error(message);
  out.code = code;
  return out;
}

/**
 * @returns {{ ok: true, path, mtimeMs, size, backup } | { ok: false, conflict: "changed"|"missing", path, mtimeMs, size }}
 */
async function writePdfAtomic({ filePath, buffer, expectMtime = null, expectSize = null, docId = "", force = false } = {}) {
  if (!filePath || typeof filePath !== "string") throw new Error("Missing file path.");
  const abs = path.resolve(filePath);
  if (!/\.pdf$/i.test(abs)) throw new Error("Can only overwrite PDF files.");
  if (!isAllowed(abs)) throw new Error("This file wasn't opened in this session. Use Save As.");
  const data = Buffer.from(buffer);
  // A renderer bug handing over empty or non-PDF bytes must never replace the user's file.
  if (data.length < 8 || data.subarray(0, 1024).indexOf("%PDF-") < 0) throw new Error("Refusing to save: the new file isn't a valid PDF.");
  const before = await statFile(abs);
  if (!force && expectMtime != null) {
    if (!before.exists) return { ok: false, conflict: "missing", path: abs, mtimeMs: 0, size: 0 };
    const mtimeChanged = Math.abs(before.mtimeMs - Number(expectMtime)) > 2;
    const sizeChanged = expectSize != null && before.size !== Number(expectSize);
    if (mtimeChanged || sizeChanged) return { ok: false, conflict: "changed", path: abs, mtimeMs: before.mtimeMs, size: before.size };
  }
  let backup = null;
  try {
    backup = await backupOnce(abs, docId);
  } catch {
    /* backups are best-effort; never block a save on them */
  }
  // Unique per write: two overlapping saves of one file must not share (and truncate) a temp file.
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.ope-tmp`);
  markSelfWrite(abs);
  markSelfWrite(tmp);
  let stage = "write";
  try {
    await withLockRetry(async () => {
      const handle = await fs.promises.open(tmp, "w");
      try {
        await handle.writeFile(data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    });
    stage = "replace";
    await withLockRetry(() => fs.promises.rename(tmp, abs));
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    // Windows reports a file held open by another app (Acrobat, Edge…) as EPERM on replace.
    // If the file itself isn't read-only, that's a lock: temporary, so the app keeps retrying.
    if (stage === "replace" && (error?.code === "EPERM" || error?.code === "EACCES") && before.exists && !before.readOnly) {
      error.code = "EBUSY";
    }
    throw friendlyWriteError(error, abs);
  }
  markSelfWrite(abs);
  const after = await statFile(abs);
  return { ok: true, path: abs, mtimeMs: after.mtimeMs, size: after.size, backup };
}

async function savePdfAs({ defaultPath, buffer, docId = "" } = {}, win) {
  const result = await dialog.showSaveDialog(win || undefined, {
    title: "Save PDF as",
    defaultPath: defaultPath || "document.pdf",
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (result.canceled || !result.filePath) return null;
  allowPath(result.filePath);
  return writePdfAtomic({ filePath: result.filePath, buffer, docId, force: true });
}

/** IPC strips `.code` off thrown errors, so failures come back as data. */
async function asResult(fn) {
  try {
    return await fn();
  } catch (error) {
    return { ok: false, error: error?.message || String(error), code: error?.code || "" };
  }
}

function registerFileSave(getWindow) {
  ipcMain.handle("write-pdf-atomic", (_event, payload = {}) => asResult(() => writePdfAtomic(payload)));
  ipcMain.handle("save-pdf-as", (_event, payload = {}) => asResult(() => savePdfAs(payload, getWindow?.())));
  ipcMain.handle("stat-file", async (_event, filePath) => {
    if (!filePath || typeof filePath !== "string") return { exists: false, mtimeMs: 0, size: 0 };
    return statFile(filePath);
  });
}

module.exports = { registerFileSave, allowPath, isAllowed, movePathKeys, markSelfWrite, isSelfWrite, statFile, writePdfAtomic, keyOf };
