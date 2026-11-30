/**
 * PowerPoint view (P5 F2). Bundled pptx-vanilla-viewer from libs/ (Apache-2.0).
 * View-only for now — editable stays off until F3 + journal before-images.
 */

let cssLinked = false;
let pptxLoading = null;

function ensureCss() {
  if (cssLinked) return;
  cssLinked = true;
  const href = new URL("../../libs/pptx-vanilla-viewer.css", import.meta.url).href;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.append(link);
}

async function loadFactory() {
  if (!pptxLoading) {
    ensureCss();
    pptxLoading = import(new URL("../../libs/pptx-vanilla-viewer.mjs", import.meta.url).href)
      .then((mod) => mod.createPptxViewer || mod.default?.createPptxViewer)
      .catch((error) => {
        pptxLoading = null;
        throw new Error(`Couldn't load the slide viewer (${error?.message || error}).`);
      });
  }
  const create = await pptxLoading;
  if (typeof create !== "function") throw new Error("Slide viewer factory missing from the bundle.");
  return create;
}

/**
 * @param {HTMLElement} host
 * @param {{ name: string, bytes: ArrayBuffer|Uint8Array }} file
 * @returns {Promise<{ destroy: () => void }>}
 */
export async function mountPptxViewer(host, file) {
  const createPptxViewer = await loadFactory();
  const u8 = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
  const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  const shell = document.createElement("div");
  shell.className = "fvPptxHost";
  host.replaceChildren(shell);

  const viewer = createPptxViewer(shell, {
    source: ab,
    editable: false,
    googleFonts: false,
    showToolbar: true,
    showThumbnails: true,
    fileName: file.name || "presentation.pptx",
  });

  return {
    destroy() {
      try {
        viewer?.destroy?.();
      } catch {
        /* ignore */
      }
      host.replaceChildren();
    },
  };
}
