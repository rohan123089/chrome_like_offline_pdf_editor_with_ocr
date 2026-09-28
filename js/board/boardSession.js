/**
 * IndexedDB persistence for board mode sessions (boardVersion 2).
 */

const DB_NAME = "chromeLikePdfEditorDB";
const DB_VERSION = 1;
const STORE = "session";
const META_KEY = "chromeLikePdf.boardSession";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putDb(key, value) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function getDb(key) {
  const db = await openDb();
  const value = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return value;
}

async function deleteDb(key) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

function columnBytesKey(columnId) {
  return `boardColumnBytes:${columnId}`;
}

const META_DB_KEY = "boardSessionMeta";

/** columnId → pdfBytes buffer already written, so autosave doesn't rewrite every PDF each tick. */
const writtenBytes = new Map();

/**
 * Persist board metadata + per-column PDF bytes (debounced by caller).
 * Full meta (items can carry large image data URLs) lives in IndexedDB;
 * localStorage keeps a copy for synchronous peeks, minus items if over quota.
 */
export async function persistBoardSession(board) {
  const previous = peekBoardSessionMeta();
  const meta = {
    mode: "board",
    boardVersion: 2,
    name: board.name,
    driveFolderId: board.driveFolderId,
    driveBoardJsonId: board.driveBoardJsonId,
    boardSourcePath: board.boardSourcePath || "",
    camera: board.camera,
    world: board.world,
    interactionMode: board.interactionMode || "select",
    activeColumnId: board.activeColumnId,
    items: board.items,
    columns: board.columns.map((c) => ({
      id: c.id,
      type: "pdf",
      pdfName: c.pdfName,
      pdfFingerprint: c.pdfFingerprint,
      annotations: c.annotations,
      zoom: c.zoom,
      rotation: c.rotation,
      x: c.x,
      y: c.y,
      width: c.width,
      drivePdfFileId: c.drivePdfFileId,
      driveProjectFileId: c.driveProjectFileId,
    })),
    savedAt: new Date().toISOString(),
  };
  for (const col of board.columns) {
    if (!col.pdfBytes || writtenBytes.get(col.id) === col.pdfBytes) continue;
    await putDb(columnBytesKey(col.id), col.pdfBytes instanceof ArrayBuffer ? col.pdfBytes.slice(0) : col.pdfBytes);
    writtenBytes.set(col.id, col.pdfBytes);
  }

  await putDb(META_DB_KEY, meta);
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    try {
      localStorage.setItem(META_KEY, JSON.stringify({ ...meta, items: [], itemsInDb: true }));
    } catch {
      /* IndexedDB copy is authoritative */
    }
  }
  localStorage.setItem("chromeLikePdf.lastSession", JSON.stringify({ mode: "board", savedAt: meta.savedAt }));

  const liveIds = new Set(board.columns.map((c) => c.id));
  for (const col of previous?.columns || []) {
    if (liveIds.has(col.id)) continue;
    writtenBytes.delete(col.id);
    await deleteDb(columnBytesKey(col.id)).catch(() => {});
  }
}

export function peekBoardSessionMeta() {
  try {
    const raw = localStorage.getItem(META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function lastSessionWasBoard() {
  try {
    const raw = localStorage.getItem("chromeLikePdf.lastSession");
    if (!raw) return false;
    const s = JSON.parse(raw);
    return s?.mode === "board";
  } catch {
    return false;
  }
}

/**
 * @returns {Promise<object|null>} board-like object with pdfBytes filled (no pdfDoc)
 */
export async function loadBoardSession() {
  const light = peekBoardSessionMeta();
  if (!light || light.mode !== "board") return null;
  let meta = light;
  try {
    const full = await getDb(META_DB_KEY);
    if (full?.mode === "board" && String(full.savedAt || "") >= String(light.savedAt || "")) meta = full;
  } catch {
    /* fall back to localStorage meta */
  }
  const columns = [];
  for (const col of meta.columns || []) {
    const bytes = await getDb(columnBytesKey(col.id));
    if (!bytes) continue;
    const arrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
    const pdfBytes = arrayBuffer.slice(0);
    writtenBytes.set(col.id, pdfBytes);
    columns.push({
      ...col,
      pdfBytes,
      pdfDoc: null,
      pageInfo: [],
    });
  }
  return {
    boardVersion: meta.boardVersion || 1,
    name: meta.name || "Untitled board",
    driveFolderId: meta.driveFolderId || null,
    driveBoardJsonId: meta.driveBoardJsonId || null,
    boardSourcePath: meta.boardSourcePath || "",
    camera: meta.camera || null,
    world: meta.world || null,
    interactionMode: meta.interactionMode || "select",
    activeColumnId: meta.activeColumnId || null,
    items: meta.items || [],
    columns,
  };
}

export async function clearBoardSession() {
  const meta = peekBoardSessionMeta();
  if (meta?.columns) {
    for (const col of meta.columns) {
      await deleteDb(columnBytesKey(col.id)).catch(() => {});
    }
  }
  writtenBytes.clear();
  await deleteDb(META_DB_KEY).catch(() => {});
  localStorage.removeItem(META_KEY);
}

export function markLastSessionLibrary() {
  localStorage.setItem(
    "chromeLikePdf.lastSession",
    JSON.stringify({ mode: "library", savedAt: new Date().toISOString() }),
  );
}
