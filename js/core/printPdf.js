/**
 * Print a PDF: render every page to an image inside a hidden frame, then open the system print
 * dialog on that frame. Same path in the browser and the desktop app, since both are Chromium.
 * Each page prints at its own size and orientation.
 */

export const PRINT_DPI = 150;

function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

const pt = (n) => `${Math.round(n * 100) / 100}pt`;

/**
 * The printable document for rendered pages ({ url, widthPt, heightPt }).
 * One named @page per distinct paper size, so mixed portrait/landscape files print correctly.
 */
export function printDocumentHtml(pages, title = "") {
  const sizes = new Map();
  const nameFor = (p) => {
    const key = `${pt(p.widthPt)} ${pt(p.heightPt)}`;
    if (!sizes.has(key)) sizes.set(key, `s${sizes.size}`);
    return sizes.get(key);
  };
  const body = pages
    .map((p) => {
      const name = nameFor(p);
      return `<img class="${name}" src="${escapeHtml(p.url)}" style="width:${pt(p.widthPt)};height:${pt(p.heightPt)}" alt="">`;
    })
    .join("\n");
  const pageRules = [...sizes].map(([size, name]) => `@page ${name}{size:${size};margin:0}\n.${name}{page:${name}}`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page{margin:0}
html,body{margin:0;padding:0;background:#fff}
img{display:block;break-after:page;break-inside:avoid}
img:last-child{break-after:auto}
${pageRules}
</style></head><body>
${body}
</body></html>`;
}

/**
 * Render each page of `bytes` to a PNG blob URL at `dpi`.
 * Returns [{ url, widthPt, heightPt }]; call revokePages() when done.
 */
export async function renderPagesForPrint(pdfjsLib, bytes, { dpi = PRINT_DPI, onProgress, isCancelled } = {}) {
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(bytes).slice() }).promise;
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      if (isCancelled?.()) break;
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: dpi / 72 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, intent: "print" }).promise;
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
      if (!blob) throw new Error(`Couldn't render page ${n} for printing.`);
      pages.push({ url: URL.createObjectURL(blob), widthPt: base.width, heightPt: base.height });
      onProgress?.(n, doc.numPages);
    }
  } catch (error) {
    revokePages(pages);
    throw error;
  } finally {
    await doc.destroy();
  }
  return pages;
}

export function revokePages(pages) {
  for (const p of pages || []) URL.revokeObjectURL(p.url);
}

let activeFrame = null;

function removeFrame() {
  activeFrame?.remove();
  activeFrame = null;
}

/** Load the pages into a hidden frame and open the print dialog. Resolves once the dialog is shown. */
export async function printPages(pages, { title = "" } = {}) {
  removeFrame();
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // Off-screen rather than display:none: Chromium won't lay out (or print) an undisplayed frame.
  Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" });
  activeFrame = frame;
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  frame.srcdoc = printDocumentHtml(pages, title);
  document.body.append(frame);
  await loaded;
  const win = frame.contentWindow;
  await Promise.all([...win.document.images].map((img) => img.decode().catch(() => {})));
  const cleanup = () => {
    if (activeFrame === frame) removeFrame();
    revokePages(pages);
  };
  win.addEventListener("afterprint", () => setTimeout(cleanup, 0), { once: true });
  // Fallback if afterprint never fires (some print backends skip it).
  setTimeout(cleanup, 10 * 60 * 1000);
  win.focus();
  win.print();
}
