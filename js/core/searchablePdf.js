/**
 * "Save as searchable PDF": invisible text (Tr 3) placed from cache word boxes.
 * Boxes are normalised 0–1 on the unrotated page, origin top-left. They are mapped
 * through the CropBox (intersected with the MediaBox). Width is fitted with Tz.
 * Callers skip pages that already have a text layer.
 */

/** Intersection of CropBox and MediaBox as [x1, y1, x2, y2], origin bottom-left. */
export function cropIntersection(media, crop) {
  const m = media || crop;
  const c = crop || media;
  if (!m) return [0, 0, 0, 0];
  const mx1 = Math.min(m.x, m.x + m.width);
  const my1 = Math.min(m.y, m.y + m.height);
  const mx2 = Math.max(m.x, m.x + m.width);
  const my2 = Math.max(m.y, m.y + m.height);
  const cx1 = Math.min(c.x, c.x + c.width);
  const cy1 = Math.min(c.y, c.y + c.height);
  const cx2 = Math.max(c.x, c.x + c.width);
  const cy2 = Math.max(c.y, c.y + c.height);
  const x1 = Math.max(mx1, cx1);
  const y1 = Math.max(my1, cy1);
  const x2 = Math.min(mx2, cx2);
  const y2 = Math.min(my2, cy2);
  if (x2 - x1 < 1 || y2 - y1 < 1) return [mx1, my1, mx2, my2];
  return [x1, y1, x2, y2];
}

/**
 * One cache word → a PDF-user-space rect (unrotated, origin bottom-left).
 * `y` is the bottom of the box, the text baseline.
 */
export function wordPdfRect(word, crop) {
  const text = String(word?.[0] || "");
  const nx0 = Number(word?.[1]);
  const ny0 = Number(word?.[2]);
  const nx1 = Number(word?.[3]);
  const ny1 = Number(word?.[4]);
  const [x1, y1, x2, y2] = crop || [0, 0, 0, 0];
  const cw = x2 - x1;
  const ch = y2 - y1;
  if (!text || !(cw > 0) || !(ch > 0) || ![nx0, ny0, nx1, ny1].every(Number.isFinite)) {
    return { text: "", x: 0, y: 0, width: 0, height: 0 };
  }
  const left = x1 + Math.min(nx0, nx1) * cw;
  const right = x1 + Math.max(nx0, nx1) * cw;
  const top = y2 - Math.min(ny0, ny1) * ch;
  const bottom = y2 - Math.max(ny0, ny1) * ch;
  return { text, x: left, y: bottom, width: Math.max(0, right - left), height: Math.max(0, top - bottom) };
}

/** Tz percentage that makes `naturalWidth` match the word box. Clamped so a bad box can't explode. */
export function horizontalScale(naturalWidth, boxWidth) {
  if (!(naturalWidth > 0) || !(boxWidth > 0)) return 100;
  const tz = (boxWidth / naturalWidth) * 100;
  return Math.round(Math.min(1000, Math.max(10, tz)) * 100) / 100;
}

function setHorizontalScaling(PDFLib, percent) {
  return PDFLib.PDFOperator.of(PDFLib.PDFOperatorNames.SetTextHorizontalScaling, [PDFLib.PDFNumber.of(percent)]);
}

/**
 * Draw invisible text for `pageWords` (`{ "1": [[text, x0, y0, x1, y1], ...] }`).
 * Returns `{ bytes, pagesPlaced }`.
 */
export async function addInvisibleOcrText(pdfBytes, pageWords, PDFLib) {
  const doc = await PDFLib.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
  const pages = doc.getPages();
  let pagesPlaced = 0;
  for (const [key, words] of Object.entries(pageWords || {})) {
    const index = Number(key) - 1;
    const page = pages[index];
    if (!page || !Array.isArray(words) || !words.length) continue;
    let media;
    let crop;
    try {
      media = page.getMediaBox();
    } catch {
      media = null;
    }
    try {
      crop = page.getCropBox();
    } catch {
      crop = media;
    }
    const box = cropIntersection(media, crop);
    const ops = [
      PDFLib.pushGraphicsState(),
      PDFLib.beginText(),
      PDFLib.setTextRenderingMode(PDFLib.TextRenderingMode.Invisible),
    ];
    let placed = 0;
    for (const word of words) {
      const rect = wordPdfRect(word, box);
      if (!rect.text || rect.height < 0.4 || rect.width < 0.4) continue;
      let natural = 0;
      try {
        natural = font.widthOfTextAtSize(rect.text, rect.height);
      } catch {
        continue;
      }
      if (!(natural > 0)) continue;
      let encoded;
      try {
        encoded = font.encodeText(rect.text);
      } catch {
        continue;
      }
      ops.push(
        PDFLib.setFontAndSize(font.name, rect.height),
        setHorizontalScaling(PDFLib, horizontalScale(natural, rect.width)),
        PDFLib.setTextMatrix(1, 0, 0, 1, rect.x, rect.y),
        PDFLib.showText(encoded),
      );
      placed += 1;
    }
    ops.push(PDFLib.endText(), PDFLib.popGraphicsState());
    if (!placed) continue;
    page.pushOperators(...ops);
    pagesPlaced += 1;
  }
  const bytes = await doc.save();
  return { bytes, pagesPlaced };
}
