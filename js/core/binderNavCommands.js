/**
 * Palette command descriptors for binder next/prev chapter.
 *
 * Integrator wire points (not wired in this pass):
 * - app.js `createCommandPalette`: merge `BINDER_NAV_PALETTE_COMMANDS` with folder / link-list commands.
 * - Host chapter handler: when the open note has `binder:` frontmatter, resolve the index note,
 *   `resolveLinkListItems(indexPath, indexText, resolveWiki)`, then `stepBinderChapter(...)` and open
 *   the returned `file.path` (mirror note link-list nav ~6753 in app.js).
 * - Doc chrome: set `snap.binder` `{ indexPath, indexName, chapters }` so `buildDocChromeNavModel`
 *   paints `chapterPaneFromBinder` (mode `binder`).
 * - Enable gates: palette entries when `chapters.length` and `stepBinderChapter` would succeed for next/prev.
 */

/** @typedef {"nav.next-chapter"|"nav.prev-chapter"} BinderNavCommandId */

/**
 * @typedef {object} BinderNavPaletteCommand
 * @property {BinderNavCommandId} id
 * @property {string} title
 * @property {string} category
 * @property {string[]} keywords
 * @property {"next"|"prev"} action
 * @property {string} requires
 */

/** @type {readonly BinderNavPaletteCommand[]} */
export const BINDER_NAV_PALETTE_COMMANDS = Object.freeze([
  Object.freeze({
    id: /** @type {const} */ ("nav.next-chapter"),
    title: "Next chapter in binder",
    category: "Navigation",
    keywords: Object.freeze(["next", "chapter", "binder", "index"]),
    action: /** @type {const} */ ("next"),
    requires: "An open chapter note whose binder lists a later chapter",
  }),
  Object.freeze({
    id: /** @type {const} */ ("nav.prev-chapter"),
    title: "Previous chapter in binder",
    category: "Navigation",
    keywords: Object.freeze(["previous", "prev", "chapter", "binder", "index"]),
    action: /** @type {const} */ ("prev"),
    requires: "An open chapter note whose binder lists an earlier chapter or the index",
  }),
]);

export const NEXT_CHAPTER_COMMAND_ID = "nav.next-chapter";
export const PREV_CHAPTER_COMMAND_ID = "nav.prev-chapter";