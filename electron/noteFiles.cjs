/**
 * Markdown notes outside Study mode:
 * - Pop-out note windows (note.html), several at once, reopening at the last size and position.
 * - Resolving a note's links ([[Note]], [[lecture.pdf#page=3]], relative paths) like Obsidian does.
 * - Files written next to the open PDF (snipped PNGs, "<name> - Text.md"): the main process derives
 *   the folder from a PDF the user opened, and only .png / .md names without path parts are accepted.
 */

const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, clipboard, ipcMain, nativeImage } = require("electron");
const { findVaultRoot, findByName } = require("./studyFiles.cjs");
const { isAllowed, markSelfWrite } = require("./fileSave.cjs");

const NOTE_WINDOW_DEFAULT = { width: 820, height: 900 };
const NOTE_WINDOW_MIN = { width: 420, height: 360 };
const CASCADE_PX = 28;
/** A pop-out that never answers the close request (hung) closes anyway; "saving" pings extend it. */
const CLOSE_ANSWER_MS = 4000;
const CLOSE_SAVING_MS = 15000;
const BESIDE_MAX_BYTES = 40 * 1024 * 1024;

function linkKind(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".md") return "md";
  if (ext === ".pdf") return "pdf";
  return "other";
}

async function isFile(p) {
  const st = await fs.promises.stat(p).catch(() => null);
  return Boolean(st?.isFile());
}

/**
 * Where a link in `fromPath` points. Resolve order: path → stable id → unique name.
 * Never guesses when several files share a name — returns `{ ambiguous, candidates }`.
 * Optional `hintId` / `hintHash` come from stored link metadata after a quiet path correction.
 * @returns {Promise<{ path: string, kind: "md"|"pdf"|"other", id?: string, pathCorrected?: boolean } | { ambiguous: true, candidates: { path: string, kind: string }[] } | null>}
 */
async function resolveNoteLink(fromPath, target, { hintId = "", hintHash = "", quick = false } = {}) {
  if (!fromPath || !/\.md$/i.test(String(fromPath))) return null;
  let clean = String(target || "").split("#")[0].trim();
  try {
    clean = decodeURIComponent(clean);
  } catch {
    /* keep raw */
  }
  // Separators are normalized after decoding, so an encoded "%5C" can't hide a "..".
  clean = clean.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
  // Windows drops trailing dots/spaces from a segment, so ".. " and "..." climb like "..".
  if (!clean || clean.split("/").some((p) => /^[.\s]*\.\.[.\s]*$/.test(p)) || /^[a-z]:/i.test(clean)) return null;
  const names = path.extname(clean) ? [clean] : [`${clean}.md`, clean];
  const noteDir = path.dirname(path.resolve(fromPath));
  const vaultRoot = (await findVaultRoot(fromPath)) || noteDir;

  // 1. Path (relative to note, then vault root).
  for (const name of names) {
    for (const base of [noteDir, vaultRoot]) {
      const abs = path.join(base, ...name.split("/"));
      const rel = path.relative(base, abs);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
      if (await isFile(abs)) return { path: abs, kind: linkKind(abs) };
    }
  }

  const { resolveById, findAllByBasename } = require("./linkIdentity.cjs");

  // 2. Stable id / content hash (hint first, then bare target that looks like an id).
  const idTry = [hintId, hintHash, /^[a-f0-9]{12,}$/i.test(clean) ? clean : "", clean.startsWith("h:") ? clean : ""].filter(Boolean);
  for (const id of idTry) {
    const byId = await resolveById(vaultRoot, id);
    if (byId?.path) {
      return { path: byId.path, kind: linkKind(byId.path), id: byId.id, pathCorrected: true };
    }
  }

  // 3. Unique basename — never guess when ambiguous.
  for (const name of names) {
    const base = path.basename(name);
    const all = await findAllByBasename(vaultRoot, base);
    if (all.length === 1) return { path: all[0], kind: linkKind(all[0]) };
    if (all.length > 1) {
      // Prefer the legacy first-hit only when a single findByName path matches the first candidate
      // and callers that don't handle ambiguous still need a path — but we surface ambiguity.
      return { ambiguous: true, candidates: all.map((p) => ({ path: p, kind: linkKind(p) })) };
    }
  }
  // `quick` (bundle counting): the name index above already covered the vault, so skip a second full walk.
  if (quick) return null;
  // Fall back to old depth-first findByName for empty vault-root edge cases.
  for (const name of names) {
    const hit = await findByName(vaultRoot, path.basename(name));
    if (hit) return { path: hit, kind: linkKind(hit) };
  }
  return null;
}

async function noteStat(filePath) {
  if (!filePath || !/\.(md|markdown|txt)$/i.test(String(filePath))) return null;
  const st = await fs.promises.stat(path.resolve(filePath)).catch(() => null);
  return st?.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
}

/** File name only, .png or .md, nothing that climbs out of the folder or names a Windows device. */
function safeBesideName(name) {
  const n = String(name || "").trim();
  if (!n || n !== path.basename(n) || /[<>:"/\\|?*\u0000-\u001f]/.test(n) || !/\.(png|md)$/i.test(n)) return "";
  if (n.startsWith(".") || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(n)) return "";
  return n;
}

/**
 * Write `name` into the open PDF's folder. Without `overwrite`, an existing file is left alone
 * and `{ exists: true }` comes back so the page can ask first.
 */
async function writeBesidePdf({ pdfPath, name, buffer, text, overwrite = false } = {}) {
  if (!pdfPath || !/\.pdf$/i.test(String(pdfPath)) || !isAllowed(pdfPath)) throw new Error("Files are only written next to a PDF you opened.");
  const fileName = safeBesideName(name);
  if (!fileName) throw new Error("That file name isn't allowed.");
  const data = typeof text === "string" ? Buffer.from(text, "utf8") : Buffer.from(buffer || []);
  if (!data.length) throw new Error("Nothing to write.");
  if (data.length > BESIDE_MAX_BYTES) throw new Error("That file is too large.");
  const abs = path.join(path.dirname(path.resolve(pdfPath)), fileName);
  if (!overwrite && (await isFile(abs))) return { exists: true, path: abs };
  markSelfWrite(abs);
  await fs.promises.writeFile(abs, data);
  return { exists: false, path: abs };
}

function writeClipboardImage(buffer) {
  const image = nativeImage.createFromBuffer(Buffer.from(buffer || []));
  if (image.isEmpty()) throw new Error("That image couldn't be read.");
  clipboard.writeImage(image);
  return true;
}

// ---------- pop-out note windows ----------

function boundsFile() {
  return path.join(app.getPath("userData"), "note-window.json");
}

function readBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    if (Number(b.width) >= NOTE_WINDOW_MIN.width && Number(b.height) >= NOTE_WINDOW_MIN.height) return b;
  } catch {
    /* first window */
  }
  return { ...NOTE_WINDOW_DEFAULT };
}

function saveBounds(win) {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
  try {
    fs.writeFileSync(boundsFile(), JSON.stringify(win.getNormalBounds()));
  } catch {
    /* not worth failing over */
  }
}

/** Last size and place; shifted down-right while another note window sits exactly there. */
function nextBounds(openWindows, b = readBounds()) {
  if (b.x == null || b.y == null) return b;
  let { x, y } = b;
  const taken = (px, py) => openWindows.some((w) => !w.isDestroyed() && w.getBounds().x === px && w.getBounds().y === py);
  for (let i = 0; i < 12 && taken(x, y); i++) {
    x += CASCADE_PX;
    y += CASCADE_PX;
  }
  return { ...b, x, y };
}

/**
 * @param {{ getMainWindow: () => BrowserWindow|null, openPdfInMain: (filePath: string, opts: { page?: number }) => void,
 *   preload: string, htmlDir: string, iconPath?: string, show?: boolean, backgroundThrottling?: boolean }} opts
 */
function registerNoteFiles(opts) {
  const windows = [];
  /** webContents id -> pop-out whose page has its close handler wired (it can save before closing). */
  const ready = new Set();
  /** webContents id -> { win, timer } while a pop-out is deciding whether it may close. */
  const closeAsks = new Map();

  function armCloseAsk(id, ms) {
    const ask = closeAsks.get(id);
    if (!ask) return;
    clearTimeout(ask.timer);
    ask.timer = setTimeout(() => finishCloseAsk(id, true), ms);
  }

  function finishCloseAsk(id, allow) {
    const ask = closeAsks.get(id);
    if (!ask) return;
    closeAsks.delete(id);
    clearTimeout(ask.timer);
    if (!allow || ask.win.isDestroyed()) return;
    ask.win.closeAnswered = true;
    ask.win.close();
  }

  function openNoteWindow({ filePath, subpath = "" } = {}) {
    if (!filePath || !/\.(md|markdown|txt)$/i.test(String(filePath))) throw new Error("Only Markdown or text notes open in a note window.");
    const abs = path.resolve(filePath);
    const b = nextBounds(windows);
    const win = new BrowserWindow({
      ...b,
      minWidth: NOTE_WINDOW_MIN.width,
      minHeight: NOTE_WINDOW_MIN.height,
      title: /\.txt$/i.test(abs) ? path.basename(abs) : path.basename(abs, path.extname(abs)),
      icon: opts.iconPath,
      show: opts.show !== false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: opts.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: opts.backgroundThrottling !== false,
      },
    });
    windows.push(win);
    const wcId = win.webContents.id;
    let saveTimer = null;
    const saveSoon = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => saveBounds(win), 400);
    };
    win.on("resize", saveSoon);
    win.on("move", saveSoon);
    win.on("close", (event) => {
      clearTimeout(saveTimer);
      saveBounds(win);
      if (win.closeAnswered || !ready.has(wcId)) return;
      // Ask the page first: it saves unsaved edits, or asks the user if that fails.
      event.preventDefault();
      if (closeAsks.has(wcId)) return;
      closeAsks.set(wcId, { win, timer: null });
      armCloseAsk(wcId, CLOSE_ANSWER_MS);
      win.webContents.send("note-window-close-request");
    });
    win.webContents.on("render-process-gone", () => {
      ready.delete(wcId);
      finishCloseAsk(wcId, true);
    });
    win.webContents.on("did-start-navigation", (details) => {
      if (details?.isMainFrame && !details.isSameDocument) ready.delete(wcId);
    });
    win.on("closed", () => {
      ready.delete(wcId);
      closeAsks.delete(wcId);
      const i = windows.indexOf(win);
      if (i >= 0) windows.splice(i, 1);
    });
    win.loadFile(path.join(opts.htmlDir, "note.html"), { query: { path: abs, sub: String(subpath || "") } });
    return { ok: true, id: win.id };
  }

  ipcMain.handle("open-note-window", (_event, payload = {}) => openNoteWindow({ filePath: payload.path, subpath: payload.subpath }));
  ipcMain.handle("note-window-ready", (event) => {
    if (windows.some((w) => !w.isDestroyed() && w.webContents.id === event.sender.id)) ready.add(event.sender.id);
    return true;
  });
  /** true = close, false = stay, "saving" = still writing, "asking" = a dialog is up (never time out under it). */
  ipcMain.handle("note-window-close-answer", (event, allow) => {
    const id = event.sender.id;
    if (allow === "saving") armCloseAsk(id, CLOSE_SAVING_MS);
    else if (allow === "asking") clearTimeout(closeAsks.get(id)?.timer);
    else finishCloseAsk(id, Boolean(allow));
    return true;
  });
  ipcMain.handle("resolve-note-link", (_event, { fromPath, target } = {}) => resolveNoteLink(fromPath, target));
  ipcMain.handle("note-stat", (_event, filePath) => noteStat(filePath));
  ipcMain.handle("open-pdf-in-main", (_event, { path: pdfPath, page } = {}) => {
    if (!pdfPath || !/\.pdf$/i.test(String(pdfPath))) return false;
    opts.openPdfInMain(path.resolve(pdfPath), { page: Number(page) || 0 });
    return true;
  });
  ipcMain.handle("write-beside-pdf", (_event, payload) => writeBesidePdf(payload));
  ipcMain.handle("clipboard-write-image", (_event, buffer) => writeClipboardImage(buffer));

  return { openNoteWindow, windows };
}

module.exports = {
  registerNoteFiles,
  resolveNoteLink,
  noteStat,
  writeBesidePdf,
  safeBesideName,
  nextBounds,
};
