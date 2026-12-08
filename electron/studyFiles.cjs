/**
 * Study mode file access for the renderer:
 * - "<lecture> - Study.md" next to an open PDF (read, and atomic write with an mtime conflict check).
 * - The Obsidian vault around that PDF: root detection and a cached index of link-candidate notes.
 * The main process derives every path itself from the PDF path, so the page can't write elsewhere.
 */

const fs = require("fs");
const path = require("path");
const { ipcMain } = require("electron");
const { isAllowed, markSelfWrite } = require("./fileSave.cjs");
const { journalVaultWrite } = require("./vaultWrite.cjs");

const STUDY_MAX_BYTES = 2 * 1024 * 1024;
const NOTE_HEAD_BYTES = 8 * 1024;
const VAULT_MAX_FILES = 5000;
const VAULT_MAX_DEPTH = 40;
const SKIP_DIRS = new Set(["node_modules", "$recycle.bin", "system volume information", "dist", "win-unpacked"]);
/** Frontmatter types that make a note a link candidate (the vault's own standard). */
const LINK_TYPES = new Set(["topic-note", "class-note", "class-readme", "practice-questions", "moc", "shared-aspect"]);

function studyPathFor(pdfPath) {
  if (!pdfPath || typeof pdfPath !== "string" || !/\.pdf$/i.test(pdfPath)) throw new Error("Study notes go next to a PDF.");
  const abs = path.resolve(pdfPath);
  return path.join(path.dirname(abs), `${path.basename(abs).replace(/\.pdf$/i, "")} - Study.md`);
}

/** The renderer names the PDF, so only one opened (or saved) this session counts. */
function openedStudyPath(pdfPath) {
  const file = studyPathFor(pdfPath);
  if (!isAllowed(pdfPath)) throw new Error("Study notes are only kept next to a PDF you opened.");
  return file;
}

let tmpSeq = 0;

async function readStudyNote(pdfPath) {
  const file = openedStudyPath(pdfPath);
  try {
    const stat = await fs.promises.stat(file);
    if (stat.size > STUDY_MAX_BYTES) throw new Error("The study file is too large to open (over 2 MB).");
    const text = await fs.promises.readFile(file, "utf8");
    return { exists: true, text, mtimeMs: stat.mtimeMs, path: file };
  } catch (error) {
    if (error?.code === "ENOENT") return { exists: false, text: "", mtimeMs: 0, path: file };
    throw error;
  }
}

/**
 * `expectMtime`: mtime from our last read/write (0 = we expect no file yet). A different mtime on
 * disk means someone else (Obsidian, Syncthing) changed it, so we return { conflict: true }.
 */
async function writeStudyNote(pdfPath, text, expectMtime) {
  const file = openedStudyPath(pdfPath);
  if (typeof text !== "string") throw new Error("Missing study note text.");
  if (Buffer.byteLength(text, "utf8") > STUDY_MAX_BYTES) throw new Error("The study file would be over 2 MB.");
  await fs.promises.access(path.dirname(file));
  if (expectMtime != null) {
    const current = await fs.promises.stat(file).catch(() => null);
    const onDisk = current ? current.mtimeMs : 0;
    if (Math.abs(onDisk - Number(expectMtime || 0)) > 1) return { conflict: true, mtimeMs: onDisk, path: file };
  }
  const before = await fs.promises.readFile(file, "utf8").catch(() => null);
  const tmp = `${file}.${process.pid}.${++tmpSeq}.tmp`;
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
  const stat = await fs.promises.stat(file);
  if (before !== text) {
    await journalVaultWrite({
      absPath: file,
      before,
      after: text,
      created: before == null,
      client: "study",
      tool: "study",
      op: before == null ? "create" : "edit",
    });
  }
  return { conflict: false, mtimeMs: stat.mtimeMs, path: file };
}

async function isDir(p) {
  const st = await fs.promises.stat(p).catch(() => null);
  return Boolean(st?.isDirectory());
}

/** Walks up from the PDF's folder to the first folder containing `.obsidian`. */
async function findVaultRoot(pdfPath) {
  let dir = path.dirname(path.resolve(pdfPath));
  for (let i = 0; i < VAULT_MAX_DEPTH; i++) {
    if (await isDir(path.join(dir, ".obsidian"))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  return null;
}

function toRel(root, abs) {
  return path.relative(root, abs).split(path.sep).join("/");
}

/** `pdfPath` may also be a note: Quick Look looks up links from the note being previewed. */
async function vaultInfo(pdfPath) {
  if (!pdfPath || !/\.(pdf|md)$/i.test(String(pdfPath))) return null;
  const vaultRoot = await findVaultRoot(pdfPath);
  if (!vaultRoot) return null;
  return { vaultRoot, pdfRel: toRel(vaultRoot, path.resolve(pdfPath)) };
}

function frontmatterType(head) {
  const fm = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(head);
  if (!fm?.[1]) return "";
  const m = /^type\s*:\s*["']?([^"'\r\n#]+?)["']?\s*$/im.exec(fm[1]);
  return m ? m[1].trim().toLowerCase() : "";
}

/** vaultRoot → Map(rel → { mtimeMs, head, type }) so a second open only re-reads changed notes. */
const indexCache = new Map();

async function readHead(abs) {
  const handle = await fs.promises.open(abs, "r");
  try {
    const buf = Buffer.alloc(NOTE_HEAD_BYTES);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** Scan vault markdown heads into indexCache; returns { map, truncated }. */
async function scanVaultHeads(vaultRoot) {
  const prev = indexCache.get(vaultRoot) || new Map();
  const next = new Map();
  const queue = [vaultRoot];
  let count = 0;
  let truncated = false;
  while (queue.length && !truncated) {
    const dir = queue.shift();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const name = ent.name;
      if (name.startsWith(".")) continue;
      const abs = path.join(dir, name);
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(name.toLowerCase())) queue.push(abs);
        continue;
      }
      if (!ent.isFile() || !/\.md$/i.test(name)) continue;
      if (++count > VAULT_MAX_FILES) {
        truncated = true;
        break;
      }
      const rel = toRel(vaultRoot, abs);
      try {
        const st = await fs.promises.stat(abs);
        const cached = prev.get(rel);
        if (cached && cached.mtimeMs === st.mtimeMs) next.set(rel, cached);
        else {
          const head = await readHead(abs);
          next.set(rel, { mtimeMs: st.mtimeMs, head, type: frontmatterType(head) });
        }
      } catch {
        /* unreadable note: skip */
      }
    }
  }
  indexCache.set(vaultRoot, next);
  return { map: next, truncated };
}

/**
 * Notes that can be linked from a study file: frontmatter type in LINK_TYPES, any note in the
 * PDF's own folder, and any note that mentions the PDF's file name (lecture summaries).
 */
async function vaultNotes(pdfPath) {
  const info = await vaultInfo(pdfPath);
  if (!info) return null;
  const { vaultRoot, pdfRel } = info;
  const pdfDir = pdfRel.includes("/") ? pdfRel.slice(0, pdfRel.lastIndexOf("/")) : "";
  const pdfBase = pdfRel.slice(pdfRel.lastIndexOf("/") + 1).replace(/\.pdf$/i, "").toLowerCase();
  const { map: next, truncated } = await scanVaultHeads(vaultRoot);
  const notes = [];
  for (const [rel, e] of next) {
    const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    const candidate =
      LINK_TYPES.has(e.type) || dir === pdfDir || (pdfBase && e.head.toLowerCase().includes(pdfBase));
    if (candidate) notes.push({ rel, mtimeMs: e.mtimeMs, head: e.head });
  }
  return { vaultRoot, pdfRel, notes, truncated };
}

/**
 * Atlas: all note heads in the vault around `pdfPath` (or a vault folder), not only Study candidates.
 */
async function atlasVaultNotes(pdfPath) {
  const info = (await vaultInfo(pdfPath).catch(() => null)) || null;
  let vaultRoot = info?.vaultRoot || "";
  let pdfRel = info?.pdfRel || "";
  if (!vaultRoot && typeof pdfPath === "string" && pdfPath) {
    const abs = path.resolve(pdfPath);
    vaultRoot = (await findVaultRoot(abs).catch(() => null)) || "";
    if (!vaultRoot && (await fs.promises.stat(path.join(abs, ".obsidian")).then((st) => st.isDirectory(), () => false))) {
      vaultRoot = abs;
    }
  }
  if (!vaultRoot) return null;
  const { map, truncated } = await scanVaultHeads(vaultRoot);
  const notes = [];
  for (const [rel, e] of map) notes.push({ rel, mtimeMs: e.mtimeMs, head: e.head });
  return { vaultRoot, pdfRel, notes, truncated };
}

const IMAGE_MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".avif": "image/avif" };
const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const IMAGE_SEARCH_MAX_DIRS = 4000;

async function findByName(root, name) {
  const want = name.toLowerCase();
  const queue = [root];
  let dirs = 0;
  while (queue.length && dirs++ < IMAGE_SEARCH_MAX_DIRS) {
    const dir = queue.shift();
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isFile() && ent.name.toLowerCase() === want) return abs;
      if (ent.isDirectory() && !SKIP_DIRS.has(ent.name.toLowerCase())) queue.push(abs);
    }
  }
  return null;
}

/**
 * An image a note shows (`![](img.png)` or `![[img.png]]`), resolved like Obsidian: next to the
 * note, from the vault root, then by file name anywhere in the vault. Images only.
 */
async function readNoteImage(notePath, src) {
  if (!notePath || !/\.md$/i.test(String(notePath))) throw new Error("Images load for notes only.");
  const clean = String(src || "").replace(/\\/g, "/").replace(/^\/+/, "").split(/[?#]/)[0];
  const ext = path.extname(clean).toLowerCase();
  if (!IMAGE_MIME[ext] || clean.split("/").some((p) => p === "..")) return null;
  const noteDir = path.dirname(path.resolve(notePath));
  const vaultRoot = await findVaultRoot(notePath);
  const tries = [path.join(noteDir, ...clean.split("/"))];
  if (vaultRoot) tries.push(path.join(vaultRoot, ...clean.split("/")));
  let found = null;
  for (const p of tries) {
    const st = await fs.promises.stat(p).catch(() => null);
    if (st?.isFile()) {
      found = p;
      break;
    }
  }
  if (!found && vaultRoot) found = await findByName(vaultRoot, path.basename(clean));
  if (!found) return null;
  const st = await fs.promises.stat(found);
  if (st.size > IMAGE_MAX_BYTES) return null;
  return { buffer: await fs.promises.readFile(found), mime: IMAGE_MIME[ext] };
}

const MEDIA_MIME = { ".webm": "audio/webm", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav" };
const MEDIA_MAX_BYTES = 200 * 1024 * 1024;

/** A recording a note embeds (`![[x.webm]]`): audio only, from the note's own folder only. */
async function readNoteMedia(notePath, src) {
  if (!notePath || !/\.md$/i.test(String(notePath))) throw new Error("Audio loads for notes only.");
  const name = String(src || "").split(/[?#]/)[0];
  const ext = path.extname(name).toLowerCase();
  if (!MEDIA_MIME[ext] || /[\\/]/.test(name) || name === ".." || !name.trim()) return null;
  const file = path.join(path.dirname(path.resolve(notePath)), name);
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st?.isFile() || st.size > MEDIA_MAX_BYTES) return null;
  return { buffer: await fs.promises.readFile(file), mime: MEDIA_MIME[ext] };
}

function registerStudyFiles() {
  ipcMain.handle("read-note-image", (_event, { notePath, src } = {}) => readNoteImage(notePath, src));
  ipcMain.handle("read-note-media", (_event, { notePath, src } = {}) => readNoteMedia(notePath, src));
  ipcMain.handle("study-note-read", (_event, { pdfPath } = {}) => readStudyNote(pdfPath));
  ipcMain.handle("study-note-write", (_event, { pdfPath, text, expectMtime } = {}) => writeStudyNote(pdfPath, text, expectMtime));
  ipcMain.handle("vault-info", (_event, { pdfPath } = {}) => vaultInfo(pdfPath));
  ipcMain.handle("vault-notes", (_event, { pdfPath } = {}) => vaultNotes(pdfPath));
  ipcMain.handle("atlas-vault-notes", (_event, { pdfPath } = {}) => atlasVaultNotes(pdfPath));
}

module.exports = {
  registerStudyFiles,
  studyPathFor,
  readStudyNote,
  writeStudyNote,
  findVaultRoot,
  findByName,
  vaultInfo,
  vaultNotes,
  atlasVaultNotes,
  frontmatterType,
  readNoteImage,
  readNoteMedia,
};
