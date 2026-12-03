/**
 * "New since last look" for Capture Inbox ([[Capture]] C2).
 * lastLookAt is local to this machine (localStorage).
 */

const STORE_KEY = "chromeLikePdf.capture.inboxLook.v1";

export function readInboxLookAt() {
  try {
    const n = Number(globalThis.localStorage?.getItem(STORE_KEY));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function markInboxLooked(at = Date.now()) {
  try {
    globalThis.localStorage?.setItem(STORE_KEY, String(at));
  } catch {
    /* ignore */
  }
  return at;
}

/** True for files that live directly in Inbox/ (not nested subfolders). */
export function isInboxCaptureRel(rel) {
  const r = String(rel || "").replace(/\\/g, "/");
  if (!/^Inbox\/[^/]+\.md$/i.test(r)) return false;
  return true;
}

/**
 * @param {{ rel: string, name?: string, mtime?: number }[]} files
 * @param {number} [lookAt]
 */
export function inboxCaptureFiles(files) {
  return (files || []).filter((f) => isInboxCaptureRel(f.rel));
}

export function countNewInboxCaptures(files, lookAt = readInboxLookAt()) {
  const since = Number(lookAt) || 0;
  return inboxCaptureFiles(files).filter((f) => (Number(f.mtime) || 0) > since).length;
}
