/**
 * Markdown and plain-text files for the note viewer/editor.
 * - Reads are capped (TEXT_READ_MAX_BYTES); a capped read is never writable.
 * - Only files this session has read in full can be written (allow-list), so the page can't
 *   write arbitrary paths.
 * - Writes are temp file + rename, with an mtime check: a file changed on disk since our last
 *   read/write (Obsidian, Syncthing) comes back as { conflict: true } instead of being overwritten.
 */

const fs = require("fs");
const path = require("path");
const { ipcMain } = require("electron");
const { markSelfWrite } = require("./fileSave.cjs");
const { journalVaultWrite } = require("./vaultWrite.cjs");

const TEXT_READ_MAX_BYTES = 2 * 1024 * 1024;
const writable = new Set();

function isTextDocPath(filePath) {
  return typeof filePath === "string" && /\.(md|markdown|txt|json|ya?ml|toml|csv|html?)$/i.test(filePath);
}

function keyOf(p) {
  return path.resolve(String(p)).toLowerCase();
}

async function readTextFile(filePath, maxBytes) {
  if (!isTextDocPath(filePath)) throw new Error("Only Markdown or text files can be read as text.");
  const abs = path.resolve(filePath);
  const limit = Math.max(1, Math.min(TEXT_READ_MAX_BYTES, Number(maxBytes) || TEXT_READ_MAX_BYTES));
  const handle = await fs.promises.open(abs, "r");
  try {
    const st = await handle.stat();
    const buf = Buffer.alloc(Math.min(st.size, limit));
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    const truncated = st.size > limit;
    if (!truncated) writable.add(keyOf(abs));
    return { text: buf.subarray(0, bytesRead).toString("utf8"), truncated, size: st.size, mtimeMs: st.mtimeMs };
  } finally {
    await handle.close();
  }
}

/**
 * `expectMtime`: mtime from our last read/write; null skips the check (the user chose to overwrite).
 * Optional `opts.reason` / `opts.client` / `opts.tool` go on the journal line (Inbox triage passes them).
 */
async function writeTextFile(filePath, text, expectMtime, opts = {}) {
  if (!isTextDocPath(filePath)) throw new Error("Only Markdown or text files can be saved here.");
  if (typeof text !== "string") throw new Error("Missing file text.");
  const file = path.resolve(filePath);
  if (!writable.has(keyOf(file))) throw new Error("Open the file before saving it.");
  if (Buffer.byteLength(text, "utf8") > TEXT_READ_MAX_BYTES) throw new Error("The file would be over 2 MB.");
  // Refuse disk writes while Live owns the path (flush path uses a different reason).
  if (opts.reason !== "live flush" && opts.client !== "live-flush") {
    try {
      const { isLiveLockedPath } = require("./liveLockGate.cjs");
      if (isLiveLockedPath(file)) {
        throw new Error("This note is Live on your devices — leave Live before saving as a normal file.");
      }
    } catch (e) {
      if (String(e?.message || e).includes("Live on your devices")) throw e;
    }
  }
  if (expectMtime != null) {
    const current = await fs.promises.stat(file).catch(() => null);
    const onDisk = current ? current.mtimeMs : 0;
    if (Math.abs(onDisk - Number(expectMtime || 0)) > 1) return { conflict: true, mtimeMs: onDisk };
  }
  const before = await fs.promises.readFile(file, "utf8").catch(() => null);
  const tmp = `${file}.${process.pid}.ope-tmp`;
  markSelfWrite(file);
  markSelfWrite(tmp);
  await fs.promises.writeFile(tmp, text, "utf8");
  try {
    await fs.promises.rename(tmp, file);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
  markSelfWrite(file);
  const st = await fs.promises.stat(file);
  if (before !== text) {
    const client = String(opts.client || "app-ui");
    const tool = String(opts.tool || (client === "inbox" ? "inbox" : "note_editor"));
    const reason = String(opts.reason || "").slice(0, 300);
    await journalVaultWrite({
      absPath: file,
      before,
      after: text,
      created: before == null,
      client,
      tool,
      op: before == null ? "create" : "edit",
      ...(reason ? { reason } : {}),
    });
  }
  return { conflict: false, mtimeMs: st.mtimeMs };
}

/** A note this session read in full (open in a note view), so it may be written. */
function isWritableText(filePath) {
  return isTextDocPath(filePath) && writable.has(keyOf(filePath));
}

function registerTextFiles() {
  ipcMain.handle("read-text-file", (_event, { filePath, maxBytes } = {}) => readTextFile(filePath, maxBytes));
  ipcMain.handle("write-text-file", (_event, { filePath, text, expectMtime, reason, client, tool } = {}) =>
    writeTextFile(filePath, text, expectMtime, { reason, client, tool }));
}

module.exports = { registerTextFiles, readTextFile, writeTextFile, isTextDocPath, isWritableText, TEXT_READ_MAX_BYTES };
