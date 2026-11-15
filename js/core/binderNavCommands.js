/**
 * Palette command descriptors for binder next/prev chapter.
 *
 * Wired in app.js: palette merge + `when` gates (chapter list + step would succeed),
 * `rebuildNoteBinderNav` → `snap.binder`, `navigateBinderChapter` opens the stepped note.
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