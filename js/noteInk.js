/**
 * App-local ink for Markdown notes (IndexedDB). Never written into the `.md` file.
 * Same stroke schema as the tablet `note-ink/` store and Board freeform drawings.
 */

const DB_NAME = "chromeLikeNoteInkDB";
const DB_VERSION = 1;
const STORE = "noteInk";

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

async function withStore(mode, fn) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const store = tx.objectStore(STORE);
      Promise.resolve(fn(store))
        .then((value) => {
          tx.oncomplete = () => resolve(value);
          tx.onerror = () => reject(tx.error);
        })
        .catch(reject);
    });
  } finally {
    db.close();
  }
}

/** @returns {Promise<{ version: number, noteKey: string, inkVisible: boolean, items: object[] }>} */
export async function loadNoteInk(noteKey) {
  const key = String(noteKey || "");
  if (!key) return { version: 1, noteKey: "", inkVisible: true, items: [] };
  const row = await withStore("readonly", (store) =>
    new Promise((resolve, reject) => {
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }),
  );
  if (!row || typeof row !== "object") {
    return { version: 1, noteKey: key, inkVisible: true, items: [] };
  }
  return {
    version: 1,
    noteKey: key,
    inkVisible: row.inkVisible !== false,
    items: Array.isArray(row.items) ? row.items : [],
  };
}

/** @param {string} noteKey @param {{ inkVisible?: boolean, items?: object[] }} doc */
export async function saveNoteInk(noteKey, doc) {
  const key = String(noteKey || "");
  if (!key) return;
  const payload = {
    version: 1,
    noteKey: key,
    inkVisible: doc?.inkVisible !== false,
    items: Array.isArray(doc?.items) ? doc.items : [],
  };
  await withStore("readwrite", (store) => {
    store.put(payload, key);
  });
}

export function newInkId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `ink-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function drawingBounds(points, base = 2) {
  if (!points?.length) return { x: 0, y: 0, w: 10, h: 10 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const s = Math.max(0.5, Number(base) || 2) + 2;
  return {
    x: minX - s,
    y: minY - s,
    w: Math.max(10, maxX - minX + s * 2),
    h: Math.max(10, maxY - minY + s * 2),
  };
}
