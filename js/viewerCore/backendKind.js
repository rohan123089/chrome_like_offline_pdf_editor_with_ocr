/**
 * Pure ViewerBackend selection — mirrors app.js getOrCreateViewerBackend flags.
 *
 * - nativeViewer off → legacy loadPdf/renderPages (no ViewerBackend)
 * - nativeViewer on, pdfiumViewer off → pdf.js adapter
 * - both on → Pdfium WASM tiled underlay
 *
 * @typedef {"legacy"|"pdfjs"|"pdfium"} ViewerBackendKind
 */

/**
 * @param {{ nativeViewer?: boolean, pdfiumViewer?: boolean } | null | undefined} flags
 * @returns {ViewerBackendKind}
 */
export function resolveViewerBackendKind(flags = {}) {
  if (!flags?.nativeViewer) return "legacy";
  if (flags.pdfiumViewer) return "pdfium";
  return "pdfjs";
}

/**
 * Instantiate a backend (or null for legacy) given flag state and factories.
 * Factories are injected so unit tests can mock without loading pdf.js / WASM.
 *
 * @param {{ nativeViewer?: boolean, pdfiumViewer?: boolean }} flags
 * @param {{
 *   createPdfJs: (...args: any[]) => any,
 *   createPdfium: (...args: any[]) => any,
 * }} factories
 * @param {any} [commonOpts]
 * @returns {any|null}
 */
export function createViewerBackendForFlags(flags, factories, commonOpts) {
  const kind = resolveViewerBackendKind(flags);
  if (kind === "legacy") return null;
  if (kind === "pdfium") {
    if (typeof factories?.createPdfium !== "function") {
      throw new Error("createViewerBackendForFlags: createPdfium required for pdfium kind");
    }
    return factories.createPdfium(commonOpts);
  }
  if (typeof factories?.createPdfJs !== "function") {
    throw new Error("createViewerBackendForFlags: createPdfJs required for pdfjs kind");
  }
  return factories.createPdfJs(commonOpts);
}
