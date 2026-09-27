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

/**
 * Persist board metadata + per-column PDF bytes (debounced by caller).
 */
export async function persistBoardSession(board) {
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
  localStorage.setItem(META_KEY, JSON.stringify(meta));
  localStorage.setItem("chromeLikePdf.lastSession", JSON.stringify({ mode: "board", savedAt: meta.savedAt }));

  for (const col of board.columns) {
    if (col.pdfBytes) {
      await putDb(columnBytesKey(col.id), col.pdfBytes instanceof ArrayBuffer ? col.pdfBytes.slice(0) : col.pdfBytes);
    }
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
  const meta = peekBoardSessionMeta();
  if (!meta || meta.mode !== "board") return null;
  const columns = [];
  for (const col of meta.columns || []) {
    const bytes = await getDb(columnBytesKey(col.id));
    if (!bytes) continue;
    const arrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
    columns.push({
      ...col,
      pdfBytes: arrayBuffer.slice(0),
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
  localStorage.removeItem(META_KEY);
}

export function markLastSessionLibrary() {
  localStorage.setItem(
    "chromeLikePdf.lastSession",
    JSON.stringify({ mode: "library", savedAt: new Date().toISOString() }),
  );
}
