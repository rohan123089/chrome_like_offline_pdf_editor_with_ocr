/**
 * Pinned folders for Home: persistence, scanning and file access.
 *
 * Backends:
 * - Electron: absolute paths, scanned in the main process (scan-doc-folder IPC), watched live.
 * - Browser (Chromium): FileSystemDirectoryHandle stored in IndexedDB, walked here.
 * Android folder access plugs in here later as another backend.
 */

import { homeGet, homePut, homeDelete } from "./homeDb.js";
import { frontmatterType, isScanFileName, shouldSkipDir } from "./homeModel.js";

const ROOTS_KEY = "chromeLikePdf.home.roots";
const BROWSER_SCAN_MAX_FILES = 20000;

function electron() {
  return typeof window !== "undefined" ? window.electronAPI : null;
}

export function hasElectronFolders() {
  return Boolean(electron()?.scanDocFolder && electron()?.pickFolder);
}

export function canPickFolders() {
  return hasElectronFolders() || (typeof window !== "undefined" && typeof window.showDirectoryPicker === "function");
}

export function canShowInFolder() {
  return Boolean(electron()?.showInFolder);
}

export function canOpenTerminal() {
  return Boolean(electron()?.openTerminalHere);
}

/** Open the computer's terminal in a desktop folder (rel "" is the folder itself). */
export async function openTerminal(root, rel = "") {
  if (root?.kind !== "electron" || !canOpenTerminal()) throw new Error("Opening a terminal needs the desktop app.");
  await electron().openTerminalHere(absPathFor(root, rel));
}

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readRoots() {
  try {
    const raw = localStorage.getItem(ROOTS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((r) => r && r.id) : [];
  } catch {
    return [];
  }
}

function writeRoots(list) {
  localStorage.setItem(ROOTS_KEY, JSON.stringify(list));
  shareRootsWithAiAccess(list);
}

/** AI Access (main process) may use the pinned folders; it can't read this window's storage. */
export function shareRootsWithAiAccess(list = readRoots()) {
  const paths = list.filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
  electron()?.mcpSetHomeRoots?.(paths)?.catch?.(() => {});
}

/** @returns {{ id: string, name: string, kind: "electron"|"handle", path?: string, addedAt: string }[]} */
export function listRoots() {
  const kindOk = (r) => (r.kind === "electron" ? hasElectronFolders() : r.kind === "handle");
  return readRoots().filter(kindOk);
}

export function getRoot(id) {
  return listRoots().find((r) => r.id === id) || null;
}

/** Id used in Drive tags: the id another device gave this folder once linked, else our own. */
export function rootTagId(root) {
  return root?.linkId || root?.id || "";
}

/** Local pinned folder for a Drive tag's root id. */
export function rootForTagId(tagId) {
  if (!tagId) return null;
  return listRoots().find((r) => rootTagId(r) === tagId) || listRoots().find((r) => r.id === tagId) || null;
}

/** Merge fields into a pinned folder record (e.g. { linkId }); null values remove the field. */
export function updateRoot(id, patch) {
  const list = readRoots();
  const i = list.findIndex((r) => r.id === id);
  if (i < 0) return null;
  const next = { ...list[i] };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v == null) delete next[k];
    else next[k] = v;
  }
  list[i] = next;
  writeRoots(list);
  return next;
}

function normalizeWinPath(p) {
  return String(p || "").replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
}

/** Pin a desktop folder by path (desktop app only); returns the existing root when it's already pinned. */
export function addRootPath(folderPath, { workspaceId, name: nameOverride } = {}) {
  const roots = readRoots();
  const existing = roots.find((r) => r.kind === "electron" && normalizeWinPath(r.path) === normalizeWinPath(folderPath));
  if (existing) {
    if (workspaceId && existing.workspaceId !== workspaceId) {
      return updateRoot(existing.id, { workspaceId, ...(nameOverride ? { name: nameOverride } : {}) }) || existing;
    }
    if (workspaceId && !existing.workspaceId) return updateRoot(existing.id, { workspaceId }) || existing;
    return existing;
  }
  const name = nameOverride || folderPath.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folderPath;
  const root = {
    id: makeId(),
    name,
    kind: "electron",
    path: folderPath,
    addedAt: new Date().toISOString(),
    ...(workspaceId ? { workspaceId } : {}),
  };
  writeRoots([...roots, root]);
  return root;
}

/** Home roots that are share workspaces (W1). */
export function listWorkspaceRoots() {
  return listRoots().filter((r) => r.workspaceId);
}

/** Ordinary pinned folders (not workspaces). */
export function listFolderRoots() {
  return listRoots().filter((r) => !r.workspaceId);
}

/**
 * Ask for a folder and pin it. Returns the (possibly already pinned) root,
 * or null when the picker was cancelled.
 */
export async function addRoot() {
  const roots = readRoots();
  if (hasElectronFolders()) {
    const picked = await electron().pickFolder();
    if (!picked) return null;
    return addRootPath(picked);
  }
  if (typeof window.showDirectoryPicker !== "function") {
    throw new Error("This browser can't open folders. Use the desktop app or Chrome/Edge.");
  }
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: "pdf-editor-home", mode: "read" });
  } catch (error) {
    if (error?.name === "AbortError") return null;
    throw error;
  }
  for (const r of roots.filter((x) => x.kind === "handle")) {
    const stored = await homeGet("handles", r.id).catch(() => null);
    if (stored && (await stored.isSameEntry?.(handle).catch(() => false))) return r;
  }
  const root = { id: makeId(), name: handle.name, kind: "handle", addedAt: new Date().toISOString() };
  await homePut("handles", root.id, handle);
  writeRoots([...roots, root]);
  return root;
}

export async function removeRoot(id) {
  const root = readRoots().find((r) => r.id === id);
  writeRoots(readRoots().filter((r) => r.id !== id));
  if (root?.kind === "electron") electron()?.unwatchFolder?.(root.path).catch?.(() => {});
  await homeDelete("handles", id).catch(() => {});
  await homeDelete("scans", id).catch(() => {});
}

export function moveRoot(id, toIndex) {
  const list = readRoots();
  const from = list.findIndex((r) => r.id === id);
  if (from < 0) return;
  const [item] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, item);
  writeRoots(list);
}

export class FolderPermissionError extends Error {
  constructor(root) {
    super(`Allow access to “${root.name}” to browse it.`);
    this.name = "FolderPermissionError";
    this.rootId = root.id;
  }
}

async function ensureHandlePermission(root, handle, interactive) {
  if (!handle.queryPermission) return;
  let perm = await handle.queryPermission({ mode: "read" });
  if (perm === "granted") return;
  if (interactive && handle.requestPermission) perm = await handle.requestPermission({ mode: "read" });
  if (perm !== "granted") throw new FolderPermissionError(root);
}

async function getRootHandle(root, interactive) {
  const handle = await homeGet("handles", root.id);
  if (!handle) throw new Error(`“${root.name}” is no longer available. Remove it and add it again.`);
  await ensureHandlePermission(root, handle, interactive);
  return handle;
}

async function walkHandle(dirHandle, rel, budget) {
  const node = { name: dirHandle.name, rel, dirs: [], files: [] };
  const subdirs = [];
  for await (const [name, child] of dirHandle.entries()) {
    if (budget.truncated) break;
    if (child.kind === "directory") {
      if (!shouldSkipDir(name)) subdirs.push([name, child]);
    } else if (isScanFileName(name)) {
      try {
        const f = await child.getFile();
        node.files.push({ name, rel: rel ? `${rel}/${name}` : name, size: f.size, mtime: f.lastModified });
        budget.count += 1;
        if (budget.count >= BROWSER_SCAN_MAX_FILES) budget.truncated = true;
      } catch {
        /* unreadable file: skip */
      }
    }
  }
  for (const [name, child] of subdirs) {
    if (budget.truncated) break;
    node.dirs.push(await walkHandle(child, rel ? `${rel}/${name}` : name, budget));
  }
  return node;
}

/**
 * Scan a pinned folder and cache the result.
 * @returns {Promise<{ tree: object, scannedAt: number, truncated: boolean, fileCount: number }>}
 */
export async function scanRoot(root, { interactive = false } = {}) {
  let result;
  if (root.kind === "electron") {
    const scanned = await electron().scanDocFolder(root.path);
    result = { tree: scanned.tree, truncated: Boolean(scanned.truncated), fileCount: scanned.fileCount || 0 };
  } else {
    const handle = await getRootHandle(root, interactive);
    const budget = { count: 0, truncated: false };
    const tree = await walkHandle(handle, "", budget);
    result = { tree, truncated: budget.truncated, fileCount: budget.count };
  }
  result.tree.name = root.name;
  const record = { ...result, scannedAt: Date.now() };
  await homePut("scans", root.id, record).catch(() => {});
  return record;
}

export async function loadCachedScan(rootId) {
  return homeGet("scans", rootId).catch(() => null);
}

export function absPathFor(root, rel) {
  if (root.kind !== "electron" || !root.path) return "";
  const sep = root.path.includes("\\") ? "\\" : "/";
  const base = root.path.replace(/[\\/]+$/, "");
  return rel ? `${base}${sep}${rel.split("/").join(sep)}` : base;
}

/** Size and date of one file in a desktop folder (null when it's gone or can't be checked). */
export async function statRootFile(root, rel) {
  const api = electron();
  if (root?.kind !== "electron" || !api?.statFile) return null;
  const st = await api.statFile(absPathFor(root, rel)).catch(() => null);
  return st?.exists ? { size: st.size, mtime: Math.round(st.mtimeMs) } : null;
}

async function fileHandleFor(root, rel, interactive) {
  let dirHandle = await getRootHandle(root, interactive);
  const parts = rel.split("/");
  const fileName = parts.pop();
  for (const part of parts) dirHandle = await dirHandle.getDirectoryHandle(part);
  return dirHandle.getFileHandle(fileName);
}

function toArrayBuffer(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

const PRELOAD_TTL_MS = 20_000;
const PRELOAD_MAX = 3;
/** key → { at, promise } of an Electron read, so opening a highlighted file skips the disk. */
const preloaded = new Map();

function preloadKey(root, rel) {
  return `${root.id}|${rel}`;
}

function takePreloaded(root, rel) {
  const key = preloadKey(root, rel);
  const hit = preloaded.get(key);
  if (!hit) return null;
  preloaded.delete(key);
  return Date.now() - hit.at < PRELOAD_TTL_MS ? hit.promise : null;
}

function readElectronPdf(root, rel) {
  return takePreloaded(root, rel) || electron().readPdfFile(absPathFor(root, rel));
}

/** Start reading a PDF the user is likely to open next (Electron only; the browser reads lazily anyway). */
export function preloadFile(root, rel) {
  if (root?.kind !== "electron" || !/\.pdf$/i.test(rel)) return;
  const key = preloadKey(root, rel);
  if (preloaded.has(key)) return;
  const promise = electron().readPdfFile(absPathFor(root, rel));
  promise.catch(() => preloaded.delete(key));
  preloaded.set(key, { at: Date.now(), promise });
  while (preloaded.size > PRELOAD_MAX) preloaded.delete(preloaded.keys().next().value);
}

export function clearPreloaded(rootId) {
  for (const key of [...preloaded.keys()]) {
    if (!rootId || key.startsWith(`${rootId}|`)) preloaded.delete(key);
  }
}

/** Raw bytes of a file in a pinned folder (thumbnails, Quick Look, Add to Board). */
export async function readRootFile(root, rel, { interactive = false } = {}) {
  if (root.kind === "electron") {
    const hit = takePreloaded(root, rel);
    const read = await (hit || electron().readPdfFile(absPathFor(root, rel)));
    if (hit) preloaded.set(preloadKey(root, rel), { at: Date.now(), promise: Promise.resolve(read) });
    return toArrayBuffer(read.buffer);
  }
  const fh = await fileHandleFor(root, rel, interactive);
  const f = await fh.getFile();
  return f.arrayBuffer();
}

export const TEXT_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;

/** Text of a Markdown file. `maxBytes` caps the read (card excerpts only need the start). */
export async function readRootText(root, rel, { maxBytes = TEXT_PREVIEW_MAX_BYTES, interactive = false } = {}) {
  if (root.kind === "electron") {
    if (!electron()?.readTextFile) throw new Error("Update the desktop app to preview notes.");
    const read = await electron().readTextFile(absPathFor(root, rel), maxBytes);
    return { text: read.text, truncated: Boolean(read.truncated) };
  }
  const fh = await fileHandleFor(root, rel, interactive);
  const f = await fh.getFile();
  const slice = f.size > maxBytes ? f.slice(0, maxBytes) : f;
  return { text: await slice.text(), truncated: f.size > maxBytes };
}

export function canOpenInObsidian(root) {
  return root?.kind === "electron" && Boolean(electron()?.openInObsidian);
}

/** Opens a note in Obsidian, or the default app when Obsidian isn't installed. Resolves to "obsidian" | "default". */
export async function openInObsidian(root, rel) {
  if (!canOpenInObsidian(root)) throw new Error("Opening notes in Obsidian needs the desktop app.");
  const result = await electron().openInObsidian(absPathFor(root, rel));
  return result?.app || "default";
}

/** http(s)/mailto links from previews go to the system browser, never into the app window. */
export function openExternalUrl(url) {
  if (electron()?.openExternalUrl) return electron().openExternalUrl(url);
  window.open(url, "_blank", "noopener,noreferrer");
  return Promise.resolve(true);
}

/**
 * Everything the editor needs to open a file with save-in-place intact:
 * Electron → { absPath, read }, browser → { file, handle }.
 */
export async function getOpenTarget(root, rel) {
  if (root.kind === "electron") {
    const absPath = absPathFor(root, rel);
    const read = await readElectronPdf(root, rel);
    return { kind: "electron", absPath, read };
  }
  const handle = await fileHandleFor(root, rel, true);
  const file = await handle.getFile();
  return { kind: "handle", handle, file };
}

export class FileExistsError extends Error {
  constructor(rel) {
    super(`“${rel}” already exists in that folder.`);
    this.name = "FileExistsError";
  }
}

/**
 * Save a new PDF (downloaded from Drive) or Markdown note into a pinned folder. Never
 * overwrites: an existing file throws FileExistsError. Missing subfolders are
 * created. Browser folders need write permission (asked once).
 */
export async function writeNewRootFile(root, rel, bytes) {
  if (!/\.(pdf|md)$/i.test(rel) || rel.split("/").some((p) => !p || p === "." || p === "..")) {
    throw new Error("Only PDFs and Markdown notes can be saved into a folder.");
  }
  if (root.kind === "electron") {
    if (!electron()?.writeNewFileInFolder) throw new Error("Update the desktop app to download into folders.");
    const result = await electron().writeNewFileInFolder(root.path, rel, bytes);
    if (result?.exists) throw new FileExistsError(rel);
    return absPathFor(root, rel);
  }
  let dirHandle = await homeGet("handles", root.id);
  if (!dirHandle) throw new Error(`“${root.name}” is no longer available.`);
  if (dirHandle.requestPermission) {
    let perm = await dirHandle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted") perm = await dirHandle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") throw new Error(`Allow Home to save into “${root.name}” to download files there.`);
  }
  const parts = rel.split("/");
  const fileName = parts.pop();
  for (const part of parts) dirHandle = await dirHandle.getDirectoryHandle(part, { create: true });
  const exists = await dirHandle.getFileHandle(fileName).then(() => true, () => false);
  if (exists) throw new FileExistsError(rel);
  const fh = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  await writable.write(bytes);
  await writable.close();
  return "";
}

function studyRelFor(pdfRel) {
  if (!/\.pdf$/i.test(pdfRel) || pdfRel.split("/").some((p) => !p || p === "." || p === "..")) {
    throw new Error("Study notes go next to a PDF.");
  }
  return pdfRel.replace(/\.pdf$/i, " - Study.md");
}

async function studyDirHandle(root, pdfRel, mode) {
  let dirHandle = await homeGet("handles", root.id);
  if (!dirHandle) throw new Error(`“${root.name}” is no longer available.`);
  if (dirHandle.queryPermission) {
    let perm = await dirHandle.queryPermission({ mode });
    if (perm !== "granted" && dirHandle.requestPermission) perm = await dirHandle.requestPermission({ mode });
    if (perm !== "granted") throw new FolderPermissionError(root);
  }
  const parts = pdfRel.split("/");
  parts.pop();
  for (const part of parts) dirHandle = await dirHandle.getDirectoryHandle(part);
  return dirHandle;
}

/** Browser folders: the "<pdf> - Study.md" next to a PDF in a pinned folder. */
export async function readStudyNote(root, pdfRel) {
  const name = studyRelFor(pdfRel).split("/").pop();
  const dir = await studyDirHandle(root, pdfRel, "read");
  const fh = await dir.getFileHandle(name).catch(() => null);
  if (!fh) return { exists: false, text: "", mtimeMs: 0 };
  const f = await fh.getFile();
  return { exists: true, text: await f.text(), mtimeMs: f.lastModified };
}

/** Overwrites only the "- Study.md" sibling; `expectMtime` guards against edits made elsewhere. */
export async function writeStudyNote(root, pdfRel, text, expectMtime) {
  const name = studyRelFor(pdfRel).split("/").pop();
  const dir = await studyDirHandle(root, pdfRel, "readwrite");
  const existing = await dir.getFileHandle(name).catch(() => null);
  if (expectMtime != null) {
    const onDisk = existing ? (await existing.getFile()).lastModified : 0;
    if (Math.abs(onDisk - Number(expectMtime || 0)) > 1) return { conflict: true, mtimeMs: onDisk };
  }
  const fh = existing || (await dir.getFileHandle(name, { create: true }));
  const writable = await fh.createWritable();
  await writable.write(text);
  await writable.close();
  return { conflict: false, mtimeMs: (await fh.getFile()).lastModified };
}

const NOTE_IMAGE_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const NOTE_IMAGE_MIME = { svg: "image/svg+xml", jpg: "image/jpeg" };

/**
 * An image shown inside a note, as a Blob (or null): next to the note, then from the folder
 * root; the desktop app also searches the whole vault by file name like Obsidian does.
 */
export async function readNoteImage(root, noteRel, src) {
  const clean = String(src || "").replace(/\\/g, "/").replace(/^\/+/, "").split(/[?#]/)[0];
  if (!NOTE_IMAGE_RE.test(clean) || clean.split("/").some((p) => p === "..")) return null;
  const ext = clean.split(".").pop().toLowerCase();
  const mime = NOTE_IMAGE_MIME[ext] || `image/${ext}`;
  if (root.kind === "electron") {
    if (!electron()?.readNoteImage) return null;
    const read = await electron().readNoteImage(absPathFor(root, noteRel), clean);
    return read ? new Blob([read.buffer], { type: read.mime || mime }) : null;
  }
  const noteDir = noteRel.includes("/") ? noteRel.slice(0, noteRel.lastIndexOf("/")) : "";
  for (const rel of [noteDir ? `${noteDir}/${clean}` : clean, clean]) {
    try {
      const fh = await fileHandleFor(root, rel, false);
      const f = await fh.getFile();
      return new Blob([await f.arrayBuffer()], { type: mime });
    } catch {
      /* try the next place */
    }
  }
  return null;
}

/** Desktop: the vault index around a note or PDF in a pinned folder (for links outside that folder). */
export async function vaultIndexRawFor(root, rel) {
  if (root?.kind !== "electron" || !electron()?.vaultNotes) return null;
  return electron().vaultNotes(absPathFor(root, rel));
}

/** Opens a note given as vault root + vault-relative path in Obsidian (desktop only). */
export async function openVaultNoteInObsidian(vaultRoot, rel) {
  if (!electron()?.openInObsidian) throw new Error("Opening notes in Obsidian needs the desktop app.");
  const sep = vaultRoot.includes("\\") ? "\\" : "/";
  const result = await electron().openInObsidian(`${vaultRoot.replace(/[\\/]+$/, "")}${sep}${rel.split("/").join(sep)}`);
  return result?.app || "default";
}

const VAULT_HEAD_BYTES = 8 * 1024;
const VAULT_MAX_NOTES = 5000;

function markdownRels(tree, out = []) {
  for (const f of tree?.files || []) if (/\.md$/i.test(f.name)) out.push(f.rel);
  for (const d of tree?.dirs || []) markdownRels(d, out);
  return out;
}

/**
 * Browser folders: link-candidate note heads when the pinned folder is an Obsidian vault
 * (contains `.obsidian`). Same shape as the desktop vault-notes IPC, or null.
 */
export async function vaultNotesFromRoot(root, pdfRel, linkTypes) {
  if (root?.kind !== "handle") return null;
  const handle = await getRootHandle(root, false);
  const isVault = await handle.getDirectoryHandle(".obsidian").then(() => true, () => false);
  if (!isVault) return null;
  const scan = (await loadCachedScan(root.id)) || (await scanRoot(root));
  const rels = markdownRels(scan.tree);
  const pdfDir = pdfRel.includes("/") ? pdfRel.slice(0, pdfRel.lastIndexOf("/")) : "";
  const pdfBase = pdfRel.slice(pdfRel.lastIndexOf("/") + 1).replace(/\.pdf$/i, "").toLowerCase();
  const notes = [];
  for (const rel of rels.slice(0, VAULT_MAX_NOTES)) {
    const read = await readRootText(root, rel, { maxBytes: VAULT_HEAD_BYTES }).catch(() => null);
    if (!read) continue;
    const head = read.text;
    const type = frontmatterType(head);
    const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
    if (linkTypes.has(type) || dir === pdfDir || (pdfBase && head.toLowerCase().includes(pdfBase))) notes.push({ rel, head });
  }
  return { vaultRoot: root.name, pdfRel, notes, truncated: rels.length > VAULT_MAX_NOTES };
}

export function canOpenWithDefaultApp(root) {
  return root?.kind === "electron" && Boolean(electron()?.openPathDefault);
}

/** Open any file in the app Windows picks for it (programs and scripts are refused by the desktop app). */
export async function openWithDefaultApp(root, rel) {
  if (!canOpenWithDefaultApp(root)) throw new Error("Opening this type of file needs the desktop app.");
  await electron().openPathDefault(absPathFor(root, rel));
}

export function showInFolder(root, rel) {
  if (root.kind !== "electron") return false;
  electron()?.showInFolder?.(absPathFor(root, rel));
  return true;
}

/** Map an absolute Electron path back to a pinned folder + relative path. */
export function matchSourcePath(absPath) {
  if (!absPath) return null;
  const target = normalizeWinPath(absPath);
  let best = null;
  for (const root of listRoots()) {
    if (root.kind !== "electron" || !root.path) continue;
    const base = normalizeWinPath(root.path);
    if (target.startsWith(`${base}\\`) && (!best || base.length > normalizeWinPath(best.root.path).length)) {
      const rel = String(absPath).replace(/\//g, "\\").slice(root.path.replace(/[\\/]+$/, "").length + 1).split("\\").join("/");
      best = { root, rel };
    }
  }
  return best;
}

const watchListeners = new Set();
let watchSubscribed = false;

/**
 * Live change notifications (Electron only), after writes settle. The app's own saves are not
 * reported. `onChange(rootId, { changed: rel[], structural })` — `structural` means files were
 * added, removed or renamed (or the watcher couldn't tell), so the folder needs a rescan.
 */
export function watchRoots(onChange) {
  const api = electron();
  if (!api?.watchFolder || !api?.onFolderChanged) return () => {};
  watchListeners.add(onChange);
  if (!watchSubscribed) {
    watchSubscribed = true;
    api.onFolderChanged((changedPath, detail) => {
      const changed = normalizeWinPath(changedPath);
      const root = listRoots().find((r) => r.kind === "electron" && normalizeWinPath(r.path) === changed);
      if (!root) return;
      const info = {
        changed: Array.isArray(detail?.changed) ? detail.changed.map((rel) => String(rel).split("\\").join("/")) : [],
        structural: detail ? Boolean(detail.structural) : true,
      };
      for (const fn of watchListeners) fn(root.id, info);
    });
  }
  for (const root of listRoots()) {
    if (root.kind === "electron") api.watchFolder(root.path).catch(() => {});
  }
  return () => watchListeners.delete(onChange);
}

export function startWatching(root) {
  if (root?.kind === "electron") electron()?.watchFolder?.(root.path).catch?.(() => {});
}

/* ---------- moving and deleting ---------- */

function browserCanWrite() {
  return typeof FileSystemFileHandle !== "undefined" && "createWritable" in FileSystemFileHandle.prototype;
}

/** Files in this pinned folder can be moved and deleted from Home. */
export function canChangeFiles(root) {
  if (root?.kind === "electron") return Boolean(electron()?.homeMoveEntries);
  return root?.kind === "handle" && browserCanWrite();
}

/** Folders too (desktop only: they go to the Recycle Bin; the browser can only delete them for good). */
export function canChangeFolders(root) {
  return root?.kind === "electron" && Boolean(electron()?.homeMoveEntries);
}

/** Desktop folders can move into another pinned folder; browser folders only within themselves. */
export function canMoveBetween(fromRoot, toRoot) {
  if (!fromRoot || !toRoot) return false;
  if (fromRoot.id === toRoot.id) return canChangeFiles(fromRoot);
  return fromRoot.kind === "electron" && toRoot.kind === "electron" && canChangeFiles(fromRoot);
}

async function writableRootHandle(root) {
  const handle = await homeGet("handles", root.id);
  if (!handle) throw new Error(`“${root.name}” is no longer available.`);
  if (handle.queryPermission) {
    let perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted" && handle.requestPermission) perm = await handle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") throw new Error(`Allow Home to change files in “${root.name}” to move or delete them.`);
  }
  return handle;
}

async function dirHandleAt(rootHandle, dirRel) {
  let dir = rootHandle;
  for (const part of dirRel ? dirRel.split("/") : []) dir = await dir.getDirectoryHandle(part);
  return dir;
}

function splitRel(rel) {
  const i = rel.lastIndexOf("/");
  return i < 0 ? ["", rel] : [rel.slice(0, i), rel.slice(i + 1)];
}

function numberedName(name, n) {
  if (n < 2) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
}

function stemOf(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

async function moveFileHandle(srcDir, name, destDir, newName) {
  const fh = await srcDir.getFileHandle(name);
  if (typeof fh.move === "function") {
    try {
      await fh.move(destDir, newName);
      return fh;
    } catch (error) {
      if (error?.name !== "NotSupportedError" && !(error instanceof TypeError)) throw error;
    }
  }
  const file = await fh.getFile();
  const copy = await destDir.getFileHandle(newName, { create: true });
  const writable = await copy.createWritable();
  await writable.write(file);
  await writable.close();
  await srcDir.removeEntry(name);
  return copy;
}

async function moveInBrowser(root, items, destDirRel, onConflict) {
  const rootHandle = await writableRootHandle(root);
  const destDir = await dirHandleAt(rootHandle, destDirRel);
  const has = (name) => destDir.getFileHandle(name).then(() => true, () => destDir.getDirectoryHandle(name).then(() => true, () => false));
  const results = [];
  for (const item of items) {
    const rel = item.rel;
    try {
      const [dirRel, name] = splitRel(rel);
      if (dirRel === destDirRel) throw new Error(`${name} is already in that folder.`);
      const srcDir = await dirHandleAt(rootHandle, dirRel);
      await srcDir.getFileHandle(name);
      const stem = stemOf(name);
      const companions = [];
      for (const cRel of item.companions || []) {
        const [cDir, cName] = splitRel(cRel);
        if (cDir !== dirRel || !cName.startsWith(stem) || cName === name) continue;
        if (await srcDir.getFileHandle(cName).then(() => true, () => false)) companions.push({ rel: cRel, name: cName, suffix: cName.slice(stem.length) });
      }
      let target = "";
      for (let n = 1; n < 1000; n += 1) {
        const candidate = numberedName(name, n);
        const candStem = stemOf(candidate);
        let taken = await has(candidate);
        for (const c of companions) taken ||= await has(candStem + c.suffix);
        if (!taken) {
          target = candidate;
          break;
        }
        if (onConflict !== "rename") break;
      }
      if (!target) {
        results.push({ rel, ok: false, exists: true, name, error: `“${name}” already exists in that folder.` });
        continue;
      }
      const handle = await moveFileHandle(srcDir, name, destDir, target);
      const join = (n) => (destDirRel ? `${destDirRel}/${n}` : n);
      const moved = [];
      for (const c of companions) {
        const cTarget = stemOf(target) + c.suffix;
        try {
          await moveFileHandle(srcDir, c.name, destDir, cTarget);
          moved.push({ rel: c.rel, toRel: join(cTarget) });
        } catch {
          /* the PDF moved; the companion stays behind */
        }
      }
      results.push({ rel, ok: true, isDir: false, toRel: join(target), renamed: target !== name, companions: moved, handle });
    } catch (error) {
      results.push({ rel, ok: false, error: error?.message || String(error) });
    }
  }
  return results;
}

/**
 * Move files (and on the desktop, folders) into `destDirRel` of `destRoot`. Never overwrites:
 * with onConflict "ask" a taken name comes back as `{ ok: false, exists: true }`, with "rename"
 * it becomes "name (2).pdf". `items`: [{ rel, companions?: rel[] }] — companions follow the item.
 * @returns {Promise<{ rel, ok, isDir?, toRel?, fromPath?, toPath?, renamed?, exists?, error?, companions?: { rel, toRel }[], handle? }[]>}
 */
export async function moveRootEntries(root, items, destRoot, destDirRel, { onConflict = "ask" } = {}) {
  if (!canMoveBetween(root, destRoot)) throw new Error("Files can't be moved there.");
  if (root.kind === "electron") {
    const res = await electron().homeMoveEntries({ rootPath: root.path, items, destRootPath: destRoot.path, destDirRel, onConflict });
    if (res?.ok === false) throw new Error(res.error || "Couldn't move the files.");
    clearPreloaded(root.id);
    return res.results;
  }
  return moveInBrowser(root, items, destDirRel, onConflict);
}

/** Rename and duplicate in place: desktop only (the browser's file handles can't rename reliably). */
export function canRenameEntries(root) {
  return root?.kind === "electron" && Boolean(electron()?.homeRenameEntry);
}

/**
 * Rename a file (new name without extension; it's kept) or folder in place. Never overwrites.
 * @returns {Promise<{ rel, toRel, isDir, fromPath, toPath, companions: { rel, toRel, fromPath, toPath }[] }>}
 */
export async function renameRootEntry(root, rel, newName, companions = []) {
  if (!canRenameEntries(root)) throw new Error("Renaming needs the desktop app.");
  const res = await electron().homeRenameEntry({ rootPath: root.path, rel, newName, companions });
  if (res?.ok === false) throw new Error(res.error || "Couldn't rename that.");
  clearPreloaded(root.id);
  return res;
}

/**
 * After renaming a note or PDF: how many links in the pinned desktop folders still use the old
 * name (`apply: false`), or rewrite them (`apply: true`). Null where the desktop app can't.
 * @returns {Promise<{ notes: number, links: number, skipped: number, written?: number, failed?: string[] } | null>}
 */
export async function relinkAfterRename(oldPath, newPath, apply = false) {
  if (!electron()?.homeRelinkAfterRename || !oldPath || !newPath) return null;
  const rootPaths = listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
  const res = await electron().homeRelinkAfterRename({ rootPaths, oldPath, newPath, apply });
  if (res?.ok === false) throw new Error(res.error || "Couldn't update the links.");
  return res;
}

/**
 * After files or folders were moved or renamed (in Kula or outside it): count (`apply: false`)
 * or rewrite the links that used their old places. Null where the desktop app can't.
 * @param {{ oldPath: string, newPath: string }[]} moves
 */
export async function relinkMoves(moves, apply = false, tool = "home_relink") {
  if (!electron()?.homeRelinkMoves || !moves?.length) return null;
  const rootPaths = listRoots().filter((r) => r.kind === "electron" && r.path).map((r) => r.path);
  const res = await electron().homeRelinkMoves({ rootPaths, moves, apply, tool });
  if (res?.ok === false) throw new Error(res.error || "Couldn't update the links.");
  return res;
}

/** Copy a file next to itself as "name (copy).ext". @returns {Promise<{ rel, toRel, path }>} */
export async function duplicateRootEntry(root, rel) {
  if (!canRenameEntries(root) || !electron()?.homeDuplicateEntry) throw new Error("Duplicating needs the desktop app.");
  const res = await electron().homeDuplicateEntry({ rootPath: root.path, rel });
  if (res?.ok === false) throw new Error(res.error || "Couldn't duplicate that.");
  clearPreloaded(root.id);
  return res;
}

/** Folders can be created here (desktop through the main process, browser with write permission). */
export function canMakeFolders(root) {
  if (root?.kind === "electron") return Boolean(electron()?.homeMakeFolder);
  return root?.kind === "handle" && browserCanWrite();
}

/**
 * Create an empty folder `name` inside `parentRel`. A taken name becomes "name (2)".
 * @returns {Promise<{ rel: string, name: string }>}
 */
export async function makeRootFolder(root, parentRel, name) {
  const clean = String(name || "").trim().replace(/[. ]+$/, "");
  if (!clean) throw new Error("Give the folder a name.");
  if (/[\\/:*?"<>|]/.test(clean) || clean === "..") throw new Error('A folder name can\'t contain \\ / : * ? " < > |');
  if (!canMakeFolders(root)) throw new Error("New folders can't be made in this folder here.");
  if (root.kind === "electron") {
    const res = await electron().homeMakeFolder({ rootPath: root.path, parentRel: parentRel || "", name: clean });
    if (res?.ok === false) throw new Error(res.error || "Couldn't create the folder.");
    clearPreloaded(root.id);
    return { rel: res.rel, name: res.name };
  }
  const parent = await dirHandleAt(await writableRootHandle(root), parentRel || "");
  for (let n = 1; n < 1000; n += 1) {
    const candidate = n < 2 ? clean : `${clean} (${n})`; // folders have no extension, so "Ch. 3" stays whole
    const taken = await parent.getDirectoryHandle(candidate).then(() => true, () => false)
      || await parent.getFileHandle(candidate).then(() => true, () => false);
    if (taken) continue;
    await parent.getDirectoryHandle(candidate, { create: true });
    return { rel: parentRel ? `${parentRel}/${candidate}` : candidate, name: candidate };
  }
  throw new Error("Too many folders with that name.");
}

/** Desktop: to the Recycle Bin. Browser: removed for good (files only). */
export async function deleteRootEntries(root, rels) {
  if (!canChangeFiles(root)) throw new Error("Files in this folder can't be deleted here.");
  if (root.kind === "electron") {
    const res = await electron().homeTrashEntries({ rootPath: root.path, rels });
    if (res?.ok === false) throw new Error(res.error || "Couldn't delete the files.");
    clearPreloaded(root.id);
    return res.results;
  }
  const rootHandle = await writableRootHandle(root);
  const results = [];
  for (const rel of rels) {
    try {
      const [dirRel, name] = splitRel(rel);
      const dir = await dirHandleAt(rootHandle, dirRel);
      await dir.getFileHandle(name);
      await dir.removeEntry(name);
      results.push({ rel, ok: true, isDir: false });
    } catch (error) {
      results.push({ rel, ok: false, error: error?.name === "NotFoundError" ? `${splitRel(rel)[1]} isn't there anymore.` : error?.message || String(error) });
    }
  }
  return results;
}

/** Desktop: what's inside a folder before deleting it ({ files, folders, bytes }), else null. */
export async function rootEntryInfo(root, rel) {
  if (root?.kind !== "electron" || !electron()?.homeEntryInfo) return null;
  const res = await electron().homeEntryInfo({ rootPath: root.path, rel });
  return res?.ok === false ? null : res;
}
