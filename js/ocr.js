async function renderPageToCanvas(pdfDoc, pageNumber, scale = 2) {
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

function tesseractLocalOptions() {
  return {
    workerPath: "libs/worker.min.js",
    corePath: "libs/tesseract-core.wasm.js",
    langPath: "libs/tessdata",
    gzip: true,
  };
}

async function ocrWithTesseract(canvas, onProgress) {
  const result = await window.Tesseract.recognize(canvas, "eng", {
    ...tesseractLocalOptions(),
    logger: (m) => {
      if (m.status === "recognizing text" && typeof m.progress === "number") {
        onProgress(Math.round(m.progress * 100));
      }
    },
  });
  return result?.data?.text || "";
}

export function wireOcrButtons({
  ocrPageBtn,
  ocrAllBtn,
  status,
  getPdfLoaded,
  getPdfDoc,
  getVisiblePage,
  onOcrResult,
  onBeforeRun,
  onAfterRun,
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
    return;
  }

  let running = false;
  const runOcr = async (pages) => {
    if (running) return;
    if (!getPdfLoaded()) return status("Open a PDF first.");
    const pdfDoc = getPdfDoc();
    if (!pdfDoc) return status("PDF is not ready.");
    running = true;
    ocrPageBtn.disabled = true;
    ocrAllBtn.disabled = true;
    onBeforeRun?.();
    try {
      for (let i = 0; i < pages.length; i += 1) {
        const page = pages[i];
        status(`OCR page ${page}/${pdfDoc.numPages}...`);
        const canvas = await renderPageToCanvas(pdfDoc, page, 2);
        let text = "";
        if (supportsTextDetector) {
          try {
            text = await ocrWithTextDetector(canvas);
          } catch {
            text = "";
          }
        }
        if (!text && supportsTesseract) {
          text = await ocrWithTesseract(canvas, (p) => status(`OCR page ${page}: ${p}%`));
        }
        onOcrResult(page, (text || "").trim());
      }
      status(`OCR completed for ${pages.length} page(s).`);
    } catch (error) {
      status(`OCR failed: ${error?.message || "Unknown error"}`);
    } finally {
      running = false;
      ocrPageBtn.disabled = false;
      ocrAllBtn.disabled = false;
      onAfterRun?.();
    }
  };

  ocrPageBtn.onclick = async () => {
    const page = getVisiblePage?.() || 1;
    await runOcr([page]);
  };
  ocrAllBtn.onclick = async () => {
    const total = getPdfDoc()?.numPages || 0;
    const pages = Array.from({ length: total }, (_x, i) => i + 1);
    await runOcr(pages);
  };
}
