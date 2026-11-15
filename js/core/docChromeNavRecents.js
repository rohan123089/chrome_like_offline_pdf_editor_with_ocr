/**
 * Filter Home Recents for the bottom doc-chrome sheet: drop entries already open as tabs.
 */

import { tabKey } from "../docTabs.js";

/**
 * @param {Array<{ fingerprint?: string, docId?: string, sourcePath?: string, fileHandleKey?: string, pdfName?: string }>} recent
 * @param {Array<{ key?: string, sourcePath?: string }>} openTabs
 * @param {{ limit?: number }} [opts]
 */
export function filterRecentsForSheet(recent, openTabs, { limit = 12 } = {}) {
  const tabs = Array.isArray(openTabs) ? openTabs : [];
  const openKeys = new Set(tabs.map((t) => t?.key).filter(Boolean));
  const openPaths = new Set(
    tabs.map((t) => String(t?.sourcePath || "").replace(/\//g, "\\").toLowerCase()).filter(Boolean),
  );
  const out = [];
  for (const item of Array.isArray(recent) ? recent : []) {
    if (!item) continue;
    if (!(item.pdfName || item.sourcePath)) continue;
    const key = tabKey({
      sourcePath: item.sourcePath || "",
      fileHandleKey: item.fileHandleKey || "",
      docId: item.docId || item.fingerprint || "",
    });
    if (key && openKeys.has(key)) continue;
    const p = String(item.sourcePath || "").replace(/\//g, "\\").toLowerCase();
    if (p && openPaths.has(p)) continue;
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
