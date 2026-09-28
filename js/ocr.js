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

async function ocrWithTesseract(canvas, onProgress, lang = "eng") {
  const result = await window.Tesseract.recognize(canvas, lang || "eng", {
    ...tesseractLocalOptions(),
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress(Math.round(m.progress * 100));
      }
    },
  });
  return result?.data?.text || "";
}

export function ocrAvailable() {
  return typeof window !== "undefined" && ("TextDetector" in window || typeof window.Tesseract !== "undefined");
}

/** An OCR engine kept warm across many pages (batch runs over whole folders). */
export async function createRecognizer(lang = "eng") {
  const useDetector = "TextDetector" in window && lang === "eng";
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
    async recognize(canvas) {
      let text = "";
      if (useDetector) {
        try {
          text = await ocrWithTextDetector(canvas);
        } catch {
          text = "";
        }
      }
      if (!text && worker) text = (await worker.recognize(canvas))?.data?.text || "";
      else if (!text && hasTesseract) text = await ocrWithTesseract(canvas, () => {}, lang);
      return text.trim();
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
        const canvas = await renderPageToCanvas(pdfDoc, page, 2);
        if (cancelled) {
          status("OCR cancelled.");
          break;
        }
        let text = "";
        if (supportsTextDetector && lang === "eng") {
          try {
            text = await ocrWithTextDetector(canvas);
          } catch {
            text = "";
          }
        }
        if (!text && supportsTesseract) {
          text = await ocrWithTesseract(canvas, (p) => status(`OCR page ${page}: ${p}%`), lang);
        }
        if (cancelled) {
          status("OCR cancelled.");
          break;
        }
        onOcrResult(page, (text || "").trim());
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
