import { pdfToImages } from "./conversion.js";

function imageBitmapFromBlob(blob) {
  return createImageBitmap(blob);
}

function drawToCanvas(bitmap, maxW = 420) {
  const scale = Math.min(1, maxW / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Pixel-diff two same-size canvases. Returns { diffCanvas, changedPct, changedPixels }.
 */
export function diffCanvases(canvasA, canvasB, threshold = 28) {
  const w = Math.min(canvasA.width, canvasB.width);
  const h = Math.min(canvasA.height, canvasB.height);
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d");
  const a = canvasA.getContext("2d").getImageData(0, 0, w, h).data;
  const b = canvasB.getContext("2d").getImageData(0, 0, w, h).data;
  const img = ctx.createImageData(w, h);
  let changed = 0;
  const total = w * h;
  for (let i = 0; i < total; i += 1) {
    const o = i * 4;
    const dr = Math.abs(a[o] - b[o]);
    const dg = Math.abs(a[o + 1] - b[o + 1]);
    const db = Math.abs(a[o + 2] - b[o + 2]);
    const delta = (dr + dg + db) / 3;
    if (delta > threshold) {
      changed += 1;
      img.data[o] = 220;
      img.data[o + 1] = 40;
      img.data[o + 2] = 40;
      img.data[o + 3] = Math.min(255, 90 + delta);
    } else {
      // faint grayscale of A for context
      const g = (a[o] + a[o + 1] + a[o + 2]) / 3;
      img.data[o] = g;
      img.data[o + 1] = g;
      img.data[o + 2] = g;
      img.data[o + 3] = 70;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    diffCanvas: out,
    changedPixels: changed,
    changedPct: total ? Math.round((changed / total) * 1000) / 10 : 0,
  };
}

/**
 * Compare two PDF ArrayBuffers page-by-page.
 * @returns {{ pages: Array<{page:number, canvasA:HTMLCanvasElement, canvasB:HTMLCanvasElement, diffCanvas:HTMLCanvasElement, changedPct:number}>, summary: string }}
 */
export async function comparePdfs(bytesA, bytesB, options = {}) {
  const scale = options.scale || 1.15;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  onProgress?.({ progress: 10, message: "Rendering PDF A…" });
  const imagesA = await pdfToImages(bytesA, { format: "png", scale, baseName: "a" });
  onProgress?.({ progress: 45, message: "Rendering PDF B…" });
  const imagesB = await pdfToImages(bytesB, { format: "png", scale, baseName: "b" });

  const pageCount = Math.max(imagesA.length, imagesB.length);
  const pages = [];
  let totalPct = 0;

  for (let i = 0; i < pageCount; i += 1) {
    onProgress?.({
      progress: 50 + Math.round((i / Math.max(1, pageCount)) * 45),
      message: `Diffing page ${i + 1} of ${pageCount}…`,
    });
    const itemA = imagesA[i];
    const itemB = imagesB[i];
    if (!itemA || !itemB) {
      pages.push({
        page: i + 1,
        missing: !itemA ? "A" : "B",
        changedPct: 100,
        canvasA: null,
        canvasB: null,
        diffCanvas: null,
      });
      totalPct += 100;
      continue;
    }
    const bmpA = await imageBitmapFromBlob(itemA.blob);
    const bmpB = await imageBitmapFromBlob(itemB.blob);
    const canvasA = drawToCanvas(bmpA);
    const canvasB = drawToCanvas(bmpB);
    bmpA.close?.();
    bmpB.close?.();
    const { diffCanvas, changedPct } = diffCanvases(canvasA, canvasB, options.threshold ?? 28);
    pages.push({ page: i + 1, canvasA, canvasB, diffCanvas, changedPct, missing: null });
    totalPct += changedPct;
  }

  const avg = pageCount ? Math.round((totalPct / pageCount) * 10) / 10 : 0;
  const differing = pages.filter((p) => (p.changedPct || 0) > 1 || p.missing).length;
  return {
    pages,
    summary: `${pageCount} page(s) compared · ${differing} with visible differences · avg change ${avg}%`,
    avgChangedPct: avg,
    pageCount,
    differing,
  };
}
