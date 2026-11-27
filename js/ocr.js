import { structureFromRecognition, colorizeOcrBlocks } from "./core/ocrWords.js";

export function tesseractEngineName() {
  const v = String(typeof window !== "undefined" ? window.Tesseract?.version || "" : "");
  return v.startsWith("7") ? "tesseract.js@7" : "tesseract.js@5";
}

export async function renderPageToCanvas(pdfDoc, pageNumber, scale = 2) {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  return canvas;
}

async function ocrWithTextDetector(canvas) {
  const detector = new window.TextDetector();
  const results = await detector.detect(canvas);
  return results.map((r) => r.rawValue || "").filter(Boolean).join(" ");
}

/** Absolute URLs: the worker can't resolve paths relative to the page, least of all from a blob: worker. */
function tesseractLocalOptions() {
  const abs = (p) => new URL(p, document.baseURI).href;
  return {
    workerPath: abs("libs/worker.min.js"),
    corePath: abs("libs/tesseract-core.wasm.js"),
    langPath: abs("libs/tessdata"),
    gzip: true,
    workerBlobURL: false,
  };
}

function shaped(data, canvas, rotate) {
  const s = structureFromRecognition(data, canvas?.width || 0, canvas?.height || 0, rotate);
  let blocks = s.blocks;
  if (canvas && Array.isArray(blocks) && blocks.length && Array.isArray(s.words) && s.words.length) {
    try {
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      blocks = colorizeOcrBlocks(blocks, s.words, imageData, rotate);
    } catch {
      /* colour is optional */
    }
  }
  return { text: s.text, words: s.words, blocks, engine: tesseractEngineName() };
}

async function recognizeData(worker, canvas) {
  try {
    return (await worker.recognize(canvas, {}, { blocks: true }))?.data;
  } catch {
    return (await worker.recognize(canvas))?.data;
  }
}

async function ocrWithTesseract(canvas, onProgress, lang = "eng", rotate = 0) {
  const opts = {
    ...tesseractLocalOptions(),
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress(Math.round(m.progress * 100));
      }
    },
  };
  if (typeof window.Tesseract.createWorker === "function") {
    const worker = await window.Tesseract.createWorker(lang || "eng", 1, opts);
    try {
      return shaped(await recognizeData(worker, canvas), canvas, rotate);
    } finally {
      await worker.terminate?.().catch?.(() => {});
    }
  }
  const result = await window.Tesseract.recognize(canvas, lang || "eng", opts);
  return shaped(result?.data, canvas, rotate);
}

export function ocrAvailable() {
  return typeof window !== "undefined" && ("TextDetector" in window || typeof window.Tesseract !== "undefined");
}

/**
 * One page. `boxes` skips the text detector so Tesseract can return word boxes.
 * @returns {{ text: string, words: unknown[], blocks: object[], engine: string }}
 */
export async function recognizeCanvas(canvas, lang = "eng", rotate = 0, { boxes = false, onProgress = () => {} } = {}) {
  const useDetector = !boxes && "TextDetector" in window && (lang || "eng") === "eng";
  const hasTesseract = typeof window.Tesseract !== "undefined";
  if (useDetector) {
    try {
      const text = await ocrWithTextDetector(canvas);
      if (text) return { text: text.trim(), words: [], blocks: [], engine: "textdetector" };
    } catch {
      /* fall through */
    }
  }
  if (hasTesseract) return ocrWithTesseract(canvas, onProgress, lang, rotate);
  return { text: "", words: [], blocks: [], engine: "textdetector" };
}

/** An OCR engine kept warm across many pages (batch runs over whole folders). */
export async function createRecognizer(lang = "eng", { boxes = false } = {}) {
  const useDetector = !boxes && "TextDetector" in window && lang === "eng";
  const hasTesseract = typeof window.Tesseract !== "undefined";
  let worker = null;
  if (hasTesseract && typeof window.Tesseract.createWorker === "function") {
    try {
      worker = await window.Tesseract.createWorker(lang, 1, tesseractLocalOptions());
    } catch {
      worker = null;
    }
  }
  return {
    async recognize(canvas, rotate = 0) {
      if (useDetector) {
        try {
          const text = await ocrWithTextDetector(canvas);
          if (text) return { text: text.trim(), words: [], blocks: [], engine: "textdetector" };
        } catch {
          /* fall through to Tesseract */
        }
      }
      if (worker) return shaped(await recognizeData(worker, canvas), canvas, rotate);
      if (hasTesseract) return ocrWithTesseract(canvas, () => {}, lang, rotate);
      return { text: "", words: [], blocks: [], engine: "textdetector" };
    },
    async close() {
      const w = worker;
      worker = null;
      await w?.terminate?.().catch?.(() => {});
    },
  };
}

export function wireOcrButtons({
  ocrPageBtn,
  ocrAllBtn,
  ocrCancelBtn,
  getOcrLang,
  status,
  getPdfLoaded,
  getPdfDoc,
  getVisiblePage,
  onOcrResult,
  onBeforeRun,
  onAfterRun,
  confirmBeforeAll,
}) {
  const supportsTextDetector = "TextDetector" in window;
  const supportsTesseract = typeof window.Tesseract !== "undefined";
  const hasOfflineOcr = supportsTextDetector || supportsTesseract;

  if (!hasOfflineOcr) {
    const message = "OCR engine unavailable. Add local Tesseract files to libs/ and load tesseract.min.js.";
    ocrPageBtn.disabled = true;
    ocrAllBtn.disabled = true;
    ocrPageBtn.title = message;
    ocrAllBtn.title = message;
    return { cancel() {} };
  }

  let running = false;
  let cancelled = false;

  const setCancelVisible = (visible) => {
    if (!ocrCancelBtn) return;
    ocrCancelBtn.style.display = visible ? "" : "none";
    ocrCancelBtn.disabled = !visible;
  };

  const runOcr = async (pages) => {
    if (running) return;
    if (!getPdfLoaded()) return status("Open a PDF first.");
    const pdfDoc = getPdfDoc();
    if (!pdfDoc) return status("PDF is not ready.");
    running = true;
    cancelled = false;
    ocrPageBtn.disabled = true;
    ocrAllBtn.disabled = true;
    setCancelVisible(true);
    onBeforeRun?.();
    const lang = (typeof getOcrLang === "function" ? getOcrLang() : "eng") || "eng";
    try {
      for (let i = 0; i < pages.length; i += 1) {
        if (cancelled) {
          status("OCR cancelled.");
          break;
        }
        const page = pages[i];
        status(`OCR page ${page}/${pdfDoc.numPages}...`);
        const pdfPage = await pdfDoc.getPage(page);
        const rotate = ((Number(pdfPage.rotate) || 0) % 360 + 360) % 360;
        const canvas = await renderPageToCanvas(pdfDoc, page, 2);
        if (cancelled) {
          status("OCR cancelled.");
          break;
        }
        const found = await recognizeCanvas(canvas, lang, rotate, {
          boxes: true,
          onProgress: (p) => status(`OCR page ${page}: ${p}%`),
        });
        if (cancelled) {
          status("OCR cancelled.");
          break;
        }
        onOcrResult(page, found.text, found.words, found.engine, found.blocks);
      }
      if (!cancelled) status(`OCR completed for ${pages.length} page(s).`);
    } catch (error) {
      status(`OCR failed: ${error?.message || "Unknown error"}`);
    } finally {
      running = false;
      cancelled = false;
      ocrPageBtn.disabled = false;
      ocrAllBtn.disabled = false;
      setCancelVisible(false);
      onAfterRun?.();
    }
  };

  ocrPageBtn.onclick = async () => {
    const page = getVisiblePage?.() || 1;
    await runOcr([page]);
  };
  ocrAllBtn.onclick = async () => {
    const total = getPdfDoc()?.numPages || 0;
    if (typeof confirmBeforeAll === "function") {
      const ok = await confirmBeforeAll(total);
      if (!ok) return;
    }
    const pages = Array.from({ length: total }, (_x, i) => i + 1);
    await runOcr(pages);
  };
  if (ocrCancelBtn) {
    ocrCancelBtn.onclick = () => {
      if (!running) return;
      cancelled = true;
      status("Cancelling OCR…");
    };
  }

  return {
    cancel() {
      cancelled = true;
    },
  };
}
