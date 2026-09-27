/**
 * Feature capability map: Electron-only gates + tablet heavy-job nudges.
 */

import { getDeviceProfile } from "./deviceProfile.js";
import { canUseSaveFilePicker } from "./core/fileAccess.js";

const HEAVY_OCR_PAGE_THRESHOLD = 3;
const HEAVY_COMPARE_PAGE_THRESHOLD = 8;
const HEAVY_REDACT_PAGE_THRESHOLD = 2;

function isTabletSurface(profile = getDeviceProfile()) {
  return Boolean(profile?.isTabletLike || profile?.isPhoneLike || profile?.isNarrow);
}

/**
 * @param {string} feature
 * @param {{ pageCount?: number, redactPageCount?: number, compressLevel?: string }} [ctx]
 */
export function getCapability(feature, ctx = {}) {
  const profile = getDeviceProfile();
  const isElectron = Boolean(window.electronAPI) || Boolean(profile.isElectron);
  const pageCount = Number(ctx.pageCount) || 0;
  const redactPageCount = Number(ctx.redactPageCount) || 0;
  const compressLevel = String(ctx.compressLevel || "medium").toLowerCase();
  const tablet = isTabletSurface(profile);

  switch (feature) {
    case "setDefaultPdf":
      return {
        available: Boolean(window.electronAPI?.registerAsDefaultPdf),
        preferDesktop: true,
        reason: "Set as Default PDF is only available in the Windows desktop app.",
      };
    case "saveAs":
      return {
        available:
          Boolean(window.electronAPI?.savePdfFile) ||
          Boolean(window.electronAPI?.writePdfFile) ||
          canUseSaveFilePicker(),
        preferDesktop: false,
        reason: canUseSaveFilePicker() || window.electronAPI?.savePdfFile
          ? ""
          : "Save needs Chrome/Edge (File System Access) or the desktop app. Use Download as a fallback.",
      };
    case "ocrAll": {
      const heavy = tablet && pageCount > HEAVY_OCR_PAGE_THRESHOLD;
      return {
        available: true,
        preferDesktop: heavy,
        reason: heavy
          ? `OCR All on ${pageCount} pages is heavy on tablets (CPU/RAM). Prefer the desktop app, or continue if you accept a slower run.`
          : "",
      };
    }
    case "compressMediumHigh": {
      const lossy = compressLevel === "medium" || compressLevel === "high";
      const heavy = tablet && lossy;
      return {
        available: true,
        preferDesktop: heavy,
        reason: heavy
          ? `Compress “${compressLevel}” re-renders every page as JPEG and can strain tablet memory. Prefer desktop for large PDFs.`
          : "",
      };
    }
    case "compare": {
      const heavy = tablet && pageCount > HEAVY_COMPARE_PAGE_THRESHOLD;
      return {
        available: true,
        preferDesktop: heavy,
        reason: heavy
          ? "Comparing large PDFs rasterizes both documents. Prefer desktop for long docs."
          : tablet
            ? "Compare rasterizes pages — keep documents short on tablets."
            : "",
      };
    }
    case "secureRedactExport": {
      const heavy = tablet && redactPageCount >= HEAVY_REDACT_PAGE_THRESHOLD;
      return {
        available: true,
        preferDesktop: heavy,
        reason: heavy
          ? `Secure redact will burn ${redactPageCount} page(s) to images. Prefer desktop for multi-page redact exports.`
          : "",
      };
    }
    default:
      return { available: true, preferDesktop: false, reason: "" };
  }
}

/**
 * Returns false if the user cancels a prefer-desktop confirm, or feature is unavailable.
 */
export function confirmHeavyIfNeeded(feature, ctx = {}) {
  const cap = getCapability(feature, ctx);
  if (!cap.available) {
    window.alert(cap.reason || "This feature is not available here.");
    return false;
  }
  if (cap.preferDesktop && cap.reason) {
    return window.confirm(`${cap.reason}\n\nContinue on this device anyway?`);
  }
  return true;
}

/** Hide / disable Electron-only controls outside Electron. */
export function applyCapabilityUi() {
  const setDefault = document.getElementById("setDefaultPdfBtn");
  const saveAs = document.getElementById("saveAsPdfBtn");
  const defaultCap = getCapability("setDefaultPdf");
  const saveAsCap = getCapability("saveAs");

  if (setDefault) {
    setDefault.classList.toggle("hidden", !defaultCap.available);
    setDefault.disabled = !defaultCap.available;
    if (!defaultCap.available) setDefault.title = defaultCap.reason;
  }
  if (saveAs) {
    if (saveAsCap.available) {
      saveAs.style.display = "";
      saveAs.disabled = false;
      saveAs.textContent = "Save";
      saveAs.title =
        "Save annotated PDF back to the opened file when possible (otherwise pick a location)";
    } else {
      saveAs.style.display = "none";
      saveAs.title = saveAsCap.reason || "Save unavailable in this browser";
    }
  }

  const ocrAll = document.getElementById("ocrAllBtn");
  if (ocrAll && isTabletSurface()) {
    const tip = ocrAll.getAttribute("title") || "";
    if (!/prefer desktop/i.test(tip)) {
      ocrAll.title = (tip ? `${tip} · ` : "") + "Heavy on tablets — prefer desktop for long docs.";
    }
  }
}
