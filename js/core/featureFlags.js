export const featureFlags = {
  onlineModulesEnabled: false,
  aiEnabled: true,
  cloudSyncEnabled: false,
  docxExcelConversionEnabled: false,
  securityEnabled: true,
  /** ViewerBackend seam (pdf.js adapter). False → legacy loadPdf/renderPages unchanged. */
  nativeViewer: false,
  /**
   * When true (with nativeViewer), desktop uses Pdfium WASM tiled underlay
   * (`createPdfiumWasmBackend`). Default false until Electron wiring enables it.
   */
  pdfiumViewer: false,
};

export function isFeatureEnabled(key) {
  return Boolean(featureFlags[key]);
}

export function setFeatureFlag(key, value) {
  if (!(key in featureFlags)) return;
  featureFlags[key] = Boolean(value);
}

/**
 * Desktop Electron auto-enables Pdfium; browser / Start-Web.bat stay on pdf.js.
 * Opt out: `?pdfium=0` or localStorage `pdfEditor.pdfiumOptOut=1`
 * Force on (any host): `?pdfium=1` or localStorage `pdfEditor.pdfium=1`
 * @param {{ isElectron?: boolean, search?: string, storage?: Storage|null }} [opts]
 * @returns {boolean} true if Pdfium flags were turned on
 */
export function applyDesktopPdfiumFlags(opts = {}) {
  const isElectron =
    opts.isElectron != null
      ? Boolean(opts.isElectron)
      : typeof window !== "undefined" && Boolean(window.electronAPI);
  const preferApi =
    opts.preferPdfium != null
      ? Boolean(opts.preferPdfium)
      : typeof window !== "undefined" &&
        typeof window.electronAPI?.preferPdfiumViewer === "function"
        ? Boolean(window.electronAPI.preferPdfiumViewer())
        : isElectron;
  let search = opts.search;
  if (search == null && typeof location !== "undefined") {
    search = location.search || "";
  }
  const storage =
    opts.storage !== undefined
      ? opts.storage
      : typeof localStorage !== "undefined"
        ? localStorage
        : null;

  let param = null;
  try {
    param = new URLSearchParams(search || "").get("pdfium");
  } catch {
    param = null;
  }

  let optedOut = false;
  let forceOn = false;
  try {
    optedOut = storage?.getItem?.("pdfEditor.pdfiumOptOut") === "1";
    forceOn = storage?.getItem?.("pdfEditor.pdfium") === "1";
  } catch {
    /* private mode */
  }

  if (param === "0" || optedOut) {
    setFeatureFlag("nativeViewer", false);
    setFeatureFlag("pdfiumViewer", false);
    return false;
  }
  if (param === "1" || forceOn || (isElectron && preferApi !== false)) {
    setFeatureFlag("nativeViewer", true);
    setFeatureFlag("pdfiumViewer", true);
    return true;
  }
  return false;
}
