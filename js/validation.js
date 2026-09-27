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

function num(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

export function clampAnnotation(ann, pageInfo) {
  const clean = { ...ann };
  clean.x = Math.max(0, num(clean.x));
  clean.y = Math.max(0, num(clean.y));
  clean.w = Math.max(20, num(clean.w, 20));
  clean.h = Math.max(20, num(clean.h, 20));
  if (!allowedTypes.has(clean.type)) return null;
  if (!clean.id || !clean.page) return null;
  if (pageInfo) {
    clean.x = Math.min(clean.x, Math.max(0, pageInfo.width - clean.w));
    clean.y = Math.min(clean.y, Math.max(0, pageInfo.height - clean.h));
  }
  return clean;
}

export function validateImportedProject(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Invalid project: expected JSON object.");
  if (!Array.isArray(raw.annotations)) throw new Error("Invalid project: missing annotations array.");
  return {
    pdfFingerprint: typeof raw.pdfFingerprint === "string" ? raw.pdfFingerprint : "",
    annotations: raw.annotations,
  };
}
