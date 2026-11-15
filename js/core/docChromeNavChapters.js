/**
 * Context chapter pane for the bottom doc-chrome sheet:
 * - PDF: outline bookmark drill-down (parent / children)
 * - Note: parent note + ordered wikilink kids
 * - No outline: page rail placeholders (host paints thumbs)
 */

import { findBookmark } from "./outlineTree.js";

/**
 * @typedef {object} ChapterCrumb
 * @property {string} id
 * @property {string} title
 */

/**
 * @typedef {object} ChapterChild
 * @property {string} id
 * @property {string} title
 * @property {number} [page]
 * @property {boolean} [hasChildren]
 * @property {string} [path]
 * @property {"bookmark"|"page"|"note"|"parent"} kind
 */

/**
 * @typedef {object} ChapterPane
 * @property {"pdf-outline"|"note-links"|"binder"|"pages"|"empty"} mode
 * @property {ChapterCrumb[]} breadcrumb
 * @property {ChapterChild[]} children
 * @property {string|null} currentId
 */

/**
 * PDF outline drill: children of `focusId`, or top-level when null.
 * @param {Array} items outlineTree roots
 * @param {string|null} focusId
 * @returns {ChapterPane}
 */
export function chapterPaneFromOutline(items, focusId = null) {
  const roots = Array.isArray(items) ? items : [];
  if (!roots.length) {
    return { mode: "empty", breadcrumb: [], children: [], currentId: null };
  }

  if (!focusId) {
    return {
      mode: "pdf-outline",
      breadcrumb: [],
      children: roots.map((n) => ({
        id: n.id,
        title: n.title || "Untitled",
        page: n.page,
        hasChildren: Boolean(n.items?.length),
        kind: "bookmark",
      })),
      currentId: null,
    };
  }

  const hit = findBookmark(roots, focusId);
  if (!hit) return chapterPaneFromOutline(roots, null);

  /** @type {ChapterCrumb[]} */
  const breadcrumb = [];
  let walk = hit.parent;
  const stack = [];
  while (walk) {
    stack.push({ id: walk.id, title: walk.title || "Untitled" });
    const parentHit = findBookmark(roots, walk.id);
    walk = parentHit?.parent || null;
  }
  breadcrumb.push(...stack.reverse());
  breadcrumb.push({ id: hit.node.id, title: hit.node.title || "Untitled" });

  const kids = hit.node.items || [];
  if (!kids.length) {
    return {
      mode: "pdf-outline",
      breadcrumb,
      children: [
        {
          id: hit.node.id,
          title: hit.node.title || "Untitled",
          page: hit.node.page,
          hasChildren: false,
          kind: "bookmark",
        },
      ],
      currentId: hit.node.id,
    };
  }

  return {
    mode: "pdf-outline",
    breadcrumb,
    children: kids.map((n) => ({
      id: n.id,
      title: n.title || "Untitled",
      page: n.page,
      hasChildren: Boolean(n.items?.length),
      kind: "bookmark",
    })),
    currentId: hit.node.id,
  };
}

/**
 * Page rail when the open PDF has no bookmarks.
 * @param {number} pageCount
 * @param {number} [currentPage]
 * @returns {ChapterPane}
 */
export function chapterPaneFromPages(pageCount, currentPage = 1) {
  const n = Math.max(0, Math.floor(Number(pageCount) || 0));
  const cur = Math.max(1, Math.floor(Number(currentPage) || 1));
  /** @type {ChapterChild[]} */
  const children = [];
  for (let p = 1; p <= n; p += 1) {
    children.push({ id: `page:${p}`, title: `Page ${p}`, page: p, kind: "page" });
  }
  return {
    mode: n ? "pages" : "empty",
    breadcrumb: [],
    children,
    currentId: n ? `page:${cur}` : null,
  };
}

/**
 * Note parent + ordered link kids.
 * @param {{
 *   parent?: { path: string, name: string } | null,
 *   kids?: Array<{ path: string, name: string }>,
 *   currentPath?: string,
 * }} opts
 * @returns {ChapterPane}
 */
export function chapterPaneFromNoteLinks({ parent = null, kids = [], currentPath = "" } = {}) {
  const list = Array.isArray(kids) ? kids : [];
  /** @type {ChapterChild[]} */
  const children = [];
  if (parent?.path) {
    children.push({
      id: `note:${parent.path}`,
      title: parent.name || parent.path,
      path: parent.path,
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
    mode: children.length ? "note-links" : "empty",
    breadcrumb: parent?.path
      ? [{ id: `note:${parent.path}`, title: parent.name || parent.path }]
      : [],
    children,
    currentId: cur,
  };
}

/**
 * Parent focus id for a bookmark (null = top level).
 * @param {Array} items
 * @param {string} focusId
 */
export function outlineParentFocusId(items, focusId) {
  if (!focusId) return null;
  const hit = findBookmark(items, focusId);
  return hit?.parent?.id || null;
}
