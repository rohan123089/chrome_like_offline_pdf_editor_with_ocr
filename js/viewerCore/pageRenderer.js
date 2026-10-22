/**
 * Single-page rasterizer: paint at (scale × devicePixelRatio), cancellable.
 * Supports preview (low-res) and full passes; swaps canvases atomically so a
 * preview stays visible until the full paint is ready.
 */
import { effectiveRotation } from "../core/rotation.js";

/** Cheap pdf.js scale for the preview pass (independent of high zoom). */
export function computePreviewRenderScale(zoom) {
  const z = Number(zoom);
  const base = Number.isFinite(z) && z > 0 ? z : 1;
  return Math.max(0.2, Math.min(0.35, base * 0.22));
}

/**
 * Clear canvas + text content and restore the empty placeholder in a shell.
 * Overlay / pageLabel stay mounted.
 * @param {HTMLElement} shell
 */
export function clearPageSlot(shell) {
  if (!shell) return;
  const canvas = shell.querySelector("canvas.pdfCanvas");
  if (canvas) canvas.remove();
  const tileLayer = shell.querySelector(".pdfTileLayer");
  if (tileLayer) tileLayer.remove();
  const textLayer = shell.querySelector(".textLayer");
  if (textLayer) textLayer.innerHTML = "";
  if (!shell.querySelector(".pagePlaceholder")) {
    const placeholder = document.createElement("div");
    placeholder.className = "pagePlaceholder";
    placeholder.setAttribute("aria-hidden", "true");
    const overlay = shell.querySelector(".overlay");
    const label = shell.querySelector(".pageLabel");
    const before = overlay || textLayer || null;
    if (label && before) shell.insertBefore(placeholder, before);
    else if (before) shell.insertBefore(placeholder, before);
    else shell.append(placeholder);
  }
  delete shell.dataset.renderQuality;
}

/**
 * Instant preview from a sidebar thumb canvas (no pdf.js). Stretches to shell CSS size.
 * @returns {boolean} true if painted
 */
export function blitThumbToShell(shell, sourceCanvas, cssWidth, cssHeight) {
  if (!shell || !sourceCanvas) return false;
  const sw = sourceCanvas.width || 0;
  const sh = sourceCanvas.height || 0;
  if (sw < 2 || sh < 2) return false;
  const w = Math.max(1, Math.round(Number(cssWidth) || sw));
  const h = Math.max(1, Math.round(Number(cssHeight) || sh));

  const canvas = document.createElement("canvas");
  canvas.className = "pdfCanvas";
  canvas.width = sw;
  canvas.height = sh;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvas.dataset.quality = "preview";
  canvas.dataset.source = "thumb";
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(sourceCanvas, 0, 0);

  shell.querySelector(".pagePlaceholder")?.remove();
  const existing = shell.querySelector("canvas.pdfCanvas");
  if (existing) existing.replaceWith(canvas);
  else {
    const textLayer = shell.querySelector(".textLayer");
    const overlay = shell.querySelector(".overlay");
    const before = textLayer || overlay || null;
    if (before) shell.insertBefore(canvas, before);
    else shell.append(canvas);
  }
  shell.dataset.renderQuality = "preview";
  return true;
}

function insertCanvas(shell, canvas) {
  shell.querySelector(".pagePlaceholder")?.remove();
  const existing = shell.querySelector("canvas.pdfCanvas");
  if (existing) {
    existing.replaceWith(canvas);
    return;
  }
  const textLayer = shell.querySelector(".textLayer");
  const overlay = shell.querySelector(".overlay");
  const before = textLayer || overlay || null;
  if (before) shell.insertBefore(canvas, before);
  else shell.append(canvas);
}

/**
 * @param {object} opts
 * @param {import('pdfjs-dist').PDFDocumentProxy} opts.pdfDoc
 * @param {number} opts.pageNumber
 * @param {HTMLElement} opts.shell
 * @param {number} opts.scale CSS / layout zoom
 * @param {number} opts.rotation
 * @param {number} [opts.dpr=1] used for full-quality raster when renderScale omitted
 * @param {number} [opts.renderScale] pdf.js scale override (preview pass)
 * @param {"preview"|"full"} [opts.quality="full"]
 * @param {boolean} [opts.skipTextLayer=false]
 * @param {(item: any, viewportCss: any) => HTMLElement} [opts.buildTextSpan]
 * @param {() => boolean} [opts.isCurrent]
 * @param {(task: { cancel?: () => void } | null) => void} [opts.setTask]
 * @returns {Promise<{ cancelled: boolean, quality?: string }>}
 */
export async function renderPageIntoShell(opts) {
  const {
    pdfDoc,
    pageNumber,
    shell,
    scale,
    rotation,
    dpr = 1,
    renderScale = null,
    quality = "full",
    skipTextLayer = false,
    buildTextSpan = null,
    isCurrent = () => true,
    setTask = null,
  } = opts;

  if (!pdfDoc || !shell || !isCurrent()) {
    return { cancelled: true };
  }

  const page = await pdfDoc.getPage(pageNumber);
  if (!isCurrent()) return { cancelled: true };

  const rot = effectiveRotation(page, rotation);
  const viewportCss = page.getViewport({ scale, rotation: rot });
  const rasterScale =
    renderScale != null && Number.isFinite(renderScale)
      ? renderScale
      : scale * (Number(dpr) || 1);
  const viewportRender = page.getViewport({ scale: rasterScale, rotation: rot });

  shell.style.width = `${viewportCss.width}px`;
  shell.style.height = `${viewportCss.height}px`;

  // Paint offscreen, then swap — keeps any existing preview visible until ready.
  const offscreen = document.createElement("canvas");
  offscreen.className = "pdfCanvas";
  offscreen.width = Math.max(1, Math.floor(viewportRender.width));
  offscreen.height = Math.max(1, Math.floor(viewportRender.height));
  offscreen.style.width = `${viewportCss.width}px`;
  offscreen.style.height = `${viewportCss.height}px`;
  offscreen.dataset.quality = quality;

  if (!isCurrent()) return { cancelled: true };

  const task = page.render({
    canvasContext: offscreen.getContext("2d"),
    viewport: viewportRender,
  });
  setTask?.(task);

  try {
    await task.promise;
  } catch (error) {
    if (error?.name === "RenderingCancelledException") {
      setTask?.(null);
      return { cancelled: true };
    }
    setTask?.(null);
    throw error;
  }

  setTask?.(null);
  if (!isCurrent()) return { cancelled: true };

  insertCanvas(shell, offscreen);
  shell.dataset.renderQuality = quality;

  const textLayer = shell.querySelector(".textLayer");
  if (textLayer) {
    if (skipTextLayer || quality !== "full" || !buildTextSpan) {
      if (quality !== "full") textLayer.innerHTML = "";
    } else if (!(await fillTextLayer({ page, shell, viewportCss, pageNumber, buildTextSpan, isCurrent }))) {
      return { cancelled: true };
    }
  }

  return { cancelled: !isCurrent(), quality };
}

const TEXT_CONTENT_CACHE_PAGES = 48;
/** pdfDoc → (page → getTextContent promise), most recent last. Scrolling back skips the worker trip. */
const textContentByDoc = new WeakMap();
const docTokens = new WeakMap();
let nextDocToken = 1;

function docToken(pdfDoc) {
  if (!pdfDoc) return "0";
  if (!docTokens.has(pdfDoc)) docTokens.set(pdfDoc, String(nextDocToken++));
  return docTokens.get(pdfDoc);
}

function pageTextContent(pdfDoc, pdfPage, pageNumber) {
  if (!pdfDoc) return pdfPage.getTextContent();
  let pages = textContentByDoc.get(pdfDoc);
  if (!pages) {
    pages = new Map();
    textContentByDoc.set(pdfDoc, pages);
  }
  let pending = pages.get(pageNumber);
  if (pending) {
    pages.delete(pageNumber);
    pages.set(pageNumber, pending);
    return pending;
  }
  pending = pdfPage.getTextContent();
  pages.set(pageNumber, pending);
  pending.catch(() => pages.delete(pageNumber));
  while (pages.size > TEXT_CONTENT_CACHE_PAGES) pages.delete(pages.keys().next().value);
  return pending;
}

/**
 * Selectable text spans over a page (highlight, underline, Change Text and copy use them).
 * Pass `page` + `viewportCss` from a render in progress, or `pdfDoc` + `scale` + `rotation`
 * when another engine painted the pixels (Pdfium tiles).
 * @returns {Promise<boolean>} false when the page went stale before the spans were placed
 */
export async function fillTextLayer({ pdfDoc, page = null, shell, scale, rotation, viewportCss = null, pageNumber, buildTextSpan, isCurrent = () => true }) {
  const textLayer = shell?.querySelector(".textLayer");
  if (!textLayer || !buildTextSpan) return true;
  // Already built for this document, page, zoom and rotation (a page re-mounting on scroll-back).
  const builtFor = pdfDoc && !viewportCss ? `${docToken(pdfDoc)}|${pageNumber}|${scale}|${rotation}` : "";
  if (builtFor && textLayer.dataset.builtFor === builtFor && textLayer.childElementCount > 0) return true;
  const pdfPage = page || (await pdfDoc.getPage(pageNumber));
  if (!isCurrent()) return false;
  const vp = viewportCss || pdfPage.getViewport({ scale, rotation: effectiveRotation(pdfPage, rotation) });
  const textContent = await pageTextContent(pdfDoc, pdfPage, pageNumber);
  if (!isCurrent()) return false;
  const frag = document.createDocumentFragment();
  for (const item of textContent.items) frag.append(buildTextSpan(item, vp, textContent.styles));
  textLayer.replaceChildren(frag);
  textLayer.dataset.page = String(pageNumber);
  if (builtFor) textLayer.dataset.builtFor = builtFor;
  else delete textLayer.dataset.builtFor;
  return true;
}
