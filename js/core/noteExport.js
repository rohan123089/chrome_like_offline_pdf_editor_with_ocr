/**
 * Note export helpers (Studio-Files plan C) — pure module, no DOM / app.js.
 *
 * Formats: Markdown, plain text, HTML string, PDF (via injected markdownToPdf).
 * .docx *export* lives in docxImport.js (`markdownToDocx`). UI wiring is deferred
 * to the shell owner (Download ▾ / palette — see noteExportCommands.js).
 */

/** @typedef {"md"|"txt"|"html"|"pdf"|"docx"} NoteExportFormatId */

/**
 * @typedef {object} NoteExportFormat
 * @property {NoteExportFormatId} id
 * @property {string} label
 * @property {string} ext
 * @property {string} mime
 * @property {string[]} keywords
 */

/** @type {readonly NoteExportFormat[]} */
export const NOTE_EXPORT_FORMATS = Object.freeze([
  Object.freeze({
    id: /** @type {const} */ ("md"),
    label: "Markdown",
    ext: "md",
    mime: "text/markdown;charset=utf-8",
    keywords: Object.freeze(["markdown", "md", "note"]),
  }),
  Object.freeze({
    id: /** @type {const} */ ("txt"),
    label: "Plain text",
    ext: "txt",
    mime: "text/plain;charset=utf-8",
    keywords: Object.freeze(["text", "txt", "plain"]),
  }),
  Object.freeze({
    id: /** @type {const} */ ("html"),
    label: "HTML",
    ext: "html",
    mime: "text/html;charset=utf-8",
    keywords: Object.freeze(["html", "web", "browser"]),
  }),
  Object.freeze({
    id: /** @type {const} */ ("pdf"),
    label: "PDF",
    ext: "pdf",
    mime: "application/pdf",
    keywords: Object.freeze(["pdf", "print", "handout"]),
  }),
  Object.freeze({
    id: /** @type {const} */ ("docx"),
    label: "Word (.docx)",
    ext: "docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    keywords: Object.freeze(["docx", "word", "office"]),
  }),
]);

const BY_ID = new Map(NOTE_EXPORT_FORMATS.map((f) => [f.id, f]));

export function getExportFormat(id) {
  return BY_ID.get(String(id || "").toLowerCase()) || null;
}

/** Basename without a known note/export extension. */
export function exportStem(name) {
  const base = String(name || "note").replace(/^.*[\\/]/, "").trim() || "note";
  return base.replace(/\.(md|markdown|txt|html?|pdf|docx|json|ya?ml|toml|csv)$/i, "") || "note";
}

/** Suggested download name for a format. */
export function suggestExportName(sourceName, formatId) {
  const fmt = getExportFormat(formatId);
  if (!fmt) throw new Error(`Unknown export format: ${formatId}`);
  return `${exportStem(sourceName)}.${fmt.ext}`;
}

/** Last-used format id (caller stores; this only validates). */
export function normalizeExportFormatId(id, fallback = "md") {
  return getExportFormat(id)?.id || getExportFormat(fallback)?.id || "md";
}

/**
 * Strip a light amount of Markdown for .txt export (headings/markers only).
 * Not a full Markdown renderer — enough for a readable handout.
 */
export function markdownToPlainText(markdown) {
  return String(markdown || "")
    .replace(/\r\n/g, "\n")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/^\s*\d+\.\s+/gm, (m) => m.replace(/^\s*/, ""))
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .trim();
}

/** Minimal HTML document wrapping escaped Markdown body as preformatted paragraphs. */
export function markdownToSimpleHtml(markdown, { title = "" } = {}) {
  const esc = (s) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const body = esc(markdown).replace(/\n/g, "<br>\n");
  const headTitle = esc(title || "Note");
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${headTitle}</title></head><body>\n${body}\n</body></html>\n`;
}

/**
 * Build export bytes for one format.
 *
 * @param {object} opts
 * @param {string} opts.text           Note source (usually Markdown)
 * @param {string} [opts.name]         Source file name
 * @param {NoteExportFormatId|string} opts.format
 * @param {string} [opts.title]
 * @param {(md: string, o?: object) => Promise<Uint8Array|ArrayBuffer>} [opts.markdownToPdf]
 * @param {(md: string, o?: object) => Promise<Uint8Array>} [opts.markdownToDocx]
 * @returns {Promise<{ bytes: Uint8Array, filename: string, mime: string, format: NoteExportFormat }>}
 */
export async function buildNoteExport({
  text,
  name = "note.md",
  format,
  title = "",
  markdownToPdf = null,
  markdownToDocx = null,
} = {}) {
  const fmt = getExportFormat(format);
  if (!fmt) throw new Error(`Unknown export format: ${format}`);
  const raw = String(text ?? "");
  if (!raw.trim() && fmt.id !== "md" && fmt.id !== "txt") {
    throw new Error("The note is empty.");
  }
  const filename = suggestExportName(name, fmt.id);
  const stemTitle = title || exportStem(name);

  if (fmt.id === "md") {
    return { bytes: utf8(raw), filename, mime: fmt.mime, format: fmt };
  }
  if (fmt.id === "txt") {
    return { bytes: utf8(markdownToPlainText(raw)), filename, mime: fmt.mime, format: fmt };
  }
  if (fmt.id === "html") {
    return {
      bytes: utf8(markdownToSimpleHtml(raw, { title: stemTitle })),
      filename,
      mime: fmt.mime,
      format: fmt,
    };
  }
  if (fmt.id === "pdf") {
    if (typeof markdownToPdf !== "function") {
      throw new Error("PDF export needs markdownToPdf.");
    }
    const out = await markdownToPdf(raw, { title: stemTitle });
    const bytes = out instanceof Uint8Array ? out : new Uint8Array(out);
    return { bytes, filename, mime: fmt.mime, format: fmt };
  }
  if (fmt.id === "docx") {
    if (typeof markdownToDocx !== "function") {
      throw new Error("Word export needs markdownToDocx.");
    }
    const bytes = await markdownToDocx(raw, { title: stemTitle });
    return { bytes, filename, mime: fmt.mime, format: fmt };
  }
  throw new Error(`Unsupported export format: ${fmt.id}`);
}

function utf8(text) {
  return new TextEncoder().encode(String(text ?? ""));
}
