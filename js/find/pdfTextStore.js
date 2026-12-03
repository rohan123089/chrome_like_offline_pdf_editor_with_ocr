/**
 * Page text of the open PDF, read once and shared by Ctrl+F and the background page-text reader
 * (study, AI, Home index). Each page is its text-content strings plus which ones end a line, in
 * pdf.js item order, so Find can line them up with item geometry later.
 *
 * Kept in IndexedDB by document fingerprint, so reopening a big book (First Aid: 865 pages,
 * ~90 s of extraction) has its text, and Ctrl+F, at once. A saved copy is trusted only after a
 * few sample pages read the same as the live document.
 */

const DB_NAME = "kula-pdf-text";
const DB_VERSION = 1;
const CHUNK = 50;
const KEEP_DOCS = 12;
const FLUSH_MS = 4000;
/** Below this many pages extraction is quick; not worth a disk copy. */
const MIN_PERSIST_PAGES = 40;
const FORMAT = 1;

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("docs")) db.createObjectStore("docs", { keyPath: "key" });
      if (!db.objectStoreNames.contains("chunks")) db.createObjectStore("chunks", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function tx(db, stores, mode, fn) {
  return new Promise((resolve) => {
    let out;
    try {
      const t = db.transaction(stores, mode);
      out = fn(t);
      t.oncomplete = () => resolve(out);
      t.onerror = t.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function reqValue(req) {
  return new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

/** Strings and line ends from pdf.js text content, skipping non-text items (as Find does). */
export function piecesFromContent(content) {
  const s = [];
  const e = [];
  for (const it of content.items) {
    if (typeof it.str !== "string") continue;
    if (it.hasEOL) e.push(s.length);
    s.push(it.str);
  }
  return { s, e };
}

/** Plain text of a page, the way the page-text cache has always kept it. */
export function plainText(pieces) {
  const eol = new Set(pieces.e);
  let text = "";
  for (let i = 0; i < pieces.s.length; i += 1) text += pieces.s[i] + (eol.has(i) ? "\n" : " ");
  return text.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim();
}

function samePieces(a, b) {
  if (!a || !b || a.s.length !== b.s.length || a.e.length !== b.e.length) return false;
  for (let i = 0; i < a.s.length; i += 1) if (a.s[i] !== b.s[i]) return false;
  for (let i = 0; i < a.e.length; i += 1) if (a.e[i] !== b.e[i]) return false;
  return true;
}

/** The fingerprint part of a key (no page count). */
const fileOfKey = (key) => String(key || "").split("|")[1] || "";

function docKeyOf(doc) {
  const fp = Array.isArray(doc?.fingerprints) ? doc.fingerprints.filter(Boolean).join(":") : doc?.fingerprint || "";
  return fp ? `v${FORMAT}|${fp}|${doc.numPages}` : "";
}

/**
 * @param {{ canPersist?: (doc: any) => boolean }} [opts] canPersist false keeps a document's text
 *   in memory only (password-protected files: their text never goes to disk).
 */
export function createPdfTextStore({ canPersist = () => true } = {}) {
  /** doc → { key, pages: Array<Promise>, done: Array<pieces>, primed: Promise, dirty: Set<chunk>, timer } */
  const docs = new WeakMap();
  /** Files (fingerprints) rewritten in place this session: the next document of that file skips its saved copy. */
  const untrusted = new Set();

  function stateOf(doc) {
    let st = docs.get(doc);
    if (!st) {
      let persist = false;
      try {
        persist = Boolean(canPersist(doc));
      } catch {
        persist = false;
      }
      st = { key: persist ? docKeyOf(doc) : "", pages: [], done: [], primed: null, dirty: new Set(), timer: 0 };
      docs.set(doc, st);
      st.primed = loadSaved(doc, st).catch(() => {});
    }
    return st;
  }

  async function extract(doc, n) {
    const page = await doc.getPage(n);
    return piecesFromContent(await page.getTextContent());
  }

  async function loadSaved(doc, st) {
    if (!st.key || doc.numPages < MIN_PERSIST_PAGES) return;
    // Rewritten in place this session: what's saved describes the old pages. Read afresh (and save that).
    if (untrusted.delete(fileOfKey(st.key))) {
      await forget(st.key);
      return;
    }
    const db = await openDb();
    if (!db) return;
    const record = await tx(db, ["docs"], "readonly", (t) => reqValue(t.objectStore("docs").get(st.key)));
    if (!record) return;
    const chunks =
      (await tx(db, ["chunks"], "readonly", (t) => {
        const store = t.objectStore("chunks");
        const reqs = [];
        for (let c = 0; c < Math.ceil(doc.numPages / CHUNK); c += 1) reqs.push(reqValue(store.get(`${st.key}#${c}`)));
        return Promise.all(reqs);
      })) || [];
    const saved = [];
    for (const chunk of chunks) {
      if (!chunk?.pages) continue;
      chunk.pages.forEach((p, i) => {
        if (p) saved[chunk.first + i] = p;
      });
    }
    const have = saved.map((_, n) => n).filter((n) => saved[n]);
    if (!have.length) return;
    // Trust the copy only if sample pages still read the same (a file rewritten in place).
    const samples = [...new Set([have[0], have[have.length >> 1], have[have.length - 1]])];
    for (const n of samples) {
      const live = await extract(doc, n).catch(() => null);
      if (!samePieces(live, saved[n])) {
        void forget(st.key);
        return;
      }
    }
    for (const n of have) if (!st.done[n]) st.done[n] = saved[n];
    void tx(db, ["docs"], "readwrite", (t) => t.objectStore("docs").put({ ...record, at: Date.now() }));
  }

  /** Pieces for page n (1-based): from memory, the saved copy, or pdf.js. */
  async function pieces(doc, n) {
    const st = stateOf(doc);
    if (st.done[n]) return st.done[n];
    if (!st.pages[n]) {
      st.pages[n] = (async () => {
        await st.primed;
        if (st.done[n]) return st.done[n];
        const p = await extract(doc, n);
        st.done[n] = p;
        markDirty(doc, st, n);
        return p;
      })();
      st.pages[n].catch(() => {
        st.pages[n] = null;
      });
    }
    return st.pages[n];
  }

  /** Already-known pieces, without waiting (null if the page hasn't been read). */
  function peek(doc, n) {
    return docs.get(doc)?.done[n] || null;
  }

  /**
   * `doc` is being replaced by a rewritten copy of the same file (page edits, OCR, undo): stop
   * saving its text, and don't let its saved copy stand in for the new pages.
   */
  function discard(doc) {
    const key = docKeyOf(doc);
    const st = docs.get(doc);
    if (st) {
      clearTimeout(st.timer);
      st.timer = 0;
      st.dirty.clear();
      st.key = "";
    }
    if (!key) return;
    untrusted.add(fileOfKey(key));
    void forget(key);
  }

  /** Start loading a document's saved text now (call when it opens). */
  function prime(doc) {
    if (doc) void stateOf(doc).primed;
  }

  function markDirty(doc, st, n) {
    if (!st.key || doc.numPages < MIN_PERSIST_PAGES) return;
    st.dirty.add(Math.floor((n - 1) / CHUNK));
    if (!st.timer) st.timer = setTimeout(() => flush(doc, st), FLUSH_MS);
  }

  async function flush(doc, st) {
    st.timer = 0;
    const chunks = [...st.dirty];
    st.dirty.clear();
    if (!chunks.length) return;
    const db = await openDb();
    if (!db) return;
    let count = 0;
    for (let n = 1; n <= doc.numPages; n += 1) if (st.done[n]) count += 1;
    await tx(db, ["docs", "chunks"], "readwrite", (t) => {
      const cs = t.objectStore("chunks");
      for (const c of chunks) {
        const first = c * CHUNK + 1;
        const pages = [];
        for (let i = 0; i < CHUNK && first + i <= doc.numPages; i += 1) pages.push(st.done[first + i] || null);
        cs.put({ id: `${st.key}#${c}`, key: st.key, first, pages });
      }
      t.objectStore("docs").put({ key: st.key, numPages: doc.numPages, pagesRead: count, at: Date.now() });
    });
    void evict(db, st.key);
  }

  /** Same file by fingerprint, whatever the page count (pages may have been added or removed). */
  function sameFile(a, b) {
    const fa = fileOfKey(docKeyOf(a));
    return Boolean(fa) && fa === fileOfKey(docKeyOf(b));
  }

  return { pieces, peek, prime, discard, sameFile };
}

async function forget(key) {
  const db = await openDb();
  if (!db) return;
  await tx(db, ["docs", "chunks"], "readwrite", (t) => {
    t.objectStore("docs").delete(key);
    t.objectStore("chunks").delete(IDBKeyRange.bound(`${key}#`, `${key}#￿`));
  });
}

/** Keep the most recently used documents only. */
async function evict(db, keep) {
  const all = (await tx(db, ["docs"], "readonly", (t) => reqValue(t.objectStore("docs").getAll()))) || [];
  const old = all.filter((d) => d.key !== keep).sort((a, b) => b.at - a.at).slice(KEEP_DOCS - 1);
  for (const d of old) await forget(d.key);
}
