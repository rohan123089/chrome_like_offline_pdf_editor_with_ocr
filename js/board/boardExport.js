/**

 * Build a single PDF from all board PDF objects (concatenated pages + burned page annotations).

 * Freeform paper items stay editable in session; a summary page notes their count.

 */



function hexToRgb(hex, fallback = { r: 0.1, g: 0.1, b: 0.1 }) {

  const m = String(hex || "").match(/^#?([0-9a-f]{6})$/i);

  if (!m) return fallback;

  const n = parseInt(m[1], 16);

  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };

}



/**

 * Burn simple page annotations onto a pdf-lib document using page-point coords (zoom=1).

 * Full fidelity remains in the board session; this is the vault/Save artifact.

 */

async function burnColumnAnnotations(outDoc, pageOffset, col, { rgb }) {

  const anns = col.annotations || [];

  if (!anns.length || !col.pdfDoc) return;

  for (const annotation of anns) {

    if (!annotation?.page || annotation.type === "sticker" || annotation.type === "sigfield") continue;

    const pageIndex = pageOffset + annotation.page - 1;

    if (pageIndex < 0 || pageIndex >= outDoc.getPageCount()) continue;

    const page = outDoc.getPage(pageIndex);

    let viewport;

    try {

      const pdfJsPage = await col.pdfDoc.getPage(annotation.page);

      viewport = pdfJsPage.getViewport({ scale: 1, rotation: col.rotation || 0 });

    } catch {

      continue;

    }

    const toPdf = (px, py) => {

      const pt = viewport.convertToPdfPoint(px, py);

      return { x: pt[0], y: pt[1] };

    };

    const bl = toPdf(annotation.x, annotation.y + annotation.h);

    const tr = toPdf(annotation.x + annotation.w, annotation.y);

    const x = Math.min(bl.x, tr.x);

    const y = Math.min(bl.y, tr.y);

    const w = Math.abs(tr.x - bl.x);

    const h = Math.abs(tr.y - bl.y);

    const color = hexToRgb(annotation.color);



    if (annotation.type === "highlight") {

      page.drawRectangle({

        x,

        y,

        width: w,

        height: h,

        color: rgb(color.r, color.g, color.b),

        opacity: annotation.opacity ?? 0.38,

      });

    } else if (annotation.type === "redact") {

      page.drawRectangle({

        x,

        y,

        width: w,

        height: h,

        color: rgb(color.r, color.g, color.b),

      });

    } else if (annotation.type === "text" || annotation.type === "note" || annotation.type === "changetext") {

      if (annotation.type === "note" || annotation.type === "changetext") {

        page.drawRectangle({

          x,

          y,

          width: w,

          height: h,

          color: rgb(1, 0.97, 0.7),

          opacity: 0.92,

        });

      }

      const text = String(annotation.text || "").slice(0, 500);

      if (text) {

        page.drawText(text, {

          x: x + 2,

          y: y + Math.max(4, h - (annotation.fontSize || 12)),

          size: Math.min(annotation.fontSize || 12, 24),

          color: rgb(color.r, color.g, color.b),

          maxWidth: Math.max(8, w - 4),

        });

      }

    } else if (annotation.type === "drawing" && Array.isArray(annotation.points) && annotation.points.length > 1) {

      for (let i = 1; i < annotation.points.length; i += 1) {

        const a = annotation.points[i - 1];

        const b = annotation.points[i];

        const pa = toPdf(a.x, a.y);

        const pb = toPdf(b.x, b.y);

        page.drawLine({

          start: pa,

          end: pb,

          thickness: Math.max(0.5, (annotation.stroke || 3) * 0.6),

          color: rgb(color.r, color.g, color.b),

        });

      }

    }

  }

}



export async function buildBoardPdfBytes(board) {

  const { PDFDocument, StandardFonts, rgb } = PDFLib;

  const out = await PDFDocument.create();

  let copied = 0;

  for (const col of board.columns || []) {

    if (!col.pdfBytes) continue;

    const pageOffset = out.getPageCount();

    try {

      const src = await PDFDocument.load(

        col.pdfBytes instanceof ArrayBuffer ? col.pdfBytes.slice(0) : col.pdfBytes,

        { ignoreEncryption: true },

      );

      const pages = await out.copyPages(src, src.getPageIndices());

      pages.forEach((p) => out.addPage(p));

      copied += pages.length;

      await burnColumnAnnotations(out, pageOffset, col, { rgb });

    } catch (err) {

      console.warn("Board export skip column", col.pdfName, err);

    }

  }

  if (!copied) {

    const page = out.addPage([612, 792]);

    const font = await out.embedFont(StandardFonts.Helvetica);

    page.drawText(board.name || "Empty board", { x: 72, y: 720, size: 18, font, color: rgb(0.2, 0.2, 0.2) });

    page.drawText("Add PDFs to this board, then Save again.", {

      x: 72,

      y: 690,

      size: 12,

      font,

      color: rgb(0.4, 0.4, 0.4),

    });

  } else if ((board.items || []).length) {

    const page = out.addPage([612, 792]);

    const font = await out.embedFont(StandardFonts.Helvetica);

    page.drawText("Board paper notes", { x: 72, y: 720, size: 16, font, color: rgb(0.15, 0.15, 0.15) });

    page.drawText(

      `${board.items.length} freeform item(s) live on the editable board (reopen Board to edit).`,

      { x: 72, y: 690, size: 11, font, color: rgb(0.35, 0.35, 0.35) },

    );

  }

  const bytes = await out.save();

  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

}


