/**
 * Binder chapter navigation: index note (`type: binder`) lists chapters as ordered wikilinks;
 * chapter notes declare `binder: [[Index Name]]` in frontmatter.
 */

import { parseFrontmatter, splitFrontmatter } from "../home/homeModel.js";
import { splitLinkInner } from "./obsidianMarkdown.js";
import { listOrderedLinkTargets, stepLinkList } from "./linkListNav.js";

/**
 * @param {unknown} raw
 * @returns {string|null}
 */
function binderTargetFromRaw(raw) {
  if (raw == null) return null;
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return null;
  const quoted = /^"(.*)"$/.exec(s) || /^'(.*)'$/.exec(s);
  const inner = quoted ? quoted[1].trim() : s;
  const wrapped = /^\[\[([^\]]+)\]\]$/.exec(inner);
  if (wrapped) return splitLinkInner(wrapped[1]).target || null;
  return inner;
}

/**
 * @param {string} text
 * @returns {{ binderTarget: string|null, isBinderType: boolean }}
 */
export function parseBinderFrontmatter(text) {
  const { fm } = splitFrontmatter(text);
  const meta = parseFrontmatter(fm);
  const type = typeof meta.type === "string" ? meta.type.trim().toLowerCase() : "";
  const rawBinder = meta.binder;
  const binderTarget = Array.isArray(rawBinder)
    ? binderTargetFromRaw(rawBinder[0])
    : binderTargetFromRaw(rawBinder);
  return { binderTarget, isBinderType: type === "binder" };
}

/**
 * Ordered chapter link targets from a binder index body (frontmatter skipped).
 * @param {string} text
 * @returns {{ target: string, subpath: string }[]}
 */
export function listBinderChaptersFromIndexText(text) {
  const { body } = splitFrontmatter(text);
  return listOrderedLinkTargets(body);
}

/**
 * Doc-chrome chapter pane for binder context (same child shape as note-links, mode `binder`).
 * @param {{
 *   indexPath?: string,
 *   indexName?: string,
 *   chapters?: Array<{ path: string, name: string }>,
 *   currentPath?: string,
 * }} opts
 */
export function chapterPaneFromBinder({
  indexPath = "",
  indexName = "",
  chapters = [],
  currentPath = "",
} = {}) {
  const list = Array.isArray(chapters) ? chapters : [];
  /** @type {import("./docChromeNavChapters.js").ChapterChild[]} */
  const children = [];
  if (indexPath) {
    children.push({
      id: `note:${indexPath}`,
      title: indexName || indexPath,
      path: indexPath,
      kind: "parent",
    });
  }
  for (const k of list) {
    if (!k?.path) continue;
    children.push({
      id: `note:${k.path}`,
      title: k.name || k.path,
      path: k.path,
      kind: "note",
    });
  }
  const cur = currentPath ? `note:${currentPath}` : null;
  return {
    mode: children.length ? "binder" : "empty",
    breadcrumb: indexPath ? [{ id: `note:${indexPath}`, title: indexName || indexPath }] : [],
    children,
    currentId: cur,
  };
}

/**
 * Next / previous chapter in the binder list (index note is `sourcePath`).
 * @param {import("./linkListNav.js").LinkNavItem[]} chapters
 * @param {string} currentPath
 * @param {"next"|"prev"} direction
 * @param {{ indexPath?: string }} [opts]
 */
export function stepBinderChapter(chapters, currentPath, direction, opts = {}) {
  return stepLinkList(chapters, currentPath, direction, { sourcePath: opts.indexPath || "" });
}