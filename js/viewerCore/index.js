/**
 * viewerCore barrel — stable import surface for Waves A/B/C.
 *
 * Layout / raster / virtualization live here.
 * UX math + interactive zoom are re-exported from their existing modules.
 * Navigation / outline / open-policy helpers were pulled out of app.js.
 * ViewerBackend (pdf.js today; Pdfium later) lives under backend(s)/.
 */

// --- Host adapter ---
export { createViewerHost, bindViewerHostEls } from "./host.js";

// --- ViewerBackend contract + coordinate helpers ---
export {
  pageLocalFromClient,
  clientFromPageLocal,
  contentPointFromClientScroll,
  layoutSizeAtScale,
  hitTestPageAtContentY,
  normalizeOpenSource,
} from "./backend.js";

// --- Backends ---
export {
  resolveViewerBackendKind,
  createViewerBackendForFlags,
} from "./backendKind.js";
export { createPdfJsBackend } from "./backends/pdfJsBackend.js";
export { createPdfiumWasmBackend } from "./backends/pdfiumWasmBackend.js";
export {
  TILE_SIZE,
  tileKey,
  parseTileKey,
  tilesForVisiblePage,
  tileRenderMatrix,
  pageDeviceSize,
  quantizeScale,
  deviceScale,
} from "./backends/pdfium/coords.js";

// --- Navigation / open policy / outline (from app.js) ---
export {
  scrollToPage,
  waitForPageShell,
  centerViewerHorizontally,
  centerViewerOnOpen,
  getVisiblePage,
  shellsInView,
} from "./navigation.js";
export { planOpenRecenter, planHorizontalRecenter } from "./openPolicy.js";
export {
  resolveOutlineDestPage,
  flattenOutlineItems,
  buildOutline,
  shouldExpandOutlineDepth,
  DEFAULT_OUTLINE_COLLAPSE_BELOW,
} from "./outline.js";

// --- Layout / placeholders ---
export {
  expandPageBuffer,
  orderPagesByCenterPriority,
  isFastScrollVelocity,
  sizesAtScale,
  measureBasePageSizes,
  createPageShell,
  resizePageShell,
  applyPagePlaceholders,
} from "./pageLayout.js";

// --- Page rasterizer ---
export {
  computePreviewRenderScale,
  clearPageSlot,
  blitThumbToShell,
  renderPageIntoShell,
  fillTextLayer,
} from "./pageRenderer.js";

// --- Virtualization ---
export { createVirtualizationController } from "./virtualizationController.js";

// --- Pure UX helpers (canonical: js/core/viewerUx.js) ---
export {
  movePageInOrder,
  computeFitWidthZoom,
  computeFitPageZoom,
  computeCenteredScrollLeft,
  computeShellCenterScrollLeft,
  computeShellScrollTop,
  shouldCenterHorizontally,
  computePreservedScrollTop,
  resolveMostVisiblePage,
  thumbDisplayLabel,
  createRenderGate,
  appendIfCurrent,
  createLatestOnlyRunner,
  planOpenLibrary,
  resolveProjectMerge,
  overlayTouchActionForTool,
  shouldHideSidebarForLibraryHome,
  resolvePerfTier,
  resolveRenderDprCap,
  resolveRenderDpr,
  shouldUseSmoothScroll,
  pagePaintOrder,
  resolveZoomCommitDelayMs,
  resolveBoardMaxConcurrent,
  resolveViewerMaxConcurrent,
  resolveViewerFullSettleMs,
  resolveViewerSettleMs,
  yieldToMain,
} from "../core/viewerUx.js";

// --- Interactive zoom (canonical: js/interactiveZoom.js) ---
export {
  contentPointFromClient,
  recordZoomAnchor,
  recordViewportCenterAnchor,
  scrollToKeepFocal,
  restoreZoomAnchorAfterResize,
  capturePageAnchor,
  restorePageAnchor,
  easeResidualOffset,
  attachInteractiveZoom,
} from "../interactiveZoom.js";
