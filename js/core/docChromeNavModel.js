/**
 * Build the bottom doc-chrome sheet model from host snapshots.
 */

import { chapterPaneFromBinder } from "./binderNav.js";
import {
  chapterPaneFromNoteLinks,
  chapterPaneFromOutline,
  chapterPaneFromPages,
} from "./docChromeNavChapters.js";
import { filterRecentsForSheet } from "./docChromeNavRecents.js";

/**
 * @typedef {object} DocChromeOpenTab
 * @property {string} id
 * @property {string} name
 * @property {"pdf"|"note"} kind
 * @property {string} [key]
 * @property {string} [sourcePath]
 * @property {boolean} [active]
 * @property {boolean} [dirty]
 * @property {boolean} [pinned]
 */

/**
 * @param {{
 *   openTabs?: DocChromeOpenTab[],
 *   shownId?: string|null,
 *   recents?: object[],
 *   recentLimit?: number,
 *   surface?: "pdf"|"note"|"none",
 *   outlineItems?: object[],
 *   outlineFocusId?: string|null,
 *   pageCount?: number,
 *   currentPage?: number,
 *   noteParent?: { path: string, name: string }|null,
 *   noteKids?: Array<{ path: string, name: string }>,
 *   noteCurrentPath?: string,
 *   binder?: {
 *     indexPath: string,
 *     indexName?: string,
 *     chapters?: Array<{ path: string, name: string }>,
 *   }|null,
 *   continueTarget?: { title: string, kind?: string }|null,
 * }} snap
 */
export function buildDocChromeNavModel(snap = {}) {
  const openTabs = (Array.isArray(snap.openTabs) ? snap.openTabs : []).map((t) => ({
    ...t,
    active: Boolean(t.active || (snap.shownId && t.id === snap.shownId)),
  }));
  const recents = filterRecentsForSheet(snap.recents || [], openTabs, {
    limit: snap.recentLimit ?? 12,
  });

  const surface = snap.surface || "none";
  let chapter;
  if (surface === "note") {
    if (snap.binder?.indexPath) {
      chapter = chapterPaneFromBinder({
        indexPath: snap.binder.indexPath,
        indexName: snap.binder.indexName || "",
        chapters: snap.binder.chapters || [],
        currentPath: snap.noteCurrentPath || "",
      });
    } else {
      chapter = chapterPaneFromNoteLinks({
        parent: snap.noteParent || null,
        kids: snap.noteKids || [],
        currentPath: snap.noteCurrentPath || "",
      });
    }
  } else if (surface === "pdf") {
    const items = snap.outlineItems || [];
    if (items.length) {
      chapter = chapterPaneFromOutline(items, snap.outlineFocusId || null);
    } else {
      chapter = chapterPaneFromPages(snap.pageCount || 0, snap.currentPage || 1);
    }
  } else {
    chapter = { mode: "empty", breadcrumb: [], children: [], currentId: null };
  }

  const cont = snap.continueTarget;
  const continueRow =
    cont?.title && (surface === "none" || cont.kind === "board" || (cont.kind === "pdf" && surface !== "pdf"))
      ? { title: cont.title, kind: cont.kind || "pdf" }
      : null;

  return { openTabs, recents, chapter, surface, continueRow };
}
