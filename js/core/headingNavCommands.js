/**
 * Palette command descriptors for note heading next/prev (Navigation-Plan A).
 *
 * Wire points for Integrator: import `HEADING_NAV_PALETTE_COMMANDS` into
 * `createCommandPalette` in app.js; on run, call `noteView.navigateHeading("next"|"prev")`
 * (or equivalent) with the open note's text and editor caret offset.
 * Optional dedicated shortcuts stay deferred (palette first).
 */

/** @typedef {"nav.next-heading"|"nav.prev-heading"} HeadingNavCommandId */

/**
 * @typedef {object} HeadingNavPaletteCommand
 * @property {HeadingNavCommandId} id
 * @property {string} title
 * @property {string} category
 * @property {string[]} keywords
 * @property {"next"|"prev"} action
 * @property {string} requires  Human hint for when the command is enabled
 */

/** @type {readonly HeadingNavPaletteCommand[]} */
export const HEADING_NAV_PALETTE_COMMANDS = Object.freeze([
  Object.freeze({
    id: /** @type {const} */ ("nav.next-heading"),
    title: "Next heading",
    category: "Navigation",
    keywords: Object.freeze(["next", "heading", "section", "h1", "h2", "h3"]),
    action: /** @type {const} */ ("next"),
    requires: "An open note with at least one later heading",
  }),
  Object.freeze({
    id: /** @type {const} */ ("nav.prev-heading"),
    title: "Previous heading",
    category: "Navigation",
    keywords: Object.freeze(["previous", "prev", "heading", "section", "h1", "h2", "h3"]),
    action: /** @type {const} */ ("prev"),
    requires: "An open note with at least one earlier heading",
  }),
]);

export const NEXT_HEADING_COMMAND_ID = "nav.next-heading";
export const PREV_HEADING_COMMAND_ID = "nav.prev-heading";