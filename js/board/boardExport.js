/**
 * Build a single PDF from a board: every PDF object (baked by the caller's full-fidelity
 * single-document exporter) followed by one "paper" page holding the freeform items.
 */

const PAPER_MARGIN = 36;
/** PDF user-space limit per page side (points). */
const MAX_PAGE_SIDE = 14400;

/**
 * Lay freeform items out on one page: bounding box + margin, items shifted into page points
 * (top-left origin, like page annotations). Oversized boards are scaled down to fit.
 * @returns {{ width: number, height: number, annotations: object[] } | null}
 */
export function layoutPaperPage(items) {
  const list = (items || []).filter(Boolean);
  if (!list.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of list) {
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + (item.w || 0));
    maxY = Math.max(maxY, item.y + (item.h || 0));
    for (const p of item.points || []) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  const rawW = maxX - minX + PAPER_MARGIN * 2;
  const rawH = maxY - minY + PAPER_MARGIN * 2;
  const s = Math.min(1, MAX_PAGE_SIDE / Math.max(rawW, rawH, 1));
  const tx = (v) => (v - minX + PAPER_MARGIN) * s;
  const ty = (v) => (v - minY + PAPER_MARGIN) * s;
  const annotations = list.map((item) => {
    const ann = {
      ...item,
      page: 1,
      x: tx(item.x),
      y: ty(item.y),
      w: (item.w || 0) * s,
      h: (item.h || 0) * s,
    };
    if (Array.isArray(item.points)) ann.points = item.points.map((p) => ({ ...p, x: tx(p.x), y: ty(p.y) }));
    if (item.fontSize) ann.fontSize = item.fontSize * s;
    if (item.stroke) ann.stroke = item.stroke * s;
    return ann;
  });
  return {
    width: Math.max(72, Math.ceil(rawW * s)),
    height: Math.max(72, Math.ceil(rawH * s)),
    annotations,
  };
}

/**
 * Register form fields that arrived via copyPages. pdf-lib copies the widgets (and their
 * parent field dicts) but not the AcroForm /Fields entry, which leaves them unfillable.
 */
function adoptCopiedFormFields(out, pages) {
  const { PDFName, PDFDict, PDFArray, PDFRef } = PDFLib;
  let acroForm = null;
  const seen = new Set();
  for (const page of pages) {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i += 1) {
      let ref = annots.get(i);
      let dict = out.context.lookup(ref);
      if (!(dict instanceof PDFDict)) continue;
      if (String(dict.get(PDFName.of("Subtype"))) !== "/Widget") continue;
      let parent = dict.get(PDFName.of("Parent"));
      while (parent instanceof PDFRef) {
        ref = parent;
        dict = out.context.lookup(ref);
        parent = dict instanceof PDFDict ? dict.get(PDFName.of("Parent")) : null;
      }
      if (!(ref instanceof PDFRef) || seen.has(ref.toString())) continue;
      seen.add(ref.toString());
      acroForm ||= out.getForm().acroForm;
      acroForm.addField(ref);
    }
  }
}

async function appendPdf(out, bytes) {
  const { PDFDocument } = PDFLib;
  const src = await PDFDocument.load(bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes);
  const pages = await out.copyPages(src, src.getPageIndices());
  pages.forEach((p) => out.addPage(p));
  try {
    adoptCopiedFormFields(out, pages);
  } catch (err) {
    console.warn("Board export: form fields not re-registered", err);
  }
  return pages.length;
}

/**
 * @param {object} board
 * @param {object} opts
 * @param {(col: object) => Promise<{ bytes: Uint8Array, formFieldCount?: number }>} opts.buildColumnBytes
 * @param {(paper: { width: number, height: number, annotations: object[] }) => Promise<{ bytes: Uint8Array, formFieldCount?: number }>} opts.buildPaperBytes
 * @returns {Promise<{ bytes: Uint8Array, formFieldCount: number, skipped: string[] }>}
 */
export async function buildBoardPdfBytes(board, { buildColumnBytes, buildPaperBytes }) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const out = await PDFDocument.create();
  let copied = 0;
  let formFieldCount = 0;
  const skipped = [];

  for (const col of board.columns || []) {
    if (!col.pdfBytes) continue;
    try {
      const built = await buildColumnBytes(col);
      copied += await appendPdf(out, built.bytes);
      formFieldCount += built.formFieldCount || 0;
    } catch (err) {
      console.warn("Board export skip PDF", col.pdfName, err);
      skipped.push(col.pdfName || "PDF");
    }
  }

  const paper = layoutPaperPage(board.items);
  if (paper) {
    try {
      const built = await buildPaperBytes(paper);
      copied += await appendPdf(out, built.bytes);
      formFieldCount += built.formFieldCount || 0;
    } catch (err) {
      console.warn("Board export skip paper page", err);
      skipped.push("board paper");
    }
  }

  if (!copied) {
    if (skipped.length) throw new Error(`Could not export: ${skipped.join(", ")}.`);
    const page = out.addPage([612, 792]);
    const font = await out.embedFont(StandardFonts.Helvetica);
    page.drawText("Empty board", { x: 72, y: 720, size: 18, font, color: rgb(0.2, 0.2, 0.2) });
    page.drawText("Add PDFs or draw on the paper, then Save again.", {
      x: 72,
      y: 690,
      size: 12,
      font,
      color: rgb(0.4, 0.4, 0.4),
    });
  }

  const bytes = await out.save();
  return { bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), formFieldCount, skipped };
}
