/**
 * Secure redaction: burn pages that contain redact boxes to images so
 * underlying text/images are not recoverable from the exported PDF.
 */

/**
 * Prepare redact annotations for burn given editor zoom.
 * Converts CSS-pixel annotation boxes (at editorZoom) into canvas pixels at burnScale.
 */
export function scaleRedactAnnsForBurn(annotations, editorZoom, burnScale) {
  const factor = burnScale / Math.max(editorZoom || 1, 0.01);
  return (annotations || [])
    .filter((a) => a.type === "redact")
    .map((a) => ({
      ...a,
      _burnX: a.x * factor,
      _burnY: a.y * factor,
      _burnW: a.w * factor,
      _burnH: a.h * factor,
    }));
}

/**
 * @param {object} opts
 * @param {ArrayBuffer|Uint8Array} opts.pdfBytes
 * @param {*} opts.pdfJsDoc pdf.js document
 * @param {Array} opts.annotations redact anns with optional _burn* canvas coords
 * @param {number} [opts.scale=2]
 * @param {number} [opts.rotation=0]
 * @param {*} opts.PDFLib
 * @returns {Promise<Uint8Array>}
 */
export async function burnRedactedPages({
  pdfBytes,
  pdfJsDoc,
  annotations,
  scale = 2,
  rotation = 0,
  PDFLib,
}) {
  const redactAnns = (annotations || []).filter((a) => a.type === "redact");
  if (!redactAnns.length) {
    return pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  }

  const pagesWithRedact = [...new Set(redactAnns.map((a) => a.page))].sort((a, b) => a - b);
  const { PDFDocument } = PDFLib;
  const output = await PDFDocument.load(pdfBytes.slice(0), { ignoreEncryption: true });

  for (const pageNumber of pagesWithRedact) {
    const pageAnns = redactAnns.filter((a) => a.page === pageNumber);
    const pdfJsPage = await pdfJsDoc.getPage(pageNumber);
    const viewport = pdfJsPage.getViewport({ scale, rotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    await pdfJsPage.render({ canvasContext: ctx, viewport }).promise;

    ctx.fillStyle = "#111827";
    for (const ann of pageAnns) {
      const x = Number(ann._burnX ?? ann.x);
      const y = Number(ann._burnY ?? ann.y);
      const w = Number(ann._burnW ?? ann.w);
      const h = Number(ann._burnH ?? ann.h);
      ctx.fillRect(x, y, Math.max(1, w), Math.max(1, h));
    }

    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    const jpgBytes = await (await fetch(dataUrl)).arrayBuffer();
    const image = await output.embedJpg(jpgBytes);
    const pageIndex = pageNumber - 1;
    const oldPage = output.getPage(pageIndex);
    const { width, height } = oldPage.getSize();
    output.removePage(pageIndex);
    const newPage = output.insertPage(pageIndex, [width, height]);
    newPage.drawImage(image, { x: 0, y: 0, width, height });
  }

  return output.save();
}
