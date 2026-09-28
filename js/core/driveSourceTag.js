/**
 * Drive copies remember where they live on disk: pinned-folder id + name and
 * the path inside it. Drive caps each appProperties entry at 124 bytes
 * (key + value, UTF-8) and 30 private properties per file, so the path is
 * split across p0..pN.
 */

const ENTRY_MAX_BYTES = 124;
const PATH_CHUNK_BYTES = 100;
export const MAX_PATH_CHUNKS = 20;

const encoder = new TextEncoder();

function byteLength(s) {
  return encoder.encode(s).length;
}

/** Truncate to at most `maxBytes` UTF-8 bytes without splitting a character. */
function clipBytes(s, maxBytes) {
  let out = "";
  let used = 0;
  for (const ch of String(s || "")) {
    const n = byteLength(ch);
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out;
}

/** Split into chunks of at most `maxBytes` UTF-8 bytes on character boundaries. */
export function chunkByBytes(s, maxBytes = PATH_CHUNK_BYTES) {
  const chunks = [];
  let cur = "";
  let used = 0;
  for (const ch of String(s || "")) {
    const n = byteLength(ch);
    if (used + n > maxBytes && cur) {
      chunks.push(cur);
      cur = "";
      used = 0;
    }
    cur += ch;
    used += n;
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/**
 * appProperties for a source tag. With `clearUnused`, path slots past the end
 * are set to null so a PATCH deletes chunks left over from a longer old path.
 * Paths too long for the slots are left out (the sidecar still carries them).
 * @param {{ rootId: string, rootName?: string, rel: string }|null} tag
 */
export function sourceTagProperties(tag, { clearUnused = false } = {}) {
  if (!tag?.rootId || !tag.rel) return {};
  const chunks = chunkByBytes(tag.rel);
  const fits = chunks.length <= MAX_PATH_CHUNKS;
  const props = {
    r: clipBytes(tag.rootId, ENTRY_MAX_BYTES - 1),
    rn: clipBytes(tag.rootName || "", ENTRY_MAX_BYTES - 2),
    pn: fits ? String(chunks.length) : "0",
  };
  for (let i = 0; i < MAX_PATH_CHUNKS; i += 1) {
    if (fits && i < chunks.length) props[`p${i}`] = chunks[i];
    else if (clearUnused) props[`p${i}`] = null;
  }
  return props;
}

/** Read a source tag back from a Drive file's appProperties (null if untagged or incomplete). */
export function readSourceTag(appProperties) {
  const p = appProperties || {};
  const n = Number(p.pn);
  if (!p.r || !Number.isInteger(n) || n <= 0) return null;
  let rel = "";
  for (let i = 0; i < n; i += 1) {
    if (typeof p[`p${i}`] !== "string") return null;
    rel += p[`p${i}`];
  }
  return { rootId: p.r, rootName: p.rn || "", rel };
}

/** True when applying `wanted` to `current` would change nothing. */
export function propertiesMatch(current, wanted) {
  const cur = current || {};
  return Object.entries(wanted).every(([k, v]) => (v == null ? cur[k] == null : cur[k] === v));
}
