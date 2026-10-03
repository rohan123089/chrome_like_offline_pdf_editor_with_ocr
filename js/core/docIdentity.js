/**
 * Stable document identity. The id lives in the PDF (`/OPEDocId`) once saved, so notes, Recent,
 * Drive links and study decks survive the file's bytes changing on every save.
 */

export function newDocId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normPath(p) {
  return String(p || "")
    .replace(/\//g, "\\")
    .toLowerCase();
}

/**
 * Pick the id for a just-opened document.
 * @param {{
 *   fileDocId?: string,          // /OPEDocId read from the file
 *   sourcePath?: string,         // where it was opened from (Electron)
 *   contentHash?: string,        // sha256 of the opened bytes (what older versions keyed data by)
 *   pdfjsFingerprint?: string,   // pdf.js fingerprints[0]
 *   recent?: Array<{ fingerprint?: string, docId?: string, sourcePath?: string, contentHash?: string }>,
 * }} input
 * @returns {{ docId: string, isNew: boolean, legacyKeys: string[] }}
 *   legacyKeys: older keys whose data should be moved to `docId`.
 */
export function resolveDocIdentity({ fileDocId = "", sourcePath = "", contentHash = "", pdfjsFingerprint = "", recent = [] } = {}) {
  const legacyKeys = [contentHash, pdfjsFingerprint].filter(Boolean);
  let docId = String(fileDocId || "").trim();
  let isNew = false;
  if (!docId && sourcePath) {
    const want = normPath(sourcePath);
    const hit = recent.find((r) => r?.docId && r.sourcePath && normPath(r.sourcePath) === want);
    if (hit) docId = hit.docId;
  }
  if (!docId && contentHash) {
    const hit = recent.find((r) => r?.docId && (r.contentHash === contentHash || r.fingerprint === contentHash));
    if (hit) docId = hit.docId;
  }
  if (!docId) {
    docId = newDocId();
    isNew = true;
  }
  return { docId, isNew, legacyKeys: [...new Set(legacyKeys)].filter((k) => k !== docId) };
}
