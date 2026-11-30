/**
 * Spreadsheet tab (P5 F2 view + F3 edit).
 * Read-only viewer replaced by the editable SheetJS grid; save-as-copy by default.
 */

export { isSheetName } from "../core/sheetWorkbook.js";
export { mountSheetEditor as mountSheetViewer } from "./sheetEditor.js";
export { mountSheetEditor } from "./sheetEditor.js";
