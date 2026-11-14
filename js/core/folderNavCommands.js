/**
 * Palette command descriptors for folder next/prev (Navigation-Plan B).
 *
 * No app.js / palette shell wiring here — the in-doc command registry is not
 * built yet (Navigation-Plan build order step 8). Integrator / Chat 4A can
 * import these ids when wiring Ctrl+K and shortcuts.
 *
 * Wire points (do not edit app.js from Chat 4B):
 * 1. Import `FOLDER_NAV_PALETTE_COMMANDS` (or the two ids) into the future
 *    command registry / palette runner.
 * 2. On invoke: resolve the active tab's path → list same-folder entries from
 *    Home scan / pinned folder → `nextFile` / `prevFile` from `folderNav.js`
 *    → open the returned `file.path` (reuse existing open-tab / open-file).
 * 3. On `{ ok: false }`: show `result.message` in the status bar; do not wrap.
 * 4. Optional shortcuts: only after palette registration exists; keep Life OS
 *    rule (palette first, not a permanent toolbar button).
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
