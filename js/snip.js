/**
 * Page → image (the Snip tool, "Copy page as image") and PDF text → Markdown note.
 * Region rects are in page points of the page as shown (rotation applied, zoom 1).
 */

import { effectiveRotation } from "./core/rotation.js";

const MAX_PX = 4096;

/** Product of CSS opacity from `node` up to (not including) `stop`. */
function chainOpacity(node, stop) {
  let alpha = 1;
  for (let n = node; n && n !== stop; n = n.parentElement) {
    const o = Number.parseFloat(getComputedStyle(n).opacity);
    if (Number.isFinite(o)) alpha *= o;
  }
  return alpha;
}

/**
 * Render part of a page (or all of it) to a canvas: the PDF page via pdf.js, then the
 * drawing canvases from the page's overlay on top, so ink and shapes come along.
 * @param {{ pdfDoc: any, pageNumber: number, rotation?: number, rect?: {x:number,y:number,w:number,h:number}|null,
 *   scale?: number, overlay?: HTMLElement|null, zoom?: number }} opts
 */
export async function renderPageRegion({ pdfDoc, pageNumber, rotation = 0, rect = null, scale = 3, overlay = null, zoom = 1 }) {
  const page = await pdfDoc.getPage(pageNumber);
  const rot = effectiveRotation(page, rotation);
  const base = page.getViewport({ scale: 1, rotation: rot });
  const area = rect
    ? {
        x: Math.max(0, rect.x),
        y: Math.max(0, rect.y),
        w: Math.min(base.width - Math.max(0, rect.x), rect.w),
        h: Math.min(base.height - Math.max(0, rect.y), rect.h),
      }
    : { x: 0, y: 0, w: base.width, h: base.height };
  if (!(area.w > 0 && area.h > 0)) throw new Error("That area is outside the page.");
  const s = Math.max(0.1, Math.min(scale, MAX_PX / area.w, MAX_PX / area.h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(area.w * s));
  canvas.height = Math.max(1, Math.round(area.h * s));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const viewport = page.getViewport({ scale: s, rotation: rot, offsetX: -area.x * s, offsetY: -area.y * s });
  await page.render({ canvasContext: ctx, viewport, intent: "print" }).promise;

  if (overlay?.isConnected && zoom > 0) {
    const o = overlay.getBoundingClientRect();
    for (const layer of overlay.querySelectorAll("canvas")) {
      const r = layer.getBoundingClientRect();
      if (!r.width || !r.height || !layer.width || !layer.height) continue;
      const x = ((r.left - o.left) / zoom - area.x) * s;
      const y = ((r.top - o.top) / zoom - area.y) * s;
      const w = (r.width / zoom) * s;
      const h = (r.height / zoom) * s;
      if (x > canvas.width || y > canvas.height || x + w < 0 || y + h < 0) continue;
      ctx.globalAlpha = chainOpacity(layer, overlay);
      ctx.drawImage(layer, x, y, w, h);
    }
    ctx.globalAlpha = 1;
  }
  return canvas;
}

export function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't make the image."))), "image/png");
  });
}

/** Put a PNG on the clipboard: Electron's native clipboard, else the async Clipboard API. */
export async function copyPngToClipboard(blob, api = null) {
  if (api?.clipboardWriteImage) {
    const res = await api.clipboardWriteImage(new Uint8Array(await blob.arrayBuffer()));
    if (res === false || res?.ok === false) throw new Error(res?.message || "The clipboard didn't take the image.");
    return;
  }
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
    throw new Error("This browser can't copy images. Use Save PNG instead.");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

function stem(pdfName) {
  return String(pdfName || "document").replace(/\.pdf$/i, "").replace(/[\\/:*?"<>|]+/g, " ").trim() || "document";
}

export function snipFileName(pdfName, page, stamp = new Date()) {
  const t = `${stamp.getHours()}`.padStart(2, "0") + `${stamp.getMinutes()}`.padStart(2, "0") + `${stamp.getSeconds()}`.padStart(2, "0");
  return `${stem(pdfName)} p${page} ${t}.png`;
}

export function textNoteName(pdfName) {
  return `${stem(pdfName)} - Text.md`;
}

/**
 * The PDF's text as an Obsidian note: one section per page, each heading a link that opens
 * the PDF at that page.
 * @param {string} pdfName
 * @param {{page:number, text:string}[]} pages
 */
export function pagesToMarkdown(pdfName, pages) {
  const file = String(pdfName || "document.pdf");
  const linkTarget = /\.pdf$/i.test(file) ? file : `${file}.pdf`;
  const out = [
    "---",
    "type: pdf-text",
    `source: "[[${linkTarget}]]"`,
    `pages: ${pages.length}`,
    "---",
    "",
    `# ${stem(file)}`,
    "",
  ];
  for (const { page, text } of [...pages].sort((a, b) => a.page - b.page)) {
    out.push(`## [[${linkTarget}#page=${page}|Page ${page}]]`, "");
    const body = String(text || "")
      .replace(/\r\n?/g, "\n")
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    out.push(body || "_No text on this page._", "");
  }
  return `${out.join("\n").trimEnd()}\n`;
}
