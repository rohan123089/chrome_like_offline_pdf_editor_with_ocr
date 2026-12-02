/**
 * High-fidelity Word preview (P5 F2). docx-preview bundled in libs/.
 * Mammoth → Markdown path stays for "Save as note"; this is visual Quick Look / optional view.
 */

let previewLoading = null;

async function loadDocxPreview() {
  if (!previewLoading) {
    previewLoading = import(new URL("../../libs/docx-preview.mjs", import.meta.url).href)
      .then((mod) => mod)
      .catch((error) => {
        previewLoading = null;
        throw new Error(`Couldn't load the Word previewer (${error?.message || error}).`);
      });
  }
  return previewLoading;
}

/**
 * @param {HTMLElement} host
 * @param {{ name?: string, bytes: ArrayBuffer|Uint8Array }} file
 * @returns {Promise<{ destroy: () => void }>}
 */
export async function mountDocxPreview(host, file) {
  const api = await loadDocxPreview();
  const renderAsync = api.renderAsync || api.default?.renderAsync;
  if (typeof renderAsync !== "function") throw new Error("Word preview renderAsync missing.");
  const u8 = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
  const ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  const body = document.createElement("div");
  body.className = "fvDocxBody";
  const styleHost = document.createElement("div");
  styleHost.className = "fvDocxStyles";
  const wrap = document.createElement("div");
  wrap.className = "fvDocxWrap";
  wrap.append(styleHost, body);
  host.replaceChildren(wrap);
  await renderAsync(ab, body, styleHost, {
    className: "docx",
    inWrapper: true,
    ignoreWidth: false,
    ignoreHeight: false,
    breakPages: true,
    renderHeaders: true,
    renderFooters: true,
  });
  return {
    destroy() {
      host.replaceChildren();
    },
  };
}
