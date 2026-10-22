/**
 * Shared OCR cache, read side (Projects/_Shared/Shared-OCR-Cache.md): OCR text Organizer's hub
 * already made for this exact file, so scanned slides are searchable and give the recorder its
 * context without running Tesseract here. A no-op without `window.electronAPI` (web, Android).
 */

/** A page "needs OCR" when its own text layer has fewer than 25 non-space characters (contract). */
export function needsOcr(text) {
  return String(text || "").replace(/\s+/g, "").length < 25;
}

/**
 * { page: text } from the cache for the PDF at `filePath`; {} on a miss or without the desktop API.
 * @param {{ ocrCacheRead?: (p: string) => Promise<any> }|null|undefined} api
 */
export async function readSharedOcr(api, filePath) {
  if (!api?.ocrCacheRead || !filePath) return {};
  const res = await api.ocrCacheRead(filePath).catch(() => null);
  return res?.hit && res.pages && typeof res.pages === "object" ? res.pages : {};
}

/**
 * Which cached pages to adopt: ones with OCR text that don't have OCR text of their own yet.
 * @param {{ page: number, ocrText?: string }[]} pageCache
 * @param {Record<string, string>} cached
 * @returns {{ page: number, text: string }[]}
 */
export function pagesToAdopt(pageCache, cached) {
  const out = [];
  for (const [key, text] of Object.entries(cached || {})) {
    const page = Number(key);
    const t = String(text || "").trim();
    if (!Number.isInteger(page) || page < 1 || !t) continue;
    const entry = (pageCache || []).find((p) => p.page === page);
    if (entry && String(entry.ocrText || "").trim()) continue;
    out.push({ page, text: t });
  }
  return out.sort((a, b) => a.page - b.page);
}
