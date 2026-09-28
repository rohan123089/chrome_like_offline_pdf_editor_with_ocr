/**
 * Board clipboard / drop: PDF → column; images → page or freeform by hit-test.
 */

import { hitTestBoardPoint } from "./hitTest.js";

function isTextFieldFocus() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function imageSize(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth || 180, h: img.naturalHeight || 140 });
    img.onerror = () => resolve({ w: 180, h: 140 });
    img.src = dataUrl;
  });
}

function clampImageDisplay(w, h, maxW = 480) {
  if (w <= maxW) return { w, h };
  const scale = maxW / w;
  return { w: maxW, h: Math.max(24, Math.round(h * scale)) };
}

/**
 * @param {DataTransfer|null} data
 * @returns {Promise<{ kind: "pdf", file: File } | { kind: "image", dataUrl: string, w: number, h: number } | null>}
 */
export async function readClipboardPayload(data) {
  if (!data) return null;
  const files = [...(data.files || [])];
  for (const file of files) {
    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      return { kind: "pdf", file };
    }
  }
  for (const file of files) {
    if (file.type?.startsWith("image/")) {
      const dataUrl = await blobToDataUrl(file);
      const size = await imageSize(dataUrl);
      const clamped = clampImageDisplay(size.w, size.h);
      return { kind: "image", dataUrl, ...clamped };
    }
  }

  const items = [...(data.items || [])];
  // Prefer images (screenshots) over text when both present
  for (const item of items) {
    if (item.type?.startsWith("image/")) {
      const file = item.getAsFile?.();
      if (file) {
        const dataUrl = await blobToDataUrl(file);
        const size = await imageSize(dataUrl);
        const clamped = clampImageDisplay(size.w, size.h);
        return { kind: "image", dataUrl, ...clamped };
      }
    }
  }
  for (const item of items) {
    if (item.type === "application/pdf") {
      const file = item.getAsFile?.();
      if (file) return { kind: "pdf", file };
    }
  }
  return null;
}

/**
 * Every PDF / image in a drop, in order (a multi-file drop should land all of them).
 * @param {DataTransfer|null} data
 */
export async function readAllDropPayloads(data) {
  if (!data) return [];
  const files = [...(data.files || [])];
  if (!files.length) {
    const single = await readClipboardPayload(data);
    return single ? [single] : [];
  }
  const out = [];
  for (const file of files) {
    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      out.push({ kind: "pdf", file });
    } else if (file.type?.startsWith("image/")) {
      const dataUrl = await blobToDataUrl(file);
      const size = await imageSize(dataUrl);
      out.push({ kind: "image", dataUrl, ...clampImageDisplay(size.w, size.h) });
    }
  }
  return out;
}

/**
 * Wire paste + drop onto the board element.
 */
export function wireBoardClipboard(boardEl, {
  onPdf,
  onImage,
  getClientPoint,
  shouldIgnore,
}) {
  const onPaste = async (event) => {
    if (shouldIgnore?.() || isTextFieldFocus()) return;
    const payload = await readClipboardPayload(event.clipboardData);
    if (!payload) return;
    event.preventDefault();
    const point = getClientPoint?.() || {
      clientX: boardEl.getBoundingClientRect().left + 80,
      clientY: boardEl.getBoundingClientRect().top + 80,
    };
    const hit = hitTestBoardPoint(point.clientX, point.clientY, boardEl);
    if (payload.kind === "pdf") onPdf?.(payload.file, hit);
    else if (payload.kind === "image") onImage?.(payload, hit);
  };

  const onDragOver = (event) => {
    event.preventDefault();
    boardEl.classList.add("boardDropActive");
  };
  const onDragLeave = () => boardEl.classList.remove("boardDropActive");
  const onDrop = async (event) => {
    event.preventDefault();
    boardEl.classList.remove("boardDropActive");
    if (shouldIgnore?.()) return;
    const { clientX, clientY } = event;
    const payloads = await readAllDropPayloads(event.dataTransfer);
    const baseHit = hitTestBoardPoint(clientX, clientY, boardEl);
    let pdfIndex = 0;
    let imageIndex = 0;
    for (const payload of payloads) {
      if (payload.kind === "pdf") {
        // Lay dropped PDFs out side by side on paper; drops onto a page fall back to auto-placement.
        const hit = baseHit?.kind === "board" ? { ...baseHit, x: baseHit.x + pdfIndex * 560 } : baseHit;
        pdfIndex += 1;
        await onPdf?.(payload.file, hit);
      } else if (payload.kind === "image") {
        const hit = hitTestBoardPoint(clientX + imageIndex * 32, clientY + imageIndex * 32, boardEl);
        imageIndex += 1;
        await onImage?.(payload, hit);
      }
    }
  };

  window.addEventListener("paste", onPaste);
  boardEl.addEventListener("dragover", onDragOver);
  boardEl.addEventListener("dragleave", onDragLeave);
  boardEl.addEventListener("drop", onDrop);

  return () => {
    window.removeEventListener("paste", onPaste);
    boardEl.removeEventListener("dragover", onDragOver);
    boardEl.removeEventListener("dragleave", onDragLeave);
    boardEl.removeEventListener("drop", onDrop);
  };
}
