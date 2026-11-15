/**
 * Palette command descriptors for folder next/prev (Navigation-Plan B).
 *
 * Wired into Ctrl+K via `createCommandPalette` in app.js (next/prev sibling).
 * Optional dedicated shortcuts stay deferred (Life OS: palette first).
 */

/** @typedef {"nav.next-file"|"nav.prev-file"} FolderNavCommandId */

/**
 * @typedef {object} FolderNavPaletteCommand
 * @property {FolderNavCommandId} id
 * @property {string} title
 * @property {string} category
 * @property {string[]} keywords
 * @property {"next"|"prev"} action
 * @property {string} requires  Human hint for when the command is enabled
 */

/** @type {readonly FolderNavPaletteCommand[]} */
export const FOLDER_NAV_PALETTE_COMMANDS = Object.freeze([
  Object.freeze({
    id: /** @type {const} */ ("nav.next-file"),
    title: "Next file in folder",
    category: "Navigation",
    keywords: Object.freeze(["next", "sibling", "folder", "lecture"]),
    action: /** @type {const} */ ("next"),
    requires: "An open PDF or note with at least one later sibling in the same folder",
  }),
  Object.freeze({
    id: /** @type {const} */ ("nav.prev-file"),
    title: "Previous file in folder",
    category: "Navigation",
    keywords: Object.freeze(["previous", "prev", "sibling", "folder", "lecture"]),
    action: /** @type {const} */ ("prev"),
    requires: "An open PDF or note with at least one earlier sibling in the same folder",
  }),
]);

export const NEXT_FILE_COMMAND_ID = "nav.next-file";
export const PREV_FILE_COMMAND_ID = "nav.prev-file";
