import { rewritePdfPages, planFromOrder, planInsertBlankAfter, planDelete, planDuplicate } from "./pagePlan.js";

export async function mergePdfs(files) {
  const out = await PDFLib.PDFDocument.create();
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = await out.copyPages(doc, doc.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return out.save();
}

export async function splitPdfByRanges(pdfBytes, ranges) {
  const src = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const outputs = [];
  for (const range of ranges) {
    const out = await PDFLib.PDFDocument.create();
    const indices = [];
    for (let i = range.start; i <= range.end; i += 1) indices.push(i);
    const pages = await out.copyPages(src, indices);
    pages.forEach((p) => out.addPage(p));
    outputs.push(await out.save());
  }
  return outputs;
}

/** In place (same page objects), so the outline, links and form fields keep their pages. */
export async function reorderPdf(pdfBytes, order) {
  return rewritePdfPages(PDFLib, pdfBytes, planFromOrder(order));
}

function formatPageNumberText(idx, total, options = {}) {
  const n = idx + 1;
  const prefix = options.prefix || "";
  const suffix = options.suffix || "";
  const format = options.format || "n";
  let core = String(n);
  if (format === "page-n") core = `Page ${n}`;
  else if (format === "n-of-N") core = `${n} / ${total}`;
  return `${prefix}${core}${suffix}`;
}

function pageNumberAnchor(width, height, textWidth, options = {}) {
  const margin = Number.isFinite(options.margin) ? options.margin : 24;
  const size = options.size ?? 11;
  const position = options.position || "bottom-right";
  let x = margin;
  let y = margin;
  if (position.startsWith("bottom")) y = margin;
  else y = Math.max(margin, height - margin - size);
  if (position.endsWith("left")) x = margin;
  else if (position.endsWith("center")) x = Math.max(margin, (width - textWidth) / 2);
  else x = Math.max(margin, width - margin - textWidth);
  return { x, y };
}

export async function addPageNumbers(pdfBytes, options = {}) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length;
  const size = options.size ?? 11;
  pages.forEach((page, idx) => {
    const { width, height } = page.getSize();
    const text = formatPageNumberText(idx, total, options);
    const textWidth = font.widthOfTextAtSize(text, size);
    const anchor =
      Number.isFinite(options.x) && Number.isFinite(options.y)
        ? { x: options.x, y: options.y }
        : pageNumberAnchor(width, height, textWidth, { ...options, size });
    page.drawText(text, {
      x: anchor.x,
      y: anchor.y,
      size,
      font,
      color: PDFLib.rgb(0.3, 0.3, 0.3),
      opacity: 0.9,
    });
  });
  return doc.save();
}

function formatBatesText(idx, options = {}) {
  const start = Number.isFinite(options.start) ? Number(options.start) : 1;
  const pad = Math.max(0, Math.min(12, Number(options.pad) || 0));
  let n = String(start + idx);
  if (pad > 0) n = n.padStart(pad, "0");
  return `${options.prefix || ""}${n}${options.suffix || ""}`;
}

/**
 * Bates numbering: PREFIX + padded sequential number + SUFFIX on every page.
 */
export async function addBatesNumbers(pdfBytes, options = {}) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const pages = doc.getPages();
  const size = options.size ?? 10;
  pages.forEach((page, idx) => {
    const { width, height } = page.getSize();
    const text = formatBatesText(idx, options);
    const textWidth = font.widthOfTextAtSize(text, size);
    const anchor = pageNumberAnchor(width, height, textWidth, {
      position: options.position || "bottom-right",
      margin: options.margin ?? 20,
      size,
    });
    page.drawText(text, {
      x: anchor.x,
      y: anchor.y,
      size,
      font,
      color: PDFLib.rgb(0.2, 0.2, 0.25),
      opacity: 0.95,
    });
  });
  return doc.save();
}

export async function rotatePages(pdfBytes, oneIndexedPages, deltaDegrees = 90) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const delta = Number(deltaDegrees) || 90;
  const targets = new Set(
    [...new Set(oneIndexedPages)]
      .map((p) => p - 1)
      .filter((idx) => idx >= 0 && idx < doc.getPageCount()),
  );
  for (const idx of targets) {
    const page = doc.getPage(idx);
    const current = page.getRotation().angle || 0;
    const next = ((current + delta) % 360 + 360) % 360;
    page.setRotation(PDFLib.degrees(next));
  }
  return doc.save();
}

async function pageSizes(pdfBytes) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  return doc.getPages().map((p) => {
    const { width, height } = p.getSize();
    return [width, height];
  });
}

export async function insertBlankAfterPages(pdfBytes, oneIndexedPages) {
  const sizes = await pageSizes(pdfBytes);
  const count = sizes.length;
  const targets = oneIndexedPages.filter((p) => p >= 1 && p <= count);
  const after = targets.length ? targets : [count];
  return rewritePdfPages(PDFLib, pdfBytes, planInsertBlankAfter(count, after, (p) => sizes[p - 1] || [612, 792]));
}

export async function deletePages(pdfBytes, oneIndexedPages) {
  const sizes = await pageSizes(pdfBytes);
  const total = sizes.length;
  const unique = [...new Set(oneIndexedPages)]
    .map((p) => Number(p))
    .filter((p) => Number.isFinite(p) && p >= 1 && p <= total);
  if (unique.length >= total) {
    throw new Error("Cannot delete all pages. Keep at least one page in the document.");
  }
  return rewritePdfPages(PDFLib, pdfBytes, planDelete(total, unique));
}

/** Copies go after the last page (Doc Ops "duplicate" contract). */
export async function duplicatePages(pdfBytes, oneIndexedPages) {
  const total = (await pageSizes(pdfBytes)).length;
  return rewritePdfPages(PDFLib, pdfBytes, planDuplicate(total, oneIndexedPages, { atEnd: true }));
}

export async function appendPdfsToBase(basePdfBytes, files) {
  const base = await PDFLib.PDFDocument.load(basePdfBytes, { ignoreEncryption: true, updateMetadata: false });
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = await base.copyPages(doc, doc.getPageIndices());
    pages.forEach((p) => base.addPage(p));
  }
  return base.save({ useObjectStreams: false, addDefaultPage: false });
}

export async function splitPdfIntoSinglePagePdfs(pdfBytes) {
  const src = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const n = src.getPageCount();
  const outputs = [];
  for (let i = 0; i < n; i += 1) {
    const out = await PDFLib.PDFDocument.create();
    const [page] = await out.copyPages(src, [i]);
    out.addPage(page);
    outputs.push(await out.save());
  }
  return outputs;
}
