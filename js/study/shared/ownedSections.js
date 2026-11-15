/**
 * Vault-safe AI section writes. Markers: <!-- AI_SECTION:id --> … <!-- /AI_SECTION:id -->.
 * If someone edited inside a section, keep their text and append the new body below.
 */

const OPEN = (id) => `<!-- AI_SECTION:${id} -->`;
const CLOSE = (id) => `<!-- /AI_SECTION:${id} -->`;

/** Fingerprint of what we last wrote for an id (normalized whitespace). */
export function sectionFingerprint(body) {
  return String(body || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Replace or append an AI section. Returns `{ markdown, keptEdit, created }`.
 * When the existing section body no longer matches `expectedFingerprint`, the
 * old body stays and the new body is written in a new section below it.
 */
export function replaceAiSection(markdown, id, body, { expectedFingerprint = null } = {}) {
  const key = String(id || "").trim();
  if (!key) throw new Error("AI section id is required");
  const open = OPEN(key);
  const close = CLOSE(key);
  const nextBody = String(body || "").replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "");
  const block = `${open}\n${nextBody}\n${close}`;
  const src = String(markdown || "").replace(/\r\n/g, "\n");
  const start = src.indexOf(open);
  if (start < 0) {
    const base = src.replace(/\s*$/, "");
    const markdownOut = base ? `${base}\n\n${block}\n` : `${block}\n`;
    return { markdown: markdownOut, keptEdit: false, created: true, fingerprint: sectionFingerprint(nextBody) };
  }
  const afterOpen = start + open.length;
  const end = src.indexOf(close, afterOpen);
  if (end < 0) {
    const before = src.slice(0, start).replace(/\s*$/, "");
    const after = src.slice(afterOpen).replace(/^\s*/, "");
    const markdownOut = [before, block, after].filter(Boolean).join("\n\n") + "\n";
    return { markdown: markdownOut, keptEdit: false, created: false, fingerprint: sectionFingerprint(nextBody) };
  }
  const current = src.slice(afterOpen, end).replace(/^\n/, "").replace(/\n$/, "");
  const currentFp = sectionFingerprint(current);
  if (expectedFingerprint != null && currentFp && currentFp !== sectionFingerprint(expectedFingerprint)) {
    const after = src.slice(end + close.length);
    const kept = src.slice(start, end + close.length);
    const markdownOut = `${src.slice(0, start)}${kept}\n\n${block}${after}`;
    return { markdown: markdownOut, keptEdit: true, created: false, fingerprint: sectionFingerprint(nextBody) };
  }
  const markdownOut = `${src.slice(0, start)}${block}${src.slice(end + close.length)}`;
  return { markdown: markdownOut, keptEdit: false, created: false, fingerprint: sectionFingerprint(nextBody) };
}
