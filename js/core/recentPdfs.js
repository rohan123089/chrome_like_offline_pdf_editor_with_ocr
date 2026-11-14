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
 *   docId?: string,
 *   sourcePath?: string,
 *   contentHash?: string,
 *   fileHandleKey?: string,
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
  // Saving rewrites the bytes (new fingerprint) — match the same document by its stable id first.
  let idx = partial.docId ? list.findIndex((item) => item.docId && item.docId === partial.docId) : -1;
  if (idx < 0) idx = list.findIndex((item) => item.fingerprint === partial.fingerprint);
  const prev = idx >= 0 ? list[idx] : {};
  const next = {
    fingerprint: partial.fingerprint,
    docId: partial.docId || prev.docId || "",
    sourcePath: partial.sourcePath ?? prev.sourcePath ?? "",
    contentHash: partial.contentHash || prev.contentHash || "",
    fileHandleKey: partial.fileHandleKey ?? prev.fileHandleKey ?? "",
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

/** Re-key a legacy (content-hash) entry to the stable document id. Returns true when moved. */
export function migrateRecentPdf(fromFingerprint, toFingerprint) {
  if (!fromFingerprint || !toFingerprint || fromFingerprint === toFingerprint) return false;
  const list = readList();
  const from = list.findIndex((item) => item.fingerprint === fromFingerprint);
  if (from < 0) return false;
  const old = list[from];
  list.splice(from, 1);
  const existing = list.find((item) => item.fingerprint === toFingerprint);
  if (existing) {
    existing.drivePdfFileId = existing.drivePdfFileId || old.drivePdfFileId || null;
    existing.driveProjectFileId = existing.driveProjectFileId || old.driveProjectFileId || null;
    existing.sourcePath = existing.sourcePath || old.sourcePath || "";
  } else {
    list.unshift({ ...old, fingerprint: toFingerprint, docId: toFingerprint, contentHash: old.contentHash || fromFingerprint, cached: false });
  }
  writeList(list);
  return true;
}

export function removeRecentPdf(fingerprint) {
  writeList(readList().filter((item) => item.fingerprint !== fingerprint));
  return listRecentPdfs();
}

function pathKey(p) {
  return String(p || "").replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

/**
 * Fingerprint for a closed tab landing in Home Recent. Restored-but-never-activated tabs
 * may only have sourcePath / fileHandleKey — match an existing recent row, else use path/handle.
 * @param {{ docId?: string, sourcePath?: string, fileHandleKey?: string }} tab
 * @param {ReturnType<typeof listRecentPdfs>} [recent]
 */
export function recentFingerprintForClosedTab(tab, recent = listRecentPdfs()) {
  if (!tab) return "";
  const list = Array.isArray(recent) ? recent : [];
  if (tab.docId) {
    const hit = list.find((item) => item.docId === tab.docId || item.fingerprint === tab.docId);
    return hit?.fingerprint || tab.docId;
  }
  if (tab.sourcePath) {
    const p = pathKey(tab.sourcePath);
    const hit = list.find((item) => pathKey(item.sourcePath) === p);
    return hit?.fingerprint || `path:${p}`;
  }
  if (tab.fileHandleKey) {
    const hit = list.find((item) => item.fileHandleKey === tab.fileHandleKey);
    return hit?.fingerprint || `handle:${tab.fileHandleKey}`;
  }
  return "";
}

/**
 * Build the Home Recent upsert payload for a closed tab (PDF or note).
 * Notes and PDFs both land in the unified Recents list when they have a path/handle/docId.
 * @param {{ kind?: string, name?: string, docId?: string, sourcePath?: string, fileHandleKey?: string }} tab
 * @param {ReturnType<typeof listRecentPdfs>} [recent]
 * @returns {null | { fingerprint: string, docId: string, sourcePath: string, fileHandleKey: string, pdfName: string }}
 */
export function recentEntryForClosedTab(tab, recent = listRecentPdfs()) {
  if (!tab) return null;
  if (!tab.docId && !tab.sourcePath && !tab.fileHandleKey) return null;
  const list = Array.isArray(recent) ? recent : [];
  const fingerprint = recentFingerprintForClosedTab(tab, list);
  if (!fingerprint) return null;
  const same = (a, b) => pathKey(a) === pathKey(b);
  const match = list.find(
    (item) =>
      item.fingerprint === fingerprint ||
      (tab.docId && (item.docId === tab.docId || item.fingerprint === tab.docId)) ||
      (tab.sourcePath && item.sourcePath && same(item.sourcePath, tab.sourcePath)) ||
      (tab.fileHandleKey && item.fileHandleKey === tab.fileHandleKey),
  );
  const fallbackName = tab.kind === "note" ? "Untitled.md" : "Untitled.pdf";
  return {
    fingerprint,
    docId: tab.docId || match?.docId || "",
    sourcePath: tab.sourcePath || match?.sourcePath || "",
    fileHandleKey: tab.fileHandleKey || match?.fileHandleKey || "",
    pdfName: tab.name || match?.pdfName || fallbackName,
  };
}

/** `sourcePath` is `from` or inside it → the same place under `to`; else null. */
export function movedPath(sourcePath, from, to) {
  const s = pathKey(sourcePath);
  const f = pathKey(from);
  if (!s || !f) return null;
  if (s === f) return to;
  if (!s.startsWith(`${f}\\`)) return null;
  const sep = String(to).includes("/") && !String(to).includes("\\") ? "/" : "\\";
  return `${String(to).replace(/[\\/]+$/, "")}${sep}${String(sourcePath).slice(String(from).replace(/[\\/]+$/, "").length + 1).split(/[\\/]/).join(sep)}`;
}

/** A file or folder moved on disk: recent entries that pointed into it follow. */
export function retargetRecentPaths(from, to) {
  const list = readList();
  let changed = false;
  for (const item of list) {
    const next = item.sourcePath ? movedPath(item.sourcePath, from, to) : null;
    if (next == null) continue;
    item.sourcePath = next;
    item.pdfName = next.split(/[\\/]/).pop() || item.pdfName;
    changed = true;
  }
  if (changed) writeList(list);
  return changed;
}

/** A file or folder was deleted: entries keep their cached copy but no longer point at the file. */
export function forgetRecentPath(target) {
  const list = readList();
  let changed = false;
  for (const item of list) {
    if (!item.sourcePath || movedPath(item.sourcePath, target, target) == null) continue;
    item.sourcePath = "";
    changed = true;
  }
  if (changed) writeList(list);
  return changed;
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
