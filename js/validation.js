import { normalizeAlign } from "./core/textLayout.js";
import { normalizeMarkupKind } from "./core/textMarkup.js";

const allowedTypes = new Set([
  "text",
  "note",
  "highlight",
  "drawing",
  "signature",
  "image",
  "redact",
  "changetext",
  "watermark",
  "formtext",
  "formcheck",
  "sigfield",
  "sticker",
]);

const validPoint = (p) => p != null && Number.isFinite(p.x) && Number.isFinite(p.y);

/** Normalize one annotation (page points), or null when it can't be shown. Never mutates `ann`. */
export function cleanAnnotation(ann) {
  if (!ann || typeof ann !== "object") return null;
  if (!allowedTypes.has(ann.type) || !ann.id || !ann.page) return null;
  const clean = { ...ann };
  clean.x = Number.isFinite(clean.x) ? Math.max(0, clean.x) : 0;
  clean.y = Number.isFinite(clean.y) ? Math.max(0, clean.y) : 0;
  clean.w = Number.isFinite(clean.w) ? Math.max(2, clean.w) : 20;
  clean.h = Number.isFinite(clean.h) ? Math.max(2, clean.h) : 20;
  if (Array.isArray(clean.points) && !clean.points.every(validPoint)) {
    clean.points = clean.points.filter(validPoint);
    if (!clean.points.length) return null;
  }
  if (clean.type === "formcheck") clean.checked = Boolean(clean.checked);
  if (clean.type === "sigfield" && !clean.label) clean.label = "Sign here";
  if (clean.type === "formtext" && clean.text == null) clean.text = "";
  if (clean.type === "text" || clean.type === "note" || clean.type === "changetext") {
    clean.text = String(clean.text ?? "");
    if (clean.bold) clean.bold = true;
    else delete clean.bold;
    if (clean.italic) clean.italic = true;
    else delete clean.italic;
    const align = normalizeAlign(clean.align);
    if (align === "left") delete clean.align;
    else clean.align = align;
  }
  if ("markup" in clean) {
    const kind = clean.type === "highlight" ? normalizeMarkupKind(clean.markup) : "highlight";
    if (kind === "highlight") delete clean.markup;
    else clean.markup = kind;
  }
  if (clean.type === "sticker") {
    clean.covered = clean.covered !== false;
    if (clean.label == null) clean.label = "Tap to reveal";
  }
  // Who made it (an AI connection's name); written to the PDF as the annotation's /T.
  if ("author" in clean) {
    const author = typeof clean.author === "string" ? clean.author.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80) : "";
    if (author) clean.author = author;
    else delete clean.author;
  }
  // Stable page identity for Sync Kit live ink (page number can change after reorder).
  if (typeof clean.pageId === "string" && clean.pageId.trim()) clean.pageId = clean.pageId.trim().slice(0, 80);
  else delete clean.pageId;
  return clean;
}

/** Shape-check an imported project JSON before replacing the document's annotations. */
export function validateImportedProject(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Invalid project: expected JSON object.");
  if (!Array.isArray(raw.annotations)) throw new Error("Invalid project: missing annotations array.");
  return {
    pdfFingerprint: typeof raw.pdfFingerprint === "string" ? raw.pdfFingerprint : "",
    annotations: raw.annotations,
  };
}
