/**
 * Split PDF page texts and Markdown notes into exact paragraphs with stable ids.
 * Id = `${path}#p${page}:${hash8}` (notes use heading path as page label when known).
 */

const MIN_CHARS = 40;
const MAX_CHARS = 1800;

function normalizePara(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** FNV-1a 32-bit → 8 hex chars (stable, short). */
export function textHash8(text) {
  let h = 0x811c9dc5;
  const s = String(text || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function chunkId(path, page, text) {
  return `${String(path || "")}#p${page}:${textHash8(text)}`;
}

function pushChunk(out, { path, page, heading, text, source }) {
  const body = normalizePara(text);
  if (body.replace(/\s+/g, "").length < Math.min(MIN_CHARS, 12) && body.length < MIN_CHARS) return;
  let rest = body;
  while (rest.length > MAX_CHARS) {
    let cut = rest.lastIndexOf(" ", MAX_CHARS);
    if (cut < MAX_CHARS * 0.5) cut = MAX_CHARS;
    const piece = rest.slice(0, cut).trim();
    rest = rest.slice(cut).trim();
    if (piece) {
      out.push({
        id: chunkId(path, page, piece),
        path,
        page,
        heading: heading || null,
        text: piece,
        source: source || "text",
      });
    }
  }
  if (rest) {
    out.push({
      id: chunkId(path, page, rest),
      path,
      page,
      heading: heading || null,
      text: rest,
      source: source || "text",
    });
  }
}

/** Split one page (or note block) on blank lines. */
export function splitParagraphs(text) {
  return normalizePara(text)
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * PDF pages: `pages` is 0-based array of text; optional `ocr` map `{ "1": "…" }` fills sparse pages.
 * Returns chunk objects.
 */
export function chunksFromPdfPages(path, pages, { ocr = null } = {}) {
  const out = [];
  const list = Array.isArray(pages) ? pages : [];
  for (let i = 0; i < list.length; i++) {
    const page = i + 1;
    const layer = String(list[i] || "").trim();
    const ocrText = ocr && (ocr[page] || ocr[String(page)]) ? String(ocr[page] || ocr[String(page)]).trim() : "";
    const useOcr = layer.replace(/\s+/g, "").length < 25 && ocrText;
    const text = useOcr ? ocrText : layer;
    if (!text) continue;
    for (const para of splitParagraphs(text)) {
      pushChunk(out, { path, page, text: para, source: useOcr ? "ocr" : "text" });
    }
  }
  return out;
}

/**
 * Markdown / plain note: split on headings and blank lines. `page` is 1-based
 * block order (for search UI); `heading` is the nearest `#`–`###` title.
 */
export function chunksFromMarkdown(path, markdown) {
  const src = String(markdown || "").replace(/\r\n/g, "\n");
  const out = [];
  let heading = null;
  let page = 0;
  const parts = src.split(/(?=^#{1,3} )/m);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const hm = trimmed.match(/^(#{1,3}) (.+)$/m);
    let body = trimmed;
    if (hm && trimmed.startsWith(hm[0])) {
      heading = hm[2].trim();
      body = trimmed.slice(hm[0].length).trim();
    }
    if (!body) continue;
    for (const para of splitParagraphs(body)) {
      page += 1;
      pushChunk(out, { path, page, heading, text: para, source: "md" });
    }
  }
  if (!out.length && src.trim()) {
    page = 1;
    for (const para of splitParagraphs(src)) {
      pushChunk(out, { path, page: page++, heading: null, text: para, source: "md" });
    }
  }
  return out;
}
