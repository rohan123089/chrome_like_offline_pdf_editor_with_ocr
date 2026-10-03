/**
 * Secure redaction: burn pages that contain redact boxes to images so
 * underlying text/images are not recoverable from the exported PDF.
 */
import { effectiveRotation } from "./rotation.js";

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
 * Annotations to draw into a flattened copy. Redacts are burned separately, so they are dropped.
 * Stickers: "covers" keeps those still covering content, "reveal"/"omit" drop them all,
 * anything else (e.g. "keep") keeps them all.
 */
export function annotationsForFlatExport(annotations, stickerExport = "omit") {
  return (annotations || []).filter((a) => {
    if (a?.type === "redact") return false;
    if (a?.type === "sticker") {
      if (stickerExport === "omit" || stickerExport === "reveal") return false;
      if (stickerExport === "covers" && a.covered === false) return false;
    }
    return true;
  });
}

async function renderPageWithRedacts(pdfJsDoc, pageNumber, pageAnns, scale, rotation) {
  const pdfJsPage = await pdfJsDoc.getPage(pageNumber);
  const viewport = pdfJsPage.getViewport({ scale, rotation: effectiveRotation(pdfJsPage, rotation) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext("2d");
  await pdfJsPage.render({ canvasContext: ctx, viewport }).promise;
  if (pageAnns?.length) {
    ctx.fillStyle = "#111827";
    for (const ann of pageAnns) {
      const x = Number(ann._burnX ?? ann.x);
      const y = Number(ann._burnY ?? ann.y);
      const w = Number(ann._burnW ?? ann.w);
      const h = Number(ann._burnH ?? ann.h);
      ctx.fillRect(x, y, Math.max(1, w), Math.max(1, h));
    }
  }
  const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
  const jpgBytes = new Uint8Array(await (await fetch(dataUrl)).arrayBuffer());
  return { jpgBytes, width: canvas.width, height: canvas.height };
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

  const { PDFDocument } = PDFLib;
  const pagesWithRedact = new Set(redactAnns.map((a) => a.page));

  let output = null;
  let replaceOnly = true;
  try {
    output = await PDFDocument.load(pdfBytes.slice(0));
  } catch {
    // Encrypted or unreadable streams — rebuild every page via pdf.js (never ignoreEncryption).
    replaceOnly = false;
    output = await PDFDocument.create();
  }

  if (!replaceOnly) {
    const total = pdfJsDoc.numPages;
    for (let pageNumber = 1; pageNumber <= total; pageNumber += 1) {
      const pageAnns = redactAnns.filter((a) => a.page === pageNumber);
      const pdfJsPage = await pdfJsDoc.getPage(pageNumber);
      const baseViewport = pdfJsPage.getViewport({ scale: 1, rotation: effectiveRotation(pdfJsPage, rotation) });
      const { jpgBytes } = await renderPageWithRedacts(
        pdfJsDoc,
        pageNumber,
        pageAnns,
        scale,
        rotation,
      );
      const image = await output.embedJpg(jpgBytes);
      const page = output.addPage([baseViewport.width, baseViewport.height]);
      page.drawImage(image, {
        x: 0,
        y: 0,
        width: baseViewport.width,
        height: baseViewport.height,
      });
    }
    return output.save({ addDefaultPage: false });
  }

  const sorted = [...pagesWithRedact].sort((a, b) => a - b);
  for (const pageNumber of sorted) {
    const pageAnns = redactAnns.filter((a) => a.page === pageNumber);
    const { jpgBytes } = await renderPageWithRedacts(
      pdfJsDoc,
      pageNumber,
      pageAnns,
      scale,
      rotation,
    );
    const image = await output.embedJpg(jpgBytes);
    const pageIndex = pageNumber - 1;
    // The burned image is in view orientation (page /Rotate applied), so the replacement page
    // takes the rotated size and no /Rotate of its own.
    const pdfJsPage = await pdfJsDoc.getPage(pageNumber);
    const { width, height } = pdfJsPage.getViewport({ scale: 1, rotation: effectiveRotation(pdfJsPage, rotation) });
    output.removePage(pageIndex);
    const newPage = output.insertPage(pageIndex, [width, height]);
    newPage.drawImage(image, { x: 0, y: 0, width, height });
  }

  return output.save({ addDefaultPage: false });
}
