/**
 * Pinned folders for Home: persistence, scanning and file access.
 *
 * Backends:
 * - Electron: absolute paths, scanned in the main process (scan-doc-folder IPC), watched live.
 * - Browser (Chromium): FileSystemDirectoryHandle stored in IndexedDB, walked here.
 * Android folder access plugs in here later as another backend.
 */

import { homeGet, homePut, homeDelete } from "./homeDb.js";
import { isHomeDocName, shouldSkipDir } from "./homeModel.js";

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

/**
 * Ask for a folder and pin it. Returns the (possibly already pinned) root,
 * or null when the picker was cancelled.
 */
export async function addRoot() {
  const roots = readRoots();
  if (hasElectronFolders()) {
    const picked = await electron().pickFolder();
    if (!picked) return null;
    const existing = roots.find((r) => r.kind === "electron" && normalizeWinPath(r.path) === normalizeWinPath(picked));
    if (existing) return existing;
    const name = picked.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || picked;
    const root = { id: makeId(), name, kind: "electron", path: picked, addedAt: new Date().toISOString() };
    writeRoots([...roots, root]);
    return root;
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
    } else if (isHomeDocName(name)) {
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
 * Save a PDF downloaded from Drive into its place in a pinned folder. Never
 * overwrites: an existing file throws FileExistsError. Missing subfolders are
 * created. Browser folders need write permission (asked once).
 */
export async function writeNewRootFile(root, rel, bytes) {
  if (!/\.pdf$/i.test(rel) || rel.split("/").some((p) => !p || p === "." || p === "..")) {
    throw new Error("Only PDFs can be saved into a folder.");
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

/** Live change notifications (Electron only). `onChange(rootId)` fires after writes settle. */
export function watchRoots(onChange) {
  const api = electron();
  if (!api?.watchFolder || !api?.onFolderChanged) return () => {};
  watchListeners.add(onChange);
  if (!watchSubscribed) {
    watchSubscribed = true;
    api.onFolderChanged((changedPath) => {
      const changed = normalizeWinPath(changedPath);
      const root = listRoots().find((r) => r.kind === "electron" && normalizeWinPath(r.path) === changed);
      if (!root) return;
      for (const fn of watchListeners) fn(root.id);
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
