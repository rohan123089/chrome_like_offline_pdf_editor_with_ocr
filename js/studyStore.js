/**
 * Where a lecture's study deck lives, and saving it without losing edits made in Obsidian.
 *
 * Targets (picked by the app when a PDF opens):
 * - { kind: "electron", pdfPath }   desktop: "<pdf> - Study.md" next to the file, via IPC.
 * - { kind: "handle", root, rel }   browser, PDF opened from a pinned Home folder.
 * - { kind: "local", pdfName }      anything else (dropped files, the tablet for now): localStorage.
 */

import { createDeck, mergeDecks, parseDeck, serializeDeck, studyFileName } from "./core/studyDeck.js";
import { buildVaultIndex, LINK_TYPES } from "./core/vaultLinks.js";
import { readStudyNote, vaultNotesFromRoot, writeStudyNote } from "./home/folderSources.js";

const LOCAL_PREFIX = "pdfEditor.study.";
const SAVE_DELAY_MS = 800;

function localKey(pdfName) {
  return LOCAL_PREFIX + String(pdfName || "").toLowerCase();
}

function docKey(docId) {
  return `${LOCAL_PREFIX}doc:${docId}`;
}

/** The copy all locations last agreed on: the base for three-way merges between them. */
function baseKey(docId) {
  return `${LOCAL_PREFIX}base:${docId}`;
}

function safeGet(storage, key) {
  try {
    return storage?.getItem(key) || "";
  } catch {
    return "";
  }
}

function safeSet(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch {
    /* quota or private mode: the study file and the PDF still hold the deck */
  }
}

/** Questions and answer history only, so a fresh `updated:` stamp doesn't count as a change. */
function deckFingerprint(deck) {
  if (!deck) return "";
  return JSON.stringify([
    deck.questions.map((q) => [q.id, q.type, q.prompt, q.answer, q.choices, q.box, q.right, q.wrong, q.last, q.due, q.sourcePage]),
    deck.covered,
    deck.sessions,
  ]);
}

/** Deck as embedded in the PDF (`ope-study.json`): the same markdown as the sidecar file. */
export function deckToEmbedded(deck, now = new Date()) {
  if (!deck || !Array.isArray(deck.questions) || !deck.questions.length) return null;
  return { format: "ope-study", version: 1, updated: now.toISOString(), markdown: serializeDeck(deck, now) };
}

function embeddedText(embedded) {
  return embedded && typeof embedded.markdown === "string" ? embedded.markdown : "";
}

function backendFor(target, storage, docId = "") {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  if (target?.kind === "electron" && api?.studyNoteRead && target.pdfPath) {
    return {
      nextToPdf: true,
      read: () => api.studyNoteRead(target.pdfPath),
      write: (text, expectMtime) => api.studyNoteWrite(target.pdfPath, text, expectMtime),
    };
  }
  if (target?.kind === "handle" && target.root && target.rel) {
    return {
      nextToPdf: true,
      read: () => readStudyNote(target.root, target.rel),
      write: (text, expectMtime) => writeStudyNote(target.root, target.rel, text, expectMtime),
    };
  }
  // Keyed by document id so two files with the same name don't share a deck; the
  // name key is read as a fallback for decks saved before ids existed.
  const nameKey = localKey(target?.pdfName);
  const key = docId ? docKey(docId) : nameKey;
  return {
    nextToPdf: false,
    read: async () => {
      const text = storage?.getItem(key) || (key !== nameKey ? storage?.getItem(nameKey) : "") || "";
      return { exists: Boolean(text), text, mtimeMs: 0 };
    },
    write: async (text) => {
      storage?.setItem(key, text);
      return { conflict: false, mtimeMs: 0 };
    },
  };
}

/**
 * @param {{ storage?: Storage, onStatus?: (s: { state: string, message: string }) => void, now?: () => Date }} opts
 */
export function createStudyStore({
  storage = globalThis.localStorage,
  onStatus = () => {},
  onChange = () => {},
  now = () => new Date(),
} = {}) {
  let backend = null;
  let deck = null;
  let base = null;
  let mtime = 0;
  let dirty = false;
  let timer = null;
  let saving = null;
  let meta = { pdfName: "", pageCount: 0 };
  let generation = 0;
  let loadedDocId = "";

  function report(state, message) {
    onStatus({ state, message });
  }

  function idleStatus() {
    if (!backend) return;
    if (backend.nextToPdf) report("saved", `Saved next to the PDF as ${studyFileName(meta.pdfName)}`);
    else report("local", "Can't save next to this PDF here. Kept in this browser; use Download .md to keep a copy.");
  }

  /** Opens (or starts) the deck for a PDF. Any unsaved changes to the previous deck are written first. */
  /**
   * `embedded` is the deck stored inside the PDF; it's used when there's no study file yet
   * (file moved, emailed, or opened on another machine) and then written out as the study file.
   */
  /**
   * Every copy that exists (the study file, the deck inside the PDF, this browser's cache) is read
   * and merged, with the last copy they all agreed on as the merge base. Whichever copy is
   * behind gets rewritten: the study file and cache now, the PDF on its next save.
   */
  async function load({ pdfName, pageCount = 0, target, docId = "", embedded = null }) {
    await flush().catch(() => {});
    const gen = ++generation;
    meta = { pdfName, pageCount };
    backend = backendFor(target || { kind: "local", pdfName }, storage, docId);
    let read;
    try {
      read = await backend.read();
    } catch (error) {
      if (gen !== generation) return deck;
      backend = backendFor({ kind: "local", pdfName }, storage, docId);
      read = await backend.read();
      report("error", `Couldn't read the study file (${error?.message || error}). Using this browser's copy.`);
    }
    if (gen !== generation) return deck;
    mtime = read.mtimeMs || 0;
    loadedDocId = docId;
    const parse = (text) => (text ? parseDeck(text, { pdfName, pageCount }) : null);
    const fileDeck = parse(read.exists ? read.text : "");
    const cacheDeck = backend.nextToPdf && docId ? parse(safeGet(storage, docKey(docId))) : null;
    const embeddedDeck = parse(embeddedText(embedded));
    const syncedBase = (docId && parse(safeGet(storage, baseKey(docId)))) || fileDeck;
    const empty = () => createDeck({ pdfName, pageCount, now: now() });

    let merged = fileDeck;
    for (const other of [cacheDeck, embeddedDeck]) {
      if (!other || !other.questions.length) continue;
      merged = merged ? mergeDecks(syncedBase || empty(), other, merged) : other;
    }
    deck = merged || empty();
    base = fileDeck || empty();
    dirty = false;
    idleStatus();
    const behind = [fileDeck, embeddedDeck].some((d) => d && deckFingerprint(d) !== deckFingerprint(deck)) || (!fileDeck && deck.questions.length);
    if (behind) markDirty({ silent: true });
    else if (docId && fileDeck) safeSet(storage, baseKey(docId), read.text);
    return deck;
  }

  function markDirty({ silent = false } = {}) {
    if (!deck) return;
    if (!silent) {
      try {
        onChange();
      } catch {
        /* listener errors must not block saving */
      }
    }
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      flush().catch(() => {});
    }, SAVE_DELAY_MS);
  }

  async function writeOnce() {
    const text = serializeDeck(deck, now());
    const res = await backend.write(text, backend.nextToPdf ? mtime : undefined);
    if (!res?.conflict) {
      mtime = res?.mtimeMs || 0;
      base = parseDeck(text, meta);
      if (loadedDocId) {
        if (backend.nextToPdf) safeSet(storage, docKey(loadedDocId), text);
        safeSet(storage, baseKey(loadedDocId), text);
      }
      return true;
    }
    const fresh = await backend.read();
    const theirs = fresh.exists && fresh.text ? parseDeck(fresh.text, meta) : createDeck({ ...meta, now: now() });
    const merged = mergeDecks(base, deck, theirs);
    for (const key of Object.keys(deck)) delete deck[key];
    Object.assign(deck, merged);
    mtime = fresh.mtimeMs || 0;
    return false;
  }

  async function doSave() {
    report("saving", "Saving…");
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await writeOnce()) {
          idleStatus();
          return true;
        }
      }
      report("error", "The study file keeps changing on disk. Try again in a moment.");
      return false;
    } catch (error) {
      if (backend.nextToPdf) {
        safeSet(storage, loadedDocId ? docKey(loadedDocId) : localKey(meta.pdfName), serializeDeck(deck, now()));
        report("error", `Couldn't save next to the PDF (${error?.message || error}). Kept a copy in this browser.`);
      } else report("error", `Couldn't save (${error?.message || error}).`);
      return false;
    }
  }

  /** Writes now if anything changed. Safe to call repeatedly. */
  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (saving) await saving.catch(() => {});
    if (!dirty || !deck || !backend) return false;
    dirty = false;
    saving = doSave();
    try {
      const ok = await saving;
      if (!ok) dirty = true;
      return ok;
    } finally {
      saving = null;
    }
  }

  function markdown() {
    return deck ? serializeDeck(deck, now()) : "";
  }

  /**
   * For page unload, where nothing async finishes: puts unsaved answers in this browser's cache,
   * which `load` merges back in next time.
   */
  function flushSync() {
    if (!dirty || !deck || !loadedDocId) return false;
    safeSet(storage, docKey(loadedDocId), serializeDeck(deck, now()));
    return true;
  }

  function download() {
    if (!deck) return;
    const blob = new Blob([markdown()], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = studyFileName(meta.pdfName);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return {
    load,
    markDirty,
    flush,
    flushSync,
    download,
    markdown,
    get deck() {
      return deck;
    },
    get docId() {
      return loadedDocId;
    },
    get nextToPdf() {
      return Boolean(backend?.nextToPdf);
    },
    get dirty() {
      return dirty;
    },
    get fileName() {
      return studyFileName(meta.pdfName);
    },
  };
}

/** The Obsidian vault around the PDF (desktop: walks up to `.obsidian`; browser: pinned vault folder), or null. */
export async function loadVaultIndex(target) {
  const api = typeof window !== "undefined" ? window.electronAPI : null;
  let raw = null;
  if (target?.kind === "electron" && api?.vaultNotes && target.pdfPath) raw = await api.vaultNotes(target.pdfPath);
  else if (target?.kind === "handle" && target.root && target.rel) raw = await vaultNotesFromRoot(target.root, target.rel, LINK_TYPES);
  return raw ? buildVaultIndex(raw) : null;
}

/** Study progress for a Home card without opening the deck: { total, mastered } or null. */
export function quickStudyCounts(text) {
  const m = /^questions:\s*(\d+)[\s\S]*?^mastered:\s*(\d+)/m.exec(String(text || ""));
  return m ? { total: Number(m[1]), mastered: Number(m[2]) } : null;
}
