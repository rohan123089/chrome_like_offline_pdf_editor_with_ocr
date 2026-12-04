/**
 * Keep wall: the one entry point the shell calls (one wiring block).
 *   openKeep({ status, onOpenTodo, onOpenNote })   opens the wall over the app
 *   openKeepImport({ status })                     Bring in notes from Google Keep
 * The vault is the pinned "Organized" folder (or the first pinned folder), the same rule Capture uses.
 */
import { listFolderRoots } from "../home/folderSources.js";
import { pickCaptureRoot } from "../capture/captureFormat.js";
import { createStore } from "./store.js";
import { createWall } from "./wall.js";
import { openImport } from "./import/importPanel.js";

let wall = null;
let store = null;
let storeRoot = "";
let offWatch = null;

const bridge = () => globalThis.electronAPI?.keep;

function vaultRoot() {
  const r = pickCaptureRoot(listFolderRoots());
  return r?.path || "";
}

async function ensureStore(root) {
  if (store && storeRoot === root) return store;
  store = createStore({ bridge: bridge(), root });
  storeRoot = root;
  return store;
}

export async function openKeep({ status, onOpenTodo, onOpenNote } = {}) {
  if (wall) return wall;
  const b = bridge();
  const root = vaultRoot();
  if (!b || !root) {
    status?.("Keep needs a pinned folder. Pin your vault on Home first.");
    return null;
  }
  const s = await ensureStore(root);
  try {
    await s.load();
  } catch (e) {
    status?.(String(e?.message || e));
    return null;
  }
  wall = createWall({
    store: s,
    bridge: b,
    root,
    status,
    onOpenTodo,
    onOpenNote: onOpenNote || ((p) => globalThis.electronAPI?.openNoteWindow?.(p)),
    onImport: () => openKeepImport({ status }),
    onClose: () => {
      wall = null;
      offWatch?.();
      offWatch = null;
    },
  }).mount();
  // Claude, Obsidian or another device changed a card: take it in (only changed files are read again)
  const api = globalThis.electronAPI;
  api?.watchFolder?.(root);
  let timer = 0;
  offWatch =
    api?.onFolderChanged?.((changedRoot, detail) => {
      if (String(changedRoot).toLowerCase() !== root.toLowerCase()) return;
      clearTimeout(timer);
      timer = setTimeout(() => s.load().catch(() => {}), 200);
      void detail;
    }) || null;
  wall.focusSearch?.();
  return wall;
}

export async function openKeepImport({ status } = {}) {
  const b = bridge();
  const root = vaultRoot();
  if (!b || !root) return status?.("Keep needs a pinned folder. Pin your vault on Home first.");
  const s = await ensureStore(root);
  await s.load().catch(() => {});
  return openImport({
    bridge: b,
    store: s,
    root,
    status,
    readText: (p) => globalThis.electronAPI?.readTextFile?.(p),
    onDone: () => wall?.refresh?.(),
  });
}
