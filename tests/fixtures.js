/** Shared PDF / canvas fixtures for browser tests. */

export async function makeSimplePdfBytes({ pages = 2, title = "Test PDF", mark = "" } = {}) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage([612, 792]);
    page.drawText(`${title} — page ${i + 1}${mark ? ` ${mark}` : ""}`, {
      x: 50,
      y: 720,
      size: 18,
      font,
      color: rgb(0.1, 0.1, 0.2),
    });
    page.drawText(`Line two on page ${i + 1}. The quick brown fox jumps.`, {
      x: 50,
      y: 680,
      size: 12,
      font,
      color: rgb(0.2, 0.2, 0.2),
    });
    if (mark) {
      page.drawRectangle({
        x: 50 + i * 40,
        y: 400,
        width: 80,
        height: 40,
        color: rgb(0.9, 0.2, 0.2),
      });
    }
  }
  return doc.save();
}

export async function makeFormPdfBytes() {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText("Fillable form sample", { x: 50, y: 740, size: 16, font, color: rgb(0, 0, 0) });
  const form = doc.getForm();
  const text = form.createTextField("form.text.sample");
  text.setText("Hello");
  text.addToPage(page, {
    x: 50,
    y: 680,
    width: 200,
    height: 24,
    borderWidth: 1,
    borderColor: rgb(0.2, 0.4, 0.9),
    font,
  });
  const check = form.createCheckBox("form.check.sample");
  check.check();
  check.addToPage(page, { x: 50, y: 640, width: 18, height: 18 });
  const sig = form.createTextField("sigreq.sample");
  sig.addToPage(page, {
    x: 50,
    y: 560,
    width: 220,
    height: 48,
    borderWidth: 1.5,
    borderColor: rgb(0.15, 0.4, 0.9),
    backgroundColor: rgb(0.95, 0.97, 1),
    font,
  });
  form.updateFieldAppearances(font);
  return doc.save();
}

export function paintCanvas(color, w = 80, h = 60) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  return canvas;
}

export function paintCanvasWithDot(baseColor, dotColor, x, y, w = 80, h = 60) {
  const canvas = paintCanvas(baseColor, w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = dotColor;
  ctx.fillRect(x, y, 10, 10);
  return canvas;
}

export function pngBlobFromColor(color = "#336699", w = 40, h = 30) {
  const canvas = paintCanvas(color, w, h);
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
}
