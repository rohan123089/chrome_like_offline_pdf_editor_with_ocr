/**
 * Text of a PDF, page by page, without a window: Kula's own PDFium (libs/pdfium) run in Node.
 * Scanned pages have no text layer; those come from Kula's shared OCR cache when it has the file,
 * otherwise they are reported as `needsOcr` so the caller can say so instead of silently skipping.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

let apiP = null;
function libsDir() {
  const candidates = [path.join(__dirname, "..", "..", "libs", "pdfium")];
  try { if (process.resourcesPath) candidates.push(path.join(process.resourcesPath, "app", "libs", "pdfium")); } catch {}
  return candidates.find((d) => fs.existsSync(path.join(d, "pdfium.wasm")));
}

function loadPdfium() {
  if (apiP) return apiP;
  apiP = (async () => {
    const dir = libsDir();
    if (!dir) throw new Error("PDFium files not found");
    // pdfium.js is an ES module in a package without "type": "module"; load it through a temp .mjs copy.
    const tmp = path.join(require("node:os").tmpdir(), "kula-pdfium");
    fs.mkdirSync(tmp, { recursive: true });
    const src = path.join(dir, "pdfium.js");
    const copy = path.join(tmp, `pdfium-${fs.statSync(src).size}.mjs`);
    if (!fs.existsSync(copy)) fs.copyFileSync(src, copy);
    const { init } = await import(pathToFileURL(copy).href);
    const api = await init({ wasmBinary: fs.readFileSync(path.join(dir, "pdfium.wasm")) });
    api.PDFiumExt_Init();
    return api;
  })();
  return apiP;
}

function ocrCachePages(sha) {
  try {
    const base = process.env.LOCALAPPDATA || path.join(require("node:os").homedir(), "AppData", "Local");
    const f = path.join(base, "SharedOCR", "v1", sha.slice(0, 2), `${sha}.json`);
    const data = JSON.parse(fs.readFileSync(f, "utf8"));
    const out = {};
    for (const [n, p] of Object.entries(data.pages || {})) if (typeof p?.text === "string") out[Number(n)] = p.text;
    return out;
  } catch { return null; }
}

/** @returns {{ pages: string[], pageCount: number, needsOcr: number, fromOcrCache: number }} */
async function extractPdfText(absPath, { maxPages = 2000 } = {}) {
  const bytes = fs.readFileSync(absPath);
  const api = await loadPdfium();
  const mod = api.pdfium;
  const filePtr = mod.wasmExports.malloc(bytes.length);
  mod.HEAPU8.set(bytes, filePtr);
  const doc = api.FPDF_LoadMemDocument(filePtr, bytes.length, "");
  if (!doc) { mod.wasmExports.free(filePtr); throw new Error("Could not open PDF (encrypted or damaged)"); }
  const pages = [];
  try {
    const count = Math.min(api.FPDF_GetPageCount(doc), maxPages);
    for (let i = 0; i < count; i++) {
      const page = api.FPDF_LoadPage(doc, i);
      let text = "";
      if (page) {
        const tp = api.FPDFText_LoadPage(page);
        const n = tp ? api.FPDFText_CountChars(tp) : 0;
        if (n > 0) {
          const buf = mod.wasmExports.malloc((n + 1) * 2);
          api.FPDFText_GetText(tp, 0, n, buf);
          text = mod.UTF16ToString(buf).replace(/\r\n?/g, "\n");
          mod.wasmExports.free(buf);
        }
        if (tp) api.FPDFText_ClosePage(tp);
        api.FPDF_ClosePage(page);
      }
      pages.push(text);
    }
  } finally {
    api.FPDF_CloseDocument(doc);
    mod.wasmExports.free(filePtr);
  }
  let needsOcr = 0, fromOcrCache = 0;
  if (pages.some((t) => t.replace(/\s/g, "").length < 25)) {
    const cached = ocrCachePages(crypto.createHash("sha256").update(bytes).digest("hex"));
    pages.forEach((t, i) => {
      if (t.replace(/\s/g, "").length >= 25) return;
      const c = cached?.[i + 1];
      if (c && c.replace(/\s/g, "").length >= 25) { pages[i] = c; fromOcrCache++; } else needsOcr++;
    });
  }
  return { pages, pageCount: pages.length, needsOcr, fromOcrCache };
}

/** One string for the mirror: pages joined by a form feed so Claude can tell where a page ends. */
const joinPages = (pages) => pages.map((t) => t.trim()).join("\f");

module.exports = { extractPdfText, joinPages };
