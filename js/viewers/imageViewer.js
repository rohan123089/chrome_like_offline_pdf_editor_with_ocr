/**
 * Image view tab for P5 F4 (view only; crop/annotate later).
 */

import { mimeForImageName } from "../home/openKinds.js";

/**
 * @param {HTMLElement} host
 * @param {{ name: string, bytes: ArrayBuffer|Uint8Array }} file
 * @returns {{ destroy: () => void }}
 */
export function mountImageViewer(host, file) {
  const u8 = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
  const mime = mimeForImageName(file.name);
  const blob = new Blob([u8], { type: mime });
  const url = URL.createObjectURL(blob);
  const img = document.createElement("img");
  img.className = "fvImage";
  img.alt = file.name || "Image";
  img.src = url;
  const wrap = document.createElement("div");
  wrap.className = "fvImageWrap";
  wrap.append(img);
  host.replaceChildren(wrap);
  return {
    destroy() {
      URL.revokeObjectURL(url);
      host.replaceChildren();
    },
  };
}
