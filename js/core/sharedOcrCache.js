/**
 * Shared OCR cache (Projects/_Shared/Shared-OCR-Cache.md). Reads are a no-op without
 * `window.electronAPI` (web, Android). Writes and hub calls live on the Electron side.
 */

/** A page "needs OCR" when its own text layer has fewer than 25 non-space characters (contract). */
export function needsOcr(text) {
  return String(text || "").replace(/\s+/g, "").length < 25;
}

/**
 * Which string a reader should use. `auto` uses cache text only when the text layer is too thin.
 * `force` prefers cache text. `off` is the text layer only.
 * @returns {{ text: string, source: "text"|"ocr"|"missing" }}
 */
export function textWithOcr(layer, cached, mode = "auto") {
  const text = String(layer || "").trim();
  const ocr = String(cached || "").trim();
  const m = mode === "off" ? "off" : mode === "force" ? "force" : "auto";
  if (m === "force" && ocr) return { text: ocr, source: "ocr" };
  if (m === "auto" && needsOcr(text) && ocr) return { text: ocr, source: "ocr" };
  if ((m === "auto" || m === "force") && needsOcr(text) && !ocr) return { text, source: "missing" };
  return { text, source: "text" };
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
/**
 * Fill missing per-page OCR from a cache hit. Existing non-empty OCR wins.
 * @param {Record<string, string>} existing
 * @param {Record<string, string>} cached
 */
export function mergeCachedOcr(existing, cached) {
  const ocr = { ...(existing || {}) };
  for (const [key, text] of Object.entries(cached || {})) {
    const page = Number(key);
    const t = String(text || "").trim();
    if (!Number.isInteger(page) || page < 1 || !t) continue;
    if (String(ocr[page] || "").trim()) continue;
    ocr[page] = t;
  }
  return ocr;
}

/**
 * What a page-structure edit does to carry-over. A rotate keeps page numbers and
 * skips those pages. Insert, delete, move, or duplicate makes page numbers unsafe.
 * @param {{ from?: number, blank?: unknown, rotate?: number }[]} plan
 */
export function carryEffect(plan) {
  const list = plan || [];
  const identityOrder = list.length > 0 && list.every((e, i) => e.from === i + 1 && !e.blank);
  if (!identityOrder) return { broken: true, skip: [] };
  const skip = [];
  for (const e of list) if (e.rotate) skip.push(e.from);
  return { broken: false, skip };
}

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
