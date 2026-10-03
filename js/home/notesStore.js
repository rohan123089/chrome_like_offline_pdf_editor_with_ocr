/**
 * Per-PDF editable notes (annotations project) — the local crash journal.
 * Keyed by the document's stable id (`/OPEDocId`). Older data was keyed by the sha256 of
 * the PDF bytes, which changed on every save; `readNotes` falls back to that key and
 * `migrateNotes` moves it over.
 */

const PREFIX = "chromeLikePdf.project.";

export function notesKey(key) {
  return `${PREFIX}${key}`;
}

/** Saved notes for a PDF, or null when there are none. Throws if the saved JSON is corrupt. */
export function readNotes(key, fallbackKey = "") {
  if (!key && !fallbackKey) return null;
  const raw = (key && localStorage.getItem(notesKey(key))) || (fallbackKey && localStorage.getItem(notesKey(fallbackKey)));
  return raw ? JSON.parse(raw) : null;
}

/** Throws on storage quota errors, like localStorage.setItem. */
export function writeNotes(key, data) {
  if (!key) return;
  localStorage.setItem(notesKey(key), JSON.stringify(data));
}

export function hasNotes(key) {
  return Boolean(key) && localStorage.getItem(notesKey(key)) != null;
}

export function deleteNotes(key) {
  if (key) localStorage.removeItem(notesKey(key));
}

/** Move notes saved under an old key (byte hash) to the stable id. Never overwrites newer data. */
export function migrateNotes(fromKey, toKey) {
  if (!fromKey || !toKey || fromKey === toKey) return false;
  const raw = localStorage.getItem(notesKey(fromKey));
  if (raw == null) return false;
  if (localStorage.getItem(notesKey(toKey)) == null) localStorage.setItem(notesKey(toKey), raw);
  localStorage.removeItem(notesKey(fromKey));
  return true;
}
