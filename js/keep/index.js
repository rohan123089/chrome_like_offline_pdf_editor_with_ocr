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
import { placePage, toolClosed, toolOpened } from "../ui/tools.js";

let wall = null;
let store = null;
let storeRoot = "";
let offWatch = null;
/** Bumps when openKeep starts or closeKeep runs, so a slow load can't mount after the user left. */
let openGen = 0;

const bridge = () => globalThis.electronAPI?.keep;

function vaultRoot() {
  const r = pickCaptureRoot(listFolderRoots());
  return r?.path || "";
}

async function ensureStore(root) {
  if (store && storeRoot === root) return store;
  store = createStore({ bridge: bridge(), root, quarantine: (p) => globalThis.electronAPI?.inboxMoveEntries?.(p) });
  storeRoot = root;
  return store;
}

async function reloadStore(s, { status } = {}) {
  if (!wall) {
    await s.load();
    return;
  }
  wall.setLoadState?.({ phase: "loading" });
  try {
    await s.load();
    wall.setLoadState?.({ phase: "ready" });
  } catch (e) {
    const message = String(e?.message || e || "Couldn't read Keep.");
    status?.(message);
    wall.setLoadState?.({
      phase: "error",
      message,
      onRetry: () => void reloadStore(s, { status }),
    });
  }
}

function wireWatch(root, s, { status } = {}) {
  offWatch?.();
  offWatch = null;
  const api = globalThis.electronAPI;
  api?.watchFolder?.(root);
  let timer = 0;
  offWatch =
    api?.onFolderChanged?.((changedRoot, detail) => {
      if (String(changedRoot).toLowerCase() !== root.toLowerCase()) return;
      clearTimeout(timer);
      timer = setTimeout(() => void reloadStore(s, { status }), 200);
      void detail;
    }) || null;
}

export async function openKeep({ status, onOpenTodo, onOpenNote, page = false } = {}) {
  if (wall) {
    // Re-show an existing wall (load can finish after a second click; keep page mode in sync).
    if (page) placePage(wall.layer);
    toolOpened("keep");
    wall.focusSearch?.();
    return wall;
  }
  const b = bridge();
  const root = vaultRoot();
  if (!b || !root) {
    status?.("Keep needs a pinned folder. Pin your vault on Home first.");
    return null;
  }
  const gen = ++openGen;
  const s = await ensureStore(root);
  if (gen !== openGen) return null;

  // Paint the wall in a loading state; store.subscribe refreshes cards when scan returns.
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
      toolClosed("keep");
      offWatch?.();
      offWatch = null;
    },
  }).mount();
  wall.setLoadState?.({ phase: "loading" });
  if (page) placePage(wall.layer);
  toolOpened("keep");
  wall.focusSearch?.();
  wireWatch(root, s, { status });

  await reloadStore(s, { status });
  if (gen !== openGen) return null;
  return wall;
}

export function closeKeep() {
  openGen += 1;
  wall?.close();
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
