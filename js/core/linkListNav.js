/**
 * Next / previous note in the ordered wikilink list of a source note
 * (the note you opened from — index / MOC / practice sheet), not folder A–Z.
 */

import { extractLinks } from "./obsidianMarkdown.js";

/**
 * @param {string} path
 */
export function pathKey(path) {
  return String(path || "")
    .replace(/\//g, "\\")
    .replace(/\\+$/, "")
    .toLowerCase();
}

/**
 * Ordered unique link targets from note text (body + frontmatter), embeds skipped.
 * @param {string} text
 * @returns {{ target: string, subpath: string }[]}
 */
export function listOrderedLinkTargets(text) {
  const out = [];
  const seen = new Set();
  for (const link of extractLinks(text)) {
    if (link.embed || !link.target) continue;
    const key = link.target.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ target: link.target.trim(), subpath: link.subpath || "" });
  }
  return out;
}

/**
 * @typedef {object} LinkNavItem
 * @property {string} path
 * @property {string} name
 */

/**
 * @typedef {object} LinkNavOk
 * @property {true} ok
 * @property {LinkNavItem} file
 * @property {number} index
 * @property {number} total
 */

/**
 * @typedef {object} LinkNavStop
 * @property {false} ok
 * @property {"at-start"|"at-end"|"empty"|"not-in-list"} reason
 * @property {string} message
 * @property {number} index
 * @property {number} total
 */

/**
 * Step through `items` (document order from the source note).
 * Standing on the source note (not in the list) → next opens the first item;
 * previous on the first item returns to `sourcePath` when provided.
 *
 * @param {LinkNavItem[]} items
 * @param {string} currentPath
 * @param {"next"|"prev"} direction
 * @param {{ sourcePath?: string }} [opts]
 * @returns {LinkNavOk|LinkNavStop}
 */
export function stepLinkList(items, currentPath, direction, opts = {}) {
  const list = Array.isArray(items) ? items : [];
  const total = list.length;
  if (!total) {
    return { ok: false, reason: "empty", message: "No linked notes in that list.", index: -1, total: 0 };
  }
  const cur = pathKey(currentPath);
  const source = pathKey(opts.sourcePath || "");
  const idx = list.findIndex((item) => pathKey(item.path) === cur);

  if (direction === "next") {
    if (idx < 0) {
      if (source && cur === source) {
        return { ok: true, file: list[0], index: 0, total };
      }
      return {
        ok: false,
        reason: "not-in-list",
        message: "This note isn’t in the list you opened from.",
        index: -1,
        total,
      };
    }
    if (idx >= total - 1) {
      return { ok: false, reason: "at-end", message: "Already at the last note in this list.", index: idx, total };
    }
    return { ok: true, file: list[idx + 1], index: idx + 1, total };
  }

  if (idx < 0) {
    if (source && cur === source) {
      return { ok: false, reason: "at-start", message: "Already at the start of this list.", index: -1, total };
    }
    return {
      ok: false,
      reason: "not-in-list",
      message: "This note isn’t in the list you opened from.",
      index: -1,
      total,
    };
  }
  if (idx === 0) {
    if (opts.sourcePath) {
      const name = String(opts.sourcePath).split(/[\\/]/).pop() || "Index.md";
      return { ok: true, file: { path: opts.sourcePath, name }, index: -1, total };
    }
    return { ok: false, reason: "at-start", message: "Already at the first note in this list.", index: 0, total };
  }
  return { ok: true, file: list[idx - 1], index: idx - 1, total };
}

/**
 * Resolve ordered wiki targets to absolute note paths (md only).
 * @param {string} sourcePath
 * @param {string} text
 * @param {(fromPath: string, target: string) => Promise<{ path?: string, kind?: string }|null>} resolve
 * @returns {Promise<LinkNavItem[]>}
 */
export async function resolveLinkListItems(sourcePath, text, resolve) {
  const targets = listOrderedLinkTargets(text);
  const items = [];
  const seen = new Set();
  for (const { target } of targets) {
    const hit = await Promise.resolve(resolve(sourcePath, target)).catch(() => null);
    if (!hit?.path) continue;
    const isMd = hit.kind === "md" || /\.(md|markdown)$/i.test(hit.path);
    if (!isMd) continue;
    const key = pathKey(hit.path);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      path: hit.path,
      name: String(hit.path).split(/[\\/]/).pop() || target,
    });
  }
  return items;
}
