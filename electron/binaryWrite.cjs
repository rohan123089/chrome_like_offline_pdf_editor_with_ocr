/**
 * Office / binary save path for P5 F3 (save-as-copy first, optional replace).
 * Journals kind "file" with before/after blobs so journalUndo can restore bytes.
 * Electron-free core + thin IPC register (same pattern as textFiles.cjs).
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { newBatchId, putBlob, sha1, sha256 } = require("./journal.cjs");
const { vaultRootFor, humanActor, getJournal } = require("./vaultWrite.cjs");

/** Lazy so unit tests can exercise save/journal without loading Electron. */
function fileSave() {
  return require("./fileSave.cjs");
}

const OFFICE_EXT = /\.(xlsx|xlsm|xls|csv|tsv|pptx|ppt|ods|odp)$/i;

const toPosix = (p) => String(p).split(path.sep).join("/");

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (Array.isArray(data)) return Buffer.from(data);
  throw new Error("Expected binary bytes.");
}

function isOfficePath(filePath) {
  return OFFICE_EXT.test(String(filePath || ""));
}

/** `foo.xlsx` → `foo (copy).xlsx`, then `foo (copy 2).xlsx`, … */
async function unusedCopyPath(absPath) {
  const dir = path.dirname(absPath);
  const ext = path.extname(absPath);
  const stem = path.basename(absPath, ext);
  let n = 0;
  for (;;) {
    const label = n === 0 ? " (copy)" : ` (copy ${n + 1})`;
    const candidate = path.join(dir, `${stem}${label}${ext}`);
    const exists = await fs.promises.stat(candidate).then(() => true, () => false);
    if (!exists) return candidate;
    n += 1;
    if (n > 200) throw new Error("Too many existing copies.");
  }
}

async function atomicWriteBytes(abs, buf) {
  await fs.promises.mkdir(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.ope-tmp`;
  try {
    const { markSelfWrite } = fileSave();
    markSelfWrite(abs);
    markSelfWrite(tmp);
  } catch {
    /* tests / no Electron */
  }
  await fs.promises.writeFile(tmp, buf);
  try {
    await fs.promises.rename(tmp, abs);
  } catch (error) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw error;
  }
  try {
    fileSave().markSelfWrite(abs);
  } catch {
    /* tests / no Electron */
  }
}

/**
 * Journal a binary write (kind "file"). No-op outside a vault — still returns hashes.
 */
async function recordBinaryWrite({
  vaultRoot = "",
  absPath,
  before = null,
  after,
  created = false,
  client = "app-ui",
  tool = "office_save",
  op = "",
  actor = null,
  batchId = null,
  journal = null,
  device,
  now,
} = {}) {
  if (!absPath) return null;
  const afterBuf = toBuffer(after);
  const beforeBuf = before == null ? null : toBuffer(before);
  const id = batchId || newBatchId();
  const resolvedOp = op || (created ? "create" : "edit");
  const root = vaultRoot || (await vaultRootFor(absPath));
  if (!root) {
    return {
      batchId: id,
      path: "",
      vaultRoot: "",
      base_hash: beforeBuf ? sha256(beforeBuf) : "",
      new_hash: sha256(afterBuf),
    };
  }
  const rel = toPosix(path.relative(root, absPath));
  if (rel.startsWith("..")) return null;
  const j = journal || getJournal({ device, now });
  try {
    const baseHash = beforeBuf == null ? "" : await putBlob(root, beforeBuf);
    const newHash = await putBlob(root, afterBuf);
    const file = await j.append(root, {
      v: 1,
      id,
      batch_id: id,
      actor: actor || humanActor(client),
      task_id: "",
      rules_version: "",
      kind: "file",
      tool: tool || client,
      op: resolvedOp,
      path: rel,
      created: Boolean(created),
      before_sha1: beforeBuf == null ? "" : sha1(beforeBuf),
      after_sha1: sha1(afterBuf),
      base_hash: baseHash,
      new_hash: newHash,
      approval: { state: "auto" },
    });
    return file
      ? { batchId: id, file, path: rel, vaultRoot: root, device: j.device, base_hash: baseHash, new_hash: newHash }
      : null;
  } catch (error) {
    // History must not block the save.
    return {
      batchId: id,
      path: rel,
      vaultRoot: root,
      error: String(error?.message || error),
      base_hash: beforeBuf ? sha256(beforeBuf) : "",
      new_hash: sha256(afterBuf),
    };
  }
}

/**
 * Write Office bytes. Default = save-as-copy next to source; `replace: true` overwrites
 * the original (still journals a before-image when the file existed).
 *
 * @returns {Promise<{ path: string, copied: boolean, batchId: string, journal?: object }>}
 */
async function saveOfficeBinary({
  sourcePath = "",
  destPath = "",
  buffer,
  replace = false,
  client = "app-ui",
  tool = "office_save",
  journal = null,
  device,
  now,
} = {}) {
  const bytes = toBuffer(buffer);
  if (!sourcePath && !destPath) throw new Error("Missing path.");
  const source = sourcePath ? path.resolve(String(sourcePath)) : "";
  let dest = destPath ? path.resolve(String(destPath)) : "";

  if (!dest) {
    if (!source) throw new Error("Missing destination.");
    if (!isOfficePath(source)) throw new Error("Only Office / spreadsheet files can use this save path.");
    dest = replace ? source : await unusedCopyPath(source);
  } else if (!isOfficePath(dest)) {
    throw new Error("Only Office / spreadsheet files can use this save path.");
  }

  const sameAsSource = source && path.resolve(source).toLowerCase() === path.resolve(dest).toLowerCase();
  const before = sameAsSource
    ? await fs.promises.readFile(source).catch(() => null)
    : await fs.promises.readFile(dest).catch(() => null);
  const created = before == null;

  await atomicWriteBytes(dest, bytes);
  try {
    fileSave().allowPath(dest);
  } catch {
    /* tests / no Electron */
  }

  const journaled = await recordBinaryWrite({
    absPath: dest,
    before,
    after: bytes,
    created,
    client,
    tool,
    op: created ? "create" : "edit",
    journal,
    device,
    now,
  });

  return {
    path: dest,
    copied: !sameAsSource,
    batchId: journaled?.batchId || "",
    journal: journaled || null,
  };
}

function registerBinaryWrite() {
  const { ipcMain } = require("electron");
  ipcMain.handle("save-office-binary", async (_event, payload = {}) => saveOfficeBinary(payload));
  ipcMain.handle("office-copy-path", async (_event, { filePath } = {}) => {
    if (!filePath || !isOfficePath(filePath)) throw new Error("Not an Office path.");
    return unusedCopyPath(path.resolve(String(filePath)));
  });
}

module.exports = {
  isOfficePath,
  unusedCopyPath,
  recordBinaryWrite,
  saveOfficeBinary,
  registerBinaryWrite,
  OFFICE_EXT,
};
