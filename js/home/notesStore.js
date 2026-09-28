/**
 * Per-PDF editable notes (annotations project), keyed by the sha256 of the
 * PDF bytes. One place to read/write them so storage can move later without
 * touching the editor.
 */

const PREFIX = "chromeLikePdf.project.";

export function notesKey(fingerprint) {
  return `${PREFIX}${fingerprint}`;
}

/** Saved notes for a PDF, or null when there are none. Throws if the saved JSON is corrupt. */
export function readNotes(fingerprint) {
  if (!fingerprint) return null;
  const raw = localStorage.getItem(notesKey(fingerprint));
  return raw ? JSON.parse(raw) : null;
}

/** Throws on storage quota errors, like localStorage.setItem. */
export function writeNotes(fingerprint, data) {
  if (!fingerprint) return;
  localStorage.setItem(notesKey(fingerprint), JSON.stringify(data));
}

export function hasNotes(fingerprint) {
  return Boolean(fingerprint) && localStorage.getItem(notesKey(fingerprint)) != null;
}
