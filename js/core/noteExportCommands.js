/**
 * Palette descriptors for note export (Studio-Files plan C).
 * Not wired into app.js yet — shell owner adds these to createCommandPalette.
 */

import { NOTE_EXPORT_FORMATS } from "./noteExport.js";

/**
 * @typedef {object} NoteExportPaletteCommand
 * @property {string} id
 * @property {string} title
 * @property {string} category
 * @property {string[]} keywords
 * @property {import("./noteExport.js").NoteExportFormatId} format
 * @property {string} requires
 */

/** @type {readonly NoteExportPaletteCommand[]} */
export const NOTE_EXPORT_PALETTE_COMMANDS = Object.freeze(
  NOTE_EXPORT_FORMATS.map((fmt) =>
    Object.freeze({
      id: `export-note-${fmt.id}`,
      title: `Export note as ${fmt.label}`,
      category: "Export",
      keywords: Object.freeze(["export", "download", "save as", fmt.ext, ...fmt.keywords]),
      format: fmt.id,
      requires: "An open note (Markdown or plain text)",
    }),
  ),
);

export const EXPORT_NOTE_MD_COMMAND_ID = "export-note-md";
export const EXPORT_NOTE_PDF_COMMAND_ID = "export-note-pdf";
export const EXPORT_NOTE_DOCX_COMMAND_ID = "export-note-docx";
