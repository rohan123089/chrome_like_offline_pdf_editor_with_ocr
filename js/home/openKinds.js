/**
 * Home / Open kind table (P5 open-any). Maps a filename to how Kula should open it.
 * PDF / notes stay on their existing paths; these kinds use the file-viewer shell.
 */

export const MEDIA_EXT = /\.(mp3|mp4|m4a|wav|webm|ogg|oga|aac|flac|mov)$/i;
export const IMAGE_EXT = /\.(png|jpe?g|webp|gif|svg|bmp|ico)$/i;
export const SHEET_EXT = /\.(xlsx|xls|ods)$/i;
export const PPTX_EXT = /\.pptx$/i;
export const DOCX_EXT = /\.docx$/i;

/** Programs / scripts Electron refuses to shell-open (keep in sync with main UNSAFE_OPEN_EXT). */
export const UNSAFE_EXT =
  /\.(exe|bat|cmd|com|msi|msp|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|lnk|reg|jar|dll|sys|appx|msix|application|gadget|inf|url)$/i;

/**
 * @param {string} name
 * @returns {"pdf"|"note"|"epub"|"docx"|"pptx"|"sheet"|"media"|"image"|"unsafe"|"other"}
 */
export function openKindForName(name) {
  const n = String(name || "");
  if (/\.pdf$/i.test(n)) return "pdf";
  if (/\.(md|markdown|txt|json|ya?ml|toml|csv|html?)$/i.test(n)) return "note";
  if (/\.epub$/i.test(n)) return "epub";
  if (DOCX_EXT.test(n)) return "docx";
  if (PPTX_EXT.test(n)) return "pptx";
  if (SHEET_EXT.test(n)) return "sheet";
  if (MEDIA_EXT.test(n)) return "media";
  if (IMAGE_EXT.test(n)) return "image";
  if (UNSAFE_EXT.test(n)) return "unsafe";
  return "other";
}

/** Kinds opened in the in-app file viewer overlay (not PDF / note editors). */
export function isViewerKind(kind) {
  return kind === "pptx" || kind === "sheet" || kind === "media" || kind === "image";
}

export function isViewerFileName(name) {
  return isViewerKind(openKindForName(name));
}

export function mimeForMediaName(name) {
  const n = String(name || "").toLowerCase();
  if (n.endsWith(".mp4") || n.endsWith(".mov")) return "video/mp4";
  if (n.endsWith(".webm")) return "video/webm";
  if (n.endsWith(".mp3")) return "audio/mpeg";
  if (n.endsWith(".m4a") || n.endsWith(".aac")) return "audio/mp4";
  if (n.endsWith(".wav")) return "audio/wav";
  if (n.endsWith(".ogg") || n.endsWith(".oga")) return "audio/ogg";
  if (n.endsWith(".flac")) return "audio/flac";
  return "";
}

export function mimeForImageName(name) {
  const n = String(name || "").toLowerCase();
  if (/\.png$/i.test(n)) return "image/png";
  if (/\.jpe?g$/i.test(n)) return "image/jpeg";
  if (/\.webp$/i.test(n)) return "image/webp";
  if (/\.gif$/i.test(n)) return "image/gif";
  if (/\.svg$/i.test(n)) return "image/svg+xml";
  if (/\.bmp$/i.test(n)) return "image/bmp";
  if (/\.ico$/i.test(n)) return "image/x-icon";
  return "application/octet-stream";
}
