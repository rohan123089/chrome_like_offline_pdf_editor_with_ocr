/**
 * .docx import + light .docx export (Studio-Files plan A/C).
 *
 * Locked v1: open/preview → Markdown (Save as .md). Round-trip edit of .docx
 * is explicitly out of scope. Uses mammoth for import; a minimal OOXML zip for
 * export (headings + paragraphs only — good enough to share).
 *
 * Pure module: inject `mammoth` in tests; Node resolves `mammoth` from
 * node_modules; the browser shell can set `globalThis.mammoth` after loading
 * `libs/mammoth.browser.js`.
 */

const TEXT_DECODER = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;

/** @type {Promise<any>|null} */
let mammothLoading = null;

export function isDocxName(name) {
  return /\.docx$/i.test(String(name || ""));
}

/**
 * Resolve a mammoth-like API: `{ convertToMarkdown, convertToHtml }`.
 * @param {any} [injected]
 */
export async function resolveMammoth(injected) {
  if (injected) return injected;
  if (globalThis.mammoth?.convertToMarkdown) return globalThis.mammoth;
  // In the app, the bundled browser build is a plain script that sets window.mammoth.
  if (typeof document !== "undefined" && !mammothLoading) {
    mammothLoading = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = new URL("../../libs/mammoth.browser.js", import.meta.url).href;
      s.onload = () => (globalThis.mammoth?.convertToMarkdown ? resolve(globalThis.mammoth) : reject(new Error("mammoth didn't load.")));
      s.onerror = () => reject(new Error("Couldn't load the Word reader (libs/mammoth.browser.js)."));
      document.head.append(s);
    }).catch((error) => {
      mammothLoading = null;
      throw error;
    });
  }
  if (!mammothLoading) {
    mammothLoading = import("mammoth")
      .then((mod) => mod.default || mod)
      .catch((error) => {
        mammothLoading = null;
        throw new Error(
          `mammoth is not available (${error?.message || error}). Load libs/mammoth.browser.js or pass { mammoth }.`,
        );
      });
  }
  return mammothLoading;
}

/**
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {{ mammoth?: any }} [opts]
 * @returns {Promise<{ markdown: string, messages: object[] }>}
 */
export async function docxToMarkdown(bytes, opts = {}) {
  const api = await resolveMammoth(opts.mammoth);
  const result = await api.convertToMarkdown(toMammothInput(bytes));
  return {
    markdown: String(result?.value || "").replace(/\r\n/g, "\n"),
    messages: Array.isArray(result?.messages) ? result.messages : [],
  };
}

/**
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {{ mammoth?: any }} [opts]
 * @returns {Promise<{ html: string, messages: object[] }>}
 */
export async function docxToHtml(bytes, opts = {}) {
  const api = await resolveMammoth(opts.mammoth);
  const result = await api.convertToHtml(toMammothInput(bytes));
  return {
    html: String(result?.value || ""),
    messages: Array.isArray(result?.messages) ? result.messages : [],
  };
}

/**
 * Suggested `.md` name when saving an imported Word file.
 * `Lecture.docx` → `Lecture.md`
 */
export function suggestMarkdownNameFromDocx(docxName) {
  const base = String(docxName || "document").replace(/^.*[\\/]/, "");
  const stem = base.replace(/\.docx$/i, "") || "document";
  return `${stem}.md`;
}

/**
 * Build a minimal .docx (UTF-8 paragraphs) from Markdown-ish text.
 * Supports ATX h1–h3 and blank-line paragraphs; everything else is a paragraph.
 * @param {string} markdown
 * @param {{ title?: string }} [opts]
 * @returns {Uint8Array}
 */
export function markdownToDocx(markdown, opts = {}) {
  const blocks = markdownToDocxBlocks(String(markdown || "").replace(/\r\n/g, "\n"));
  if (opts.title && !blocks.some((b) => b.type === "h1")) {
    blocks.unshift({ type: "h1", text: String(opts.title) });
  }
  if (!blocks.length) blocks.push({ type: "p", text: "" });
  const documentXml = buildDocumentXml(blocks);
  return zipStore({
    "[Content_Types].xml": CONTENT_TYPES,
    "_rels/.rels": ROOT_RELS,
    "word/document.xml": documentXml,
    "word/_rels/document.xml.rels": DOC_RELS,
  });
}

/** @param {string} md */
export function markdownToDocxBlocks(md) {
  const parts = String(md || "")
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  /** @type {{ type: "h1"|"h2"|"h3"|"p", text: string }[]} */
  const blocks = [];
  for (const part of parts) {
    const heading = part.match(/^(#{1,3})\s+(.+)$/s);
    if (heading && !part.includes("\n")) {
      const level = /** @type {"h1"|"h2"|"h3"} */ (`h${heading[1].length}`);
      blocks.push({ type: level, text: stripInline(heading[2]) });
      continue;
    }
    blocks.push({ type: "p", text: stripInline(part.replace(/\n/g, " ")) });
  }
  return blocks;
}

function stripInline(text) {
  return String(text || "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .trim();
}

function toArrayBuffer(bytes) {
  if (bytes instanceof ArrayBuffer) return bytes;
  if (bytes?.buffer instanceof ArrayBuffer) {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  throw new Error("docx import needs an ArrayBuffer or Uint8Array.");
}

/** Node mammoth wants `buffer`; browser build wants `arrayBuffer`. */
function toMammothInput(bytes) {
  const arrayBuffer = toArrayBuffer(bytes);
  if (typeof Buffer !== "undefined") {
    return { buffer: Buffer.from(new Uint8Array(arrayBuffer)) };
  }
  return { arrayBuffer };
}

function xmlEscape(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDocumentXml(blocks) {
  const body = blocks
    .map((b) => {
      if (b.type === "h1") return `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(b.text)}</w:t></w:r></w:p>`;
      if (b.type === "h2") return `<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(b.text)}</w:t></w:r></w:p>`;
      if (b.type === "h3") return `<w:p><w:pPr><w:pStyle w:val="Heading3"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(b.text)}</w:t></w:r></w:p>`;
      return `<w:p><w:r><w:t xml:space="preserve">${xmlEscape(b.text)}</w:t></w:r></w:p>`;
    })
    .join("");
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body}<w:sectPr/></w:body></w:document>`
  );
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
</Relationships>`;

/* --- store-only ZIP (no compression) --- */

export function zipStore(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = typeof content === "string" ? encoder.encode(content) : content;
    const crc = crc32(data);
    const local = concat(
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(data.length),
      u32(data.length),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      data,
    );
    locals.push(local);
    centrals.push(
      concat(
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(crc),
        u32(data.length),
        u32(data.length),
        u16(nameBytes.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        nameBytes,
      ),
    );
    offset += local.length;
  }
  const central = concat(...centrals);
  const end = concat(
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(centrals.length),
    u16(centrals.length),
    u32(central.length),
    u32(offset),
    u16(0),
  );
  return concat(...locals, central, end);
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function u16(n) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, true);
  return b;
}

function u32(n) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n >>> 0, true);
  return b;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Keep TextDecoder referenced so bundlers don't drop UTF-8 intent in Electron.
void TEXT_DECODER;
