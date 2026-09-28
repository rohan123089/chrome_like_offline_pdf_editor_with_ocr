/**
 * IndexedDB for the Home browser. Kept separate from chromeLikePdfEditorDB so
 * adding stores here never needs a version bump on the editor's session DB.
 */

const DB_NAME = "chromeLikePdfHomeDB";
const DB_VERSION = 3;
export const HOME_STORES = ["handles", "scans", "thumbs", "stats", "text", "textMeta"];

let dbPromise = null;

function openHomeDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of HOME_STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function homeGet(store, key) {
  const db = await openHomeDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, "readonly").objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Every [key, value] pair in a store. */
export async function homeEntries(store) {
  const db = await openHomeDb();
  return new Promise((resolve, reject) => {
    const out = [];
    const req = db.transaction(store, "readonly").objectStore(store).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(out);
        return;
      }
      out.push([cursor.key, cursor.value]);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function homePut(store, key, value) {
  const db = await openHomeDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function homeDelete(store, key) {
  const db = await openHomeDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
