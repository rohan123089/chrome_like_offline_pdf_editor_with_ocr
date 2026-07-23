function canvasToBlob(canvas, type = "image/png", quality = 0.92) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function sanitizeBaseName(name) {
  return String(name || "page")
    .replace(/\.pdf$/i, "")
    .replace(/[^\w\-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 80) || "page";
}

/**
 * @param {ArrayBuffer} pdfBytes
 * @param {object} options
 * @param {"png"|"jpeg"} [options.format]
 * @param {number} [options.scale]
 * @param {number} [options.quality] jpeg 0-1
 * @param {string} [options.baseName]
 * @param {number[]} [options.pages] 1-based page numbers to export
 * @param {{start:number,end:number}|null} [options.range] 1-based inclusive (legacy)
 * @param {(info:{page:number,total:number,progress:number})=>void} [options.onProgress]
 */
export async function pdfToImages(pdfBytes, formatOrOptions = "png", scaleMaybe = 2) {
  const options =
    typeof formatOrOptions === "object" && formatOrOptions
      ? formatOrOptions
      : { format: formatOrOptions, scale: scaleMaybe };

  const format = options.format === "jpeg" ? "jpeg" : "png";
  const scale = Math.max(0.5, Math.min(4, Number(options.scale) || 2));
  const quality = Math.max(0.4, Math.min(1, Number(options.quality) || 0.92));
  const baseName = sanitizeBaseName(options.baseName || "page");
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  const doc = await pdfjsLib.getDocument({ data: pdfBytes.slice(0) }).promise;
  const total = doc.numPages;

  let pageList = [];
  if (Array.isArray(options.pages) && options.pages.length) {
    pageList = [...new Set(options.pages.map(Number).filter((p) => p >= 1 && p <= total))].sort((a, b) => a - b);
  } else if (options.range) {
    let start = Math.max(1, Number(options.range.start) || 1);
    let end = Math.min(total, Number(options.range.end) || total);
    if (start > end) [start, end] = [end, start];
    for (let i = start; i <= end; i += 1) pageList.push(i);
  } else {
    for (let i = 1; i <= total; i += 1) pageList.push(i);
  }
  if (!pageList.length) throw new Error("No pages selected for image export.");

  const output = [];
  const count = pageList.length;
  let done = 0;
  for (const i of pageList) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    const mime = format === "jpeg" ? "image/jpeg" : "image/png";
    const blob = await canvasToBlob(canvas, mime, quality);
    const ext = format === "jpeg" ? "jpg" : "png";
    output.push({ page: i, blob, name: `${baseName}-p${String(i).padStart(3, "0")}.${ext}` });
    done += 1;
    onProgress?.({ page: i, total: count, progress: Math.round((done / count) * 100) });
  }
  return output;
}

async function fileToEmbeddableImage(out, file) {
  const type = String(file.type || "").toLowerCase();
  const name = String(file.name || "").toLowerCase();
  const bytes = new Uint8Array(await file.arrayBuffer());

  if (type.includes("png") || name.endsWith(".png")) {
    return out.embedPng(bytes);
  }
  if (type.includes("jpeg") || type.includes("jpg") || name.endsWith(".jpg") || name.endsWith(".jpeg")) {
    return out.embedJpg(bytes);
  }

  // WebP / other: rasterize via browser Image + canvas → PNG
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read image"));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error(`Unsupported image: ${file.name || "file"}`));
    el.src = dataUrl;
  });
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  canvas.getContext("2d").drawImage(img, 0, 0);
  const pngBlob = await canvasToBlob(canvas, "image/png");
  const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
  return out.embedPng(pngBytes);
}

const PAGE_SIZES = {
  original: null,
  letter: { width: 612, height: 792 },
  a4: { width: 595.28, height: 841.89 },
};

/**
 * @param {File[]} files
 * @param {object} [options]
 * @param {"original"|"letter"|"a4"} [options.pageSize]
 * @param {boolean} [options.sortByName]
 */
export async function imagesToPdf(files, options = {}) {
  const list = [...(files || [])];
  if (options.sortByName !== false) {
    list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true, sensitivity: "base" }));
  }
  if (!list.length) throw new Error("Select at least one image.");

  const out = await PDFLib.PDFDocument.create();
  const pageSize = PAGE_SIZES[options.pageSize] || null;

  for (const file of list) {
    const image = await fileToEmbeddableImage(out, file);
    if (!pageSize) {
      const page = out.addPage([image.width, image.height]);
      page.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
      continue;
    }
    const page = out.addPage([pageSize.width, pageSize.height]);
    const margin = 36;
    const maxW = pageSize.width - margin * 2;
    const maxH = pageSize.height - margin * 2;
    const scale = Math.min(maxW / image.width, maxH / image.height);
    const w = image.width * scale;
    const h = image.height * scale;
    page.drawImage(image, {
      x: (pageSize.width - w) / 2,
      y: (pageSize.height - h) / 2,
      width: w,
      height: h,
    });
  }
  return out.save();
}

function wrapTextLines(text, font, size, maxWidth) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const trial = `${current} ${words[i]}`;
    if (font.widthOfTextAtSize(trial, size) <= maxWidth) current = trial;
    else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Lightweight offline Markdown → PDF (headings, paragraphs, lists, fenced code).
 * @param {string} markdown
 * @param {object} [options]
 * @param {string} [options.title]
 */
export async function markdownToPdf(markdown, options = {}) {
  const raw = String(markdown || "").replace(/\r\n/g, "\n");
  if (!raw.trim()) throw new Error("Markdown is empty.");

  const out = await PDFLib.PDFDocument.create();
  const font = await out.embedFont(PDFLib.StandardFonts.Helvetica);
  const fontBold = await out.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const fontMono = await out.embedFont(PDFLib.StandardFonts.Courier);

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 54;
  const maxWidth = pageWidth - margin * 2;
  let page = out.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (need) => {
    if (y - need >= margin) return;
    page = out.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
  };

  const drawLines = (lines, { size = 11, bold = false, mono = false, color = PDFLib.rgb(0.1, 0.1, 0.12), gap = 4 } = {}) => {
    const useFont = mono ? fontMono : bold ? fontBold : font;
    for (const line of lines) {
      ensureSpace(size + gap);
      page.drawText(line, { x: margin, y: y - size, size, font: useFont, color });
      y -= size + gap;
    }
  };

  if (options.title) {
    drawLines(wrapTextLines(options.title, fontBold, 18, maxWidth), { size: 18, bold: true, gap: 10 });
    y -= 6;
  }

  const blocks = raw.split(/\n{2,}/);
  for (const block of blocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;

    const fence = trimmed.match(/^```[^\n]*\n?([\s\S]*?)```$/);
    if (fence) {
      const codeLines = fence[1].replace(/\n$/, "").split("\n");
      for (const line of codeLines) {
        const chunks = wrapTextLines(line || " ", fontMono, 9, maxWidth);
        drawLines(chunks, { size: 9, mono: true, color: PDFLib.rgb(0.15, 0.15, 0.2), gap: 2 });
      }
      y -= 8;
      continue;
    }

    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/m);
    if (heading && !trimmed.includes("\n")) {
      const level = heading[1].length;
      const size = level === 1 ? 18 : level === 2 ? 14 : 12;
      drawLines(wrapTextLines(heading[2], fontBold, size, maxWidth), { size, bold: true, gap: 8 });
      y -= 4;
      continue;
    }

    const lines = trimmed.split("\n");
    const isList = lines.every((l) => /^\s*([-*+]|\d+\.)\s+/.test(l));
    if (isList) {
      for (const line of lines) {
        const item = line.replace(/^\s*([-*+]|\d+\.)\s+/, "• ");
        drawLines(wrapTextLines(item, font, 11, maxWidth), { size: 11, gap: 3 });
      }
      y -= 6;
      continue;
    }

    const para = lines.join(" ").replace(/\s+/g, " ").trim();
    drawLines(wrapTextLines(para, font, 11, maxWidth), { size: 11, gap: 3 });
    y -= 8;
  }

  return out.save();
}

const CLOUD_TARGETS = new Set(["pdf", "docx", "xlsx", "csv", "pptx", "doc", "xls", "ppt"]);

export function makeCloudConversionAdapter(config = {}) {
  return {
    async convert(file, options = {}) {
      const target = String(options.target || "pdf").replace(/^\./, "").toLowerCase();
      if (!CLOUD_TARGETS.has(target)) {
        throw new Error(`Unsupported conversion target: ${target}`);
      }
      if (!config.conversionApiUrl) {
        throw new Error("Cloud conversion is not configured. Set conversionApiUrl under Account → Advanced, and enable online modules.");
      }
      if (!navigator.onLine) {
        throw new Error("You appear offline. Cloud conversion needs a network connection.");
      }
      if (!file) throw new Error("Select a file to convert first.");

      const form = new FormData();
      form.append("file", file);
      form.append("target", target);
      if (options.source) form.append("source", options.source);

      const headers = {};
      if (config.authToken) headers.Authorization = `Bearer ${config.authToken}`;

      let res;
      try {
        res = await fetch(config.conversionApiUrl, {
          method: "POST",
          headers,
          body: form,
        });
      } catch (error) {
        throw new Error(`Cloud conversion request failed: ${error?.message || "network error"}`);
      }
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`Conversion failed (HTTP ${res.status})${detail ? `: ${detail.slice(0, 180)}` : ""}`);
      }
      const blob = await res.blob();
      const base = (file.name || "converted").replace(/\.[^.]+$/, "");
      return { blob, filename: `${base}.${target}` };
    },

    /** @deprecated use convert() */
    async convertWordOrExcel(file, target = "pdf") {
      return this.convert(file, { target });
    },
  };
}
