import { effectiveRotation } from "./rotation.js";

function canvasToBlob(canvas, type = "image/jpeg", quality = 0.8) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function getSecuritySupportMessage() {
  return "Open encrypted PDFs with a password. Protect exports with AES-256 user/owner passwords. Compress rewrites pages for real size reduction.";
}

/**
 * Rebuild a PDF as plaintext by rasterizing via pdf.js (needed when streams are encrypted).
 * @returns {Promise<Uint8Array>}
 */
export async function rebuildPdfAsPlainBytes(pdfBytes, {
  password = "",
  pdfJsDoc = null,
  scale = 2,
  rotation = 0,
  format = "png",
  quality = 0.92,
  onProgress = null,
} = {}) {
  const doc =
    pdfJsDoc ||
    (await pdfjsLib.getDocument({
      data: pdfBytes.slice(0),
      ...(password ? { password } : {}),
    }).promise);
  if (!doc?.numPages) {
    throw new Error("Could not unlock this PDF for export. Check the password and try again.");
  }
  const out = await PDFLib.PDFDocument.create();
  const total = doc.numPages;
  const useJpeg = format === "jpeg" || format === "jpg";
  for (let i = 1; i <= total; i += 1) {
    onProgress?.({
      progress: Math.round((i / total) * 90),
      message: `Unlocking page ${i} of ${total}…`,
    });
    const page = await doc.getPage(i);
    const rot = effectiveRotation(page, rotation);
    const baseViewport = page.getViewport({ scale: 1, rotation: rot });
    const viewport = page.getViewport({ scale, rotation: rot });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    const blob = await canvasToBlob(canvas, useJpeg ? "image/jpeg" : "image/png", quality);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const image = useJpeg ? await out.embedJpg(bytes) : await out.embedPng(bytes);
    // Keep original PDF user-space size so annotations map correctly after decrypt.
    const pdfPage = out.addPage([baseViewport.width, baseViewport.height]);
    pdfPage.drawImage(image, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });
  }
  onProgress?.({ progress: 95, message: "Saving unlocked PDF…" });
  return out.save({ useObjectStreams: true, addDefaultPage: false });
}

/**
 * Open an encrypted PDF via pdf.js password callback.
 * Retries until passwordProvider returns empty / null (cancel) or load succeeds.
 */
export async function tryOpenEncryptedPdf(arrayBuffer, passwordProvider) {
  let usedPassword = "";
  let attempts = 0;
  const doc = await new Promise((resolve, reject) => {
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer.slice(0),
      password: "",
    });
    loadingTask.onPassword = async (updatePassword, reason) => {
      try {
        attempts += 1;
        const password = await passwordProvider(reason, attempts);
        if (!password) {
          loadingTask.destroy();
          reject(new Error("Password required to open this PDF."));
          return;
        }
        usedPassword = password;
        updatePassword(password);
      } catch (error) {
        loadingTask.destroy();
        reject(error);
      }
    };
    loadingTask.promise.then(resolve).catch((error) => {
      const msg = String(error?.message || error || "");
      if (/password/i.test(msg)) reject(new Error("Incorrect password or PDF could not be unlocked."));
      else reject(error);
    });
  });
  return { doc, password: usedPassword, attempts };
}

/**
 * Save an unlocked (no encryption) copy. Rebuilds via pdf.js when streams are encrypted.
 */
export async function exportUnlockedPdf(pdfBytes, { password = "", pdfJsDoc = null } = {}) {
  try {
    const src = await PDFLib.PDFDocument.load(pdfBytes);
    const out = await PDFLib.PDFDocument.create();
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p) => out.addPage(p));
    return out.save({ useObjectStreams: true, addDefaultPage: false });
  } catch (error) {
    if (!password && !pdfJsDoc) {
      throw new Error(
        "This PDF is encrypted. Open it with the password first, then export an unlocked copy.",
      );
    }
    try {
      return await rebuildPdfAsPlainBytes(pdfBytes, {
        password,
        pdfJsDoc,
        scale: 1.75,
        format: "jpeg",
        quality: 0.9,
      });
    } catch (rebuildError) {
      throw new Error(
        rebuildError?.message ||
          "Could not rebuild an unlocked PDF. Encrypted content may need the correct password.",
      );
    }
  }
}

/**
 * Password-protect a PDF (AES-256) using vendored @pdfsmaller/pdf-encrypt.
 */
export async function protectPdfWithPassword(pdfBytes, userPassword, options = {}) {
  const password = String(userPassword || "").trim();
  if (!password) throw new Error("Enter a password to protect this PDF.");
  if (password.length < 4) throw new Error("Use at least 4 characters for the password.");

  const { encryptPDF } = await import("../../libs/pdf-encrypt/index.mjs");
  const input = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  const encrypted = await encryptPDF(input, password, {
    ownerPassword: options.ownerPassword || password,
    algorithm: options.algorithm || "AES-256",
    allowPrinting: options.allowPrinting !== false,
    allowModifying: options.allowModifying === true,
    allowCopying: options.allowCopying === true,
    allowAnnotating: options.allowAnnotating === true,
    allowFillingForms: options.allowFillingForms !== false,
    allowExtraction: options.allowExtraction === true,
    allowAssembly: options.allowAssembly === true,
    allowHighQualityPrint: options.allowHighQualityPrint !== false,
  });
  return encrypted instanceof Uint8Array ? encrypted : new Uint8Array(encrypted);
}

/**
 * Compress PDF. Low = rewrite object streams. Medium/High = rasterize pages to JPEG and rebuild.
 * @returns {{ bytes: Uint8Array, before: number, after: number, savingsPct: number, label: string }}
 */
export async function compressPdf(pdfBytes, level = "medium", options = {}) {
  const before = pdfBytes.byteLength || pdfBytes.length || 0;
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  const password = options.password || "";
  const pdfJsDoc = options.pdfJsDoc || null;

  if (level === "low") {
    onProgress?.({ progress: 40, message: "Rewriting PDF structure…" });
    let bytes;
    try {
      const doc = await PDFLib.PDFDocument.load(pdfBytes);
      bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    } catch {
      bytes = await rebuildPdfAsPlainBytes(pdfBytes, {
        password,
        pdfJsDoc,
        scale: 1.5,
        format: "jpeg",
        quality: 0.85,
        onProgress,
      });
    }
    const after = bytes.byteLength;
    return {
      bytes,
      before,
      after,
      savingsPct: before ? Math.round((1 - after / before) * 100) : 0,
      label: `${formatBytes(before)} → ${formatBytes(after)}`,
    };
  }

  const scale = level === "high" ? 1.1 : 1.6;
  const quality = level === "high" ? 0.52 : 0.72;
  const pdfDoc =
    pdfJsDoc ||
    (await pdfjsLib.getDocument({
      data: pdfBytes.slice(0),
      ...(password ? { password } : {}),
    }).promise);
  const out = await PDFLib.PDFDocument.create();
  const total = pdfDoc.numPages;

  for (let i = 1; i <= total; i += 1) {
    onProgress?.({
      progress: Math.round((i / total) * 90),
      message: `Compressing page ${i} of ${total}…`,
    });
    const page = await pdfDoc.getPage(i);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    const blob = await canvasToBlob(canvas, "image/jpeg", quality);
    const jpg = new Uint8Array(await blob.arrayBuffer());
    const image = await out.embedJpg(jpg);
    const pdfPage = out.addPage([image.width, image.height]);
    pdfPage.drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  }

  onProgress?.({ progress: 95, message: "Saving compressed PDF…" });
  const bytes = await out.save({ useObjectStreams: true, addDefaultPage: false });
  const after = bytes.byteLength;
  return {
    bytes,
    before,
    after,
    savingsPct: before ? Math.round((1 - after / before) * 100) : 0,
    label: `${formatBytes(before)} → ${formatBytes(after)}`,
  };
}

export { formatBytes };
