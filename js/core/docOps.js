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

export async function reorderPdf(pdfBytes, order) {
  const src = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const out = await PDFLib.PDFDocument.create();
  const pages = await out.copyPages(src, order);
  pages.forEach((p) => out.addPage(p));
  return out.save();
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

export async function insertBlankAfterPages(pdfBytes, oneIndexedPages) {
  const src = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const out = await PDFLib.PDFDocument.create();
  const targets = new Set(oneIndexedPages.filter((p) => p >= 1 && p <= src.getPageCount()));
  const count = src.getPageCount();
  for (let i = 0; i < count; i += 1) {
    const [copied] = await out.copyPages(src, [i]);
    out.addPage(copied);
    if (targets.has(i + 1)) {
      const { width, height } = src.getPage(i).getSize();
      out.addPage([width, height]);
    }
  }
  if (!targets.size) {
    const last = src.getPage(Math.max(0, count - 1));
    const { width, height } = last ? last.getSize() : { width: 612, height: 792 };
    out.addPage([width, height]);
  }
  return out.save();
}

export async function deletePages(pdfBytes, oneIndexedPages) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const total = doc.getPageCount();
  const unique = [...new Set(oneIndexedPages)]
    .map((p) => Number(p))
    .filter((p) => Number.isFinite(p) && p >= 1 && p <= total);
  if (!unique.length) return doc.save({ addDefaultPage: false });
  if (unique.length >= total) {
    throw new Error("Cannot delete all pages. Keep at least one page in the document.");
  }
  const descending = unique.sort((a, b) => b - a);
  descending.forEach((p) => {
    const idx = p - 1;
    if (idx >= 0 && idx < doc.getPageCount()) doc.removePage(idx);
  });
  return doc.save({ addDefaultPage: false });
}

export async function duplicatePages(pdfBytes, oneIndexedPages) {
  const src = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const out = await PDFLib.PDFDocument.create();
  const all = await out.copyPages(src, src.getPageIndices());
  all.forEach((p) => out.addPage(p));
  const toCopy = oneIndexedPages.map((p) => p - 1).filter((idx) => idx >= 0 && idx < src.getPageCount());
  if (toCopy.length) {
    const dup = await out.copyPages(src, toCopy);
    dup.forEach((p) => out.addPage(p));
  }
  return out.save();
}

export async function appendPdfsToBase(basePdfBytes, files) {
  const base = await PDFLib.PDFDocument.load(basePdfBytes, { ignoreEncryption: true });
  const out = await PDFLib.PDFDocument.create();
  const first = await out.copyPages(base, base.getPageIndices());
  first.forEach((p) => out.addPage(p));
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const doc = await PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = await out.copyPages(doc, doc.getPageIndices());
    pages.forEach((p) => out.addPage(p));
  }
  return out.save();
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
