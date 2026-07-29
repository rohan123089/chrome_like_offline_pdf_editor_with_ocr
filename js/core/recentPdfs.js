const RECENT_KEY = "chromeLikePdf.recentPdfs";
const MAX_RECENT = 20;
const MAX_CACHED = 5;

function readList() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeList(list) {
  localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, MAX_RECENT)));
}

/**
 * @returns {Array<{
 *   fingerprint: string,
 *   pdfName: string,
 *   drivePdfFileId?: string|null,
 *   driveProjectFileId?: string|null,
 *   lastOpenedAt: string,
 *   lastEditedAt: string,
 *   cached?: boolean
 * }>}
 */
export function listRecentPdfs() {
  return readList().slice().sort((a, b) => {
    const ta = Date.parse(a.lastEditedAt || a.lastOpenedAt || 0) || 0;
    const tb = Date.parse(b.lastEditedAt || b.lastOpenedAt || 0) || 0;
    return tb - ta;
  });
}

export function getRecentPdf(fingerprint) {
  if (!fingerprint) return null;
  return readList().find((item) => item.fingerprint === fingerprint) || null;
}

/**
 * Record open/edit. Pass `edited: true` when annotations/session change.
 */
export function upsertRecentPdf(partial, { edited = false } = {}) {
  if (!partial?.fingerprint) return listRecentPdfs();
  const now = new Date().toISOString();
  const list = readList();
  const idx = list.findIndex((item) => item.fingerprint === partial.fingerprint);
  const prev = idx >= 0 ? list[idx] : {};
  const next = {
    fingerprint: partial.fingerprint,
    pdfName: partial.pdfName || prev.pdfName || "Untitled.pdf",
    drivePdfFileId: partial.drivePdfFileId ?? prev.drivePdfFileId ?? null,
    driveProjectFileId: partial.driveProjectFileId ?? prev.driveProjectFileId ?? null,
    lastOpenedAt: edited ? (prev.lastOpenedAt || now) : now,
    lastEditedAt: edited || idx < 0 ? now : (prev.lastEditedAt || prev.lastOpenedAt || now),
    cached: Boolean(partial.cached ?? prev.cached),
  };
  if (idx >= 0) list.splice(idx, 1);
  list.unshift(next);
  writeList(list);
  return listRecentPdfs();
}

export function markRecentCached(fingerprint, cached) {
  if (!fingerprint) return;
  const list = readList();
  const item = list.find((entry) => entry.fingerprint === fingerprint);
  if (!item) return;
  item.cached = Boolean(cached);
  writeList(list);
}

export function fingerprintsToEvictFromCache(keepFingerprint) {
  const cached = listRecentPdfs().filter((item) => item.cached && item.fingerprint !== keepFingerprint);
  // Already sorted by recent activity; keep newest MAX_CACHED - 1 besides keepFingerprint
  const keepCount = Math.max(0, MAX_CACHED - (keepFingerprint ? 1 : 0));
  return cached.slice(keepCount).map((item) => item.fingerprint);
}

export function removeRecentPdf(fingerprint) {
  writeList(readList().filter((item) => item.fingerprint !== fingerprint));
  return listRecentPdfs();
}

export function recentCacheKey(fingerprint) {
  return `recentBytes:${fingerprint}`;
}

export function formatRecentWhen(iso) {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 86_400_000 * 7) return `${Math.floor(diff / 86_400_000)}d ago`;
  return new Date(t).toLocaleDateString();
}

export { MAX_RECENT, MAX_CACHED };
