/**
 * Audio / video player for P5 F1. Chromium media element + blob URL (seek works offline).
 */

import { mimeForMediaName } from "../home/openKinds.js";

/**
 * @param {HTMLElement} host
 * @param {{ name: string, bytes: ArrayBuffer|Uint8Array }} file
 * @returns {{ destroy: () => void }}
 */
export function mountMediaPlayer(host, file) {
  const u8 = file.bytes instanceof Uint8Array ? file.bytes : new Uint8Array(file.bytes || []);
  const mime = mimeForMediaName(file.name) || "application/octet-stream";
  const blob = new Blob([u8], { type: mime });
  const url = URL.createObjectURL(blob);
  const isVideo = /^video\//i.test(mime) || /\.(mp4|webm|mov)$/i.test(file.name);
  const el = document.createElement(isVideo ? "video" : "audio");
  el.className = isVideo ? "fvMediaVideo" : "fvMediaAudio";
  el.controls = true;
  el.preload = "metadata";
  el.src = url;
  if (isVideo) {
    el.playsInline = true;
  }
  const wrap = document.createElement("div");
  wrap.className = "fvMediaWrap";
  wrap.append(el);
  host.replaceChildren(wrap);
  return {
    destroy() {
      try {
        el.pause();
      } catch {
        /* ignore */
      }
      el.removeAttribute("src");
      el.load?.();
      URL.revokeObjectURL(url);
      host.replaceChildren();
    },
  };
}
