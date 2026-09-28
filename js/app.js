import { setFeatureFlag, isFeatureEnabled, applyDesktopPdfiumFlags } from "./core/featureFlags.js";
import { agentLog, measureViewerCenter } from "./debugSessionLog.js";
import { subscribeTasks, getTasks, runTask } from "./core/taskBus.js";
import {
  mergePdfs,
  splitPdfByRanges,
  reorderPdf,
  addPageNumbers,
  addBatesNumbers,
  deletePages,
  duplicatePages,
  appendPdfsToBase,
  splitPdfIntoSinglePagePdfs,
  rotatePages,
  insertBlankAfterPages,
} from "./core/docOps.js";
import { pdfToImages, imagesToPdf, markdownToPdf, htmlToPdf, makeCloudConversionAdapter } from "./core/conversion.js";
import { comparePdfs } from "./core/compare.js";
import { tryOpenEncryptedPdf, getSecuritySupportMessage, compressPdf, protectPdfWithPassword, exportUnlockedPdf, rebuildPdfAsPlainBytes, formatBytes } from "./core/security.js";
import { createAiPanel } from "./aiPanel.js";
import { setBuiltinProvider } from "./core/ai.js";
import { builtinProvider, builtinSupported } from "./core/aiEngines/builtin.js";
import { openExternalUrl } from "./home/folderSources.js";
import { getCurrentAccount, signInMock, signOut, saveCloudProjectMock, queueDraftForSync, flushDraftQueue, makeCloudSyncAdapter } from "./core/accountSync.js";
import { getRuntimeConfig, setRuntimeConfig } from "./core/runtimeConfig.js";
import {
  canUseGoogleDrive,
  clearDriveSession,
  clearDriveToken,
  connectGoogleDrive,
  ensureAccessToken,
  resumeDriveSession,
  getDriveAccount,
  getLinkForFingerprint,
  isDriveConnected,
  hasLiveDriveToken,
  listDriveLibrary,
  listDriveBoards,
  openDriveDocument,
  openBoardFromDrive,
  savePdfBundleToDrive,
  saveBoardBundleToDrive,
  shareDriveFile,
  downloadDriveFile,
  fetchDriveNotes,
  trashDriveFiles,
  readDriveRoots,
  writeDriveRoots,
} from "./core/googleDrive.js";
import {
  listRecentPdfs,
  upsertRecentPdf,
  markRecentCached,
  fingerprintsToEvictFromCache,
  recentCacheKey,
  formatRecentWhen,
} from "./core/recentPdfs.js";
import { openPhoneDrawSession, closePhoneDrawSession, getImageDataUrl, copyPhoneDrawUrl } from "./phoneCompanion.js";
import { wireOcrButtons } from "./ocr.js";
import { burnRedactedPages, scaleRedactAnnsForBurn } from "./core/secureRedact.js";
import {
  canUseFileSystemAccess,
  canUseSaveFilePicker,
  pickOpenDocumentHandle,
  writeToFileHandle,
  pickSavePdfHandleAndWrite,
  fileFromDataTransfer,
} from "./core/fileAccess.js";
import {
  initBoardController,
  enterBoardMode,
  exitBoardMode,
  isBoardMode,
  isBoardDirty,
  getBoard,
  tryRestoreBoardSession,
  boardUndo,
  boardRedo,
  boardDeleteSelected,
  onBoardToolChanged,
  flushBoardPersist,
  zoomActiveBoardColumn,
  setActiveBoardColumnZoom,
  exportBoardPdfBytes,
  getBoardSourcePath,
  setBoardSourcePath,
  addPdfBytes,
} from "./board/boardController.js";
import { initDeviceProfile, onDeviceProfileChange, getDeviceProfile } from "./deviceProfile.js";
import { applyCapabilityUi, confirmHeavyIfNeeded } from "./capabilities.js";
import {
  notePenActivity,
  notePenPointerDown,
  notePenPointerUp,
  shouldAcceptInkPointer,
  normalizePressure,
  strokeWidthForPressure,
  tiltWidthBoost,
  maxPointStroke,
  mapInkPoint,
} from "./core/stylus.js";
import {
  migrateProjectToV5,
  buildV5ProjectData,
  annotationToLayout,
  layoutPointToPage,
  layoutToPage,
  rotateAnnotationClockwise90,
} from "./core/documentSpace.js";
import {
  smoothStroke,
  shapeDrawingFromDrag,
  constrainShapeEnd,
  SHAPE_KINDS,
  annotationIdsUnderEraser,
} from "./core/inkTools.js";
import { resolvePerfBudgets } from "./core/perfBudgets.js";
import { peekBoardSessionMeta, loadBoardSession, markLastSessionLibrary } from "./board/boardSession.js";
import { readClipboardPayload } from "./board/clipboard.js";
import { initHome } from "./home/homeController.js";
import { getOpenTarget, getRoot, listRoots, matchSourcePath, readRootFile, rootTagId, updateRoot, writeNewRootFile, FileExistsError } from "./home/folderSources.js";
import { readNotes, writeNotes } from "./home/notesStore.js";
import { recordOpen, updateStats } from "./home/fileStats.js";
import { captureDocument, addOcrText } from "./home/textIndex.js";
import { homeGet, homePut } from "./home/homeDb.js";
import { matchRootLinks, mergeRootLists } from "./home/homeModel.js";
import {
  // viewerCore barrel (Wave 0) — layout / zoom / nav / outline
  attachInteractiveZoom,
  recordViewportCenterAnchor,
  restoreZoomAnchorAfterResize,
  capturePageAnchor,
  restorePageAnchor,
  easeResidualOffset,
  movePageInOrder,
  computeFitWidthZoom,
  computeFitPageZoom,
  computeCenteredScrollLeft,
  computePreservedScrollTop,
  thumbDisplayLabel,
  createRenderGate,
  resolveRenderDpr,
  shouldUseSmoothScroll,
  yieldToMain,
  appendIfCurrent,
  createLatestOnlyRunner,
  planOpenLibrary,
  resolveProjectMerge,
  overlayTouchActionForTool,
  shouldHideSidebarForLibraryHome,
  resolveViewerMaxConcurrent,
  resolveViewerFullSettleMs,
  resolveViewerSettleMs,
  measureBasePageSizes,
  sizesAtScale,
  applyPagePlaceholders,
  renderPageIntoShell,
  clearPageSlot,
  blitThumbToShell,
  computePreviewRenderScale,
  createVirtualizationController,
  createViewerHost,
  createPdfJsBackend,
  createPdfiumWasmBackend,
  createViewerBackendForFlags,
  resolveViewerBackendKind,
  scrollToPage as scrollToPageCore,
  centerViewerHorizontally as centerViewerHorizontallyCore,
  centerViewerOnOpen as centerViewerOnOpenCore,
  getVisiblePage as getVisiblePageCore,
  planOpenRecenter,
  buildOutline as buildOutlineCore,
} from "./viewerCore/index.js";

const SIDEBAR_PREF_KEY = "pdfEditor.sidebarOpen";

const state = {
  pdfBytes: null,
  pdfName: "",
  pdfFingerprint: "",
  pdfPassword: "",
  pdfDoc: null,
  pageInfo: [],
  /** @type {{ page: number, width: number, height: number }[]} scale=1 sizes for current rotation */
  basePageSizes: [],
  pageTextCache: [],
  annotations: [],
  selectedId: null,
  tool: "select",
  shapeKind: "arrow",
  dirty: false,
  redactWarningShown: false,
  zoom: 1.5,
  /** @type {"manual"|"width"|"page"} */
  viewerFitMode: "manual",
  rotation: 0,
  twoPage: false,
  history: [],
  redoStack: [],
  savedSignature: localStorage.getItem("chromeLikePdf.signature") || "",
  savedImage: localStorage.getItem("chromeLikePdf.imageStamp") || "",
  signatureMode: "draw",
  uploadedSignatureDataUrl: "",
  renderScheduled: false,
  sigHasInk: false,
  pendingFocusAnnId: null,
  /** @type {FileSystemFileHandle | null} */
  pdfFileHandle: null,
  /** Absolute path when opened via Electron (for overwrite). */
  pdfSourcePath: "",
  driveDocs: [],
  driveBoards: [],
  driveLibraryQuery: "",
  driveStatusText: "",
  libraryVisible: true,
  /** Home folder the open PDF came from: { rootId, rel } (drives Drive path tags). */
  homeSource: null,
};
/** Home browser controller; assigned at boot once the DOM hooks exist. */
let homeBrowser = null;
let editorOcrRunning = false;

pdfjsLib.GlobalWorkerOptions.workerSrc = "libs/pdf.worker.min.js";

const DB_NAME = "chromeLikePdfEditorDB";
const DB_VERSION = 1;
const STORE = "session";

const $ = (id) => document.getElementById(id);
const pagesEl = $("pages");
const viewer = $("viewer");
let interactiveZoomController = null;
const statusEl = $("status");
const emptyEl = $("empty");
const thumbsEl = $("thumbs");
const outlineEl = $("outline");
const resultsEl = $("searchResults");
const searchInput = $("searchInput");
const colorInput = $("color");
const sizeInput = $("size");
const colorMoreInput = $("colorMore");
const sizeMoreInput = $("sizeMore");
/** Separate defaults: draw stroke px vs text/note pt. */
const inkSizeByRole = { draw: 3, text: 16, highlight: 14 };

/** viewerCore host — DOM hooks; chrome side-effects via onPageChange. */
const viewerHost = createViewerHost({
  viewerEl: viewer,
  pagesEl,
  ensurePlaceholders: async (page) => {
    if (!state.pdfDoc || !pagesEl) return;
    const hasShells = pagesEl.querySelector(".pageShell");
    if (!hasShells) {
      // No placeholders yet — lay out pages so scrollToPage can find a shell.
      await renderPages({ skipThumbs: true, deferThumbs: true, scroll: "none", inPlace: false });
      return;
    }
    pageVirtualizer?.refresh?.({ immediate: true, preservePaint: true });
    // Nudge scroll virtualizer toward the target page if shells exist but are inert.
    void page;
  },
  onPageChange: () => {
    // Do NOT auto-close the drawer here. Closing triggers layout/fit sync that
    // resets viewer.scrollTop and cancels thumb jump/reorder (debug 595858).
    scheduleActiveThumbSync();
  },
});

/**
 * ViewerBackend seam.
 * nativeViewer === false → never opened; legacy loadPdf/renderPages unchanged.
 * pdfiumViewer === true (Electron auto-enable) → Pdfium WASM tiled underlay;
 * falls back to pdf.js paint if init/open fails.
 * @type {ReturnType<typeof createPdfJsBackend>|ReturnType<typeof createPdfiumWasmBackend>|null}
 */
let viewerBackend = null;
/** True only after a successful Pdfium open for the current document. */
let pdfiumSessionOk = false;

/** Desktop Electron → Pdfium; browser / Start-Web.bat stay on pdf.js. */
applyDesktopPdfiumFlags();

function isPdfiumPaintActive() {
  return (
    pdfiumSessionOk &&
    Boolean(viewerBackend) &&
    typeof viewerBackend.renderVisibleTiles === "function"
  );
}

async function destroyViewerBackend() {
  pdfiumSessionOk = false;
  const be = viewerBackend;
  viewerBackend = null;
  if (!be) return;
  try {
    await be.close?.();
  } catch {
    /* ignore */
  }
  try {
    await be.destroy?.();
  } catch {
    /* ignore */
  }
}

function viewerBackendCommonOpts() {
  const budgets = resolvePerfBudgets(getDeviceProfile());
  return {
    host: viewerHost,
    getRotation: () => state.rotation,
    twoPage: () => state.twoPage,
    onOverlay: (overlay, pageNumber) => wirePageOverlay(overlay, pageNumber),
    yieldFn: yieldToMain,
    dpr: () => resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile()),
    cacheEntries: budgets.tileCacheEntries,
    concurrency: budgets.tileConcurrency,
  };
}

function getOrCreateViewerBackend() {
  if (!isFeatureEnabled("nativeViewer")) return null;
  if (!viewerBackend) {
    viewerBackend = createViewerBackendForFlags(
      {
        nativeViewer: true,
        pdfiumViewer: isFeatureEnabled("pdfiumViewer"),
      },
      {
        createPdfJs: (opts) => createPdfJsBackend({ ...opts, pdfjsLib }),
        createPdfium: (opts) => createPdfiumWasmBackend(opts),
      },
      viewerBackendCommonOpts(),
    );
  }
  return viewerBackend;
}

/**
 * Open Pdfium when flags are on. On failure: destroy backend, warn once, keep pdf.js paint.
 * @param {ArrayBuffer|Uint8Array} arrayBuffer
 * @param {string} [password]
 * @returns {Promise<boolean>}
 */
async function tryOpenPdfiumBackend(arrayBuffer, password = "") {
  await destroyViewerBackend();
  if (
    resolveViewerBackendKind({
      nativeViewer: isFeatureEnabled("nativeViewer"),
      pdfiumViewer: isFeatureEnabled("pdfiumViewer"),
    }) !== "pdfium"
  ) {
    return false;
  }
  try {
    viewerBackend = createViewerBackendForFlags(
      { nativeViewer: true, pdfiumViewer: true },
      {
        createPdfJs: (opts) => createPdfJsBackend({ ...opts, pdfjsLib }),
        createPdfium: (opts) => createPdfiumWasmBackend(opts),
      },
      viewerBackendCommonOpts(),
    );
    if (!viewerBackend?.open) throw new Error("Pdfium backend missing open()");
    const data =
      arrayBuffer instanceof ArrayBuffer
        ? arrayBuffer.slice(0)
        : arrayBuffer.buffer.slice(
            arrayBuffer.byteOffset,
            arrayBuffer.byteOffset + arrayBuffer.byteLength
          );
    await viewerBackend.open({ data, password: password || undefined });
    viewerBackend.setViewTransform?.({
      scale: state.zoom,
      scrollX: viewer?.scrollLeft || 0,
      scrollY: viewer?.scrollTop || 0,
    });
    pdfiumSessionOk = true;
    // #region agent log
    agentLog({
      hypothesisId: "E",
      location: "app.js:tryOpenPdfiumBackend",
      message: "Pdfium backend open OK",
      data: { pageCount: viewerBackend.getPageCount?.() ?? null },
      runId: "post-fix",
    });
    // #endregion
    return true;
  } catch (error) {
    // #region agent log
    agentLog({
      hypothesisId: "E",
      location: "app.js:tryOpenPdfiumBackend",
      message: "Pdfium backend open FAILED",
      data: { error: String(error?.message || error) },
      runId: "post-fix",
    });
    // #endregion
    console.warn("[pdf-editor] Pdfium init failed — falling back to pdf.js", error);
    await destroyViewerBackend();
    if (statusEl) statusEl.textContent = "Pdfium unavailable — using pdf.js renderer.";
    return false;
  }
}

function syncPdfiumViewTransform() {
  if (!isPdfiumPaintActive()) return;
  viewerBackend.setViewTransform({
    scale: state.zoom,
    scrollX: viewer?.scrollLeft || 0,
    scrollY: viewer?.scrollTop || 0,
  });
}

/**
 * Request tiled paint for pages near the viewport (Pdfium path only).
 * @param {Iterable<number>|null} [pages]
 * @param {string} [reason]
 */
function paintPdfiumTiles(pages = null, reason = "virtualizer") {
  if (!isPdfiumPaintActive()) return Promise.resolve();
  const list =
    pages != null
      ? [...pages].map(Number).filter((n) => Number.isFinite(n) && n >= 1)
      : undefined;
  const dpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
  return viewerBackend.renderVisibleTiles({
    pages: list?.length ? list : undefined,
    zoom: state.zoom,
    dpr,
    reason,
  });
}
const sigPad = $("sigPad");
const sigCtx = sigPad.getContext("2d");
const sigTypePreview = $("sigTypePreview");
const sigTypeCtx = sigTypePreview.getContext("2d");
const sigTypeInput = $("sigTypeInput");
const sigFontSelect = $("sigFontSelect");

let activeDraw = null;
let activeDrawCleanup = null;
let annotationDragActive = false;
let observer = null;
const renderGate = createRenderGate();
const runPageRender = createLatestOnlyRunner();
const docOpsStripGate = createRenderGate();
const runDocOpsStrip = createLatestOnlyRunner();
let thumbReorderBusy = false;
/** @type {ReturnType<typeof createVirtualizationController> | null} */
let pageVirtualizer = null;
/** @type {Map<number, { cancel?: () => void } | null>} */
const pageRenderTasks = new Map();

function cancelActivePageRender() {
  pageVirtualizer?.cancelAll();
  for (const task of pageRenderTasks.values()) {
    try {
      task?.cancel?.();
    } catch {
      /* ignore */
    }
  }
  pageRenderTasks.clear();
}

/** Pending delayed clears for pages that left the buffer (page → timeout id). */
const softRetainTimers = new Map();

function cancelSoftRetain(pageNumber) {
  const id = softRetainTimers.get(pageNumber);
  if (id == null) return;
  window.clearTimeout(id);
  softRetainTimers.delete(pageNumber);
}

function cancelAllSoftRetain() {
  for (const id of softRetainTimers.values()) window.clearTimeout(id);
  softRetainTimers.clear();
}

function destroyPageVirtualizer() {
  cancelActivePageRender();
  cancelAllSoftRetain();
  pageVirtualizer?.destroy();
  pageVirtualizer = null;
}

function wirePageOverlay(overlay, pageNumber) {
  if (!overlay || overlay.dataset.wired === "1") return;
  overlay.dataset.wired = "1";
  overlay.addEventListener("click", (event) => handleOverlayClick(event, pageNumber, overlay));
  overlay.addEventListener("pointerdown", (event) => handleOverlayDown(event, pageNumber, overlay));
  const textLayer = overlay.parentElement?.querySelector(".textLayer");
  if (textLayer && textLayer.dataset.wired !== "1") {
    textLayer.dataset.wired = "1";
    textLayer.addEventListener("pointerdown", (event) => handleHighlightDown(event, pageNumber, overlay, textLayer));
  }
}

function buildTextSpan(item, viewportCss) {
  const tx = pdfjsLib.Util.transform(viewportCss.transform, item.transform);
  const span = document.createElement("span");
  span.textContent = item.str;
  span.style.left = `${tx[4]}px`;
  span.style.top = `${tx[5] - tx[3]}px`;
  span.style.fontSize = `${Math.abs(tx[3])}px`;
  span.style.fontFamily = item.fontName || "sans-serif";
  span.style.transform = `scaleX(${tx[0] / Math.abs(tx[3] || 1)})`;
  return span;
}

function ensurePageVirtualizer() {
  if (pageVirtualizer) return pageVirtualizer;
  const profile = getDeviceProfile();
  const budgets = resolvePerfBudgets(profile);
  const softRetain = softRetainTimers;
  pageVirtualizer = createVirtualizationController({
    viewer,
    pagesEl,
    bufferPages: budgets.bufferPages,
    maxConcurrent: resolveViewerMaxConcurrent(profile),
    fullSettleMs: resolveViewerFullSettleMs(profile),
    getNumPages: () => state.pdfDoc?.numPages || 0,
    mountPreview: async (pageNumber, { isCurrent, setTask }) => {
      cancelSoftRetain(pageNumber);
      if (!state.pdfDoc || !isCurrent()) return;
      const shell = pagesEl?.querySelector(`.pageShell[data-page="${pageNumber}"]`);
      if (!shell) return;
      const info = state.pageInfo.find((p) => p.page === pageNumber);
      // Already painted (e.g. zoom settle): keep those pixels stretched to the new
      // size rather than swapping in the blurry sidebar thumb.
      if (isPdfiumPaintActive() && shell.querySelector(".pdfTileLayer canvas")) {
        await paintPdfiumTiles([pageNumber], "preview");
        return;
      }
      const painted = shell.querySelector("canvas.pdfCanvas");
      if (!isPdfiumPaintActive() && painted && shell.dataset.renderQuality && info) {
        painted.style.width = `${info.width}px`;
        painted.style.height = `${info.height}px`;
        return;
      }
      // Prefer an instant blit from the sidebar thumb when available.
      const thumbCanvas = thumbsEl?.querySelector(`.thumb[data-page="${pageNumber}"] canvas`);
      if (
        thumbCanvas &&
        info &&
        blitThumbToShell(shell, thumbCanvas, info.width, info.height)
      ) {
        if (isPdfiumPaintActive()) {
          // Thumb stays until Pdfium tiles replace the full-page canvas.
          return;
        }
        return;
      }
      if (!isCurrent()) return;
      if (isPdfiumPaintActive()) {
        await paintPdfiumTiles([pageNumber], "preview");
        return;
      }
      const result = await renderPageIntoShell({
        pdfDoc: state.pdfDoc,
        pageNumber,
        shell,
        scale: state.zoom,
        rotation: state.rotation,
        dpr: 1,
        renderScale: computePreviewRenderScale(state.zoom),
        quality: "preview",
        skipTextLayer: true,
        isCurrent,
        setTask: (task) => {
          setTask(task);
          if (task) pageRenderTasks.set(pageNumber, task);
          else pageRenderTasks.delete(pageNumber);
        },
      });
      if (result.cancelled || !isCurrent()) {
        pageRenderTasks.delete(pageNumber);
        // Keep any partial preview if still desired; unmount path clears when leaving buffer.
        return;
      }
    },
    mountFull: async (pageNumber, { isCurrent, setTask }) => {
      cancelSoftRetain(pageNumber);
      if (!state.pdfDoc || !isCurrent()) return;
      const shell = pagesEl?.querySelector(`.pageShell[data-page="${pageNumber}"]`);
      if (!shell) return;
      if (isPdfiumPaintActive()) {
        if (!isCurrent()) return;
        await paintPdfiumTiles([pageNumber], "full");
        if (!isCurrent()) return;
        renderAnnotations();
        applyPointerMode();
        return;
      }
      const dpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
      const result = await renderPageIntoShell({
        pdfDoc: state.pdfDoc,
        pageNumber,
        shell,
        scale: state.zoom,
        rotation: state.rotation,
        dpr,
        quality: "full",
        skipTextLayer: false,
        buildTextSpan,
        isCurrent,
        setTask: (task) => {
          setTask(task);
          if (task) pageRenderTasks.set(pageNumber, task);
          else pageRenderTasks.delete(pageNumber);
        },
      });
      if (result.cancelled || !isCurrent()) {
        pageRenderTasks.delete(pageNumber);
        return;
      }
      renderAnnotations();
      applyPointerMode();
    },
    unmountPage: (pageNumber) => {
      const task = pageRenderTasks.get(pageNumber);
      if (task) {
        try {
          task.cancel?.();
        } catch {
          /* ignore */
        }
        pageRenderTasks.delete(pageNumber);
      }
      // Soft retain: delay clearing so scroll-back / resize does not flash blank.
      const prev = softRetain.get(pageNumber);
      if (prev) window.clearTimeout(prev);
      softRetain.set(
        pageNumber,
        window.setTimeout(() => {
          softRetain.delete(pageNumber);
          while (softRetain.size > budgets.softRetainPages) {
            const oldest = softRetain.keys().next().value;
            window.clearTimeout(softRetain.get(oldest));
            softRetain.delete(oldest);
            const oldShell = pagesEl?.querySelector(`.pageShell[data-page="${oldest}"]`);
            if (oldShell) clearPageSlot(oldShell);
          }
          const shell = pagesEl?.querySelector(`.pageShell[data-page="${pageNumber}"]`);
          if (shell) clearPageSlot(shell);
        }, 2800)
      );
    },
    onAfterSync: (desired, meta) => {
      if (!isPdfiumPaintActive()) return;
      // Preview phase during fast scroll: skip heavy tile churn; full settle re-requests.
      if (meta?.scrollingFast && meta?.phase === "preview") return;
      const pages = meta?.intersecting?.size ? meta.intersecting : desired;
      void paintPdfiumTiles(pages, meta?.phase === "full" ? "settle" : "sync");
    },
  });
  return pageVirtualizer;
}

let docOpsOrder = [];
const docOpsSelected = new Set();
let docOpsAnchorSlot = null;
let docOpsStripWired = false;
let docOpsLastDragEndMs = 0;

function setDebugStage(stage) {
  const el = $("debugStage");
  if (el) el.textContent = `Debug stage: ${stage}`;
}


function status(message) {
  statusEl.textContent = message;
}

function updateFileNameLabel() {
  const el = $("fileNameLabel");
  if (!el) return;
  el.textContent = state.pdfName || "Untitled.pdf";
  el.title = state.pdfName || "Untitled.pdf";
}

function syncInkSizeLabel() {
  const el = $("inkSizeLabel");
  if (!el || !sizeInput) return;
  const n = Number(sizeInput.value) || (state.tool === "draw" ? 3 : 16);
  const drawLike = state.tool === "draw" || state.tool === "shape" || state.tool === "highlight";
  el.textContent = drawLike ? `${n}px` : `${n}pt`;
}

function syncLinkedInkControls(source) {
  if (source === "main") {
    if (colorMoreInput && colorInput) colorMoreInput.value = colorInput.value;
    if (sizeMoreInput && sizeInput) sizeMoreInput.value = sizeInput.value;
  } else if (source === "more") {
    if (colorInput && colorMoreInput) colorInput.value = colorMoreInput.value;
    if (sizeInput && sizeMoreInput) sizeInput.value = sizeMoreInput.value;
  }
  const tool = state.tool;
  const n = Number(sizeInput?.value) || 16;
  if (tool === "draw" || tool === "shape") inkSizeByRole.draw = n;
  else if (tool === "highlight") inkSizeByRole.highlight = n;
  else if (tool === "text" || tool === "note" || tool === "changetext") inkSizeByRole.text = n;
  syncInkSizeLabel();
}

function applyInkSizeForTool(tool) {
  if (!sizeInput) return;
  if (tool === "draw") sizeInput.value = String(inkSizeByRole.draw);
  else if (tool === "highlight") sizeInput.value = String(inkSizeByRole.highlight);
  else if (tool === "text" || tool === "note" || tool === "changetext") sizeInput.value = String(inkSizeByRole.text);
  syncLinkedInkControls("main");
}

function updateInkToolChrome(tool) {
  const inkTools = new Set(["draw", "shape", "text", "note", "highlight", "changetext"]);
  document.body.classList.toggle("ink-tool-active", inkTools.has(tool));
  applyInkSizeForTool(tool === "shape" ? "draw" : tool);
}

function resolveDrawStrokeSize() {
  const n = Number(sizeInput?.value);
  if (Number.isFinite(n) && n > 0) return n;
  return inkSizeByRole.draw || 3;
}

function setMoreMenuOpen(open) {
  const menu = $("moreMenu");
  const btn = $("moreBtn");
  if (!menu || !btn) return;
  if (open) {
    const r = btn.getBoundingClientRect();
    menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    menu.style.top = `${r.bottom + 6}px`;
    menu.style.maxHeight = `${Math.max(160, Math.min(520, window.innerHeight - r.bottom - 18))}px`;
  }
  menu.classList.toggle("open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setDocOpsSection(section) {
  document.querySelectorAll(".docOpsRailBtn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.docopsSection === section);
  });
  document.querySelectorAll(".docOpsSection").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.docopsPanel === section);
  });
}

function updateDocOpsMeta() {
  const el = $("docOpsMeta");
  if (!el) return;
  const name = state.pdfName || "No document";
  const n = state.pdfDoc?.numPages;
  el.textContent = n ? `${name} · ${n} page${n === 1 ? "" : "s"}` : name;
}

function handleError(error, userMessage, details = {}) {
  const extra = Object.keys(details).length ? ` (${JSON.stringify(details)})` : "";
  console.error("[pdf-editor]", userMessage, error, details);
  status(`${userMessage}${extra}`);
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function cloneAnnotations(annotations) {
  return JSON.parse(JSON.stringify(annotations));
}

function markDirty() {
  state.dirty = true;
}

function pushHistory() {
  markDirty();
  state.history.push(cloneAnnotations(state.annotations));
  if (state.history.length > 80) state.history.shift();
  state.redoStack = [];
}

function scheduleRenderAnnotations() {
  if (annotationDragActive) return;
  if (state.renderScheduled) return;
  state.renderScheduled = true;
  requestAnimationFrame(() => {
    state.renderScheduled = false;
    if (annotationDragActive) return;
    renderAnnotations();
  });
}

function cancelActiveInkGesture() {
  if (typeof activeDrawCleanup === "function") {
    try {
      activeDrawCleanup();
    } catch {
      /* ignore */
    }
  }
  activeDrawCleanup = null;
  activeDraw = null;
}

function getPageInfo(pageNumber) {
  return state.pageInfo.find((p) => p.page === pageNumber);
}

function cleanAnnotation(ann) {
  const allowedTypes = new Set([
    "text",
    "note",
    "highlight",
    "drawing",
    "signature",
    "image",
    "redact",
    "changetext",
    "watermark",
    "formtext",
    "formcheck",
    "sigfield",
    "sticker",
  ]);
  if (!allowedTypes.has(ann.type) || !ann.id || !ann.page) return null;
  const clean = { ...ann };
  clean.x = Number.isFinite(clean.x) ? Math.max(0, clean.x) : 0;
  clean.y = Number.isFinite(clean.y) ? Math.max(0, clean.y) : 0;
  clean.w = Number.isFinite(clean.w) ? Math.max(2, clean.w) : 20;
  clean.h = Number.isFinite(clean.h) ? Math.max(2, clean.h) : 20;
  if (clean.type === "formcheck") clean.checked = Boolean(clean.checked);
  if (clean.type === "sigfield" && !clean.label) clean.label = "Sign here";
  if (clean.type === "formtext" && clean.text == null) clean.text = "";
  if (clean.type === "sticker") {
    clean.covered = clean.covered !== false;
    if (clean.label == null) clean.label = "Tap to reveal";
  }
  return clean;
}

function sanitizeAllAnnotations() {
  state.annotations = state.annotations.map(cleanAnnotation).filter(Boolean);
}

function pruneEmptyTextAnnotations({ keepSelected = true } = {}) {
  const before = state.annotations.length;
  state.annotations = state.annotations.filter((a) => {
    if (a.type !== "text" && a.type !== "note" && a.type !== "changetext") return true;
    if (keepSelected && a.id === state.selectedId) return true;
    return String(a.text || "").trim().length > 0;
  });
  if (state.selectedId && !state.annotations.find((a) => a.id === state.selectedId)) {
    state.selectedId = null;
  }
  if (before !== state.annotations.length) scheduleRenderAnnotations();
}

function isEditableTextAnnotation(annotation) {
  if (!annotation) return false;
  return (
    annotation.type === "text" ||
    annotation.type === "note" ||
    annotation.type === "changetext" ||
    annotation.type === "formtext"
  );
}

/** Inner editable node — keep .resize outside contentEditable (typed text was landing in the 11px handle). */
function annTextBody(el) {
  return el?.querySelector?.(".annBody") || null;
}

function annIsEditing(el) {
  const body = annTextBody(el);
  return Boolean(body?.isContentEditable || el?.isContentEditable);
}

function focusAnnText(el, { placeCaretAtEnd = false } = {}) {
  const body = annTextBody(el) || el;
  if (!body || body.contentEditable !== "true") return false;
  body.focus({ preventScroll: true });
  if (placeCaretAtEnd) {
    const range = document.createRange();
    range.selectNodeContents(body);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
  return true;
}

/** Grow the box only when wrapped text no longer fits — never per keystroke. */
function growAnnToFitText(el, body, annotation) {
  const overflow = body.scrollHeight - body.clientHeight;
  if (overflow <= 0) return;
  const layoutH = el.offsetHeight + overflow;
  el.style.height = `${layoutH}px`;
  annotation.h = Math.max(annotation.h, layoutToPage(layoutH, state.zoom));
}

/** `annotation` is the stored (page-space) object; `layout` is its zoom-scaled render copy. */
function mountAnnTextBody(el, annotation, layout, { canEdit, trimOnBlur = true } = {}) {
  const body = document.createElement("div");
  body.className = "annBody";
  body.textContent = layout.text || "";
  body.spellcheck = false;
  if (canEdit) body.contentEditable = "true";
  body.onfocus = () => {
    body.dataset.textSnapshot = annotation.text || "";
  };
  body.oninput = () => {
    annotation.text = body.textContent || "";
    growAnnToFitText(el, body, annotation);
  };
  body.onblur = () => {
    // Remount/wipe detaches the node and fires blur — don't prune/commit that as "user left".
    if (!body.isConnected) return;
    const raw = body.textContent || "";
    const next = trimOnBlur ? raw.trim() : raw;
    const prev = body.dataset.textSnapshot ?? "";
    if (next !== prev) {
      annotation.text = prev;
      pushHistory();
      annotation.text = next;
    } else {
      annotation.text = next;
    }
    pruneEmptyTextAnnotations({ keepSelected: false });
    persistSession().catch(() => {});
  };
  el.append(body);
  return body;
}

function selectAnnotation(id, { focus = false } = {}) {
  const same = state.selectedId === id;
  state.selectedId = id;
  if (focus && id && isEditableTextAnnotation(state.annotations.find((a) => a.id === id))) {
    state.pendingFocusAnnId = id;
  }
  pruneEmptyTextAnnotations({ keepSelected: true });
  // Re-selecting the same annotation must not rebuild the DOM — that steals caret focus
  // and blocks editing existing text on a second click / double-click.
  if (same && !focus) return;
  if (same && focus) {
    const el = pagesEl?.querySelector(`.ann[data-id="${CSS.escape(String(id))}"]`);
    if (annIsEditing(el)) {
      state.pendingFocusAnnId = null;
      const scrollTop = viewer?.scrollTop ?? 0;
      const scrollLeft = viewer?.scrollLeft ?? 0;
      requestAnimationFrame(() => {
        focusAnnText(el, { placeCaretAtEnd: true });
        if (viewer) {
          viewer.scrollTop = scrollTop;
          viewer.scrollLeft = scrollLeft;
        }
      });
      return;
    }
  }
  scheduleRenderAnnotations();
}

function executeCommand(command) {
  pushHistory();
  if (command.type === "add") {
    const clean = cleanAnnotation(command.annotation);
    if (clean) state.annotations.push(clean);
  } else if (command.type === "removeById") {
    state.annotations = state.annotations.filter((a) => a.id !== command.id);
    if (state.selectedId === command.id) state.selectedId = null;
  } else if (command.type === "updateById") {
    const index = state.annotations.findIndex((a) => a.id === command.id);
    if (index < 0) return;
    const clean = cleanAnnotation({ ...state.annotations[index], ...command.patch });
    if (clean) state.annotations[index] = clean;
  } else if (command.type === "replaceAll") {
    state.annotations = (command.annotations || []).map(cleanAnnotation).filter(Boolean);
  }
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
}

function undoState() {
  cancelActiveInkGesture();
  if (isBoardMode()) {
    if (boardUndo()) status("Board undo.");
    return true;
  }
  if (!state.history.length) return false;
  state.redoStack.push(cloneAnnotations(state.annotations));
  state.annotations = state.history.pop();
  state.selectedId = null;
  pruneEmptyTextAnnotations();
  scheduleRenderAnnotations();
  return true;
}

function redoState() {
  cancelActiveInkGesture();
  if (isBoardMode()) {
    if (boardRedo()) status("Board redo.");
    return true;
  }
  if (!state.redoStack.length) return false;
  state.history.push(cloneAnnotations(state.annotations));
  state.annotations = state.redoStack.pop();
  state.selectedId = null;
  pruneEmptyTextAnnotations();
  scheduleRenderAnnotations();
  return true;
}

function resetForNewPdf() {
  destroyPageVirtualizer();
  void destroyViewerBackend();
  state.annotations = [];
  state.selectedId = null;
  state.history = [];
  state.redoStack = [];
  state.pageInfo = [];
  state.basePageSizes = [];
  state.pageTextCache = [];
  state.pdfPassword = "";
  state.pendingFocusAnnId = null;
  state.pdfFileHandle = null;
  state.pdfSourcePath = "";
  state.dirty = false;
  state.zoom = 1.5;
  state.viewerFitMode = "width";
  docOpsOrder = [];
  docOpsSelected.clear();
  docOpsAnchorSlot = null;
}

const SHAPE_KIND_STORAGE_KEY = "pdfEditor.shapeKind";

function setShapeMenuOpen(open) {
  const menu = $("shapeMenu");
  const btn = $("shapeToolBtn");
  if (!menu || !btn) return;
  if (open) {
    menu.querySelectorAll("[data-shape]").forEach((item) => {
      const on = item.dataset.shape === state.shapeKind;
      item.classList.toggle("active", on);
      item.setAttribute("aria-checked", on ? "true" : "false");
    });
    menu.hidden = false;
    const anchor = btn.closest("#toolsMenu") ? $("toolsMoreBtn") || btn : btn;
    const r = anchor.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${r.bottom + 6}px`;
  } else {
    menu.hidden = true;
  }
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setShapeKind(kind) {
  if (!SHAPE_KINDS.includes(kind)) return;
  state.shapeKind = kind;
  try {
    localStorage.setItem(SHAPE_KIND_STORAGE_KEY, kind);
  } catch {
    /* ignore */
  }
  const item = $("shapeMenu")?.querySelector(`[data-shape="${kind}"]`);
  const icon = $("shapeToolBtn")?.querySelector(".shapeToolIcon");
  const label = item?.getAttribute("title") || "Shape";
  if (item && icon) icon.innerHTML = item.querySelector("svg").outerHTML.replace(/width="18" height="18"/, 'width="16" height="16"');
  $("shapeToolBtn")?.setAttribute("title", `Shapes (${label})`);
  syncToolsMoreButton();
  if (state.tool === "shape") status(`Shapes: drag on the page to draw a ${label.toLowerCase()}. Hold Shift to keep it straight or even.`);
}

function onShapeToolButtonClick() {
  const menu = $("shapeMenu");
  if (state.tool !== "shape") {
    setCurrentTool("shape");
    setShapeMenuOpen(true);
  } else {
    setShapeMenuOpen(Boolean(menu?.hidden));
  }
}

const TOOLBAR_PINS_STORAGE_KEY = "pdfEditor.toolbarPins";
const DEFAULT_PINNED_TOOLS = ["select", "text", "note", "highlight", "draw", "shape", "erase"];
let pinnedTools = new Set(DEFAULT_PINNED_TOOLS);
let toolsMoreDefaultIcon = "";

function toolbarItems() {
  return [...document.querySelectorAll("[data-tb-item]")].sort(
    (a, b) => Number(a.dataset.tbOrder) - Number(b.dataset.tbOrder),
  );
}

function toolbarItemIcon(btn) {
  return btn.querySelector(".shapeToolIcon svg") || btn.querySelector(":scope > svg");
}

function initToolbarItems() {
  const strip = $("toolStrip");
  if (!strip) return;
  [...strip.children].forEach((btn, index) => {
    btn.dataset.tbItem = btn.dataset.tool || btn.id;
    btn.dataset.tbOrder = String(index);
    if (!btn.querySelector(".tbLabel")) {
      const label = document.createElement("span");
      label.className = "tbLabel";
      label.textContent = btn.getAttribute("aria-label") || btn.title || btn.dataset.tbItem;
      btn.append(label);
    }
  });
  try {
    const saved = JSON.parse(localStorage.getItem(TOOLBAR_PINS_STORAGE_KEY) || "null");
    if (Array.isArray(saved)) pinnedTools = new Set(saved.filter((key) => typeof key === "string"));
  } catch {
    /* ignore */
  }
}

function savePinnedTools() {
  try {
    localStorage.setItem(TOOLBAR_PINS_STORAGE_KEY, JSON.stringify([...pinnedTools]));
  } catch {
    /* ignore */
  }
}

function syncToolsMoreButton() {
  const btn = $("toolsMoreBtn");
  const icon = btn?.querySelector(".toolsMoreIcon");
  if (!btn || !icon) return;
  if (!toolsMoreDefaultIcon) toolsMoreDefaultIcon = icon.innerHTML;
  const activeInMenu = $("toolsMenuList")?.querySelector(".tool.active");
  const activeIcon = activeInMenu ? toolbarItemIcon(activeInMenu) : null;
  icon.innerHTML = activeIcon ? activeIcon.outerHTML : toolsMoreDefaultIcon;
  btn.classList.toggle("active", Boolean(activeInMenu));
  const label = activeInMenu?.querySelector(".tbLabel")?.textContent;
  btn.title = label ? `More tools (${label} selected)` : "More tools";
}

function applyToolbarPins() {
  const strip = $("toolStrip");
  const list = $("toolsMenuList");
  if (!strip || !list) return;
  for (const btn of toolbarItems()) (pinnedTools.has(btn.dataset.tbItem) ? strip : list).append(btn);
  strip.hidden = strip.children.length === 0;
  const empty = $("toolsMenuEmpty");
  if (empty) empty.hidden = list.children.length > 0 || !$("toolsCustomize")?.hidden;
  syncToolsMoreButton();
}

function positionPopover(menu, anchor) {
  const r = anchor.getBoundingClientRect();
  menu.style.maxHeight = `${Math.max(160, window.innerHeight - r.bottom - 16)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${r.bottom + 6}px`;
}

function renderToolsCustomizeList() {
  const host = $("toolsCustomizeList");
  if (!host) return;
  host.replaceChildren();
  for (const btn of toolbarItems()) {
    const key = btn.dataset.tbItem;
    const row = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = pinnedTools.has(key);
    box.addEventListener("change", () => {
      if (box.checked) pinnedTools.add(key);
      else pinnedTools.delete(key);
      savePinnedTools();
      applyToolbarPins();
    });
    const name = document.createElement("span");
    name.textContent = btn.querySelector(".tbLabel")?.textContent || key;
    const icon = toolbarItemIcon(btn)?.cloneNode(true);
    row.append(box, ...(icon ? [icon] : []), name);
    host.append(row);
  }
}

function setToolsCustomizing(on) {
  const panel = $("toolsCustomize");
  if (!panel) return;
  panel.hidden = !on;
  $("toolsCustomizeBtn").hidden = on;
  $("toolsMenuList").hidden = on;
  if (on) renderToolsCustomizeList();
  applyToolbarPins();
  const menu = $("toolsMenu");
  if (menu && !menu.hidden) positionPopover(menu, $("toolsMoreBtn"));
}

function setToolsMenuOpen(open) {
  const menu = $("toolsMenu");
  const btn = $("toolsMoreBtn");
  if (!menu || !btn) return;
  if (open) {
    setViewMenuOpen(false);
    setShapeMenuOpen(false);
    setMoreMenuOpen(false);
    menu.hidden = false;
    setToolsCustomizing(false);
    positionPopover(menu, btn);
  } else {
    menu.hidden = true;
  }
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setViewMenuOpen(open) {
  const menu = $("viewMenu");
  const btn = $("viewMenuBtn");
  if (!menu || !btn) return;
  if (open) {
    setToolsMenuOpen(false);
    setShapeMenuOpen(false);
    setMoreMenuOpen(false);
    menu.hidden = false;
    positionPopover(menu, btn);
  } else {
    menu.hidden = true;
  }
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function setCurrentTool(tool) {
  cancelActiveInkGesture();
  if (tool === "arrow" || tool === "ellipse") {
    setShapeKind(tool);
    tool = "shape";
  }
  if (tool !== "shape") setShapeMenuOpen(false);
  state.tool = tool;
  document.querySelectorAll(".tool").forEach((button) => {
    button.classList.toggle("active", button.dataset.tool === tool);
  });
  syncToolsMoreButton();
  applyPointerMode();
  updateInkToolChrome(tool);
  if (isBoardMode()) onBoardToolChanged(tool);
  if (tool === "image" && !state.savedImage) {
    status("Image tool: pick an image, then click the PDF to place it.");
  } else if (tool === "shape") {
    status("Shapes: pick a shape, then drag on the page. Hold Shift to keep it straight or even.");
  } else if (tool === "highlight") {
    status("Highlight: drag across words to highlight text, or draw freely anywhere else (pen, touch, or Alt+drag always draws).");
  } else if (tool === "changetext") {
    status("Change Text: select PDF words, then release to cover & edit them.");
  } else if (tool === "redact") {
    if (!state.redactWarningShown) {
      state.redactWarningShown = true;
      status("Secure Redact: redacted pages are flattened on export; content is removed.");
    } else {
      status("Secure Redact: drag a box over content to remove on export.");
    }
  } else if (tool === "sticker") {
    status("Study sticker: drag a cover over a concept. Click it later to reveal or hide.");
  } else if (tool === "formtext") {
    status("Form Text: drag a box for a fillable text field.");
  } else if (tool === "formcheck") {
    status("Checkbox: drag a box for a fillable checkbox.");
  } else if (tool === "sigfield") {
    status("Sign Field: drag a box where a signer should sign.");
  } else {
    status(`${tool[0].toUpperCase()}${tool.slice(1)} tool selected.`);
  }
}

function applyPointerMode() {
  const allowTextSelection = state.tool === "highlight" || state.tool === "changetext";
  const touchAction = overlayTouchActionForTool(state.tool);
  const dragRectTools = new Set(["redact", "sticker", "formtext", "formcheck", "sigfield"]);
  const root = pagesEl || document;
  // Draw/shape/erase act on the page itself, so existing marks must not catch the pointer.
  const passThrough = state.tool === "draw" || state.tool === "shape" || state.tool === "erase";
  root.querySelectorAll(".overlay").forEach((overlay) => {
    overlay.style.pointerEvents = allowTextSelection ? "none" : "auto";
    overlay.style.touchAction = touchAction;
    overlay.style.cursor = dragRectTools.has(state.tool) ? "crosshair" : "";
    overlay.classList.toggle("annPassThrough", passThrough);
    overlay.classList.toggle("eraseMode", state.tool === "erase");
  });
  root.querySelectorAll(".textLayer").forEach((layer) => {
    layer.style.pointerEvents = allowTextSelection ? "auto" : "none";
    layer.style.touchAction = allowTextSelection ? touchAction : "";
    layer.classList.toggle("changetextMode", state.tool === "changetext");
    layer.classList.toggle("highlightMode", state.tool === "highlight");
  });
}

async function sha256(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(hash)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function downloadBlob(blob, name) {
  const anchor = document.createElement("a");
  anchor.href = URL.createObjectURL(blob);
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(anchor.href), 2000);
}

function getVisiblePage() {
  return getVisiblePageCore(viewerHost);
}

function scrollToPage(page, smooth = false) {
  // Suppress fit/layout sync so sidebar chrome cannot reset scroll mid-jump.
  beginLayoutSyncSuppress();
  window.clearTimeout(viewerLayoutSyncTimer);
  if (viewerLayoutSyncRaf) {
    cancelAnimationFrame(viewerLayoutSyncRaf);
    viewerLayoutSyncRaf = 0;
  }
  const pageNum = Number(page);
  const done = scrollToPageCore(viewerHost, pageNum, {
    // Instant jump — smooth scroll races layout sync and looks like a no-op.
    smooth: false,
    getDeviceProfile,
    shouldUseSmoothScroll: () => false,
  });
  Promise.resolve(done).finally(() => {
    window.setTimeout(() => {
      try {
        const viewerEl = viewerHost?.viewerEl;
        const shell = viewerHost?.getShell?.(pageNum);
        if (viewerEl && shell) {
          const vRect = viewerEl.getBoundingClientRect();
          const sRect = shell.getBoundingClientRect();
          const want = Math.max(0, (viewerEl.scrollTop || 0) + (sRect.top - vRect.top));
          const was = viewerEl.scrollTop || 0;
          if (Math.abs(was - want) > 48) {
            // #region agent log
            agentLog({
              hypothesisId: "T2",
              location: "app.js:scrollToPage:reassert",
              message: "re-applying scrollTop after drift",
              data: { pageNum, was, want },
              runId: "thumb-nav",
            });
            // #endregion
            viewerEl.scrollTop = want;
          } else {
            // #region agent log
            agentLog({
              hypothesisId: "T2",
              location: "app.js:scrollToPage:ok",
              message: "scroll stuck near target",
              data: { pageNum, scrollTop: was, want },
              runId: "thumb-nav",
            });
            // #endregion
          }
        }
      } catch {
        /* ignore */
      }
      endLayoutSyncSuppress();
    }, 240);
  });
  return done;
}

/** Reset vertical scroll and center the page(s) horizontally in the viewer. */
function centerViewerOnOpen() {
  centerViewerOnOpenCore(viewerHost);
}

/**
 * Horizontal recenter — only open/fit/zoom/reset take effect (viewerCore policy).
 * Sidebar / layout bare calls are intentional no-ops so user pan is preserved.
 */
function centerViewerHorizontally(opts = {}) {
  centerViewerHorizontallyCore(viewerHost, opts);
}

let viewerLayoutSyncRaf = 0;
let viewerLayoutSyncTimer = 0;
let viewerLayoutSyncRunning = false;
let viewerLayoutSyncQueued = false;
let suppressViewerLayoutSync = false;
let layoutSyncSuppressDepth = 0;

function beginLayoutSyncSuppress() {
  layoutSyncSuppressDepth += 1;
  suppressViewerLayoutSync = true;
}

function endLayoutSyncSuppress() {
  layoutSyncSuppressDepth = Math.max(0, layoutSyncSuppressDepth - 1);
  suppressViewerLayoutSync = layoutSyncSuppressDepth > 0;
}

function thumbsAlreadyPresent() {
  return Boolean(thumbsEl?.querySelector(".thumb"));
}

/**
 * After sidebar / window / presentation size changes: re-fit when in fit mode,
 * and keep the page centered in the viewer when content fits (no horizontal pan to keep).
 */
async function syncViewerLayout() {
  if (suppressViewerLayoutSync) return;
  if (!state.pdfDoc || !viewer || isBoardMode() || state.libraryVisible) return;
  if (interactiveZoomController?.isGesturing?.()) {
    viewerLayoutSyncQueued = true;
    return;
  }
  if (viewerLayoutSyncRunning) {
    viewerLayoutSyncQueued = true;
    return;
  }
  viewerLayoutSyncRunning = true;
  viewerLayoutSyncQueued = false;
  try {
    const prev = {
      scrollTop: viewer.scrollTop,
      scrollHeight: viewer.scrollHeight,
      clientHeight: viewer.clientHeight,
      left: viewer.scrollLeft,
      clientWidth: viewer.clientWidth,
    };
    const fitMode = state.viewerFitMode;
    if (fitMode === "width") {
      await fitWidthToViewer({ keepMode: true });
    } else if (fitMode === "page") {
      await fitPageToViewer({ keepMode: true });
    }
    viewer.scrollTop = computePreservedScrollTop(
      prev.scrollTop,
      prev.scrollHeight,
      prev.clientHeight,
      viewer.scrollHeight,
      viewer.clientHeight
    );
    const overflowX = (viewer.scrollWidth || 0) - (viewer.clientWidth || 0);
    // Fit modes, or manual when the page fits the viewer: pin to content-box center.
    // Manual + horizontal overflow: keep pan (user may have scrolled sideways).
    if (fitMode === "width" || fitMode === "page" || overflowX <= 1) {
      centerViewerHorizontally({ reason: "fit", force: true });
    } else if (Number.isFinite(prev.left)) {
      const maxLeft = Math.max(0, overflowX);
      viewer.scrollLeft = Math.max(0, Math.min(maxLeft, Number(prev.left) || 0));
    }
    // #region agent log
    agentLog({
      hypothesisId: "G",
      location: "app.js:syncViewerLayout",
      message: "viewer layout synced to window",
      runId: "post-fix",
      data: {
        fitMode,
        overflowX,
        prevClientWidth: prev.clientWidth,
        winW: window.innerWidth,
        appW: $("app")?.clientWidth ?? null,
        toolbarW: $("toolbar")?.clientWidth ?? null,
        layoutFitsWindow:
          Math.abs(($("toolbar")?.clientWidth || 0) - (window.innerWidth || 0)) < 24,
        ...measureViewerCenter(viewer, pagesEl),
      },
    });
    // #endregion
  } finally {
    viewerLayoutSyncRunning = false;
    if (viewerLayoutSyncQueued) {
      viewerLayoutSyncQueued = false;
      scheduleViewerLayoutSync();
    }
  }
}

function scheduleViewerLayoutSync() {
  if (suppressViewerLayoutSync) return;
  if (!state.pdfDoc || !viewer || isBoardMode() || state.libraryVisible) return;
  if (viewerLayoutSyncRaf) cancelAnimationFrame(viewerLayoutSyncRaf);
  viewerLayoutSyncRaf = requestAnimationFrame(() => {
    viewerLayoutSyncRaf = 0;
    if (suppressViewerLayoutSync) return;
    window.clearTimeout(viewerLayoutSyncTimer);
    viewerLayoutSyncTimer = window.setTimeout(() => {
      syncViewerLayout().catch(() => {});
    }, 140);
  });
}

function bindViewerLayoutSync() {
  if (!viewer || typeof ResizeObserver !== "function") {
    window.addEventListener("resize", scheduleViewerLayoutSync);
    return;
  }
  const ro = new ResizeObserver(() => scheduleViewerLayoutSync());
  ro.observe(viewer);
  window.visualViewport?.addEventListener("resize", scheduleViewerLayoutSync);
  window.addEventListener("orientationchange", scheduleViewerLayoutSync);
}

/** Block browser/Electron page zoom so only the PDF zooms, not the whole app chrome. */
function bindPageZoomLock() {
  const blockBrowserZoomWheel = (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  };
  document.addEventListener("wheel", blockBrowserZoomWheel, { passive: false, capture: true });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key;
      // Allow Ctrl/Cmd+0 so users can reset a leftover browser zoom.
      if (key !== "+" && key !== "=" && key !== "-" && key !== "_") return;
      const tag = String(document.activeElement?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || document.activeElement?.isContentEditable) return;
      event.preventDefault();
    },
    true
  );
  // Electron resets zoom on load; browser leftover zoom: press Ctrl/Cmd+0 once.
}

function pointFromEvent(event, target) {
  const rect = target.getBoundingClientRect();
  let cx = event.clientX;
  let cy = event.clientY;
  if (!Number.isFinite(cx) && event.touches?.length) {
    cx = event.touches[0].clientX;
    cy = event.touches[0].clientY;
  }
  return { x: cx - rect.left, y: cy - rect.top };
}

/** Overlay CSS px → page points (document space). */
function pagePointFromEvent(event, target) {
  return layoutPointToPage(pointFromEvent(event, target), state.zoom);
}

function inkPointFromEvent(event, target) {
  const { x, y } = pointFromEvent(event, target);
  const p = normalizePressure(event);
  const tilt = tiltWidthBoost(event);
  // Bake a small tilt influence into stored pressure so export/render stay simple.
  const boosted = Math.min(1, p + tilt * 0.5);
  return { x, y, p: boosted };
}

/** Ink sample in page points. */
function pageInkPointFromEvent(event, target) {
  return layoutPointToPage(inkPointFromEvent(event, target), state.zoom);
}

function cssColorToRgb(hexOrCss, rgbFn, fallback) {
  if (!hexOrCss || typeof hexOrCss !== "string") return fallback;
  const hex = hexOrCss.trim();
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return rgbFn((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function remapAnnotationsForPageReorder(orderZeroBased) {
  state.annotations = state.annotations.map((a) => {
    const np = orderZeroBased.indexOf(a.page - 1) + 1;
    return np > 0 ? { ...a, page: np } : a;
  });
}

function remapAnnotationsAfterPagesDeleted(oldNumPages, deletedOneBased) {
  const del = new Set(deletedOneBased);
  const map = new Map();
  let np = 1;
  for (let op = 1; op <= oldNumPages; op += 1) {
    if (!del.has(op)) {
      map.set(op, np);
      np += 1;
    }
  }
  state.annotations = state.annotations
    .filter((a) => map.has(a.page))
    .map((a) => ({ ...a, page: map.get(a.page) }));
}

function remapAnnotationsAfterBlankInserts(afterOneBasedPages) {
  const inserts = [...new Set(afterOneBasedPages)].sort((a, b) => a - b);
  if (!inserts.length) return;
  state.annotations = state.annotations.map((a) => {
    let shift = 0;
    for (const p of inserts) {
      if (a.page > p) shift += 1;
    }
    return shift ? { ...a, page: a.page + shift } : a;
  });
}

/** Snapshot page shell sizes before Doc Ops reload (for rotate remap). */
function snapshotPageSizesByPage() {
  const map = new Map();
  for (const info of state.pageInfo || []) {
    if (!info?.page) continue;
    map.set(info.page, { width: info.width, height: info.height });
  }
  return map;
}

/**
 * Rotate annotation geometry for selected pages by ±90° multiples.
 * Uses pre-reload page sizes (width/height of the overlay before PDF byte rotate).
 */
function rotateAnnotationsOnPages(oneBasedPages, deltaDegrees, sizeByPage) {
  const pages = new Set(oneBasedPages);
  let turns = Math.round(Number(deltaDegrees) / 90);
  turns = ((turns % 4) + 4) % 4;
  if (!turns || !pages.size) return;
  state.annotations = state.annotations.map((ann) => {
    if (!pages.has(ann.page)) return ann;
    const size = sizeByPage?.get(ann.page);
    if (!size) return ann;
    let next = { ...ann };
    let W = size.width;
    let H = size.height;
    for (let t = 0; t < turns; t += 1) {
      const ox = next.x;
      const oy = next.y;
      const ow = next.w;
      const oh = next.h;
      const pts = next.points;
      next = {
        ...next,
        x: H - oy - oh,
        y: ox,
        w: oh,
        h: ow,
      };
      if (Array.isArray(pts)) {
        next.points = pts.map((p) => mapInkPoint(p, (pt) => ({ x: H - pt.y, y: pt.x })));
      }
      const nextW = H;
      const nextH = W;
      W = nextW;
      H = nextH;
    }
    if (next.type === "drawing" && next.points?.length) {
      Object.assign(next, drawingBounds(next));
    }
    return next;
  });
}

async function embedAnnotationImage(output, dataUrl) {
  const bytes = dataUrlBytes(dataUrl);
  const lower = String(dataUrl || "").slice(0, 40).toLowerCase();
  if (lower.includes("image/jpeg") || lower.includes("image/jpg")) {
    return output.embedJpg(bytes);
  }
  try {
    return await output.embedPng(bytes);
  } catch {
    return output.embedJpg(bytes);
  }
}

function renderAnnotationDrawing(annotation, container) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(annotation.w));
  canvas.height = Math.max(1, Math.floor(annotation.h));
  const context = canvas.getContext("2d");
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = annotation.color || "#111827";
  const points = annotation.points || [];
  const base = annotation.stroke || 3;
  if (annotation.highlighter) {
    // One opaque path faded as a whole, so overlapping passes don't darken.
    canvas.style.opacity = String(annotation.opacity ?? 0.38);
    context.lineWidth = base;
    context.beginPath();
    points.forEach((pt, i) => {
      const x = pt.x - annotation.x;
      const y = pt.y - annotation.y;
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    if (points.length === 1) context.lineTo(points[0].x - annotation.x + 0.01, points[0].y - annotation.y);
    context.stroke();
    container.append(canvas);
    return;
  }
  if (points.length === 1) {
    const pt = points[0];
    const w = strokeWidthForPressure(base, pt.p ?? 0.5);
    context.beginPath();
    context.fillStyle = annotation.color || "#111827";
    context.arc(pt.x - annotation.x, pt.y - annotation.y, w / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      context.beginPath();
      context.lineWidth = strokeWidthForPressure(base, b.p ?? a.p ?? 0.5);
      context.moveTo(a.x - annotation.x, a.y - annotation.y);
      context.lineTo(b.x - annotation.x, b.y - annotation.y);
      context.stroke();
    }
  }
  container.append(canvas);
}

function renderAnnotations() {
  const root = pagesEl || document;
  // Preserve in-progress typing across wipes (virtualizer / tool switches remount overlays).
  const liveBody = document.activeElement?.closest?.(".annBody");
  const liveAnn = liveBody?.closest?.(".ann");
  const liveId = liveAnn?.dataset?.id || null;
  if (liveId && liveBody?.isContentEditable) {
    const live = state.annotations.find((a) => a.id === liveId);
    if (live && isEditableTextAnnotation(live)) {
      live.text = liveBody.textContent || "";
      state.pendingFocusAnnId = liveId;
    }
  }
  root.querySelectorAll(".overlay").forEach((overlay) => {
    overlay.innerHTML = "";
  });
  for (const annotation of state.annotations) {
    const overlay = root.querySelector(`.overlay[data-page="${annotation.page}"]`);
    if (!overlay) continue;
    const layout = annotationToLayout(annotation, state.zoom);
    const el = document.createElement("div");
    el.className = `ann ${layout.type}${layout.id === state.selectedId ? " selected" : ""}`;
    if (layout.shape) el.classList.add(`shape-${layout.shape}`);
    el.dataset.id = layout.id;
    Object.assign(el.style, {
      left: `${layout.x}px`,
      top: `${layout.y}px`,
      width: `${layout.w}px`,
      height: `${layout.h}px`,
    });
    if (layout.type === "text" || layout.type === "note" || layout.type === "changetext") {
      el.style.color = layout.color || "#111827";
      el.style.fontSize = `${layout.fontSize || 16}px`;
      if (layout.type === "changetext") {
        el.style.background = layout.coverColor || "#ffffff";
      }
      const canEdit =
        layout.id === state.selectedId &&
        (state.tool === "select" || state.tool === "text" || state.tool === "note" || state.tool === "changetext");
      mountAnnTextBody(el, annotation, layout, { canEdit, trimOnBlur: true });
    } else if (layout.type === "highlight") {
      el.style.background = layout.color || "#fff200";
      el.style.opacity = String(layout.opacity ?? 0.38);
      // Highlights must stay clickable for erase/select; stay out of the way during text highlight.
      el.style.pointerEvents = state.tool === "highlight" || state.tool === "changetext" ? "none" : "auto";
    } else if (layout.type === "drawing" && layout.highlighter) {
      el.style.mixBlendMode = "multiply";
      el.style.pointerEvents = state.tool === "highlight" || state.tool === "changetext" ? "none" : "auto";
      renderAnnotationDrawing(layout, el);
    } else if (layout.type === "redact") {
      el.style.background = layout.color || "#111827";
      el.style.opacity = String(layout.opacity ?? 1);
    } else if (layout.type === "sticker") {
      const covered = layout.covered !== false;
      el.classList.add(covered ? "covered" : "uncovered");
      el.title = covered ? "Click to reveal" : "Click to cover again";
      // Cue text only while covered; uncovered is a blank light face.
      if (covered) {
        const cue = document.createElement("div");
        cue.className = "stickerCue";
        cue.textContent = layout.label || "Tap to reveal";
        el.append(cue);
      }
    } else if (layout.type === "formtext") {
      el.style.fontSize = `${layout.fontSize || 13}px`;
      const canEdit =
        layout.id === state.selectedId &&
        (state.tool === "select" || state.tool === "formtext");
      mountAnnTextBody(el, annotation, layout, { canEdit, trimOnBlur: false });
    } else if (layout.type === "formcheck") {
      el.textContent = layout.checked ? "✓" : "";
      el.title = "Click to toggle checkbox";
    } else if (layout.type === "sigfield") {
      el.textContent = layout.label || "Sign here";
    } else if (layout.type === "watermark") {
      el.textContent = layout.text || "WATERMARK";
      el.style.color = layout.color || "#111827";
      el.style.opacity = String(layout.opacity ?? 0.18);
      el.style.fontSize = `${layout.fontSize || 48}px`;
      el.style.transform = `rotate(${layout.angle || -32}deg)`;
      el.style.pointerEvents = layout.id === state.selectedId ? "auto" : "none";
    } else if (layout.type === "signature" || layout.type === "image") {
      const image = document.createElement("img");
      image.src = layout.imageDataUrl;
      el.append(image);
    } else if (layout.type === "drawing") {
      renderAnnotationDrawing(layout, el);
    }
    const resizeHandle = document.createElement("div");
    resizeHandle.className = "resize";
    resizeHandle.contentEditable = "false";
    el.append(resizeHandle);
    el.onclick = (event) => {
      event.stopPropagation();
      if (annotation.type === "formcheck" && (state.tool === "select" || state.tool === "formcheck")) {
        executeCommand({ type: "updateById", id: annotation.id, patch: { checked: !annotation.checked } });
        persistSession().catch(() => {});
        return;
      }
      // Already selected editable text: focus the body (outer .ann is not contentEditable).
      if (annotation.id === state.selectedId && isEditableTextAnnotation(annotation)) {
        focusAnnText(el, { placeCaretAtEnd: false });
        return;
      }
      selectAnnotation(annotation.id);
    };
    el.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      if (!isEditableTextAnnotation(annotation)) return;
      selectAnnotation(annotation.id, { focus: true });
    });
    el.addEventListener("pointerdown", (event) => beginMoveOrResize(event, annotation, resizeHandle));
    overlay.append(el);
    if (state.pendingFocusAnnId === annotation.id && annIsEditing(el)) {
      state.pendingFocusAnnId = null;
      const scrollTop = viewer?.scrollTop ?? 0;
      const scrollLeft = viewer?.scrollLeft ?? 0;
      requestAnimationFrame(() => {
        focusAnnText(el, { placeCaretAtEnd: true });
        if (viewer) {
          viewer.scrollTop = scrollTop;
          viewer.scrollLeft = scrollLeft;
        }
      });
    }
  }
  applyPointerMode();
}

function beginMoveOrResize(event, annotation, resizeHandle) {
  event.stopPropagation();
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  const el = event.currentTarget;
  const resizing = event.target === resizeHandle;

  if (
    state.tool !== "select" &&
    state.tool !== "signature" &&
    state.tool !== "image" &&
    state.tool !== "formtext" &&
    state.tool !== "formcheck" &&
    state.tool !== "sigfield" &&
    state.tool !== "sticker" &&
    state.tool !== "text" &&
    state.tool !== "note" &&
    state.tool !== "changetext"
  ) {
    return;
  }

  // Creation tools only manipulate matching annotation types (sticky tools stay active).
  if (
    (state.tool === "text" && annotation.type !== "text") ||
    (state.tool === "note" && annotation.type !== "note") ||
    (state.tool === "changetext" && annotation.type !== "changetext") ||
    (state.tool === "formtext" && annotation.type !== "formtext") ||
    (state.tool === "formcheck" && annotation.type !== "formcheck") ||
    (state.tool === "sigfield" && annotation.type !== "sigfield") ||
    (state.tool === "sticker" && annotation.type !== "sticker") ||
    (state.tool === "signature" && annotation.type !== "signature") ||
    (state.tool === "image" && annotation.type !== "image")
  ) {
    return;
  }

  const textEditTools = new Set(["select", "text", "note", "changetext", "formtext"]);
  // First press on editable text: select + focus caret (do not start a move drag).
  if (!resizing && isEditableTextAnnotation(annotation) && textEditTools.has(state.tool)) {
    if (annotation.id !== state.selectedId) {
      selectAnnotation(annotation.id, { focus: true });
      return;
    }
    if (annIsEditing(el) && event.target !== resizeHandle) {
      // Outer shell / padding clicks must move focus into .annBody.
      const body = annTextBody(el);
      if (body && event.target !== body && !body.contains(event.target)) {
        focusAnnText(el, { placeCaretAtEnd: true });
      }
      return;
    }
  }

  // Let contentEditable receive caret/selection unless grabbing the resize handle.
  if (!resizing && annIsEditing(el) && event.target !== resizeHandle) {
    if (annotation.id !== state.selectedId) selectAnnotation(annotation.id, { focus: true });
    else focusAnnText(el, { placeCaretAtEnd: false });
    return;
  }

  selectAnnotation(annotation.id);
  const startX = event.clientX;
  const startY = event.clientY;
  const start = JSON.parse(JSON.stringify(annotation));
  const pid = event.pointerId;
  let moved = false;
  let historyPushed = false;
  annotationDragActive = true;

  function applyLiveDom() {
    const node = pagesEl?.querySelector(`.ann[data-id="${CSS.escape(annotation.id)}"]`);
    if (!node) return;
    const layout = annotationToLayout(annotation, state.zoom);
    node.style.left = `${layout.x}px`;
    node.style.top = `${layout.y}px`;
    node.style.width = `${layout.w}px`;
    node.style.height = `${layout.h}px`;
    if (annotation.type === "drawing") {
      node.querySelectorAll("canvas").forEach((c) => c.remove());
      renderAnnotationDrawing(layout, node);
    }
  }

  function move(eventMove) {
    if (eventMove.pointerId !== pid) return;
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    const z = Math.max(state.zoom, 0.01);
    const dx = (eventMove.clientX - startX) / z;
    const dy = (eventMove.clientY - startY) / z;
    if (!resizing && Math.abs(dx * z) <= 3 && Math.abs(dy * z) <= 3) return;
    if (Math.abs(dx * z) > 3 || Math.abs(dy * z) > 3) moved = true;
    if (!historyPushed) {
      pushHistory();
      historyPushed = true;
    }
    if (resizing) {
      const nw = Math.max(20 / z, start.w + dx);
      const nh = Math.max(20 / z, start.h + dy);
      annotation.w = nw;
      annotation.h = nh;
      if (annotation.type === "drawing" && Array.isArray(start.points) && start.w > 0 && start.h > 0) {
        const sx = nw / start.w;
        const sy = nh / start.h;
        annotation.points = start.points.map((p) =>
          mapInkPoint(p, (pt) => ({
            x: start.x + (pt.x - start.x) * sx,
            y: start.y + (pt.y - start.y) * sy,
          }))
        );
      }
    } else {
      annotation.x = Math.max(0, start.x + dx);
      annotation.y = Math.max(0, start.y + dy);
      if (annotation.type === "drawing" && Array.isArray(start.points)) {
        annotation.points = start.points.map((p) => mapInkPoint(p, (pt) => ({ x: pt.x + dx, y: pt.y + dy })));
      }
    }
    applyLiveDom();
  }

  function stop(eventUp) {
    if (eventUp && eventUp.pointerId !== pid) return;
    if (event.pointerType === "pen") notePenPointerUp(pid);
    annotationDragActive = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    if (!moved && !resizing && annotation.type === "sticker" && (state.tool === "select" || state.tool === "sticker")) {
      if (!historyPushed) pushHistory();
      Object.assign(annotation, start);
      annotation.covered = !(start.covered !== false);
    }
    scheduleRenderAnnotations();
    persistSession().catch(() => {});
  }

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

function observePages() {
  if (observer) observer.disconnect();
  const shells = pagesEl?.querySelectorAll(".pageShell") || [];
  if (!viewer || !shells.length) {
    syncActiveThumb();
    return;
  }
  observer = new IntersectionObserver(() => {
    scheduleActiveThumbSync();
  }, { root: viewer, threshold: [0, 0.15, 0.35, 0.55, 0.75, 1] });
  shells.forEach((shell) => observer.observe(shell));
  if (!viewer.dataset.activeThumbScrollWired) {
    viewer.dataset.activeThumbScrollWired = "1";
    viewer.addEventListener("scroll", () => scheduleActiveThumbSync(), { passive: true });
  }
  syncActiveThumb();
}

let activeThumbSyncRaf = 0;
function scheduleActiveThumbSync() {
  if (activeThumbSyncRaf) return;
  activeThumbSyncRaf = requestAnimationFrame(() => {
    activeThumbSyncRaf = 0;
    syncActiveThumb();
  });
}

function syncActiveThumb() {
  scheduleStatsPage();
  const page = String(getVisiblePage());
  const thumbs = thumbsEl?.querySelectorAll(".thumb") || [];
  thumbs.forEach((thumb) => {
    thumb.classList.toggle("active", thumb.dataset.page === page);
  });
}

async function renderThumbnail(pageNumber, page, { displayIndex = pageNumber, renderToken = null } = {}) {
  if (renderToken != null && !renderGate.isCurrent(renderToken)) return;
  const viewport = page.getViewport({ scale: 0.35, rotation: state.rotation });
  const wrapper = document.createElement("div");
  wrapper.className = "thumb";
  wrapper.dataset.page = String(pageNumber);
  wrapper.dataset.display = String(displayIndex);
  wrapper.draggable = false;
  wrapper.title = "Click to jump · drag to reorder";
  const handle = document.createElement("span");
  handle.className = "thumb-handle";
  handle.title = "Drag to reorder";
  handle.setAttribute("aria-hidden", "true");
  handle.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="17" r="1.5"/><circle cx="15" cy="17" r="1.5"/></svg>';
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const label = document.createElement("div");
  label.className = "thumbLabel";
  label.textContent = thumbDisplayLabel(displayIndex);
  label.title = `PDF page ${pageNumber}`;
  wrapper.append(handle, canvas, label);
  if (renderToken != null) {
    if (!appendIfCurrent(renderGate, renderToken, thumbsEl, wrapper)) return;
  } else {
    thumbsEl.append(wrapper);
  }
  if (renderToken != null && !renderGate.isCurrent(renderToken)) {
    wrapper.remove();
    return;
  }
  try {
    const task = page.render({ canvasContext: canvas.getContext("2d"), viewport });
    await task.promise;
  } catch (error) {
    if (error?.name === "RenderingCancelledException") return;
    throw error;
  }
  if (renderToken != null && !renderGate.isCurrent(renderToken)) wrapper.remove();
}

async function applySidebarPageReorder(order) {
  if (!state.pdfBytes || !state.pdfDoc) {
    status("Open a PDF first.");
    return;
  }
  const n = state.pdfDoc.numPages;
  if (!Array.isArray(order) || order.length !== n) {
    status("Could not reorder — page count mismatch.");
    return;
  }
  const orderSnapshot = [...order];
  // #region agent log
  agentLog({
    hypothesisId: "T3",
    location: "app.js:applySidebarPageReorder:start",
    message: "reorder start — tear down Pdfium first",
    data: { n, head: orderSnapshot.slice(0, 8) },
    runId: "thumb-nav",
  });
  // #endregion
  try {
    // Stop in-flight Pdfium tile work before pdf-lib + reload (native crash otherwise).
    destroyPageVirtualizer();
    await destroyViewerBackend();
    const bytes = await runTask("reorder", async (update) => {
      update({ progress: 40, message: "Applying order..." });
      return reorderPdf(state.pdfBytes, orderSnapshot);
    });
    // #region agent log
    agentLog({
      hypothesisId: "T3",
      location: "app.js:applySidebarPageReorder:bytes",
      message: "reorder pdf-lib OK",
      data: { byteLength: bytes?.byteLength ?? bytes?.length ?? null },
      runId: "thumb-nav",
    });
    // #endregion
    await applyDocOpsBytes(bytes, () => remapAnnotationsForPageReorder(orderSnapshot));
    docOpsOrder = orderSnapshot;
    const modal = $("docOpsModal");
    if (modal && !modal.classList.contains("hidden")) initDocOpsPanel();
    // #region agent log
    agentLog({
      hypothesisId: "T3",
      location: "app.js:applySidebarPageReorder:done",
      message: "reorder complete",
      data: { pages: state.pdfDoc?.numPages ?? null },
      runId: "thumb-nav",
    });
    // #endregion
  } catch (error) {
    // #region agent log
    agentLog({
      hypothesisId: "T3",
      location: "app.js:applySidebarPageReorder:error",
      message: "reorder failed",
      data: { error: String(error?.message || error) },
      runId: "thumb-nav",
    });
    // #endregion
    throw error;
  }
}

/** Click = jump to page; drag past threshold = reorder. */
function wireSidebarThumbReorder() {
  if (!thumbsEl || thumbsEl.dataset.dndWired === "1") return;
  thumbsEl.dataset.dndWired = "1";

  const DRAG_THRESHOLD_PX = 10;
  let session = null;
  /** After a drag/reorder, suppress the synthetic click that follows pointerup. */
  let suppressClickJump = false;

  const clearDropTarget = () => {
    thumbsEl.querySelectorAll(".thumb.drop-target").forEach((el) => el.classList.remove("drop-target"));
  };

  const clearSession = () => {
    if (!session) return;
    const { pointerId, thumb } = session;
    try {
      thumb.releasePointerCapture?.(pointerId);
    } catch {
      /* ignore */
    }
    thumb.classList.remove("dragging");
    clearDropTarget();
    session = null;
  };

  thumbsEl.addEventListener("click", (e) => {
    if (suppressClickJump) {
      suppressClickJump = false;
      return;
    }
    if (thumbReorderBusy) return;
    const thumb = e.target.closest?.(".thumb");
    if (!thumb || !thumbsEl.contains(thumb) || !state.pdfDoc) return;
    const page = Number(thumb.dataset.page);
    if (!Number.isFinite(page) || page < 1) return;
    // #region agent log
    agentLog({
      hypothesisId: "T1",
      location: "app.js:wireSidebarThumbReorder:click",
      message: "thumb click jump",
      data: { page },
      runId: "thumb-nav",
    });
    // #endregion
    e.preventDefault();
    scrollToPage(page);
  });

  thumbsEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const thumb = e.target.closest?.(".thumb");
    if (!thumb || !thumbsEl.contains(thumb) || !state.pdfDoc) return;
    if (thumbReorderBusy) return;
    session = {
      pointerId: e.pointerId,
      thumb,
      fromPage: Number(thumb.dataset.page),
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
      toPage: null,
    };
  });

  thumbsEl.addEventListener("pointermove", (e) => {
    if (!session || e.pointerId !== session.pointerId) return;
    const dx = e.clientX - session.startX;
    const dy = e.clientY - session.startY;
    if (!session.moved && dx * dx + dy * dy < DRAG_THRESHOLD_PX * DRAG_THRESHOLD_PX) return;
    if (!session.moved) {
      session.moved = true;
      suppressClickJump = true; // drag started — don't treat release as a click-jump
      try {
        session.thumb.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      e.preventDefault();
    }
    session.thumb.classList.add("dragging");
    clearDropTarget();
    const stack =
      typeof document.elementsFromPoint === "function"
        ? document.elementsFromPoint(e.clientX, e.clientY)
        : [document.elementFromPoint(e.clientX, e.clientY)].filter(Boolean);
    let over = null;
    for (const el of stack) {
      const t = el?.closest?.(".thumb");
      if (t && t !== session.thumb && thumbsEl.contains(t)) {
        over = t;
        break;
      }
    }
    if (over) {
      over.classList.add("drop-target");
      session.toPage = Number(over.dataset.page);
    } else {
      session.toPage = null;
    }
  });

  thumbsEl.addEventListener("pointerup", async (e) => {
    if (!session || e.pointerId !== session.pointerId) return;
    const { fromPage, toPage, moved, thumb } = session;
    const shouldReorder =
      moved && Number.isFinite(toPage) && toPage >= 1 && toPage !== fromPage && state.pdfDoc;
    clearSession();
    // #region agent log
    agentLog({
      hypothesisId: "T1",
      location: "app.js:wireSidebarThumbReorder:pointerup",
      message: "thumb pointerup",
      data: { fromPage, toPage: toPage ?? null, moved, shouldReorder },
      runId: "thumb-nav",
    });
    // #endregion
    if (!shouldReorder) {
      // Plain click: let the click handler jump. Cancelled drag: jump to fromPage.
      if (moved) {
        suppressClickJump = true;
        scrollToPage(fromPage);
      }
      return;
    }
    suppressClickJump = true;
    const order = movePageInOrder(state.pdfDoc.numPages, fromPage, toPage);
    if (!order || order.length !== state.pdfDoc.numPages) {
      // #region agent log
      agentLog({
        hypothesisId: "T3",
        location: "app.js:wireSidebarThumbReorder:reorder",
        message: "reorder aborted — bad order",
        data: { fromPage, toPage, orderLen: order?.length ?? null },
        runId: "thumb-nav",
      });
      // #endregion
      scrollToPage(fromPage);
      return;
    }
    thumbReorderBusy = true;
    status("Reordering pages…");
    try {
      // #region agent log
      agentLog({
        hypothesisId: "T3",
        location: "app.js:wireSidebarThumbReorder:reorder",
        message: "reorder applying",
        data: { fromPage, toPage },
        runId: "thumb-nav",
      });
      // #endregion
      await applySidebarPageReorder(order);
      status("Pages reordered.");
    } catch (error) {
      handleError(error, "Could not reorder pages.");
    } finally {
      thumbReorderBusy = false;
    }
  });

  thumbsEl.addEventListener("pointercancel", () => {
    if (session?.moved) suppressClickJump = true;
    clearSession();
  });
}

/**
 * Layout all page placeholders (correct scroll height), then virtualize
 * canvas paints for pages near the viewport (buffer from perf budgets, typically ±2).
 */
function renderPages(opts = {}) {
  if (!state.pdfDoc) return Promise.resolve();
  cancelActivePageRender();
  renderGate.bump();
  return runPageRender(async (_id, isLatest) => {
    if (!isLatest() || !state.pdfDoc) return;
    const token = renderGate.bump();
    cancelActivePageRender();
    beginLayoutSyncSuppress();
    try {
      const skipThumbs = Boolean(opts.skipThumbs);
      const existingShells = [...(pagesEl?.querySelectorAll(".pageShell") || [])];
      const canInPlace =
        Boolean(opts.inPlace) &&
        existingShells.length === state.pdfDoc.numPages &&
        existingShells.every((shell, i) => Number(shell.dataset.page) === i + 1) &&
        state.basePageSizes.length === state.pdfDoc.numPages;

      await renderPagesVirtualized({
        token,
        isLatest,
        skipThumbs,
        deferThumbs: Boolean(opts.deferThumbs) && !skipThumbs,
        scroll: opts.scroll,
        centerScroll: Boolean(opts.centerScroll),
        inPlace: canInPlace,
        shells: existingShells,
      });
    } finally {
      endLayoutSyncSuppress();
      if (viewerLayoutSyncQueued) scheduleViewerLayoutSync();
    }
  });
}

async function renderPagesVirtualized({
  token,
  isLatest,
  skipThumbs,
  deferThumbs,
  scroll,
  centerScroll,
  inPlace,
  shells,
}) {
  if (!isLatest() || !state.pdfDoc) return;
  const prevScroll = viewer
    ? {
        top: viewer.scrollTop,
        left: viewer.scrollLeft,
        height: viewer.scrollHeight,
        width: viewer.scrollWidth,
        clientHeight: viewer.clientHeight,
        clientWidth: viewer.clientWidth,
      }
    : null;

  const needBase =
    !inPlace ||
    state.basePageSizes.length !== state.pdfDoc.numPages ||
    state.basePageSizes.some((s, i) => s.page !== i + 1);

  if (needBase) {
    let measured = null;
    if (isPdfiumPaintActive() && typeof viewerBackend.getBasePageSizes === "function") {
      const fromPdfium = viewerBackend.getBasePageSizes();
      if (Array.isArray(fromPdfium) && fromPdfium.length === state.pdfDoc.numPages) {
        measured = fromPdfium;
      }
    }
    if (!measured) {
      measured = await measureBasePageSizes(state.pdfDoc, state.rotation, {
        isLatest: () => isLatest() && renderGate.isCurrent(token),
        yieldFn: yieldToMain,
      });
    }
    if (!measured || !isLatest() || !renderGate.isCurrent(token)) return;
    state.basePageSizes = measured;
  }

  if (!isLatest() || !renderGate.isCurrent(token)) return;

  const sizes = sizesAtScale(state.basePageSizes, state.zoom);
  state.pageInfo = sizes.map((s) => ({ page: s.page, width: s.width, height: s.height }));

  // Drop live zoom transform before applying real layout sizes.
  pagesEl.style.transform = "";
  pagesEl.style.transformOrigin = "";
  pagesEl.style.marginRight = "";
  pagesEl.style.marginBottom = "";
  pagesEl.style.marginLeft = "";
  pagesEl.style.marginTop = "";
  pagesEl.classList.remove("zoom-live");

  if (!inPlace && !skipThumbs) thumbsEl.innerHTML = "";

  const nextShells = applyPagePlaceholders({
    pagesEl,
    sizes,
    twoPage: state.twoPage,
    existingShells: inPlace ? shells : null,
    onOverlay: wirePageOverlay,
  });

  // Full rebuild starts blank; in-place zoom keeps the last paint until two-pass swaps.
  if (!inPlace) {
    for (const shell of nextShells) clearPageSlot(shell);
  }

  if (!isLatest() || !renderGate.isCurrent(token)) return;

  applyRenderScroll({ scroll, centerScroll }, prevScroll);

  // Zoom/scroll: bump Pdfium tile gens and sync scale after scroll is applied.
  syncPdfiumViewTransform();

  const virt = ensurePageVirtualizer();
  virt.refresh({ immediate: true, preservePaint: Boolean(inPlace) });

  observePages();
  renderAnnotations();
  applyPointerMode();

  if (!skipThumbs && !thumbsAlreadyPresent()) {
    await renderThumbnailsForDoc({
      token,
      isLatest,
      deferThumbs,
    });
  }

  if (!isLatest() || !renderGate.isCurrent(token)) return;
  // Preserve scroll after thumbs — do NOT re-run centerScroll (that resets scrollTop to 0
  // and races thumb clicks during thumbnail build; debug 595858).
  applyRenderScroll({ scroll, centerScroll: false }, prevScroll);
}

async function renderThumbnailsForDoc({ token, isLatest, deferThumbs }) {
  if (!state.pdfDoc) return;
  const numPages = state.pdfDoc.numPages;
  const thumbJobs = [];
  for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
    if (!isLatest() || !renderGate.isCurrent(token)) return;
    if (pageNumber > 1) await yieldToMain();
    if (!isLatest() || !renderGate.isCurrent(token)) return;
    const page = await state.pdfDoc.getPage(pageNumber);
    const thumbJob = () =>
      renderThumbnail(pageNumber, page, {
        displayIndex: pageNumber,
        renderToken: token,
      });
    if (deferThumbs) thumbJobs.push(thumbJob);
    else await thumbJob();
  }
  for (const job of thumbJobs) {
    if (!isLatest() || !renderGate.isCurrent(token)) return;
    await job();
  }
}

function applyRenderScroll(opts, prevScroll) {
  if (!viewer) return;
  if (opts.centerScroll) {
    centerViewerOnOpen();
    return;
  }
  if (opts.scroll === "none") return;
  if (opts.scroll && typeof opts.scroll === "object") {
    viewer.scrollLeft = Number(opts.scroll.left) || 0;
    viewer.scrollTop = Number(opts.scroll.top) || 0;
    return;
  }
  if (opts.scroll === "center") {
    if (prevScroll) {
      viewer.scrollTop = computePreservedScrollTop(
        prevScroll.top,
        prevScroll.height,
        prevScroll.clientHeight,
        viewer.scrollHeight,
        viewer.clientHeight,
      );
    }
    centerViewerHorizontally({ reason: "zoom" });
    return;
  }
  if (prevScroll) {
    viewer.scrollTop = computePreservedScrollTop(
      prevScroll.top,
      prevScroll.height,
      prevScroll.clientHeight,
      viewer.scrollHeight,
      viewer.clientHeight,
    );
    // Preserve horizontal pan across re-renders (do not force recenter).
    if (Number.isFinite(prevScroll.left)) {
      const maxLeft = Math.max(0, viewer.scrollWidth - viewer.clientWidth);
      viewer.scrollLeft = Math.max(0, Math.min(maxLeft, Number(prevScroll.left) || 0));
    }
  }
}

function addTextAt(page, x, y) {
  const z = Math.max(state.zoom, 0.01);
  const id = uid();
  executeCommand({
    type: "add",
    annotation: {
      id,
      type: "text",
      page,
      x,
      y,
      w: 190 / z,
      h: 36 / z,
      text: "",
      color: colorInput.value,
      fontSize: layoutToPage(Number(sizeInput.value) || 16, z),
    },
  });
  state.pendingFocusAnnId = id;
  selectAnnotation(id, { focus: true });
}

function addNoteAt(page, x, y) {
  const z = Math.max(state.zoom, 0.01);
  const id = uid();
  executeCommand({
    type: "add",
    annotation: {
      id,
      type: "note",
      page,
      x,
      y,
      w: 190 / z,
      h: 110 / z,
      text: "",
      color: "#111827",
      fontSize: layoutToPage(14, z),
    },
  });
  state.pendingFocusAnnId = id;
  selectAnnotation(id, { focus: true });
}

function addSignatureAt(page, x, y) {
  if (!state.savedSignature) {
    openSignatureModal();
    return;
  }
  const z = Math.max(state.zoom, 0.01);
  executeCommand({
    type: "add",
    annotation: {
      id: uid(),
      type: "signature",
      page,
      x,
      y,
      w: 190 / z,
      h: 72 / z,
      imageDataUrl: state.savedSignature,
    },
  });
}

function addImageAt(page, x, y, size = null) {
  if (!state.savedImage) {
    $("imageFileInput")?.click();
    status("Pick an image first, then click the PDF to place it.");
    return;
  }
  const z = Math.max(state.zoom, 0.01);
  const w = Math.max(24, Number(size?.w) || 180) / z;
  const h = Math.max(24, Number(size?.h) || 140) / z;
  const id = uid();
  executeCommand({
    type: "add",
    annotation: { id, type: "image", page, x, y, w, h, imageDataUrl: state.savedImage },
  });
  selectAnnotation(id);
  status("Image placed. Drag to move, or drag the corner dot to resize.");
  return id;
}

function handleOverlayClick(event, page, overlay) {
  if (event.target !== overlay) return;
  const point = pagePointFromEvent(event, overlay);
  if (state.tool === "text") addTextAt(page, point.x, point.y);
  else if (state.tool === "note") addNoteAt(page, point.x, point.y);
  else if (state.tool === "signature") addSignatureAt(page, point.x, point.y);
  else if (state.tool === "image") addImageAt(page, point.x, point.y);
  else if (state.tool === "select") selectAnnotation(null);
}

function drawingBounds(drawing) {
  const xs = drawing.points.map((p) => p.x);
  const ys = drawing.points.map((p) => p.y);
  const stroke = maxPointStroke(drawing.points, drawing.stroke || 3);
  return {
    x: Math.min(...xs) - stroke - 2,
    y: Math.min(...ys) - stroke - 2,
    w: Math.max(10, Math.max(...xs) - Math.min(...xs) + stroke * 2 + 4),
    h: Math.max(10, Math.max(...ys) - Math.min(...ys) + stroke * 2 + 4),
  };
}

function addHighlightsFromSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
  if (!rects.length) return false;
  const z = Math.max(state.zoom, 0.01);
  const additions = [];
  for (const rect of rects) {
    const shell = document.elementFromPoint(rect.left + 1, rect.top + 1)?.closest(".pageShell");
    if (!shell) continue;
    const page = Number(shell.dataset.page);
    const shellRect = shell.getBoundingClientRect();
    additions.push(
      cleanAnnotation({
        id: uid(),
        type: "highlight",
        page,
        x: (rect.left - shellRect.left) / z,
        y: (rect.top - shellRect.top) / z,
        w: rect.width / z,
        h: rect.height / z,
        color: colorInput.value || "#fff200",
        opacity: 0.35,
      }),
    );
  }
  const created = additions.filter(Boolean).length;
  if (!created) return false;
  pushHistory();
  for (const ann of additions) {
    if (ann) state.annotations.push(ann);
  }
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
  selection.removeAllRanges();
  persistSession().catch(() => {});
  return true;
}

function collectSelectionPageBoxes() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const selectedText = selection.toString();
  const range = selection.getRangeAt(0);
  const rects = [...range.getClientRects()].filter((r) => r.width > 2 && r.height > 2);
  if (!rects.length) return null;
  const z = Math.max(state.zoom, 0.01);
  const byPage = new Map();
  for (const rect of rects) {
    const shell = document.elementFromPoint(rect.left + 1, rect.top + 1)?.closest(".pageShell");
    if (!shell) continue;
    const page = Number(shell.dataset.page);
    const shellRect = shell.getBoundingClientRect();
    const box = {
      x: (rect.left - shellRect.left) / z,
      y: (rect.top - shellRect.top) / z,
      w: rect.width / z,
      h: rect.height / z,
    };
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page).push(box);
  }
  if (!byPage.size) return null;
  return { selectedText, byPage, selection };
}

function unionBoxes(boxes) {
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: minX, y: minY, w: Math.max(8, maxX - minX), h: Math.max(8, maxY - minY) };
}

function addChangeTextFromSelection() {
  const packed = collectSelectionPageBoxes();
  if (!packed) return false;
  const { selectedText, byPage, selection } = packed;
  const additions = [];
  let firstId = null;
  let pageIndex = 0;
  for (const [page, boxes] of byPage.entries()) {
    const union = unionBoxes(boxes);
    const avgH = boxes.reduce((s, b) => s + b.h, 0) / boxes.length;
    const id = uid();
    if (pageIndex === 0) {
      firstId = id;
      additions.push(
        cleanAnnotation({
          id,
          type: "changetext",
          page,
          x: union.x,
          y: union.y,
          w: Math.max(union.w, 40 / Math.max(state.zoom, 0.01)),
          h: Math.max(union.h, avgH),
          text: selectedText,
          color: colorInput.value || "#111827",
          coverColor: "#ffffff",
          fontSize: layoutToPage(Math.max(10, Math.min(48, Math.round(avgH * state.zoom * 0.92))), state.zoom),
        }),
      );
    } else {
      // Extra pages get white covers too — never secure-redact from Change Text.
      additions.push(
        cleanAnnotation({
          id,
          type: "changetext",
          page,
          x: union.x,
          y: union.y,
          w: Math.max(union.w, 8 / Math.max(state.zoom, 0.01)),
          h: Math.max(union.h, 8 / Math.max(state.zoom, 0.01)),
          text: "",
          color: colorInput.value || "#111827",
          coverColor: "#ffffff",
          fontSize: layoutToPage(Math.max(10, Math.min(48, Math.round(avgH * state.zoom * 0.92))), state.zoom),
        }),
      );
    }
    pageIndex += 1;
  }
  if (!additions.filter(Boolean).length) return false;
  pushHistory();
  for (const ann of additions) {
    if (ann) state.annotations.push(ann);
  }
  sanitizeAllAnnotations();
  state.pendingFocusAnnId = firstId;
  state.selectedId = firstId;
  scheduleRenderAnnotations();
  selection.removeAllRanges();
  persistSession().catch(() => {});
  status("Text covered. Edit the replacement (tool stays on Change Text).");
  return true;
}

function beginDragRectAnnotation(event, page, overlay, type, extra = {}) {
  event.preventDefault();
  const point = pagePointFromEvent(event, overlay);
  const id = uid();
  const startX = point.x;
  const startY = point.y;
  const z = Math.max(state.zoom, 0.01);
  const layoutExtras = { ...extra };
  if (Number.isFinite(layoutExtras.fontSize)) {
    layoutExtras.fontSize = layoutToPage(layoutExtras.fontSize, z);
  }
  executeCommand({
    type: "add",
    annotation: {
      id,
      type,
      page,
      x: startX,
      y: startY,
      w: 1 / z,
      h: 1 / z,
      ...layoutExtras,
    },
  });
  const pid = event.pointerId;
  try {
    overlay.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    const p = pagePointFromEvent(eventMove, overlay);
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    current.x = Math.min(startX, p.x);
    current.y = Math.min(startY, p.y);
    current.w = Math.max(4 / z, Math.abs(p.x - startX));
    current.h = Math.max(4 / z, Math.abs(p.y - startY));
    scheduleRenderAnnotations();
  }
  function stop() {
    try {
      overlay.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    overlay.removeEventListener("pointermove", move);
    overlay.removeEventListener("pointerup", stop);
    overlay.removeEventListener("pointercancel", stop);
    const current = state.annotations.find((a) => a.id === id);
    if (current && (current.w * z < 6 || current.h * z < 6)) {
      // Revert tiny gesture without a second undo step.
      state.annotations = state.annotations.filter((a) => a.id !== id);
      if (state.history.length) state.history.pop();
      scheduleRenderAnnotations();
    } else {
      if (type === "formtext" || type === "sigfield") {
        state.selectedId = id;
        state.pendingFocusAnnId = type === "formtext" ? id : null;
        scheduleRenderAnnotations();
      }
      persistSession().catch(() => {});
    }
  }
  overlay.addEventListener("pointermove", move);
  overlay.addEventListener("pointerup", stop);
  overlay.addEventListener("pointercancel", stop);
}

/**
 * Highlight tool on the text layer: a mouse press on a word falls through to native
 * text selection (highlighted on release); pen, touch, Alt+drag, or a press on
 * blank page area draws a freeform highlighter stroke instead.
 */
function handleHighlightDown(event, page, overlay, textLayer) {
  if (state.tool !== "highlight") return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  const span = event.target?.closest?.("span");
  const onText = Boolean(span && textLayer.contains(span) && span.textContent.trim());
  const freeform = event.pointerType === "pen" || event.pointerType === "touch" || event.altKey || !onText;
  if (!freeform) return;
  event.preventDefault();
  window.getSelection()?.removeAllRanges();
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  const id = uid();
  const start = pageInkPointFromEvent(event, overlay);
  const stroke = layoutToPage(resolveDrawStrokeSize(), state.zoom);
  const base = {
    id,
    type: "drawing",
    highlighter: true,
    page,
    color: colorInput.value || "#fff200",
    opacity: 0.38,
    stroke,
  };
  executeCommand({
    type: "add",
    annotation: { ...base, points: [start], ...drawingBounds({ stroke, points: [start] }) },
  });
  activeDraw = id;
  const pid = event.pointerId;
  try {
    textLayer.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    if (activeDraw !== id) return;
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    current.points.push(pageInkPointFromEvent(eventMove, overlay));
    Object.assign(current, drawingBounds(current));
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed) selection.removeAllRanges();
    scheduleRenderAnnotations();
  }
  function detach() {
    activeDraw = null;
    activeDrawCleanup = null;
    try {
      textLayer.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    textLayer.removeEventListener("pointermove", move);
    textLayer.removeEventListener("pointerup", stop);
    textLayer.removeEventListener("pointercancel", stop);
  }
  function stop(eventUp) {
    if (eventUp && eventUp.pointerId !== pid) return;
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
    window.getSelection()?.removeAllRanges();
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    const xs = current.points.map((p) => p.x);
    const ys = current.points.map((p) => p.y);
    const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (extent * state.zoom < 3) {
      // A click without a drag shouldn't leave a dot behind.
      state.annotations = state.annotations.filter((a) => a.id !== id);
      if (state.history.length) state.history.pop();
      scheduleRenderAnnotations();
      return;
    }
    if (current.points.length >= 3) current.points = smoothStroke(current.points, 1);
    Object.assign(current, drawingBounds(current));
    scheduleRenderAnnotations();
    persistSession().catch(() => {});
  }
  activeDrawCleanup = () => {
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
  };
  textLayer.addEventListener("pointermove", move);
  textLayer.addEventListener("pointerup", stop);
  textLayer.addEventListener("pointercancel", stop);
}

const ERASER_RADIUS_PX = 10;

/** Eraser: every mark the drag path touches is deleted whole — one undo step per gesture. */
function beginEraseGesture(event, page, overlay) {
  event.preventDefault();
  const radius = layoutToPage(ERASER_RADIUS_PX, state.zoom);
  const pid = event.pointerId;
  let historyPushed = false;
  let last = pagePointFromEvent(event, overlay);
  function eraseAt(pt) {
    const ids = annotationIdsUnderEraser(state.annotations, page, pt, radius);
    if (!ids.length) return;
    if (!historyPushed) {
      pushHistory();
      historyPushed = true;
    }
    const gone = new Set(ids);
    state.annotations = state.annotations.filter((a) => !gone.has(a.id));
    if (gone.has(state.selectedId)) state.selectedId = null;
    scheduleRenderAnnotations();
  }
  function eraseAlong(to) {
    // Sample between pointer events so a fast swipe can't skip over a thin line.
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - last.x, to.y - last.y) / (radius / 2)));
    for (let i = 1; i <= steps; i += 1) {
      eraseAt({ x: last.x + ((to.x - last.x) * i) / steps, y: last.y + ((to.y - last.y) * i) / steps });
    }
    last = to;
  }
  eraseAt(last);
  try {
    overlay.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    eraseAlong(pagePointFromEvent(eventMove, overlay));
  }
  function detach() {
    activeDrawCleanup = null;
    try {
      overlay.releasePointerCapture(pid);
    } catch {
      /* ignore */
    }
    overlay.removeEventListener("pointermove", move);
    overlay.removeEventListener("pointerup", stop);
    overlay.removeEventListener("pointercancel", stop);
  }
  function stop(eventUp) {
    if (eventUp && eventUp.pointerId !== pid) return;
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
    if (historyPushed) persistSession().catch(() => {});
  }
  activeDrawCleanup = () => {
    if (event.pointerType === "pen") notePenPointerUp(pid);
    detach();
  };
  overlay.addEventListener("pointermove", move);
  overlay.addEventListener("pointerup", stop);
  overlay.addEventListener("pointercancel", stop);
}

function handleOverlayDown(event, page, overlay) {
  if (state.tool === "highlight" || state.tool === "changetext") return;
  if (event.target !== overlay) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  if (state.tool === "erase") {
    beginEraseGesture(event, page, overlay);
    return;
  }
  const point = state.tool === "draw" || state.tool === "shape"
    ? pageInkPointFromEvent(event, overlay)
    : pagePointFromEvent(event, overlay);
  if (state.tool === "redact") {
    beginDragRectAnnotation(event, page, overlay, "redact", { color: "#111827", opacity: 1 });
    return;
  }
  if (state.tool === "sticker") {
    beginDragRectAnnotation(event, page, overlay, "sticker", {
      covered: true,
      label: "Tap to reveal",
      color: "#c67139",
    });
    return;
  }
  if (state.tool === "formtext") {
    beginDragRectAnnotation(event, page, overlay, "formtext", { text: "", fontSize: 13 });
    return;
  }
  if (state.tool === "formcheck") {
    beginDragRectAnnotation(event, page, overlay, "formcheck", { checked: false });
    return;
  }
  if (state.tool === "sigfield") {
    beginDragRectAnnotation(event, page, overlay, "sigfield", { label: "Sign here" });
    return;
  }
  if (state.tool === "shape") {
    event.preventDefault();
    setShapeMenuOpen(false);
    const shape = state.shapeKind;
    const id = uid();
    const start = pagePointFromEvent(event, overlay);
    const stroke = layoutToPage(resolveDrawStrokeSize(), state.zoom);
    const draft = shapeDrawingFromDrag(shape, {
      id,
      page,
      color: colorInput.value,
      stroke,
    }, start, start);
    executeCommand({ type: "add", annotation: draft });
    const pid = event.pointerId;
    try {
      overlay.setPointerCapture(pid);
    } catch {
      /* ignore */
    }
    let end = start;
    function move(eventMove) {
      const raw = pagePointFromEvent(eventMove, overlay);
      end = eventMove.shiftKey ? constrainShapeEnd(shape, start, raw) : raw;
      const current = state.annotations.find((a) => a.id === id);
      if (!current) return;
      Object.assign(
        current,
        shapeDrawingFromDrag(shape, { id, page, color: colorInput.value, stroke }, start, end)
      );
      scheduleRenderAnnotations();
    }
    function stop() {
      try {
        overlay.releasePointerCapture(pid);
      } catch {
        /* ignore */
      }
      overlay.removeEventListener("pointermove", move);
      overlay.removeEventListener("pointerup", stop);
      overlay.removeEventListener("pointercancel", stop);
      if (Math.hypot(end.x - start.x, end.y - start.y) * state.zoom < 4) {
        state.annotations = state.annotations.filter((a) => a.id !== id);
        if (state.history.length) state.history.pop();
        scheduleRenderAnnotations();
        return;
      }
      persistSession().catch(() => {});
    }
    overlay.addEventListener("pointermove", move);
    overlay.addEventListener("pointerup", stop);
    overlay.addEventListener("pointercancel", stop);
    return;
  }
  if (state.tool === "draw") {
    event.preventDefault();
    const id = uid();
    const stroke = layoutToPage(resolveDrawStrokeSize(), state.zoom);
    executeCommand({
      type: "add",
      annotation: {
        id,
        type: "drawing",
        page,
        x: point.x,
        y: point.y,
        w: 1 / Math.max(state.zoom, 0.01),
        h: 1 / Math.max(state.zoom, 0.01),
        color: colorInput.value,
        stroke,
        points: [point],
      },
    });
    activeDraw = id;
    const startAnn = state.annotations.find((a) => a.id === id);
    if (!startAnn) return;
    const pid = event.pointerId;
    try {
      overlay.setPointerCapture(pid);
    } catch {
      /* ignore */
    }
    function move(eventMove) {
      if (!activeDraw || activeDraw !== id) return;
      if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
      if (eventMove.pointerType === "pen") notePenActivity();
      const p = pageInkPointFromEvent(eventMove, overlay);
      const current = state.annotations.find((a) => a.id === activeDraw);
      if (!current) return;
      current.points.push(p);
      Object.assign(current, drawingBounds(current));
      scheduleRenderAnnotations();
    }
    function stop(eventUp) {
      if (eventUp && eventUp.pointerId !== pid) return;
      if (eventUp?.pointerType === "pen" || event.pointerType === "pen") notePenPointerUp(pid);
      activeDraw = null;
      activeDrawCleanup = null;
      try {
        overlay.releasePointerCapture(pid);
      } catch {
        /* ignore */
      }
      overlay.removeEventListener("pointermove", move);
      overlay.removeEventListener("pointerup", stop);
      overlay.removeEventListener("pointercancel", stop);
      const current = state.annotations.find((a) => a.id === id);
      if (current?.points?.length >= 3) {
        current.points = smoothStroke(current.points, 1);
      }
      if (current) Object.assign(current, drawingBounds(current));
      persistSession().catch(() => {});
    }
    activeDrawCleanup = () => {
      if (event.pointerType === "pen") notePenPointerUp(pid);
      activeDraw = null;
      try {
        overlay.releasePointerCapture(pid);
      } catch {
        /* ignore */
      }
      overlay.removeEventListener("pointermove", move);
      overlay.removeEventListener("pointerup", stop);
      overlay.removeEventListener("pointercancel", stop);
    };
    overlay.addEventListener("pointermove", move);
    overlay.addEventListener("pointerup", stop);
    overlay.addEventListener("pointercancel", stop);
  }
}

async function extractText() {
  state.pageTextCache = [];
  let total = 0;
  for (let page = 1; page <= state.pdfDoc.numPages; page += 1) {
    try {
      const pageRef = await state.pdfDoc.getPage(page);
      const content = await pageRef.getTextContent();
      const text = content.items.map((item) => item.str).join(" ");
      total += text.trim().length;
      state.pageTextCache.push({ page, text, ocrText: "" });
    } catch {
      state.pageTextCache.push({ page, text: "", ocrText: "" });
    }
  }
  if (total < 20) status("Search text is limited; this may be scanned/image-only.");
}

function upsertOcrText(pageNumber, ocrText) {
  const idx = state.pageTextCache.findIndex((p) => p.page === pageNumber);
  if (idx < 0) state.pageTextCache.push({ page: pageNumber, text: "", ocrText });
  else state.pageTextCache[idx].ocrText = ocrText || "";
  updateHomeStats({ ocrPages: ocrPageCount() });
  const loc = currentHomeLocation();
  if (loc) addOcrText(loc.root.id, loc.rel, pageNumber, ocrText).catch(() => {});
}

async function buildOutline() {
  try {
    await buildOutlineCore({
      pdfDoc: state.pdfDoc,
      containerEl: outlineEl,
      onNavigate: (page) => scrollToPage(page),
      onNavigateError: (message) => status(message),
    });
  } catch (error) {
    handleError(error, "Could not read outline.");
  }
}

function scaleAnnotations(_scale) {
  // Phase 1: annotations live in page points — zoom is camera-only (no-op).
}

function rotateAnnotationsClockwise90() {
  // Transform overlay coords when page shell rotates +90° (top-left origin, page points).
  state.annotations = state.annotations.map((ann) => {
    const base =
      state.basePageSizes.find((p) => p.page === ann.page) ||
      getPageInfo(ann.page);
    if (!base) return ann;
    // Prefer scale=1 size; if only layout size available, convert.
    const pageSize =
      state.basePageSizes.find((p) => p.page === ann.page) ||
      {
        width: layoutToPage(base.width, state.zoom),
        height: layoutToPage(base.height, state.zoom),
      };
    const next = rotateAnnotationClockwise90(ann, pageSize);
    if (ann.type === "drawing" && next.points?.length) {
      Object.assign(next, drawingBounds(next));
    }
    return next;
  });
}

function syncZoomSelect() {
  const select = $("zoomSelect");
  if (!select) return;
  const z = state.zoom;
  const options = [...select.options].map((o) => Number(o.value));
  let best = options[0];
  let bestDiff = Math.abs(z - best);
  for (const opt of options) {
    const d = Math.abs(z - opt);
    if (d < bestDiff) {
      best = opt;
      bestDiff = d;
    }
  }
  if (bestDiff < 0.06) {
    select.value = String(best);
  } else {
    let custom = [...select.options].find((o) => o.dataset.custom === "1");
    if (!custom) {
      custom = document.createElement("option");
      custom.dataset.custom = "1";
      select.append(custom);
    }
    custom.value = String(z);
    custom.textContent = `${Math.round(z * 100)}%`;
    select.value = custom.value;
  }
}

async function setZoom(zoom, { deferThumbs = true, fitMode = "manual", scroll = "center" } = {}) {
  const old = state.zoom;
  state.zoom = Math.max(0.25, Math.min(3, zoom));
  state.viewerFitMode = fitMode === "width" || fitMode === "page" ? fitMode : "manual";
  // Page-point annotations: no scaleAnnotations — zoom is camera-only.
  void old;
  syncZoomSelect();
  // Keep existing thumbs on zoom; build them when the sidebar is still empty (fit-on-open).
  const skipThumbs = thumbsAlreadyPresent();
  if (state.pdfDoc) {
    await renderPages({
      deferThumbs: deferThumbs && !skipThumbs,
      skipThumbs,
      scroll,
      inPlace: true,
    });
  }
  if (scroll === "center") centerViewerHorizontally({ reason: "zoom" });
  else if (scroll && typeof scroll === "object" && viewer) {
    viewer.scrollLeft = Number(scroll.left) || 0;
    viewer.scrollTop = Number(scroll.top) || 0;
  }
}

/**
 * Phase 3 settle: clear live CSS scale, resize placeholders to the new zoom,
 * restore the scroll anchor, then re-rasterize visible pages (two-pass).
 * Does not re-rasterize during the gesture — only after zoom input settles.
 */
async function settleZoomTo(nextZoom, { focal = null, fitMode = "manual" } = {}) {
  const old = state.zoom;
  const next = Math.max(0.25, Math.min(3, Number(nextZoom) || old));
  const ratio = next / Math.max(old, 0.0001);

  // Read while the live transform is still applied so the anchor matches what's on screen.
  const pageAnchor =
    focal && pagesEl ? capturePageAnchor(pagesEl, focal.clientX, focal.clientY) : null;

  state.zoom = next;
  state.viewerFitMode = fitMode === "width" || fitMode === "page" ? fitMode : "manual";
  syncZoomSelect();

  if (!state.pdfDoc || !pagesEl) {
    pagesEl?.classList.remove("zoom-live");
    if (pagesEl) {
      pagesEl.style.transform = "";
      pagesEl.style.transformOrigin = "";
      pagesEl.style.marginRight = "";
      pagesEl.style.marginBottom = "";
      pagesEl.style.marginLeft = "";
      pagesEl.style.marginTop = "";
    }
    return;
  }

  beginLayoutSyncSuppress();
  try {
    const needBase =
      state.basePageSizes.length !== state.pdfDoc.numPages ||
      state.basePageSizes.some((s, i) => s.page !== i + 1);
    if (needBase) {
      const measured = await measureBasePageSizes(state.pdfDoc, state.rotation, {
        yieldFn: yieldToMain,
      });
      if (measured) state.basePageSizes = measured;
    }

    const sizes = sizesAtScale(state.basePageSizes, state.zoom);
    state.pageInfo = sizes.map((s) => ({ page: s.page, width: s.width, height: s.height }));

    // Same frame: drop live CSS transform and apply real placeholder sizes.
    pagesEl.style.transition = "";
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.marginRight = "";
    pagesEl.style.marginBottom = "";
    pagesEl.style.marginLeft = "";
    pagesEl.style.marginTop = "";
    pagesEl.classList.remove("zoom-live");

    const existing = [...pagesEl.querySelectorAll(".pageShell")];
    applyPagePlaceholders({
      pagesEl,
      sizes,
      twoPage: state.twoPage,
      existingShells: existing.length === sizes.length ? existing : null,
      onOverlay: wirePageOverlay,
    });

    let residual = null;
    if (pageAnchor) {
      residual = restorePageAnchor(viewer, pagesEl, pageAnchor);
    } else if (focal) {
      restoreZoomAnchorAfterResize(viewer, pagesEl, focal, ratio);
    } else {
      centerViewerHorizontally({ reason: "zoom" });
    }

    syncPdfiumViewTransform();

    // Re-raster visible pages at currentScale × dpr; existing paint stays as placeholder.
    ensurePageVirtualizer().refresh({ immediate: true, preservePaint: true });
    renderAnnotations();
    applyPointerMode();
    observePages();
    easeResidualOffset(pagesEl, residual);
  } finally {
    endLayoutSyncSuppress();
    if (viewerLayoutSyncQueued) scheduleViewerLayoutSync();
  }
}

function measureViewerFitChrome() {
  if (!viewer) return { contentWidth: 800, padding: 8, gap: 26 };
  const cs = getComputedStyle(viewer);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  const contentWidth = Math.max(40, viewer.clientWidth - padL - padR);
  let gap = 26;
  if (pagesEl) {
    const pcs = getComputedStyle(pagesEl);
    const g = parseFloat(pcs.columnGap || pcs.gap);
    if (Number.isFinite(g) && g >= 0) gap = g;
  }
  return { contentWidth, padding: 8, gap };
}

async function fitWidthToViewer({ keepMode = false } = {}) {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(1);
  const viewport = page.getViewport({ scale: 1, rotation: state.rotation });
  const { contentWidth, padding, gap } = measureViewerFitChrome();
  const next = computeFitWidthZoom(contentWidth, viewport.width, {
    twoPage: state.twoPage,
    padding,
    gap,
  });
  await setZoom(next, { deferThumbs: true, fitMode: "width" });
  if (!keepMode) centerViewerHorizontally({ reason: "fit" });
}

async function fitPageToViewer({ keepMode = false } = {}) {
  if (!state.pdfDoc) return;
  const page = await state.pdfDoc.getPage(1);
  const viewport = page.getViewport({ scale: 1, rotation: state.rotation });
  const { contentWidth, padding, gap } = measureViewerFitChrome();
  const cs = viewer ? getComputedStyle(viewer) : null;
  const padY = cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0;
  const contentHeight = Math.max(40, (viewer?.clientHeight || 600) - padY);
  const next = computeFitPageZoom(contentWidth, contentHeight, viewport.width, viewport.height, {
    padding,
    twoPage: state.twoPage,
    gap,
  });
  await setZoom(next, { deferThumbs: true, fitMode: "page" });
  if (!keepMode) centerViewerHorizontally({ reason: "fit" });
}

/** Interactive zoom API for dual-pane agents: begin/commit via interactiveZoomController. */
window.pdfEditorZoom = {
  getZoom: () => state.zoom,
  setZoom: (z) => setZoom(z),
  settleZoom: (z, focal) => settleZoomTo(z, { focal }),
  beginInteractiveZoom: () => interactiveZoomController?.beginInteractiveZoom?.(),
  commitInteractiveZoom: () => interactiveZoomController?.commitInteractiveZoom?.(),
};

function readSidebarPref() {
  try {
    const v = localStorage.getItem(SIDEBAR_PREF_KEY);
    if (v === null || v === undefined) return true;
    return v === "1" || v === "true";
  } catch {
    return true;
  }
}

function writeSidebarPref(open) {
  try {
    localStorage.setItem(SIDEBAR_PREF_KEY, open ? "1" : "0");
  } catch {
    /* ignore quota */
  }
}

function isDrawerSidebarMode(profile = getDeviceProfile?.() || {}) {
  return Boolean(profile.isNarrow || profile.isTabletLike);
}

/** Open docked sidebar from pref; keep drawer closed so it doesn't cover the canvas. */
function applySidebarForDocumentSurface({ persist = false } = {}) {
  if (isDrawerSidebarMode()) {
    setSidebarOpen(false, { persist: false });
    return;
  }
  setSidebarOpen(readSidebarPref(), { persist });
}

function isSidebarCurrentlyOpen() {
  if (isDrawerSidebarMode()) return document.body.classList.contains("sidebar-open");
  return !document.body.classList.contains("sidebar-collapsed");
}

function syncSidebarEdgeChrome() {
  const showEdge =
    !document.body.classList.contains("libraryHome")
    && !document.body.classList.contains("presentation")
    && !isSidebarCurrentlyOpen()
    && isDrawerSidebarMode();
  document.body.classList.toggle("sidebar-edge-visible", showEdge);
  const toolbarBtn = $("sidebarToggle");
  if (toolbarBtn) toolbarBtn.setAttribute("aria-expanded", isSidebarCurrentlyOpen() ? "true" : "false");
}

function clearSidebarDragTransform() {
  const sidebar = $("sidebar");
  if (!sidebar) return;
  sidebar.style.transform = "";
  document.body.classList.remove("sidebar-dragging");
}

let sidebarLayoutSyncToken = 0;
let sidebarLayoutSyncCleanup = null;

function clearSidebarLayoutSyncPending() {
  if (typeof sidebarLayoutSyncCleanup === "function") {
    sidebarLayoutSyncCleanup();
    sidebarLayoutSyncCleanup = null;
  }
}

function setSidebarOpen(open, { persist = true } = {}) {
  const wantOpen = Boolean(open);
  clearSidebarDragTransform();
  if (isDrawerSidebarMode()) {
    document.body.classList.toggle("sidebar-open", wantOpen);
    document.body.classList.remove("sidebar-collapsed");
  } else {
    document.body.classList.toggle("sidebar-collapsed", !wantOpen);
    document.body.classList.remove("sidebar-open");
  }
  if (persist && !document.body.classList.contains("libraryHome")) {
    writeSidebarPref(wantOpen);
  }
  syncSidebarEdgeChrome();

  const sidebar = $("sidebar");
  if (!sidebar) {
    clearSidebarLayoutSyncPending();
    scheduleViewerLayoutSync();
    return;
  }

  // Desktop: width/padding. Drawer (narrow/tablet): transform. Wait for transitionend
  // before layout sync so mid-slide refits don't glitch (bug 5 — all surfaces).
  const drawer = isDrawerSidebarMode();
  const endProps = drawer
    ? new Set(["transform"])
    : new Set(["width", "padding"]);
  clearSidebarLayoutSyncPending();
  const token = ++sidebarLayoutSyncToken;
  beginLayoutSyncSuppress();
  let finished = false;
  const finish = () => {
    if (finished || token !== sidebarLayoutSyncToken) return;
    finished = true;
    sidebarLayoutSyncCleanup = null;
    sidebar.removeEventListener("transitionend", onEnd);
    window.clearTimeout(fallbackTimer);
    endLayoutSyncSuppress();
    // #region agent log
    agentLog({
      hypothesisId: "F",
      location: "app.js:setSidebarOpen:finish",
      message: "sidebar transition finished",
      runId: "post-fix",
      data: {
        wantOpen,
        drawer,
        ...measureViewerCenter(viewer, pagesEl),
      },
    });
    // #endregion
    // reason "sidebar" is a no-op for horizontal recenter (does not fight pan).
    centerViewerHorizontally({ reason: "sidebar" });
    scheduleViewerLayoutSync();
  };
  const onEnd = (event) => {
    if (event.target !== sidebar) return;
    if (!endProps.has(event.propertyName)) return;
    finish();
  };
  const fallbackTimer = window.setTimeout(finish, 280);
  sidebar.addEventListener("transitionend", onEnd);
  sidebarLayoutSyncCleanup = () => {
    if (finished) return;
    finished = true;
    sidebar.removeEventListener("transitionend", onEnd);
    window.clearTimeout(fallbackTimer);
    endLayoutSyncSuppress();
  };
}

function toggleSidebar() {
  setSidebarOpen(!isSidebarCurrentlyOpen());
}

function exitPresentation() {
  const wasPresent = document.body.classList.contains("presentation");
  document.body.classList.remove("presentation");
  if (document.fullscreenElement) {
    document.exitFullscreen?.().catch(() => {});
  }
  syncSidebarEdgeChrome();
  if (wasPresent) scheduleViewerLayoutSync();
}

async function enterPresentation() {
  document.body.classList.add("presentation");
  setSidebarOpen(false, { persist: false });
  syncSidebarEdgeChrome();
  try {
    const req = document.documentElement.requestFullscreen?.();
    if (req && typeof req.then === "function") await req;
  } catch {
    status("Presentation mode (fullscreen unavailable). Press Esc or the X to exit.");
  }
  scheduleViewerLayoutSync();
}

function wireSidebarEdgeGestures() {
  const strip = $("sidebarEdgeStrip");
  const sidebar = $("sidebar");
  if (!strip || !sidebar || strip.dataset.edgeWired === "1") return;
  strip.dataset.edgeWired = "1";

  const inkTools = new Set(["draw", "erase", "highlight", "redact", "sticker", "formtext", "formcheck", "sigfield"]);
  let tracking = false;
  let mode = null; // "open" | "close"
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastT = 0;
  let velocity = 0;
  let pointerId = null;
  let sidebarWidth = 280;

  const drawerOk = () => isDrawerSidebarMode()
    && !document.body.classList.contains("libraryHome")
    && !document.body.classList.contains("presentation");

  const measureWidth = () => {
    const rect = sidebar.getBoundingClientRect();
    sidebarWidth = Math.max(180, rect.width || Math.min(320, window.innerWidth * 0.88));
  };

  const setDragX = (tx) => {
    const clamped = Math.max(-sidebarWidth, Math.min(0, tx));
    sidebar.style.transform = `translateX(${clamped}px)`;
    document.body.classList.add("sidebar-dragging");
  };

  const endListeners = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };

  const finishDrag = (shouldOpen) => {
    tracking = false;
    mode = null;
    pointerId = null;
    endListeners();
    clearSidebarDragTransform();
    setSidebarOpen(shouldOpen);
  };

  const onMove = (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    velocity = (event.clientX - lastX) / dt;
    lastX = event.clientX;
    lastT = now;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dy) > 24) {
      // Vertical scroll intent — cancel drawer drag.
      finishDrag(mode === "close");
      return;
    }
    if (mode === "open") {
      setDragX(-sidebarWidth + Math.max(0, dx));
    } else if (mode === "close") {
      setDragX(Math.min(0, dx));
    }
  };

  const onUp = (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const progress = mode === "open"
      ? Math.max(0, dx) / sidebarWidth
      : Math.max(0, -dx) / sidebarWidth;
    const flickOpen = velocity > 0.45;
    const flickClose = velocity < -0.45;
    let shouldOpen = isSidebarCurrentlyOpen();
    if (mode === "open") shouldOpen = flickOpen || progress > 0.32;
    if (mode === "close") shouldOpen = !(flickClose || progress > 0.32);
    try {
      (event.target === strip ? strip : sidebar).releasePointerCapture?.(event.pointerId);
    } catch {
      /* ignore */
    }
    finishDrag(shouldOpen);
  };

  const begin = (event, nextMode) => {
    if (!drawerOk()) return;
    if (event.pointerType === "pen" && inkTools.has(state.tool)) return;
    tracking = true;
    mode = nextMode;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastT = performance.now();
    velocity = 0;
    measureWidth();
    document.body.classList.add("sidebar-dragging");
    if (nextMode === "open") setDragX(-sidebarWidth);
    else setDragX(0);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  strip.addEventListener("pointerdown", (event) => {
    if (isSidebarCurrentlyOpen()) return;
    begin(event, "open");
  });

  sidebar.addEventListener("pointerdown", (event) => {
    if (!drawerOk() || !isSidebarCurrentlyOpen()) return;
    // Don't steal capture from thumb jump/reorder or other interactive chrome.
    if (event.target.closest("button,input,a,.thumb,.thumb-handle,#thumbs,#outline,#searchResults,#recentSidebarList,#driveSidebarList")) {
      return;
    }
    begin(event, "close");
  });
}

async function loadPdf(arrayBuffer, password = "") {
  setDebugStage("loadPdf:start");
  beginLayoutSyncSuppress();
  window.clearTimeout(viewerLayoutSyncTimer);
  if (viewerLayoutSyncRaf) {
    cancelAnimationFrame(viewerLayoutSyncRaf);
    viewerLayoutSyncRaf = 0;
  }
  // Drop any leftover pinch/wheel live transform so open fit uses real layout size.
  try {
    interactiveZoomController?.clearLiveTransform?.();
  } catch {
    /* ignore */
  }
  if (pagesEl) {
    pagesEl.classList.remove("zoom-live");
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.marginRight = "";
    pagesEl.style.marginBottom = "";
    pagesEl.style.marginLeft = "";
    pagesEl.style.marginTop = "";
  }
  try {
    hideDriveLibraryView();
    applySidebarForDocumentSurface();
    destroyPageVirtualizer();
    await destroyViewerBackend();
    state.basePageSizes = [];
    pagesEl.innerHTML = "";
    thumbsEl.innerHTML = "";
    resultsEl.innerHTML = "";
    if (viewer) {
      viewer.scrollTop = 0;
      viewer.scrollLeft = 0;
    }
    status("Opening PDF...");
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer.slice(0),
      password: password || undefined,
    });
    state.pdfDoc = await loadingTask.promise;
    setDebugStage(`loadPdf:opened:${state.pdfDoc?.numPages || 0}p`);

    // Pdfium underlay (Electron); pdf.js stays for text/outline/thumbs. Fail → pdf.js paint.
    const wantedPdfium =
      resolveViewerBackendKind({
        nativeViewer: isFeatureEnabled("nativeViewer"),
        pdfiumViewer: isFeatureEnabled("pdfiumViewer"),
      }) === "pdfium";
    const pdfiumOk = await tryOpenPdfiumBackend(arrayBuffer, password);

    const openPolicy = planOpenRecenter(state.viewerFitMode);
    // #region agent log
    agentLog({
      hypothesisId: "B",
      location: "app.js:loadPdf:openPolicy",
      message: "open recenter policy",
      data: {
        viewerFitMode: state.viewerFitMode,
        openPolicy,
        zoom: state.zoom,
        twoPage: state.twoPage,
        ...measureViewerCenter(viewer, pagesEl),
      },
    });
    // #endregion
    if (openPolicy.fit === "width") {
      await fitWidthToViewer({ keepMode: true });
      if (openPolicy.centerOnOpen) centerViewerOnOpen();
    } else if (openPolicy.fit === "page") {
      await fitPageToViewer({ keepMode: true });
      if (openPolicy.centerOnOpen) centerViewerOnOpen();
    } else {
      await renderPages({ centerScroll: openPolicy.centerScroll });
    }
    // Phase 5: first-screen tile/page prefetch after open settle.
    const budgets = resolvePerfBudgets(getDeviceProfile());
    if (budgets.prefetchFirstScreen) {
      ensurePageVirtualizer().refresh({ immediate: true, preservePaint: true });
      if (pdfiumOk && isPdfiumPaintActive()) {
        void paintPdfiumTiles([1, 2, 3].filter((p) => p <= (state.pdfDoc?.numPages || 0)), "prefetch");
      }
    }
    // #region agent log
    const logOpenSettle = (phase) => {
      agentLog({
        hypothesisId: "A",
        location: `app.js:loadPdf:afterOpen:${phase}`,
        message: "post-open center snapshot",
        data: {
          phase,
          viewerFitMode: state.viewerFitMode,
          zoom: state.zoom,
          ...measureViewerCenter(viewer, pagesEl),
        },
      });
    };
    logOpenSettle("sync");
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        logOpenSettle("raf1");
        requestAnimationFrame(() => {
          logOpenSettle("raf2");
          setTimeout(() => logOpenSettle("t250"), 250);
        });
      });
    } else {
      setTimeout(() => logOpenSettle("t250"), 250);
    }
    // #endregion
    await buildOutline();
    await extractText();
    if (wantedPdfium && !pdfiumOk) {
      status(
        `Opened ${state.pdfName || "PDF"} · ${state.pdfDoc.numPages} page(s). Pdfium unavailable — using pdf.js.`
      );
    } else {
      const paintNote = pdfiumOk ? " · Pdfium" : "";
      status(`Opened ${state.pdfName || "PDF"} · ${state.pdfDoc.numPages} page(s).${paintNote}`);
    }
  } finally {
    endLayoutSyncSuppress();
  }
}

function showSidebarTab(name) {
  thumbsEl.classList.toggle("hidden", name !== "thumbs");
  outlineEl.classList.toggle("hidden", name !== "outline");
  resultsEl.classList.toggle("hidden", name !== "results");
  $("recentSidebarList")?.classList.toggle("hidden", name !== "recent");
  $("driveSidebarList")?.classList.toggle("hidden", name !== "drive");
  $("thumbTab").classList.toggle("active", name === "thumbs");
  $("outlineTab").classList.toggle("active", name === "outline");
  $("resultsTab")?.classList.toggle("active", name === "results");
  $("recentTab")?.classList.toggle("active", name === "recent");
  $("driveTab")?.classList.toggle("active", name === "drive");
  // Results stays out of the primary pill until Find is used.
  $("resultsTab")?.classList.toggle("hidden", name !== "results");
  const hint = $("dragHint");
  if (hint) hint.classList.toggle("hidden", name !== "thumbs");
  if (name === "drive") refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  if (name === "recent") renderRecentSidebarList();
}

function syncLibrarySidebarVisibility() {
  const hide = shouldHideSidebarForLibraryHome({
    libraryVisible: state.libraryVisible,
    hasPdfDoc: Boolean(state.pdfDoc),
    isBoardMode: isBoardMode(),
  });
  document.body.classList.toggle("libraryHome", hide);
  if (hide) setSidebarOpen(false, { persist: false });
  else syncSidebarEdgeChrome();
}

function showDriveLibraryView({ refresh = true } = {}) {
  state.libraryVisible = true;
  emptyEl.classList.remove("hidden");
  pagesEl.classList.add("hidden");
  const boardEl = $("board");
  if (boardEl) boardEl.classList.add("hidden");
  document.body.classList.remove("boardMode");
  markLastSessionLibrary();
  syncLibrarySidebarVisibility();
  homeBrowser?.show();
  if (refresh && isDriveConnected()) refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  status("Home");
}

function hideDriveLibraryView() {
  state.libraryVisible = false;
  homeBrowser?.hide();
  emptyEl.classList.add("hidden");
  if (!isBoardMode()) pagesEl.classList.remove("hidden");
  syncLibrarySidebarVisibility();
  applySidebarForDocumentSurface();
  scheduleViewerLayoutSync();
}

async function continueFromLibrary() {
  if (state.pdfDoc) {
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    status(`Continuing ${state.pdfName || "document"}.`);
    return;
  }
  const meta = peekBoardSessionMeta();
  if (meta?.columns?.length) {
    const data = await loadBoardSession();
    if (data?.columns?.length) {
      hideDriveLibraryView();
      await enterBoardMode({ restore: data });
      status(`Continuing board “${data.name || "Untitled board"}”.`);
      return;
    }
  }
  status("Nothing to continue — open a document or board.");
}

function updateDriveLibraryChrome() {
  if (state.libraryVisible) homeBrowser?.render();
}

function homeDriveState() {
  const account = getDriveAccount();
  const connected = isDriveConnected();
  let statusText = state.driveStatusText;
  if (!statusText) {
    if (connected && account) statusText = `Signed in as ${account.email}`;
    else if (account?.email) statusText = `Signed in as ${account.email} — refreshing…`;
  }
  return {
    connected,
    available: canUseGoogleDrive() || Boolean(window.electronAPI),
    docs: state.driveDocs || [],
    boards: state.driveBoards || [],
    usage: state.driveUsage || null,
    remoteRoots: driveRootsCache,
    email: account?.email || "",
    statusText,
  };
}

const DRIVE_LIBRARY_CACHE_KEY = "drive:library";
const DEVICE_LABEL_KEY = "chromeLikePdf.home.deviceLabel";
/** Pinned folders every device has listed in Drive's roots.json. */
let driveRootsCache = [];

/** Last Drive listing from this account, so Drive copies show in folders offline and before the first refresh. */
async function loadDriveLibraryCache() {
  const account = getDriveAccount();
  if (!account || (state.driveDocs || []).length) return;
  const cached = await homeGet("scans", DRIVE_LIBRARY_CACHE_KEY).catch(() => null);
  if (!Array.isArray(cached?.docs) || (cached.email && account.email && cached.email !== account.email)) return;
  if ((state.driveDocs || []).length) return;
  state.driveDocs = cached.docs;
  state.driveBoards = cached.boards || [];
  state.driveUsage = cached.usage || null;
  renderDriveLibraryGrid();
  renderDriveSidebarList();
}

function deviceLabel() {
  let label = localStorage.getItem(DEVICE_LABEL_KEY);
  if (!label) {
    const kind = window.electronAPI ? "desktop" : /Android/i.test(navigator.userAgent || "") ? "tablet" : "browser";
    label = `${kind}-${Math.random().toString(36).slice(2, 6)}`;
    localStorage.setItem(DEVICE_LABEL_KEY, label);
  }
  return label;
}

/**
 * Keep roots.json in the Drive app folder current and auto-link pinned
 * folders that another device pinned under the same name, so Drive copies
 * land in the same folder on every device.
 */
async function syncDriveRoots() {
  if (!isDriveConnected()) return;
  const remote = await readDriveRoots();
  driveRootsCache = remote.roots;
  const links = matchRootLinks(listRoots(), remote.roots);
  for (const link of links) updateRoot(link.localId, { linkId: link.remoteId });
  const merged = mergeRootLists(remote.roots, listRoots(), { device: deviceLabel() });
  if (merged.changed) {
    await writeDriveRoots(merged.roots, remote.fileId);
    driveRootsCache = merged.roots;
  }
  if (links.length) {
    status(links.length === 1 ? `Linked “${links[0].name}” to the same folder on your other device.` : `Linked ${links.length} folders to the same folders on your other devices.`);
    homeBrowser?.render();
  }
}

/** Manually pair a pinned folder with another device's (remoteId), or unlink it (null). */
async function linkHomeRoot(rootId, remoteId) {
  updateRoot(rootId, { linkId: remoteId || null });
  homeBrowser?.render();
  await syncDriveRoots();
}

async function trashHomeDriveFiles(fileIds) {
  const done = await trashDriveFiles(fileIds);
  await refreshDriveLibraryViews({ quiet: true }).catch(() => {});
  return done;
}

function homeContinueTarget() {
  if (state.pdfDoc) return { title: state.pdfName || "Current document", kind: "pdf" };
  const meta = peekBoardSessionMeta();
  if (meta?.columns?.length) return { title: meta.name || "Untitled board", kind: "board" };
  return null;
}

/** `page`/`query` come from a search hit on Home: land on that page with the words found. */
async function openHomeFile(root, file, { page = 0, query = "" } = {}) {
  const target = await getOpenTarget(root, file.rel);
  if (target.kind === "electron") {
    await openDocumentFromElectronRead(target.read, target.absPath);
  } else {
    await openPdfFromFile(target.file, "", { fileHandle: target.handle, sourcePath: "" });
  }
  if (!state.pdfDoc || state.pdfName !== file.name) return;
  state.homeSource = { rootId: root.id, rel: file.rel };
  hideDriveLibraryView();
  showSidebarTab("thumbs");
  recordRecentPdf({ edited: false, cacheBytes: true }).catch(() => {});
  await trackHomeOpen();
  pullNewerDriveNotes().catch(() => {});
  if (page || query) revealSearchHit(page, query);
}

function revealSearchHit(page, query) {
  const q = String(query || "").trim();
  if (q) {
    searchInput.value = q;
    searchPdf();
    const words = q.split(/\s+/).filter(Boolean);
    if (words.length > 1 && !resultsEl.querySelector(".resultItem")) {
      searchInput.value = [...words].sort((a, b) => b.length - a.length)[0];
      searchPdf();
    }
  }
  if (page > 0 && page <= (state.pdfDoc?.numPages || 0)) requestAnimationFrame(() => scrollToPage(page));
}

/**
 * A file that's only on Drive so far: save it into its folder (then Syncthing
 * carries it to the other devices) and open it from there. If the folder
 * can't be written, open the Drive copy directly.
 */
async function openHomeCloudFile(root, file, opts = {}) {
  const doc = file.cloud;
  if (!doc?.id) return;
  status(`Downloading “${file.name}” from Drive…`);
  const bytes = await downloadDriveFile(doc.id);
  const local = { ...file, cloud: undefined };
  try {
    await writeNewRootFile(root, file.rel, bytes.slice(0));
  } catch (error) {
    if (!(error instanceof FileExistsError)) {
      await openDriveDocInEditor(doc);
      status(`Opened “${file.name}” from Drive — couldn't save it into “${root.name}”: ${error?.message || error}`);
      return;
    }
  }
  await openHomeFile(root, local, opts);
  homeBrowser?.rescanRoot(root.id);
  const folder = file.rel.includes("/") ? file.rel.slice(0, file.rel.lastIndexOf("/")).split("/").join(" / ") : root.name;
  status(`Downloaded “${file.name}” into ${folder}.`);
}

/** Where the open PDF lives inside a pinned folder on this device. */
function currentHomeLocation() {
  if (state.homeSource) {
    const root = getRoot(state.homeSource.rootId);
    if (root) return { root, rel: state.homeSource.rel };
  }
  if (state.pdfSourcePath) {
    const match = matchSourcePath(state.pdfSourcePath);
    if (match?.root && match.rel) return match;
  }
  return null;
}

function ocrPageCount() {
  return (state.pageTextCache || []).filter((p) => String(p.ocrText || "").trim()).length;
}

function updateHomeStats(patch) {
  const loc = currentHomeLocation();
  if (loc) updateStats(loc.root.id, loc.rel, patch);
}

async function trackHomeOpen() {
  const loc = currentHomeLocation();
  if (!loc || !state.pdfDoc) return;
  recordOpen(loc.root.id, loc.rel, {
    fingerprint: state.pdfFingerprint,
    pageCount: state.pdfDoc.numPages || 0,
    size: state.pdfBytes?.byteLength || 0,
  });
  const driveId = state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId || null;
  updateStats(loc.root.id, loc.rel, {
    annotationCount: (state.annotations || []).length,
    unsaved: false,
    ocrPages: ocrPageCount(),
    ...(driveId ? { driveId } : {}),
  });
  await indexOpenDocument(loc).catch(() => {});
}

/** Give Home's search the text this PDF just yielded, and bring back OCR done on an earlier visit. */
async function indexOpenDocument(loc) {
  const fp = state.pdfFingerprint;
  const onDisk = homeBrowser?.fileInfo(loc.root.id, loc.rel);
  const pages = [];
  for (const p of state.pageTextCache) pages[p.page - 1] = p.text || "";
  const ocr = await captureDocument(loc.root.id, loc.rel, {
    name: state.pdfName,
    pages: Array.from(pages, (t) => t || ""),
    pageCount: state.pdfDoc.numPages || 0,
    size: onDisk?.size || state.pdfBytes?.byteLength || 0,
  });
  if (state.pdfFingerprint !== fp) return;
  let restored = 0;
  for (const [page, text] of Object.entries(ocr || {})) {
    const entry = state.pageTextCache.find((p) => p.page === Number(page));
    if (entry && !entry.ocrText && text) {
      entry.ocrText = text;
      restored += 1;
    }
  }
  if (restored) updateHomeStats({ ocrPages: ocrPageCount() });
}

let statsPageTimer = 0;
function scheduleStatsPage() {
  if (!state.pdfDoc || (!state.homeSource && !state.pdfSourcePath)) return;
  clearTimeout(statsPageTimer);
  statsPageTimer = setTimeout(() => {
    const page = Number(getVisiblePage()) || 0;
    if (page) updateHomeStats({ lastPage: page, pageCount: state.pdfDoc?.numPages || 0 });
  }, 1200);
}

/**
 * Notes saved for this exact PDF on another device (the tablet) reach Drive's
 * sidecar first. When that copy is newer than the local notes, take it.
 */
async function pullNewerDriveNotes() {
  if (!isDriveConnected() || (typeof navigator !== "undefined" && navigator.onLine === false) || !state.pdfDoc) return;
  const fp = state.pdfFingerprint;
  const doc = (state.driveDocs || []).find((d) => d.appProperties?.fingerprint === fp);
  const projectFileId = doc?.projectFileId || getLinkForFingerprint(fp)?.projectFileId;
  if (!projectFileId) return;
  const remote = await fetchDriveNotes(projectFileId);
  if (!remote || state.pdfFingerprint !== fp || state.dirty) return;
  const local = readNotes(fp);
  if (resolveProjectMerge(local, remote) !== remote || !Array.isArray(remote.annotations)) return;
  if (local && JSON.stringify(local.annotations || []) === JSON.stringify(remote.annotations)) return;
  applyProjectAnnotationsQuiet(remote);
  try {
    writeNotes(fp, buildProjectData());
  } catch {
    /* ignore quota */
  }
  if (doc?.id) state._drivePdfFileId = doc.id;
  state._driveProjectFileId = projectFileId;
  updateHomeStats({ annotationCount: (state.annotations || []).length });
  status("Loaded newer notes for this PDF from Drive (saved on another device).");
}

function openDriveDocFromHome(doc) {
  const fp = doc.appProperties?.fingerprint || "";
  if (state.pdfDoc && (doc.id === state._drivePdfFileId || (fp && fp === state.pdfFingerprint))) {
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    status(`${doc.name || "PDF"} is already open.`);
    return Promise.resolve();
  }
  return openDriveDocInEditor(doc);
}

function openDriveBoardFromHome(board) {
  if (isBoardMode() && getBoard()?.driveFolderId && board.id === getBoard().driveFolderId) {
    hideDriveLibraryView();
    status(`Board “${board.name || "Untitled board"}” is already open.`);
    return Promise.resolve();
  }
  return openDriveBoardInEditor(board);
}

function initHomeBrowser() {
  homeBrowser = initHome({
    openLocalFile: openHomeFile,
    openRecent: (item) => openRecentPdf(item),
    openDriveDoc: openDriveDocFromHome,
    openDriveBoard: openDriveBoardFromHome,
    continueEditing: () => continueFromLibrary(),
    canContinue: homeContinueTarget,
    newBoard: () => startNewBoard(),
    openFilePicker: () => document.querySelector('label[for="pdfFile"]')?.click(),
    openAccount: () => {
      openModal("accountModal");
      updateAccountStatus();
      if (isDriveConnected()) refreshDriveLibraryViews({ quiet: true }).catch(() => {});
    },
    listRecent: () => listRecentPdfs(),
    getDriveState: homeDriveState,
    refreshDrive: () => (isDriveConnected() ? refreshDriveLibraryViews({ quiet: true }) : Promise.resolve([])),
    handleError,
    status,
    addToBoard: addHomeFileToBoard,
    isModalOpen: () => PANEL_MODAL_IDS.some((id) => isPanelModalOpen(id)),
    openCloudFile: openHomeCloudFile,
    downloadDrive: (doc) => downloadDriveFile(doc.id),
    trashDriveFiles: trashHomeDriveFiles,
    linkRoot: linkHomeRoot,
    isBusy: () => editorOcrRunning || getTasks().some((t) => t.status === "running"),
  });
  loadDriveLibraryCache().catch(() => {});
}

function filteredDriveDocs() {
  const q = String(state.driveLibraryQuery || "").trim().toLowerCase();
  if (!q) return state.driveDocs || [];
  return (state.driveDocs || []).filter((doc) => String(doc.name || "").toLowerCase().includes(q));
}

async function openDriveDocInEditor(doc) {
  if (!doc?.id) return;
  return runTask("driveOpen", async () => {
    const opened = await openDriveDocument(doc);
    await openPdfFromArrayBuffer(opened.pdfName, opened.pdfBytes);
    let localProject = null;
    try {
      localProject = readNotes(state.pdfFingerprint);
    } catch {
      localProject = null;
    }
    const winner = resolveProjectMerge(localProject, opened.project || null);
    applyProjectAnnotationsQuiet(winner);
    if (winner) {
      try {
        writeNotes(state.pdfFingerprint, buildProjectData());
      } catch {
        /* ignore quota */
      }
    }
    state.dirty = false;
    state._drivePdfFileId = opened.pdfFileId;
    state._driveProjectFileId = opened.projectFileId;
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    status(`Opened ${opened.pdfName} from Google Drive.`);
    closeModal("accountModal");
    renderDriveSidebarList();
    recordRecentPdf({ edited: false, cacheBytes: true }).catch(() => {});
  });
}

function filteredDriveBoards() {
  const q = String(state.driveLibraryQuery || "").trim().toLowerCase();
  const boards = state.driveBoards || [];
  if (!q) return boards;
  return boards.filter((b) => String(b.name || "").toLowerCase().includes(q));
}

async function openDriveBoardInEditor(boardMeta) {
  if (!boardMeta?.id) return;
  return runTask("driveOpenBoard", async () => {
    if (state.pdfDoc || state.pdfBytes) {
      const ok = !state.dirty || window.confirm("Leave the current PDF and open this board?");
      if (!ok) return;
    }
    if (isBoardMode() && isBoardDirty()) {
      const ok = window.confirm("Replace the current board with the Drive board? Unsaved board changes stay in local session until saved.");
      if (!ok) return;
    }
    const opened = await openBoardFromDrive(boardMeta.id);
    if (isBoardMode()) await exitBoardMode({ clearSession: false });
    resetForNewPdf();
    state.pdfBytes = null;
    state.pdfDoc = null;
    state.pdfName = "";
    state.pdfFingerprint = "";
    state._drivePdfFileId = null;
    state._driveProjectFileId = null;
    updateFileNameLabel();
    pagesEl.innerHTML = "";
    thumbsEl.innerHTML = "";
    hideDriveLibraryView();
    await enterBoardMode({ restore: opened });
    status(`Opened board “${opened.name}” from Google Drive.`);
    closeModal("accountModal");
  });
}

function renderDriveLibraryGrid() {
  if (state.libraryVisible) homeBrowser?.render();
}

function renderDriveSidebarList() {
  const list = $("driveSidebarList");
  if (!list) return;
  const docs = filteredDriveDocs();
  const boards = filteredDriveBoards();
  list.innerHTML = "";
  if (!isDriveConnected()) {
    list.innerHTML = `<p id="driveSidebarEmpty" class="mini">Connect sync in Account (or Home) to see documents here.</p>`;
    return;
  }
  if (!(state.driveDocs || []).length && !(state.driveBoards || []).length) {
    list.innerHTML = `<p id="driveSidebarEmpty" class="mini">No Drive PDFs or boards yet. Save a document or board to Drive to start your library.</p>`;
    return;
  }
  if (!docs.length && !boards.length) {
    list.innerHTML = `<p id="driveSidebarEmpty" class="mini">No matches for “${state.driveLibraryQuery}”.</p>`;
    return;
  }
  for (const board of boards) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "driveSideRow";
    row.innerHTML = `<div class="driveSideName"></div><div class="driveSideMeta"></div>`;
    row.querySelector(".driveSideName").textContent = board.name || "Untitled board";
    row.querySelector(".driveSideMeta").textContent = `${board.modifiedTime ? new Date(board.modifiedTime).toLocaleDateString() : ""} · board`;
    row.onclick = () => {
      openDriveBoardInEditor(board).catch((error) => handleError(error, "Failed to open Drive board."));
    };
    list.append(row);
  }
  for (const doc of docs) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "driveSideRow";
    if (doc.id && doc.id === state._drivePdfFileId) row.classList.add("active");
    row.innerHTML = `<div class="driveSideName"></div><div class="driveSideMeta"></div>`;
    row.querySelector(".driveSideName").textContent = doc.name || "Untitled.pdf";
    row.querySelector(".driveSideMeta").textContent = `${doc.modifiedTime ? new Date(doc.modifiedTime).toLocaleDateString() : ""} · ${formatDriveBytes(doc.size)}${doc.projectFileId ? " · editable" : ""}`;
    row.onclick = () => {
      if (doc.id === state._drivePdfFileId && state.pdfDoc) {
        status(`${doc.name} is already open.`);
        return;
      }
      openDriveDocInEditor(doc).catch((error) => handleError(error, "Failed to open Drive PDF."));
    };
    list.append(row);
  }
}

function renderAccountDriveFileList() {
  const listEl = $("driveFileList");
  if (!listEl) return;
  if (!isDriveConnected()) {
    listEl.innerHTML = `<p class="mini">${canUseGoogleDrive() || window.electronAPI ? "Connect Drive to see synced PDFs." : "Use the desktop app or Start-Web.bat for Drive sync."}</p>`;
    return;
  }
  const docs = state.driveDocs || [];
  if (!docs.length) {
    listEl.innerHTML = `<p class="mini">No PDFs in Drive yet. Open a PDF and click “Save current PDF to Drive”.</p>`;
    return;
  }
  listEl.innerHTML = "";
  docs.forEach((doc) => {
    const row = document.createElement("div");
    row.className = "resultItem";
    row.style.display = "flex";
    row.style.justifyContent = "space-between";
    row.style.alignItems = "center";
    row.style.gap = "8px";
    const meta = document.createElement("div");
    meta.innerHTML = `<strong></strong><div class="mini"></div>`;
    meta.querySelector("strong").textContent = doc.name || "Untitled.pdf";
    meta.querySelector(".mini").textContent = `${doc.modifiedTime ? new Date(doc.modifiedTime).toLocaleString() : ""} · ${formatDriveBytes(doc.size)}${doc.projectFileId ? " · editable" : ""}`;
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "primary";
    openBtn.textContent = "Open";
    openBtn.onclick = () => {
      openDriveDocInEditor(doc).catch((error) => handleError(error, "Failed to open Drive PDF."));
    };
    row.append(meta, openBtn);
    listEl.append(row);
  });
}

async function refreshDriveLibraryViews({ quiet = false } = {}) {
  if (!isDriveConnected()) {
    state.driveDocs = [];
    state.driveBoards = [];
    state.driveStatusText = "";
    renderDriveLibraryGrid();
    renderDriveSidebarList();
    renderAccountDriveFileList();
    return [];
  }
  if (!quiet) {
    const listEl = $("driveFileList");
    if (listEl) listEl.innerHTML = `<p class="mini">Loading Drive files…</p>`;
  }
  try {
    const cfg = getRuntimeConfig();
    await ensureAccessToken(cfg.googleClientId, { interactive: !quiet });
    const [library, boards] = await Promise.all([listDriveLibrary(), listDriveBoards().catch(() => [])]);
    const docs = library.docs;
    state.driveDocs = docs;
    state.driveBoards = boards;
    state.driveUsage = library.usage;
    const account = getDriveAccount();
    state.driveStatusText = `${docs.length} PDF${docs.length === 1 ? "" : "s"} · ${boards.length} board${boards.length === 1 ? "" : "s"}${account?.email ? ` · ${account.email}` : ""}`;
    homePut("scans", DRIVE_LIBRARY_CACHE_KEY, { docs, boards, usage: library.usage, email: account?.email || "", at: Date.now() }).catch(() => {});
    syncDriveRoots().catch(() => {});
    renderDriveLibraryGrid();
    renderDriveSidebarList();
    renderAccountDriveFileList();
    return docs;
  } catch (error) {
    const msg = error?.message || String(error);
    state.driveStatusText = `Could not load Drive: ${msg}`;
    updateDriveLibraryChrome();
    const listEl = $("driveFileList");
    if (listEl) listEl.innerHTML = `<p class="mini">Could not list Drive files: ${msg}</p>`;
    throw error;
  }
}

async function refreshDriveFileList() {
  return refreshDriveLibraryViews();
}

function buildProjectData() {
  pruneEmptyTextAnnotations();
  return buildV5ProjectData({
    pdfName: state.pdfName,
    pdfFingerprint: state.pdfFingerprint,
    zoom: state.zoom,
    rotation: state.rotation,
    twoPage: state.twoPage,
    annotations: state.annotations,
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putDb(key, value) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function getDb(key) {
  const db = await openDb();
  const value = await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return value;
}

async function deleteDb(key) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

function currentRecentMeta({ edited = false } = {}) {
  if (!state.pdfFingerprint) return null;
  const link = getLinkForFingerprint(state.pdfFingerprint) || {};
  return {
    fingerprint: state.pdfFingerprint,
    pdfName: state.pdfName || "Untitled.pdf",
    drivePdfFileId: state._drivePdfFileId || link.pdfFileId || null,
    driveProjectFileId: state._driveProjectFileId || link.projectFileId || null,
    edited,
  };
}

async function cacheRecentPdfBytes(fingerprint, bytes) {
  if (!fingerprint || !bytes) return;
  const toEvict = fingerprintsToEvictFromCache(fingerprint);
  for (const fp of toEvict) {
    try {
      await deleteDb(recentCacheKey(fp));
      markRecentCached(fp, false);
    } catch {
      /* ignore eviction errors */
    }
  }
  await putDb(recentCacheKey(fingerprint), bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes);
  markRecentCached(fingerprint, true);
}

async function recordRecentPdf({ edited = false, cacheBytes = true } = {}) {
  const meta = currentRecentMeta({ edited });
  if (!meta) return;
  upsertRecentPdf(meta, { edited });
  if (cacheBytes && state.pdfBytes) {
    try {
      await cacheRecentPdfBytes(meta.fingerprint, state.pdfBytes);
      upsertRecentPdf({ ...meta, cached: true }, { edited });
    } catch {
      /* cache is best-effort */
    }
  }
  if ($("recentTab")?.classList.contains("active")) renderRecentSidebarList();
}

function renderRecentSidebarList() {
  const list = $("recentSidebarList");
  if (!list) return;
  const items = listRecentPdfs();
  list.innerHTML = "";
  if (!items.length) {
    list.innerHTML = `<p id="recentSidebarEmpty" class="mini">Recently opened or edited PDFs will show up here.</p>`;
    return;
  }
  for (const item of items) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "driveSideRow";
    if (item.fingerprint && item.fingerprint === state.pdfFingerprint) row.classList.add("active");
    const when = formatRecentWhen(item.lastEditedAt || item.lastOpenedAt);
    const bits = [];
    if (when) bits.push(when);
    if (item.drivePdfFileId) bits.push("Drive");
    if (item.cached) bits.push("offline");
    row.innerHTML = `<div class="driveSideName"></div><div class="driveSideMeta"></div>`;
    row.querySelector(".driveSideName").textContent = item.pdfName || "Untitled.pdf";
    row.querySelector(".driveSideMeta").textContent = bits.join(" · ") || "Recent";
    row.onclick = () => {
      openRecentPdf(item).catch((error) => handleError(error, "Could not reopen recent PDF."));
    };
    list.append(row);
  }
}

async function openRecentPdf(item) {
  if (!item?.fingerprint) return;
  if (item.fingerprint === state.pdfFingerprint && state.pdfDoc) {
    status(`${item.pdfName} is already open.`);
    hideDriveLibraryView();
    showSidebarTab("thumbs");
    return;
  }

  const openFromCache = async () => {
    const cached = await getDb(recentCacheKey(item.fingerprint));
    if (cached instanceof ArrayBuffer || cached?.buffer instanceof ArrayBuffer) {
      const arrayBuffer = cached instanceof ArrayBuffer ? cached : cached.buffer;
      state._drivePdfFileId = item.drivePdfFileId || null;
      state._driveProjectFileId = item.driveProjectFileId || null;
      await openPdfFromArrayBuffer(item.pdfName || "Recent.pdf", arrayBuffer.slice(0));
      hideDriveLibraryView();
      showSidebarTab("thumbs");
      status(`Reopened ${item.pdfName} from recent cache.`);
      return true;
    }
    return false;
  };

  const openFromSessionBytes = async () => {
    const sessionRaw = localStorage.getItem("chromeLikePdf.lastSession");
    if (!sessionRaw) return false;
    try {
      const session = JSON.parse(sessionRaw);
      if (session.pdfFingerprint === item.fingerprint) {
        const bytes = await getDb("lastPdfBytes");
        if (bytes instanceof ArrayBuffer || bytes?.buffer instanceof ArrayBuffer) {
          const arrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
          await openPdfFromArrayBuffer(item.pdfName || session.pdfName || "Recent.pdf", arrayBuffer.slice(0));
          hideDriveLibraryView();
          showSidebarTab("thumbs");
          status(`Reopened ${item.pdfName} from local session.`);
          return true;
        }
      }
    } catch {
      /* continue */
    }
    return false;
  };

  // Prefer Drive when online and linked; fall through to cache on failure/offline.
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  if (item.drivePdfFileId && isDriveConnected() && online) {
    try {
      await openDriveDocInEditor({
        id: item.drivePdfFileId,
        name: item.pdfName,
        projectFileId: item.driveProjectFileId || null,
      });
      return;
    } catch (error) {
      status("Drive reopen failed — trying local cache…");
      if (await openFromCache()) return;
      if (await openFromSessionBytes()) return;
      throw error;
    }
  }

  if (await openFromCache()) return;
  if (await openFromSessionBytes()) return;

  if (item.drivePdfFileId) {
    throw new Error("Connect Google Drive to reopen this file, or open it from the Drive tab.");
  }
  throw new Error("This recent PDF is no longer cached here. Open it again from disk or Drive.");
}

async function persistSession() {
  if (!state.pdfBytes || !state.pdfFingerprint) return;
  await putDb("lastPdfBytes", state.pdfBytes.slice(0));
  localStorage.setItem("chromeLikePdf.lastSession", JSON.stringify({
    pdfName: state.pdfName,
    pdfFingerprint: state.pdfFingerprint,
    zoom: state.zoom,
    rotation: state.rotation,
    twoPage: state.twoPage,
    viewerFitMode: state.viewerFitMode || "manual",
  }));
  writeNotes(state.pdfFingerprint, buildProjectData());
  scheduleDriveAutoSave();
  recordRecentPdf({ edited: Boolean(state.dirty), cacheBytes: true }).catch(() => {});
  updateHomeStats({ annotationCount: (state.annotations || []).length, unsaved: Boolean(state.dirty) });
}

async function autoLoadProject() {
  try {
    const parsed = readNotes(state.pdfFingerprint);
    if (!parsed) return;
    applyProjectAnnotationsQuiet(parsed);
  } catch (error) {
    handleError(error, "Saved local project is corrupted. Ignored.");
  }
}

/** Apply project annotations without pushHistory / dirty (open & restore paths). */
function applyProjectAnnotationsQuiet(project) {
  if (!project) {
    state.annotations = [];
    state.history = [];
    state.redoStack = [];
    state.selectedId = null;
    state.dirty = false;
    scheduleRenderAnnotations();
    return;
  }
  const migrated = migrateProjectToV5(project);
  state.annotations = (migrated.annotations || []).map(cleanAnnotation).filter(Boolean);
  state.history = [];
  state.redoStack = [];
  state.selectedId = null;
  state.dirty = false;
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
}

async function restoreLastSession() {
  const rawSession = localStorage.getItem("chromeLikePdf.lastSession");
  if (!rawSession) return false;
  try {
    const session = JSON.parse(rawSession);
    if (session?.mode === "board" || session?.mode === "library") return false;
    const bytes = await getDb("lastPdfBytes");
    if (!(bytes instanceof ArrayBuffer) && !(bytes?.buffer instanceof ArrayBuffer)) return false;
    const arrayBuffer = bytes instanceof ArrayBuffer ? bytes : bytes.buffer;
    const fingerprint = await sha256(arrayBuffer);
    if (session.pdfFingerprint && session.pdfFingerprint !== fingerprint) {
      try {
        await deleteDb("lastPdfBytes");
      } catch {
        /* ignore */
      }
      return false;
    }
    state.pdfName = session.pdfName || "Restored PDF";
    updateFileNameLabel();
    state.pdfBytes = arrayBuffer.slice(0);
    state.pdfFingerprint = fingerprint;
    state.zoom = session.zoom || 1.5;
    state.rotation = session.rotation || 0;
    state.twoPage = Boolean(session.twoPage);
    // Fit to the current viewer on restore — a stale manual zoom ignores window size.
    state.viewerFitMode = session.viewerFitMode === "page" ? "page" : "width";
    $("twoPageBtn").classList.toggle("active", state.twoPage);
    syncZoomSelect();
    state.pdfPassword = "";
    try {
      await loadPdf(arrayBuffer);
    } catch (error) {
      const needsPassword = /password/i.test(`${error?.name || ""} ${error?.message || ""}`);
      if (!needsPassword) throw error;
      const pw = prompt("This restored PDF is password protected. Enter password:") || "";
      if (!pw) return false;
      state.pdfPassword = pw;
      await loadPdf(arrayBuffer, pw);
    }
    await autoLoadProject();
    state.dirty = false;
    status(`Restored ${state.pdfName}.`);
    recordRecentPdf({ edited: false, cacheBytes: true }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function searchPdf() {
  const query = searchInput.value.trim().toLowerCase();
  resultsEl.innerHTML = "";
  if (!query) return;
  let count = 0;
  for (const pageText of state.pageTextCache) {
    const sources = [
      { label: "text", value: pageText.text || "" },
      { label: "ocr", value: pageText.ocrText || "" },
    ];
    for (const source of sources) {
      const haystack = source.value.toLowerCase();
      let from = 0;
      while (from < haystack.length) {
        const index = haystack.indexOf(query, from);
        if (index < 0) break;
        count += 1;
        const start = Math.max(0, index - 28);
        const end = Math.min(source.value.length, index + query.length + 28);
        const before = source.value.slice(start, index);
        const match = source.value.slice(index, index + query.length);
        const after = source.value.slice(index + query.length, end);
        const row = document.createElement("div");
        row.className = "resultItem";
        row.innerHTML = `<b>Page ${pageText.page}</b>${source.label === "ocr" ? " · OCR" : ""}<div class="mini">${start > 0 ? "…" : ""}${escapeHtml(before)}<mark>${escapeHtml(match)}</mark>${escapeHtml(after)}${end < source.value.length ? "…" : ""}</div>`;
        row.onclick = () => scrollToPage(pageText.page);
        resultsEl.append(row);
        from = index + query.length;
        if (count >= 80) break;
      }
      if (count >= 80) break;
    }
    if (count >= 80) break;
  }
  if (!count) resultsEl.innerHTML = '<div class="mini">No matches.</div>';
  showSidebarTab("results");
  status(`${count} result(s) for "${query}".`);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dataUrlBytes(url) {
  const binary = atob(url.split(",")[1]);
  const array = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) array[i] = binary.charCodeAt(i);
  return array;
}

function drawTypedSignaturePreview() {
  const rect = sigTypePreview.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  sigTypePreview.width = Math.max(1, Math.floor(rect.width * dpr));
  sigTypePreview.height = Math.max(1, Math.floor(rect.height * dpr || 90 * dpr));
  sigTypeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sigTypeCtx.clearRect(0, 0, sigTypePreview.width, sigTypePreview.height);
  const text = sigTypeInput.value.trim() || "Your Name";
  sigTypeCtx.fillStyle = "#111827";
  sigTypeCtx.font = `42px ${sigFontSelect.value}`;
  sigTypeCtx.fillText(text, 14, 62);
}

function saveTypedSignature() {
  drawTypedSignaturePreview();
  return sigTypePreview.toDataURL("image/png");
}

function resizeSignaturePad() {
  const rect = sigPad.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  sigPad.width = Math.floor(rect.width * dpr);
  sigPad.height = Math.floor(rect.height * dpr);
  sigCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  sigCtx.lineCap = "round";
  sigCtx.lineJoin = "round";
  sigCtx.lineWidth = 3;
  sigCtx.strokeStyle = "#111827";
}

function openSignatureModal() {
  $("sigModal").style.display = "flex";
  resizeSignaturePad();
  state.sigHasInk = false;
  drawTypedSignaturePreview();
}

function setSignatureMode(mode) {
  state.signatureMode = mode;
  $("sigModeDrawBtn")?.classList.toggle("active", mode === "draw");
  $("sigModeTypeBtn")?.classList.toggle("active", mode === "type");
  $("sigModeUploadBtn")?.classList.toggle("active", mode === "upload");
  $("sigPad")?.classList.toggle("hidden", mode !== "draw");
  $("sigTypedPanel")?.classList.toggle("hidden", mode !== "type");
  $("sigUploadPanel")?.classList.toggle("hidden", mode !== "upload");
}

function getPageNumberOptions() {
  return {
    position: $("pageNumberPosition")?.value || "bottom-right",
    format: $("pageNumberFormat")?.value || "n",
    margin: Number($("pageNumberMargin")?.value) || 24,
    size: Number($("pageNumberSize")?.value) || 11,
  };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

async function chooseStickerExportMode(annotations = state.annotations) {
  const stickers = annotations.filter((a) => a.type === "sticker");
  if (!stickers.length) return "omit";
  const modal = $("stickerExportModal");
  if (!modal) return "omit";
  return new Promise((resolve) => {
    modal.style.display = "flex";
    const finish = (mode) => {
      modal.style.display = "none";
      $("stickerExportCoversBtn").onclick = null;
      $("stickerExportRevealBtn").onclick = null;
      $("stickerExportOmitBtn").onclick = null;
      $("stickerExportCancelBtn").onclick = null;
      resolve(mode);
    };
    $("stickerExportCoversBtn").onclick = () => finish("covers");
    $("stickerExportRevealBtn").onclick = () => finish("reveal");
    $("stickerExportOmitBtn").onclick = () => finish("omit");
    $("stickerExportCancelBtn").onclick = () => finish(null);
  });
}

/** Helvetica/WinAnsi-safe draw; strips unsupported glyphs (emoji/CJK) on failure. */
function drawTextSafe(page, text, opts) {
  const raw = String(text ?? "");
  if (!raw) return;
  try {
    page.drawText(raw, opts);
    return;
  } catch {
    /* fall through */
  }
  const cleaned = raw.replace(/[^\t\n\r\x20-\x7E\xA0-\xFF]/g, "");
  if (!cleaned) return;
  try {
    page.drawText(cleaned, opts);
  } catch {
    /* skip unsupported text */
  }
}

function textWidthSafe(font, text, size) {
  const raw = String(text ?? "");
  try {
    return font.widthOfTextAtSize(raw, size);
  } catch {
    const cleaned = raw.replace(/[^\t\n\r\x20-\x7E\xA0-\xFF]/g, "");
    try {
      return font.widthOfTextAtSize(cleaned, size);
    } catch {
      return 0;
    }
  }
}

async function ensurePlainPdfSourceBytes(pdfBytes) {
  if (!state.pdfPassword) {
    return pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
  }
  if (!state.pdfDoc) {
    throw new Error("This PDF is encrypted. Open it with the password, then export again.");
  }
  status("Decrypting PDF for export (rebuilding plaintext pages)…");
  try {
    return await rebuildPdfAsPlainBytes(pdfBytes, {
      password: state.pdfPassword,
      pdfJsDoc: state.pdfDoc,
      scale: 1.75,
      format: "jpeg",
      quality: 0.92,
    });
  } catch (error) {
    throw new Error(
      error?.message ||
        "Could not decrypt this PDF for export. Check the password and try again.",
    );
  }
}

async function buildAnnotatedPdfBytes({ stickerExport = "omit" } = {}) {
  const { PDFDocument, rgb, StandardFonts, LineCapStyle, BlendMode } = PDFLib;
  const hasRedacts = state.annotations.some((a) => a.type === "redact");
  let sourceBytes;
  if (hasRedacts && state.pdfDoc) {
    status("Secure redacting pages (flattening)…");
    const scaled = scaleRedactAnnsForBurn(state.annotations, 1, 2);
    // Pass original bytes; burn rebuilds via pdf.js when encrypted (no ignoreEncryption).
    sourceBytes = await burnRedactedPages({
      pdfBytes: state.pdfBytes,
      pdfJsDoc: state.pdfDoc,
      annotations: scaled,
      scale: 2,
      rotation: state.rotation,
      PDFLib,
    });
  } else {
    sourceBytes = await ensurePlainPdfSourceBytes(state.pdfBytes);
  }
  const output = await PDFDocument.load(sourceBytes.slice(0));
  const font = await output.embedFont(StandardFonts.Helvetica);
  const form = output.getForm();
  let formFieldCount = 0;
  for (const annotation of state.annotations) {
    if (annotation.type === "redact") continue;
    if (annotation.type === "sticker") {
      if (stickerExport === "omit" || stickerExport === "reveal") continue;
      if (stickerExport === "covers" && annotation.covered === false) continue;
    }
    const page = output.getPage(annotation.page - 1);
    if (!page || !state.pdfDoc) continue;
    const pdfJsPage = await state.pdfDoc.getPage(annotation.page);
    // Annotations are page points (zoom=1 layout); bake with scale-1 viewport.
    const viewport = pdfJsPage.getViewport({ scale: 1, rotation: state.rotation });
    const toPdf = (px, py) => {
      const pt = viewport.convertToPdfPoint(px, py);
      return { x: pt[0], y: pt[1] };
    };
    const bl = toPdf(annotation.x, annotation.y + annotation.h);
    const tr = toPdf(annotation.x + annotation.w, annotation.y);
    const x = Math.min(bl.x, tr.x);
    const y = Math.min(bl.y, tr.y);
    const w = Math.abs(tr.x - bl.x);
    const h = Math.abs(tr.y - bl.y);
    const unit = 1;

    if (annotation.type === "text" || annotation.type === "note" || annotation.type === "changetext") {
      if (annotation.type === "note") {
        page.drawRectangle({ x, y, width: w, height: h, color: rgb(1, 0.97, 0.55), opacity: 0.9 });
      }
      if (annotation.type === "changetext") {
        const cover = cssColorToRgb(annotation.coverColor || "#ffffff", rgb, rgb(1, 1, 1));
        page.drawRectangle({ x, y, width: w, height: h, color: cover, opacity: 1 });
      }
      const size = Math.max(6, (annotation.fontSize || 16) * unit);
      const textRgb = cssColorToRgb(annotation.color || "#111827", rgb, rgb(0.07, 0.09, 0.16));
      const pad = annotation.type === "changetext" ? 1 * unit : 4 * unit;
      String(annotation.text || "").split("\n").forEach((line, index) => {
        drawTextSafe(page, line, {
          x: x + pad,
          y: y + h - size - pad - index * size * 1.25,
          size,
          font,
          color: textRgb,
        });
      });
    } else if (annotation.type === "highlight") {
      const hc = cssColorToRgb(annotation.color || "#fff200", rgb, rgb(1, 0.92, 0));
      page.drawRectangle({ x, y, width: w, height: h, color: hc, opacity: annotation.opacity ?? 0.35 });
    } else if (annotation.type === "sticker") {
      const sc = cssColorToRgb(annotation.color || "#c67139", rgb, rgb(0.78, 0.44, 0.22));
      page.drawRectangle({ x, y, width: w, height: h, color: sc, opacity: 1 });
    } else if (annotation.type === "watermark") {
      const size = Math.max(10, (annotation.fontSize || 48) * unit);
      const textRgb = cssColorToRgb(annotation.color || "#111827", rgb, rgb(0.07, 0.09, 0.16));
      const label = String(annotation.text || "WATERMARK");
      const textWidth = textWidthSafe(font, label, size);
      drawTextSafe(page, label, {
        x: x + Math.max(0, (w - textWidth) / 2),
        y: y + Math.max(0, (h - size) / 2),
        size,
        font,
        color: textRgb,
        opacity: annotation.opacity ?? 0.18,
        rotate: PDFLib.degrees(annotation.angle || -32),
      });
    } else if (annotation.type === "formtext") {
      const name = `form.text.${annotation.id}`;
      const field = form.createTextField(name);
      field.setText(String(annotation.text || ""));
      field.setFontSize(Math.max(8, (annotation.fontSize || 13) * unit));
      field.addToPage(page, {
        x,
        y,
        width: w,
        height: h,
        borderWidth: 1,
        borderColor: rgb(0.23, 0.51, 0.96),
        backgroundColor: rgb(0.93, 0.96, 1),
        font,
      });
      formFieldCount += 1;
    } else if (annotation.type === "formcheck") {
      const size = Math.min(w, h);
      const field = form.createCheckBox(`form.check.${annotation.id}`);
      if (annotation.checked) field.check();
      else field.uncheck();
      field.addToPage(page, {
        x,
        y: y + (h - size) / 2,
        width: size,
        height: size,
        borderWidth: 1.5,
        borderColor: rgb(0.15, 0.39, 0.92),
        backgroundColor: rgb(1, 1, 1),
      });
      formFieldCount += 1;
    } else if (annotation.type === "sigfield") {
      const label = String(annotation.label || "Sign here");
      const labelSize = Math.max(7, 9 * unit);
      drawTextSafe(page, label, {
        x: x + 2,
        y: y + h + 2,
        size: labelSize,
        font,
        color: rgb(0.15, 0.35, 0.85),
      });
      const field = form.createTextField(`sigreq.${annotation.id}`);
      field.setText("");
      field.setFontSize(Math.max(8, 11 * unit));
      field.addToPage(page, {
        x,
        y,
        width: w,
        height: h,
        borderWidth: 1.5,
        borderColor: rgb(0.15, 0.39, 0.92),
        backgroundColor: rgb(0.95, 0.97, 1),
        font,
      });
      formFieldCount += 1;
    } else if ((annotation.type === "signature" || annotation.type === "image") && annotation.imageDataUrl) {
      const image = await embedAnnotationImage(output, annotation.imageDataUrl);
      page.drawImage(image, { x, y, width: w, height: h });
    } else if (annotation.type === "drawing" && annotation.highlighter && annotation.points?.length) {
      const pts = annotation.points.map((p) => toPdf(p.x, p.y));
      if (pts.length === 1) pts.push({ x: pts[0].x + 0.01, y: pts[0].y });
      // drawSvgPath flips y, so feed it negated PDF-space y at origin 0,0.
      const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x} ${-p.y}`).join(" ");
      page.drawSvgPath(d, {
        x: 0,
        y: 0,
        borderColor: cssColorToRgb(annotation.color || "#fff200", rgb, rgb(1, 0.92, 0)),
        borderWidth: Math.max(0.5, (annotation.stroke || 14) * unit),
        borderOpacity: annotation.opacity ?? 0.38,
        borderLineCap: LineCapStyle.Round,
        blendMode: BlendMode.Multiply,
      });
    } else if (annotation.type === "drawing" && annotation.points?.length) {
      const strokeRgb = cssColorToRgb(annotation.color || "#111827", rgb, rgb(0.06, 0.09, 0.16));
      const base = annotation.stroke || 3;
      if (annotation.points.length === 1) {
        const p = annotation.points[0];
        const center = toPdf(p.x, p.y);
        const diameter = Math.max(1, strokeWidthForPressure(base, p.p ?? 0.5) * unit);
        page.drawCircle({
          x: center.x,
          y: center.y,
          size: diameter,
          color: strokeRgb,
        });
      } else {
        for (let i = 1; i < annotation.points.length; i += 1) {
          const a = annotation.points[i - 1];
          const b = annotation.points[i];
          const start = toPdf(a.x, a.y);
          const end = toPdf(b.x, b.y);
          const thickness = Math.max(
            0.5,
            strokeWidthForPressure(base, b.p ?? a.p ?? 0.5) * unit,
          );
          page.drawLine({
            start,
            end,
            thickness,
            color: strokeRgb,
          });
        }
      }
    }
  }
  try {
    form.updateFieldAppearances(font);
  } catch {
    /* appearances optional if no fields */
  }
  const bytes = await output.save({ addDefaultPage: false });
  return { bytes, formFieldCount };
}

/** Prefer annotated bytes for protect/compress/unlock; Cancel = original only. */
async function resolveBytesForSecurityOp(opName) {
  const hasAnns = (state.annotations || []).length > 0;
  if (!hasAnns) {
    if (state.pdfPassword) {
      return {
        bytes: await ensurePlainPdfSourceBytes(state.pdfBytes),
        source: "plaintext",
      };
    }
    return { bytes: state.pdfBytes, source: "original" };
  }
  const includeAnns = window.confirm(
    `${opName}: include current annotations?\n\nOK = annotated PDF\nCancel = original PDF only`,
  );
  if (!includeAnns) {
    if (state.pdfPassword) {
      return {
        bytes: await ensurePlainPdfSourceBytes(state.pdfBytes),
        source: "plaintext",
      };
    }
    return { bytes: state.pdfBytes, source: "original" };
  }
  if (!confirmSecureRedactExportIfNeeded()) {
    throw new Error(`${opName} cancelled.`);
  }
  status(`Building annotated PDF for ${opName}…`);
  const { bytes } = await buildAnnotatedPdfBytes({ stickerExport: "omit" });
  return { bytes, source: "plaintext" };
}

function buildSigningRequestManifest() {
  const fields = state.annotations
    .filter((a) => a.type === "formtext" || a.type === "formcheck" || a.type === "sigfield")
    .map((a) => ({
      id: a.id,
      type: a.type,
      page: a.page,
      name:
        a.type === "formtext"
          ? `form.text.${a.id}`
          : a.type === "formcheck"
            ? `form.check.${a.id}`
            : `sigreq.${a.id}`,
      label: a.label || a.text || "",
      required: a.type === "sigfield",
    }));
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    pdfName: state.pdfName || "document.pdf",
    fingerprint: state.pdfFingerprint || "",
    instructions: "Open the companion PDF in any AcroForm-capable viewer. Fill text/checkboxes and type or draw in each Sign here field.",
    fields,
  };
}

/** @param {{ type: string, page: number|string }[]} [annotations] page may be a composite key (board: "colId:page") */
function confirmSecureRedactExportIfNeeded(annotations = state.annotations) {
  const redactPages = new Set(annotations.filter((a) => a.type === "redact").map((a) => a.page));
  if (!redactPages.size) return true;
  return confirmHeavyIfNeeded("secureRedactExport", { redactPageCount: redactPages.size });
}

async function exportPdf() {
  if (isBoardMode()) {
    await downloadBoardPdf();
    return;
  }
  if (!state.pdfBytes) return alert("Open a PDF first.");
  pruneEmptyTextAnnotations({ keepSelected: false });
  const stickerExport = await chooseStickerExportMode();
  if (stickerExport == null) {
    status("Export cancelled.");
    return;
  }
  if (!confirmSecureRedactExportIfNeeded()) {
    status("Export cancelled.");
    return;
  }
  status("Exporting one annotated PDF...");
  try {
    const { bytes, formFieldCount } = await buildAnnotatedPdfBytes({ stickerExport });
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), state.pdfName.replace(/\.pdf$/i, "") + "-annotated.pdf");
    state.dirty = false;
    status(
      formFieldCount
        ? `Downloaded annotated PDF with ${formFieldCount} fillable field(s).`
        : "Downloaded annotated PDF."
    );
  } catch (error) {
    handleError(error, "Failed to export PDF.");
  }
}

/**
 * Run the single-document exporter against another document (a board PDF or the board paper)
 * by temporarily swapping it into `state`. The password is cleared so the open single
 * document's password is never applied to (or leaked into) a board export.
 */
async function withExportDocument(doc, fn) {
  const keys = ["pdfBytes", "pdfName", "annotations", "pdfDoc", "pageInfo", "dirty", "pdfFingerprint", "zoom", "rotation", "pdfPassword"];
  const prev = Object.fromEntries(keys.map((k) => [k, state[k]]));
  Object.assign(state, {
    pdfBytes: doc.pdfBytes,
    pdfName: doc.pdfName || "document.pdf",
    annotations: (doc.annotations || []).filter(
      (a) => !["text", "note", "changetext"].includes(a.type) || String(a.text || "").trim().length > 0,
    ),
    pdfDoc: doc.pdfDoc,
    pageInfo: doc.pageInfo || [],
    pdfFingerprint: doc.pdfFingerprint || "",
    zoom: Number(doc.zoom) || 1,
    rotation: Number(doc.rotation) || 0,
    pdfPassword: "",
  });
  try {
    return await fn();
  } finally {
    Object.assign(state, prev);
  }
}

/**
 * One PDF for the whole board: each PDF baked with the full exporter (secure redact, images,
 * fillable fields, Unicode-safe text), then a paper page for freeform items.
 * Prompts once for stickers / secure redaction. Returns null when the user cancels.
 */
async function buildBoardPdfForExport() {
  const board = getBoard();
  if (!board) {
    alert("Open a board first.");
    return null;
  }
  const combined = [
    ...board.columns.flatMap((c) => (c.annotations || []).map((a) => ({ ...a, page: `${c.id}:${a.page}` }))),
    ...(board.items || []).map((a) => ({ ...a, page: "paper" })),
  ];
  const stickerExport = await chooseStickerExportMode(combined);
  if (stickerExport == null) return null;
  if (!confirmSecureRedactExportIfNeeded(combined)) return null;

  const result = await exportBoardPdfBytes({
    buildColumnBytes: (col) => withExportDocument(col, () => buildAnnotatedPdfBytes({ stickerExport })),
    buildPaperBytes: async (paper) => {
      const blank = await PDFLib.PDFDocument.create();
      blank.addPage([paper.width, paper.height]);
      const blankBytes = await blank.save();
      const pdfDoc = await pdfjsLib.getDocument({ data: blankBytes.slice(0) }).promise;
      try {
        return await withExportDocument(
          { pdfBytes: blankBytes, pdfName: "board-paper.pdf", annotations: paper.annotations, pdfDoc },
          () => buildAnnotatedPdfBytes({ stickerExport }),
        );
      } finally {
        pdfDoc.destroy?.();
      }
    },
  });
  const note = result.skipped.length ? ` Skipped (see console): ${result.skipped.join(", ")}.` : "";
  return { ...result, board, note };
}

async function downloadBoardPdf() {
  try {
    status("Building board PDF…");
    const built = await buildBoardPdfForExport();
    if (!built) {
      status("Export cancelled.");
      return;
    }
    const name = (built.board.name || "board").replace(/\.pdf$/i, "");
    downloadBlob(new Blob([built.bytes], { type: "application/pdf" }), `${name}.pdf`);
    status(
      (built.formFieldCount
        ? `Downloaded board PDF with ${built.formFieldCount} fillable field(s).`
        : "Downloaded board PDF.") + built.note,
    );
  } catch (error) {
    handleError(error, "Failed to export board PDF.");
  }
}

/**
 * After baking annotations to disk, adopt those bytes as the open document so a
 * later Save does not double-apply the same overlays.
 */
async function adoptSavedAnnotatedPdf(bytes, { name = "", fileHandle, sourcePath } = {}) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  state.pdfBytes = buf.slice(0);
  if (name) state.pdfName = name;
  if (fileHandle !== undefined) state.pdfFileHandle = fileHandle;
  if (sourcePath !== undefined) state.pdfSourcePath = sourcePath;
  state.annotations = [];
  state.selectedId = null;
  state.history = [];
  state.redoStack = [];
  state.pendingFocusAnnId = null;
  state.dirty = false;
  state.pdfFingerprint = await sha256(state.pdfBytes);
  updateFileNameLabel();
  await loadPdf(state.pdfBytes.slice(0), state.pdfPassword || "");
  await persistSession().catch(() => {});
}

async function saveAnnotatedPdfAs({ forcePicker = false } = {}) {
  if (isBoardMode()) {
    return saveBoardAsPdf({ forcePicker });
  }
  if (!state.pdfBytes) return alert("Open a PDF first.");
  pruneEmptyTextAnnotations({ keepSelected: false });
  const stickerExport = await chooseStickerExportMode();
  if (stickerExport == null) {
    status("Save cancelled.");
    return;
  }
  if (!confirmSecureRedactExportIfNeeded()) {
    status("Save cancelled.");
    return;
  }
  status("Saving annotated PDF…");
  try {
    const { bytes, formFieldCount } = await buildAnnotatedPdfBytes({ stickerExport });
    const blob = new Blob([bytes], { type: "application/pdf" });
    const defaultName = state.pdfName || "document.pdf";
    let savedLabel = "";
    let nextHandle = state.pdfFileHandle;
    let nextPath = state.pdfSourcePath;
    let nextName = state.pdfName;

    // 1) Electron: overwrite opened path when known (unless Save As forced).
    if (!forcePicker && state.pdfSourcePath && window.electronAPI?.writePdfFile) {
      const savedPath = await window.electronAPI.writePdfFile({
        filePath: state.pdfSourcePath,
        buffer: bytes,
      });
      savedLabel = savedPath || state.pdfSourcePath;
      nextPath = savedLabel;
    } else if (window.electronAPI?.savePdfFile) {
      const savedPath = await window.electronAPI.savePdfFile({
        defaultPath: defaultName,
        buffer: bytes,
        filePath: forcePicker ? undefined : state.pdfSourcePath || undefined,
      });
      if (!savedPath) {
        status("Save cancelled.");
        return;
      }
      nextPath = savedPath;
      nextName = savedPath.split(/[/\\]/).pop() || state.pdfName;
      nextHandle = null;
      savedLabel = savedPath;
    } else if (!forcePicker && state.pdfFileHandle?.createWritable) {
      // 2) Browser: write back through the File System Access handle from open.
      try {
        await writeToFileHandle(state.pdfFileHandle, blob);
        savedLabel = state.pdfName || "opened file";
      } catch (error) {
        if (error?.name === "AbortError") {
          status("Save cancelled.");
          return;
        }
        console.warn("In-place save failed, trying picker:", error);
      }
    }

    if (!savedLabel && canUseSaveFilePicker()) {
      // 3) Browser Save As picker (also establishes a handle for next Save).
      const handle = await pickSavePdfHandleAndWrite({
        suggestedName: defaultName,
        data: blob,
      });
      if (!handle) {
        status("Save cancelled.");
        return;
      }
      nextHandle = handle;
      if (handle.name) nextName = handle.name;
      nextPath = "";
      savedLabel = handle.name || defaultName;
    }

    if (!savedLabel) {
      // 4) Last resort: download (keep in-memory overlays — file is a copy).
      downloadBlob(blob, defaultName.replace(/\.pdf$/i, "") + "-annotated.pdf");
      state.dirty = false;
      status(
        formFieldCount
          ? `Downloaded annotated PDF with ${formFieldCount} fillable field(s) (this browser cannot overwrite the original file).`
          : "Downloaded annotated PDF (this browser cannot overwrite the original file)."
      );
      return;
    }

    await adoptSavedAnnotatedPdf(bytes, {
      name: nextName,
      fileHandle: nextHandle,
      sourcePath: nextPath,
    });
    status(
      formFieldCount
        ? `Saved annotated PDF with ${formFieldCount} fillable field(s) to ${savedLabel}.`
        : `Saved annotated PDF to ${savedLabel}.`
    );
  } catch (error) {
    handleError(error, "Failed to save PDF.");
  }
}

/**
 * Board Save — same UX as single-doc Save (Electron overwrite / FSA / Download).
 * Artifact is a PDF; editable layout stays in session / Drive board.json.
 */
async function saveBoardAsPdf({ forcePicker = false } = {}) {
  const board = getBoard();
  if (!board) return alert("Open a board first.");
  status("Saving board as PDF…");
  try {
    const built = await buildBoardPdfForExport();
    if (!built) {
      status("Save cancelled.");
      return;
    }
    const { bytes, formFieldCount, note } = built;
    const fieldsNote = formFieldCount ? ` (${formFieldCount} fillable field(s))` : "";
    const blob = new Blob([bytes], { type: "application/pdf" });
    const defaultName = (board.name || "board").replace(/\.pdf$/i, "") + ".pdf";
    let savedLabel = "";
    let nextPath = getBoardSourcePath();
    // FSA handle lives on the in-memory board only (handles can't go in localStorage).
    let nextHandle = board._saveHandle || null;

    if (!forcePicker && nextPath && window.electronAPI?.writePdfFile) {
      const savedPath = await window.electronAPI.writePdfFile({
        filePath: nextPath,
        buffer: bytes,
      });
      savedLabel = savedPath || nextPath;
      nextPath = savedLabel;
    } else if (window.electronAPI?.savePdfFile) {
      const savedPath = await window.electronAPI.savePdfFile({
        defaultPath: defaultName,
        buffer: bytes,
        filePath: forcePicker ? undefined : nextPath || undefined,
      });
      if (!savedPath) {
        status("Save cancelled.");
        return;
      }
      nextPath = savedPath;
      savedLabel = savedPath;
    } else if (!forcePicker && nextHandle?.createWritable) {
      try {
        await writeToFileHandle(nextHandle, blob);
        savedLabel = nextHandle.name || defaultName;
      } catch (error) {
        if (error?.name === "AbortError") {
          status("Save cancelled.");
          return;
        }
        console.warn("In-place board save failed, trying picker:", error);
        nextHandle = null;
      }
    }

    if (!savedLabel && canUseSaveFilePicker()) {
      const handle = await pickSavePdfHandleAndWrite({
        suggestedName: defaultName,
        data: blob,
      });
      if (!handle) {
        status("Save cancelled.");
        return;
      }
      nextHandle = handle;
      savedLabel = handle.name || defaultName;
      nextPath = "";
    }

    if (!savedLabel) {
      downloadBlob(blob, defaultName.replace(/\.pdf$/i, "") + "-board.pdf");
      board.dirty = false;
      await flushBoardPersist();
      status(`Downloaded board PDF${fieldsNote} (this browser cannot overwrite a known path).${note}`);
      return;
    }

    setBoardSourcePath(nextPath);
    board._saveHandle = nextPath ? null : nextHandle;
    board.dirty = false;
    await flushBoardPersist();
    status(`Saved board PDF${fieldsNote} to ${savedLabel}.${note}`);
  } catch (error) {
    handleError(error, "Failed to save board PDF.");
  }
}

async function exportForSigning() {
  if (!state.pdfBytes) return alert("Open a PDF first.");
  const sigFields = state.annotations.filter((a) => a.type === "sigfield");
  if (!sigFields.length) {
    return alert("Place at least one Sign Field (drag with the Sign Field tool), then export again.");
  }
  pruneEmptyTextAnnotations({ keepSelected: false });
  if (!confirmSecureRedactExportIfNeeded()) {
    status("Export cancelled.");
    return;
  }
  status("Building signature request package…");
  try {
    const { bytes, formFieldCount } = await buildAnnotatedPdfBytes();
    const base = state.pdfName.replace(/\.pdf$/i, "") || "document";
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${base}-for-signing.pdf`);
    downloadBlob(
      new Blob([JSON.stringify(buildSigningRequestManifest(), null, 2)], { type: "application/json" }),
      `${base}-signing-request.json`
    );
    status(`Exported fillable form package: PDF + request JSON (${formFieldCount} AcroForm field(s), ${sigFields.length} signature request(s)).`);
  } catch (error) {
    handleError(error, "Failed to export signing package.");
  }
}

async function openPdfFromFile(file, password = "", { fileHandle = null, sourcePath = "" } = {}) {
  setDebugStage("openPdfFromFile:entry");
  const arrayBuffer = await file.arrayBuffer();
  setDebugStage(`openPdfFromFile:bytes:${arrayBuffer?.byteLength || 0}`);
  await openPdfFromArrayBuffer(file.name, arrayBuffer, password, { fileHandle, sourcePath });
}

function isHtmlFile(fileOrName) {
  if (!fileOrName) return false;
  if (typeof fileOrName === "string") {
    return /\.html?$/i.test(fileOrName);
  }
  const name = String(fileOrName.name || "");
  const type = String(fileOrName.type || "").toLowerCase();
  return type.includes("text/html") || /\.html?$/i.test(name);
}

function isPdfFile(fileOrName) {
  if (!fileOrName) return false;
  if (typeof fileOrName === "string") {
    return /\.pdf$/i.test(fileOrName);
  }
  const name = String(fileOrName.name || "");
  const type = String(fileOrName.type || "").toLowerCase();
  return type.includes("pdf") || /\.pdf$/i.test(name);
}

function htmlNameToPdfName(fileName) {
  const base = String(fileName || "document").replace(/\.html?$/i, "");
  return `${base || "document"}.pdf`;
}

async function openHtmlAsPdf(file) {
  const html = await file.text();
  const title = String(file.name || "").replace(/\.html?$/i, "") || "HTML document";
  const bytes = await runTask("htmlToPdf", async (update) =>
    htmlToPdf(html, {
      title,
      pageSize: "letter",
      onProgress: ({ progress, message }) => update({ progress, message }),
    }),
  );
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  await openPdfFromArrayBuffer(htmlNameToPdfName(file.name), buf);
  status(`Converted HTML to PDF and opened “${htmlNameToPdfName(file.name)}”.`);
}

async function openDocumentFromFile(file, password = "", { fileHandle = null, sourcePath = "" } = {}) {
  if (!file) return;
  if (isHtmlFile(file)) {
    setDebugStage("openDocumentFromFile:html");
    // HTML converts to a new PDF — no writable handle for the original HTML.
    await openHtmlAsPdf(file);
    return;
  }
  if (isPdfFile(file)) {
    await openPdfFromFile(file, password, { fileHandle, sourcePath });
    return;
  }
  throw new Error("Unsupported file type. Open a PDF or HTML file.");
}

async function openDocumentFromElectronRead(read, sourcePath = "") {
  if (!read?.buffer) return;
  const fileName = read.fileName || "Opened.pdf";
  const bytes = new Uint8Array(read.buffer);
  const kind = read.kind || (isHtmlFile(fileName) ? "html" : "pdf");
  if (kind === "html" || isHtmlFile(fileName)) {
    const html = new TextDecoder("utf-8").decode(bytes);
    const title = fileName.replace(/\.html?$/i, "") || "HTML document";
    const pdfBytes = await runTask("htmlToPdf", async (update) =>
      htmlToPdf(html, {
        title,
        pageSize: "letter",
        onProgress: ({ progress, message }) => update({ progress, message }),
      }),
    );
    const u8 = pdfBytes instanceof Uint8Array ? pdfBytes : new Uint8Array(pdfBytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer(htmlNameToPdfName(fileName), buf);
    status(`Converted HTML to PDF and opened “${htmlNameToPdfName(fileName)}”.`);
    return;
  }
  await openPdfFromArrayBuffer(
    fileName,
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
    { sourcePath: sourcePath || "" },
  );
}

async function openPdfFromArrayBuffer(fileName, arrayBuffer, password = "", { fileHandle = null, sourcePath = "" } = {}) {
  if (isBoardMode()) {
    const dirty = isBoardDirty();
    const ok = !dirty || window.confirm("Leave the board and open this PDF? Unsaved board changes are kept in local session until Drive save.");
    if (!ok) return;
    await exitBoardMode({ clearSession: false });
  }
  state.homeSource = null;
  state.pdfName = fileName;
  updateFileNameLabel();
  state.pdfBytes = arrayBuffer.slice(0);
  state.pdfFingerprint = await sha256(arrayBuffer);
  resetForNewPdf();
  // Restore open-source identity after reset (needed for Save → overwrite).
  state.pdfFileHandle = fileHandle || null;
  state.pdfSourcePath = sourcePath || "";
  let pw = password || "";
  try {
    state.pdfPassword = pw;
    await loadPdf(arrayBuffer, pw);
  } catch (error) {
    const needsPassword = /password/i.test(`${error?.name || ""} ${error?.message || ""}`);
    if (!needsPassword) throw error;
    pw = prompt("This PDF is password protected. Enter password:") || "";
    if (!pw) throw new Error("Password required to open this PDF.");
    state.pdfPassword = pw;
    await loadPdf(arrayBuffer, pw);
  }
  await autoLoadProject();
  state.dirty = false;
  await persistSession();
  trackHomeOpen().catch(() => {});
  if (sourcePath || fileHandle) pullNewerDriveNotes().catch(() => {});
}

function pdfLibLoadOptions() {
  // Encrypted PDFs must be rebuilt via rebuildPdfAsPlainBytes — never ignoreEncryption.
  return {};
}


function setupDropZone() {
  const root = $("app");
  ["dragenter", "dragover"].forEach((evt) => {
    root.addEventListener(evt, (event) => {
      event.preventDefault();
      event.stopPropagation();
      document.body.classList.add("dropActive");
    });
  });
  ["dragleave", "drop"].forEach((evt) => {
    root.addEventListener(evt, (event) => {
      event.preventDefault();
      event.stopPropagation();
      document.body.classList.remove("dropActive");
    });
  });
  root.addEventListener("drop", async (event) => {
    if (isBoardMode()) return; // board handles its own drop/paste
    try {
      const picked = await fileFromDataTransfer(event.dataTransfer, (f) => isPdfFile(f) || isHtmlFile(f));
      if (!picked?.file) return status("Drop a PDF or HTML file to open.");
      await openDocumentFromFile(picked.file, "", {
        fileHandle: picked.handle || null,
        sourcePath: "",
      });
    } catch (error) {
      handleError(error, "Failed to open dropped file.");
    }
  });
}

function isViewerTextFieldFocus() {
  const el = document.activeElement;
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

let lastViewerPointer = { clientX: null, clientY: null };

function trackViewerPointer(event) {
  if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
  lastViewerPointer = { clientX: event.clientX, clientY: event.clientY };
}

function placementPointForPaste() {
  const page = getVisiblePage();
  const overlay = pagesEl?.querySelector(`.overlay[data-page="${page}"]`);
  if (!overlay || !state.pdfDoc) return null;
  const rect = overlay.getBoundingClientRect();
  const cx = lastViewerPointer.clientX;
  const cy = lastViewerPointer.clientY;
  const overPage =
    Number.isFinite(cx) &&
    Number.isFinite(cy) &&
    cx >= rect.left &&
    cx <= rect.right &&
    cy >= rect.top &&
    cy <= rect.bottom;
  if (overPage) {
    return { page, x: Math.max(0, cx - rect.left - 40), y: Math.max(0, cy - rect.top - 40) };
  }
  const w = overlay.clientWidth || rect.width || 180;
  const h = overlay.clientHeight || rect.height || 140;
  return {
    page,
    x: Math.max(0, w / 2 - 90),
    y: Math.max(0, h / 2 - 70),
  };
}

function wireViewerImagePaste() {
  if (viewer?.dataset.pointerPasteWired === "1") return;
  if (viewer) {
    viewer.dataset.pointerPasteWired = "1";
    viewer.addEventListener("pointermove", trackViewerPointer, { passive: true });
    viewer.addEventListener("pointerdown", trackViewerPointer, { passive: true });
  }
  window.addEventListener("paste", async (event) => {
    if (isBoardMode()) return;
    if (isViewerTextFieldFocus()) return;
    if (!state.pdfDoc) return;
    const payload = await readClipboardPayload(event.clipboardData);
    if (!payload || payload.kind !== "image") return;
    event.preventDefault();
    const point = placementPointForPaste();
    if (!point) {
      status("Open a PDF page before pasting an image.");
      return;
    }
    state.savedImage = payload.dataUrl;
    try {
      localStorage.setItem("chromeLikePdf.imageStamp", state.savedImage);
    } catch {
      /* ignore quota */
    }
    // Move/resize only responds under Select or Image; a leftover pen/highlight tool would lock the image.
    if (state.tool !== "select" && state.tool !== "image") setCurrentTool("select");
    addImageAt(point.page, point.x, point.y, { w: payload.w, h: payload.h });
    status("Image pasted. Drag to move, or drag the corner dot to resize.");
  });
}

/** Middle-mouse or Space+drag pans the viewer when content overflows (Chrome-like). */
function wireViewerPan() {
  if (!viewer || viewer.dataset.panWired === "1") return;
  viewer.dataset.panWired = "1";
  let spaceDown = false;
  let pan = null;

  const canPan = () =>
    Boolean(state.pdfDoc) &&
    !isBoardMode() &&
    (viewer.scrollWidth > viewer.clientWidth + 1 || viewer.scrollHeight > viewer.clientHeight + 1);

  document.addEventListener("keydown", (event) => {
    if (event.code !== "Space" || event.repeat) return;
    if (isViewerTextFieldFocus()) return;
    spaceDown = true;
    if (canPan()) {
      event.preventDefault();
      viewer.classList.add("viewer-pan-ready");
    }
  });
  document.addEventListener("keyup", (event) => {
    if (event.code !== "Space") return;
    spaceDown = false;
    viewer.classList.remove("viewer-pan-ready");
    if (pan) endPan();
  });

  function endPan() {
    if (!pan) return;
    try {
      viewer.releasePointerCapture?.(pan.pointerId);
    } catch {
      /* ignore */
    }
    viewer.classList.remove("viewer-panning");
    pan = null;
  }

  viewer.addEventListener("pointerdown", (event) => {
    const middle = event.button === 1;
    const spaceDrag = event.button === 0 && spaceDown;
    if (!middle && !spaceDrag) return;
    if (!canPan()) return;
    event.preventDefault();
    pan = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: viewer.scrollLeft,
      top: viewer.scrollTop,
    };
    viewer.classList.add("viewer-panning");
    try {
      viewer.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  });

  viewer.addEventListener("pointermove", (event) => {
    if (!pan || event.pointerId !== pan.pointerId) return;
    viewer.scrollLeft = pan.left - (event.clientX - pan.x);
    viewer.scrollTop = pan.top - (event.clientY - pan.y);
  });

  viewer.addEventListener("pointerup", (event) => {
    if (pan && event.pointerId === pan.pointerId) endPan();
  });
  viewer.addEventListener("pointercancel", endPan);
  viewer.addEventListener("auxclick", (event) => {
    if (event.button === 1) event.preventDefault();
  });
}

async function checkOcrAsset(url) {
  try {
    const head = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (head.ok) return true;
  } catch {
    /* some hosts reject HEAD — fall through */
  }
  try {
    const res = await fetch(url, {
      method: "GET",
      cache: "no-store",
      headers: { Range: "bytes=0-0" },
    });
    return res.ok || res.status === 206;
  } catch {
    return false;
  }
}

async function ensureOfflineOcrReady() {
  const required = [
    "libs/tesseract.min.js",
    "libs/worker.min.js",
    "libs/tesseract-core.wasm.js",
    "libs/tessdata/eng.traineddata.gz",
  ];
  const checks = await Promise.all(required.map((p) => checkOcrAsset(p)));
  const missing = required.filter((_p, i) => !checks[i]);
  const hasTextDetector = "TextDetector" in window;
  const hasTesseract = typeof window.Tesseract !== "undefined";
  const ready = hasTextDetector || (hasTesseract && missing.length === 0);
  return { ready, hasTextDetector, hasTesseract, missing };
}

function openModal(id) {
  $(id).style.display = "flex";
}

function closeModal(id) {
  const el = $(id);
  if (el) el.style.display = "none";
  if (id === "aiModal") aiPanel.onClose();
}

function isPanelModalOpen(id) {
  const el = $(id);
  if (!el) return false;
  if (el.style.display === "flex") return true;
  try {
    return getComputedStyle(el).display !== "none";
  } catch {
    return false;
  }
}

const PANEL_MODAL_IDS = [
  "docOpsModal",
  "convertModal",
  "securityModal",
  "aiModal",
  "accountModal",
  "compareModal",
  "watermarkModal",
  "shareDriveModal",
  "stickerExportModal",
  "phoneDrawModal",
];

/** Close the first visible panel modal. Returns true if one was closed. */
function closeTopPanelModal() {
  for (const id of PANEL_MODAL_IDS) {
    if (!isPanelModalOpen(id)) continue;
    closeModal(id);
    return true;
  }
  return false;
}

/**
 * Apply Doc Ops PDF bytes, then remap annotations only after load succeeds.
 * Restores annotations (+ prior PDF) if reload fails.
 */
async function applyDocOpsBytes(bytes, remapFn) {
  const annSnap = cloneAnnotations(state.annotations);
  const bytesSnap = state.pdfBytes;
  const fpSnap = state.pdfFingerprint;
  try {
    await replacePdfFromDocOps(bytes);
    if (typeof remapFn === "function") {
      remapFn();
      scheduleRenderAnnotations();
      await persistSession();
    }
  } catch (error) {
    state.annotations = annSnap;
    if (bytesSnap) {
      state.pdfBytes = bytesSnap;
      state.pdfFingerprint = fpSnap;
      try {
        await loadPdf(bytesSnap.slice(0), state.pdfPassword);
      } catch {
        /* ignore secondary restore errors */
      }
    }
    scheduleRenderAnnotations();
    throw error;
  }
}

function ensureDocOpsStripWired() {
  if (docOpsStripWired) return;
  const strip = $("docOpsStrip");
  if (!strip) return;
  docOpsStripWired = true;
  strip.addEventListener("click", (e) => {
    if (Date.now() - docOpsLastDragEndMs < 280) return;
    const tile = e.target.closest(".docOpsTile");
    if (!tile) return;
    const slot = Number(tile.dataset.slot);
    if (Number.isNaN(slot)) return;
    const orig = docOpsOrder[slot];
    if (e.shiftKey && docOpsAnchorSlot != null) {
      const a = Math.min(docOpsAnchorSlot, slot);
      const b = Math.max(docOpsAnchorSlot, slot);
      for (let s = a; s <= b; s += 1) docOpsSelected.add(docOpsOrder[s]);
    } else if (e.ctrlKey || e.metaKey) {
      if (docOpsSelected.has(orig)) docOpsSelected.delete(orig);
      else docOpsSelected.add(orig);
      docOpsAnchorSlot = slot;
    } else {
      docOpsSelected.clear();
      docOpsSelected.add(orig);
      docOpsAnchorSlot = slot;
    }
    e.preventDefault();
    e.stopPropagation();
    refreshDocOpsTileClasses();
  });
  strip.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  });
  strip.addEventListener("drop", (e) => {
    e.preventDefault();
    const from = Number(e.dataTransfer.getData("application/x-docops-slot"));
    if (Number.isNaN(from)) return;
    const toTile = e.target.closest?.(".docOpsTile");
    if (!toTile) return;
    const to = Number(toTile.dataset.slot);
    if (Number.isNaN(to) || from === to) return;
    const next = docOpsOrder.slice();
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    docOpsOrder = next;
    runDocOpsStrip(() => renderDocOpsStrip());
  });
}

function refreshDocOpsTileClasses() {
  document.querySelectorAll("#docOpsStrip .docOpsTile").forEach((tile) => {
    const orig = Number(tile.dataset.orig);
    tile.classList.toggle("selected", docOpsSelected.has(orig));
  });
}

function setDocOpsToolbarDisabled(disabled) {
  const ids = [
    "docOpsSelectAllBtn",
    "docOpsClearSelBtn",
    "docOpsDownloadOrderBtn",
    "docOpsApplyOrderBtn",
    "docOpsDeleteDownloadBtn",
    "docOpsDeleteApplyBtn",
    "docOpsDupDownloadBtn",
    "docOpsDupApplyBtn",
    "docOpsRotateCwBtn",
    "docOpsRotateCcwBtn",
    "docOpsBlankAfterBtn",
    "pageNumbersBtn",
    "pageNumbersApplyBtn",
    "splitEachBtn",
    "splitRunBtn",
    "appendPdfDownloadBtn",
    "appendPdfApplyBtn",
  ];
  for (const id of ids) {
    const el = $(id);
    if (el) el.disabled = disabled;
  }
}

function initDocOpsPanel() {
  const n = state.pdfDoc?.numPages || 0;
  const emptyEl = $("docOpsEmpty");
  const wrap = $("docOpsStripWrap");
  if (!n || !state.pdfBytes) {
    docOpsOrder = [];
    docOpsSelected.clear();
    docOpsAnchorSlot = null;
    if (emptyEl) emptyEl.classList.remove("hidden");
    if (wrap) wrap.classList.add("hidden");
    const strip = $("docOpsStrip");
    if (strip) strip.innerHTML = "";
    setDocOpsToolbarDisabled(true);
    return;
  }
  if (emptyEl) emptyEl.classList.add("hidden");
  if (wrap) wrap.classList.remove("hidden");
  if (docOpsOrder.length !== n) {
    docOpsOrder = [...Array(n).keys()];
    docOpsSelected.clear();
    docOpsAnchorSlot = null;
  }
  setDocOpsToolbarDisabled(false);
  ensureDocOpsStripWired();
  runDocOpsStrip(() => renderDocOpsStrip());
}

async function renderDocOpsStrip() {
  const strip = $("docOpsStrip");
  if (!strip || !state.pdfDoc) return;
  const token = docOpsStripGate.bump();
  strip.innerHTML = "";
  if (!docOpsOrder.length) return;
  ensureDocOpsStripWired();

  for (let slot = 0; slot < docOpsOrder.length; slot += 1) {
    if (!docOpsStripGate.isCurrent(token)) return;
    const orig = docOpsOrder[slot];
    const pageNum = orig + 1;
    const page = await state.pdfDoc.getPage(pageNum);
    if (!docOpsStripGate.isCurrent(token)) return;
    const viewport = page.getViewport({ scale: 0.19, rotation: state.rotation });
    const tile = document.createElement("div");
    tile.className = "docOpsTile";
    tile.draggable = true;
    tile.setAttribute("role", "listitem");
    tile.dataset.slot = String(slot);
    tile.dataset.orig = String(orig);
    tile.classList.toggle("selected", docOpsSelected.has(orig));

    tile.addEventListener("dragstart", (e) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("application/x-docops-slot", String(slot));
      tile.classList.add("dragging");
    });
    tile.addEventListener("dragend", () => {
      tile.classList.remove("dragging");
      docOpsLastDragEndMs = Date.now();
    });

    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    tile.append(canvas);
    const lab = document.createElement("div");
    lab.className = "docOpsTileLabel";
    lab.textContent = `Page ${pageNum}`;
    tile.append(lab);
    if (!appendIfCurrent(docOpsStripGate, token, strip, tile)) return;
    await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    if (!docOpsStripGate.isCurrent(token)) return;
  }
}

async function replacePdfFromDocOps(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
  state.pdfBytes = buf.slice(0);
  state.pdfFingerprint = await sha256(state.pdfBytes);
  await loadPdf(state.pdfBytes.slice(0), state.pdfPassword);
  await persistSession();
}

function renderTaskList() {
  const taskList = $("taskList");
  if (!taskList) return;
  taskList.innerHTML = "";
  for (const task of getTasks()) {
    const div = document.createElement("div");
    div.className = "taskItem";
    div.textContent = `${task.kind} · ${task.status} · ${task.message} (${task.progress || 0}%)`;
    taskList.append(div);
  }
}

function parseRanges(rangeText, maxPages) {
  const parts = rangeText.split(",").map((s) => s.trim()).filter(Boolean);
  const ranges = [];
  for (const part of parts) {
    const [a, b] = part.split("-").map((x) => Number(x));
    if (!Number.isFinite(a)) continue;
    const start = Math.max(1, a);
    const end = Number.isFinite(b) ? Math.min(maxPages, b) : start;
    if (start <= end) ranges.push({ start: start - 1, end: end - 1 });
  }
  return ranges;
}

function currentProjectForCloud() {
  return {
    id: state.pdfFingerprint || `draft-${Date.now()}`,
    pdfName: state.pdfName || "Untitled",
    savedAt: new Date().toISOString(),
    data: buildProjectData(),
  };
}

function updateAccountStatus() {
  const driveAccount = getDriveAccount();
  const otherAccount = getCurrentAccount();
  const listEl = $("driveFileList");
  const hintEl = $("driveHint");
  const connectBtn = $("googleDriveConnectBtn");
  if (isDriveConnected() && driveAccount && hasLiveDriveToken()) {
    $("accountStatus").textContent = `Connected as ${driveAccount.email} (Google Drive)`;
    if (connectBtn) connectBtn.textContent = "Reconnect Google Drive";
  } else if (driveAccount?.provider === "google-drive") {
    $("accountStatus").textContent = `Linked as ${driveAccount.email} — click Connect to refresh Drive access`;
    if (connectBtn) connectBtn.textContent = "Connect Google Drive";
  } else if (otherAccount) {
    $("accountStatus").textContent = `Signed in as ${otherAccount.email} (${otherAccount.provider || "account"})`;
    if (connectBtn) connectBtn.textContent = "Connect Google Drive";
  } else {
    $("accountStatus").textContent = "Not connected.";
    if (connectBtn) connectBtn.textContent = "Connect Google Drive";
  }
  if (hintEl) {
    if (!canUseGoogleDrive() && !window.electronAPI) {
      hintEl.textContent = "Drive sync needs Start-Web.bat (http://localhost) or the desktop app.";
    } else if (window.electronAPI?.startGoogleOAuth && !getRuntimeConfig().googleClientSecret) {
      hintEl.textContent = "Add your OAuth Client secret below so the desktop app stays signed in to Drive (without it Google access lasts about an hour).";
    } else if (driveAccount?.provider === "google-drive" && !hasLiveDriveToken()) {
      hintEl.textContent = "Your Google account is still linked. Click Connect once to refresh access — the app will not auto-open Google on launch.";
    } else {
      hintEl.textContent = "Cloud sync keeps documents in your Google Drive folder “Offline PDF Editor”. Open them from Home or the Cloud tab.";
    }
  }
  if (listEl && !isDriveConnected()) {
    listEl.innerHTML = `<p class="mini">${canUseGoogleDrive() || window.electronAPI ? "Connect Drive to see synced PDFs." : "Open via Start-Web.bat or the desktop app to use Drive sync."}</p>`;
  }
  updateDriveLibraryChrome();
}

function applyOnlineModuleState(runtimeCfg) {
  const hasApiConfig = Boolean(runtimeCfg.cloudApiBaseUrl || runtimeCfg.conversionApiUrl || runtimeCfg.authApiUrl);
  const hasDriveConfig = Boolean(runtimeCfg.googleClientId);
  const apiEnabled = Boolean(runtimeCfg.enableOnlineModules && navigator.onLine && hasApiConfig);
  const driveEnabled = Boolean(navigator.onLine && hasDriveConfig && canUseGoogleDrive());
  setFeatureFlag("onlineModulesEnabled", apiEnabled || driveEnabled);
  setFeatureFlag("cloudSyncEnabled", apiEnabled || driveEnabled);
  setFeatureFlag("docxExcelConversionEnabled", apiEnabled && Boolean(runtimeCfg.conversionApiUrl));

  const driveControls = ["googleDriveConnectBtn", "cloudSaveBtn", "driveRefreshBtn", "driveAutoSave"];
  driveControls.forEach((id) => {
    const el = $(id);
    if (!el) return;
    const ready = hasDriveConfig && navigator.onLine && canUseGoogleDrive();
    if (id === "googleDriveConnectBtn") el.disabled = !hasDriveConfig || !navigator.onLine;
    else el.disabled = !ready;
    if (el.disabled) {
      el.title = !canUseGoogleDrive() && !window.electronAPI
        ? "Use Start-Web.bat (localhost) or the desktop app for Drive."
        : "Paste and save a Google Client ID first.";
    } else {
      el.title = "";
    }
  });

  const onlineOnlyControls = ["cloudConvertBtn", "googleSignInBtn", "cloudFlushBtn", "serviceHealthBtn"];
  onlineOnlyControls.forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.disabled = !apiEnabled;
    if (!apiEnabled) el.title = "Optional custom APIs. Enable online modules + endpoints in Advanced.";
    else el.title = "";
  });

  const convertHint = $("cloudConvertHint");
  if (convertHint) {
    if (apiEnabled && runtimeCfg.conversionApiUrl) {
      convertHint.textContent = "Cloud endpoint ready. Pick a file and target format.";
    } else if (!navigator.onLine) {
      convertHint.textContent = "Offline — image/Markdown conversion still works locally.";
    } else {
      convertHint.textContent = "Requires conversionApiUrl + online modules in Account → Advanced.";
    }
  }

  const autoSave = $("driveAutoSave");
  if (autoSave) autoSave.checked = Boolean(runtimeCfg.driveAutoSave);
  const onlineToggle = $("cfgEnableOnlineModules");
  if (onlineToggle) onlineToggle.checked = Boolean(runtimeCfg.enableOnlineModules);
}

function formatDriveBytes(n) {
  const size = Number(n) || 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

let driveAutoSaveTimer = null;
function scheduleDriveAutoSave() {
  const cfg = getRuntimeConfig();
  if (!cfg.driveAutoSave || !isDriveConnected()) return;
  if (isBoardMode()) {
    clearTimeout(driveAutoSaveTimer);
    driveAutoSaveTimer = setTimeout(() => {
      saveBoardToDrive({ quiet: true }).catch(() => {});
    }, 4000);
    return;
  }
  if (!state.pdfBytes) return;
  clearTimeout(driveAutoSaveTimer);
  driveAutoSaveTimer = setTimeout(() => {
    saveCurrentPdfToDrive({ quiet: true }).catch(() => {});
  }, 4000);
}

async function saveBoardToDrive({ quiet = false } = {}) {
  const board = getBoard();
  if (!board) {
    if (!quiet) alert("Open a board first.");
    return null;
  }
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("Paste and save a Google OAuth Client ID first.");
  await ensureAccessToken(cfg.googleClientId, { interactive: !quiet });
  await flushBoardPersist();
  const result = await saveBoardBundleToDrive(board);
  board.dirty = false;
  if (!quiet) {
    status(`Saved board “${result.name}” to Google Drive.`);
    await refreshDriveFileList();
  } else {
    status(`Drive auto-saved board “${result.name}”.`);
  }
  return result;
}

/** Where the open PDF lives inside a Home folder, for tagging its Drive copy. */
function currentDriveSourceTag() {
  const match = currentHomeLocation();
  if (!match) return null;
  return { rootId: rootTagId(match.root), rootName: match.root.name, rel: match.rel };
}

async function saveCurrentPdfToDrive({ quiet = false } = {}) {
  if (isBoardMode()) return saveBoardToDrive({ quiet });
  if (!state.pdfBytes) {
    if (!quiet) alert("Open a PDF first.");
    return null;
  }
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("Paste and save a Google OAuth Client ID first.");
  await ensureAccessToken(cfg.googleClientId, { interactive: !quiet });
  const result = await savePdfBundleToDrive({
    pdfName: state.pdfName || "document.pdf",
    pdfBytes: state.pdfBytes,
    projectData: buildProjectData(),
    fingerprint: state.pdfFingerprint,
    existingPdfFileId: state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId,
    existingProjectFileId: state._driveProjectFileId || getLinkForFingerprint(state.pdfFingerprint)?.projectFileId,
    sourceTag: currentDriveSourceTag(),
  });
  state._drivePdfFileId = result.pdfFileId;
  state._driveProjectFileId = result.projectFileId;
  recordRecentPdf({ edited: true, cacheBytes: true }).catch(() => {});
  updateHomeStats({ driveId: result.pdfFileId });
  if (!quiet) {
    status(`Saved “${result.pdfName}” to your Google Drive.`);
    await refreshDriveFileList();
  } else {
    status(`Drive auto-saved “${result.pdfName}”.`);
  }
  return result;
}

async function probeEndpoint(url, options = {}) {
  if (!url) return { ok: false, detail: "not-configured" };
  try {
    const res = await fetch(url, {
      method: options.method || "GET",
      headers: {
        ...(options.headers || {}),
      },
      body: options.body,
    });
    return { ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (error) {
    return { ok: false, detail: error?.message || "network-error" };
  }
}

async function ensureGoogleIdentityScript() {
  if (window.google?.accounts?.id) return;
  await new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-gis="1"]');
    if (existing) {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", reject, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.gis = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Google Identity script"));
    document.head.append(script);
  });
}

async function runGooglePopupSignIn() {
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("googleClientId is not configured.");
  if (!cfg.authApiUrl) throw new Error("authApiUrl is required for token exchange.");
  await ensureGoogleIdentityScript();
  const idToken = await new Promise((resolve, reject) => {
    window.google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: (response) => {
        if (response?.credential) resolve(response.credential);
        else reject(new Error("Google sign-in returned no credential"));
      },
      ux_mode: "popup",
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    window.google.accounts.id.prompt((notification) => {
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        reject(new Error("Google sign-in was cancelled or not displayed"));
      }
    });
  });
  const adapter = makeCloudSyncAdapter(cfg);
  const result = await adapter.signInGoogle(idToken);
  const email = result?.email || result?.user?.email || "google-user";
  signInMock(email);
  if (result?.token || result?.authToken) {
    setRuntimeConfig({ authToken: result.token || result.authToken });
    $("cfgAuthToken").value = result.token || result.authToken;
  }
}

document.querySelectorAll(".tool").forEach((button) => {
  button.onclick = button.dataset.tool === "shape"
    ? onShapeToolButtonClick
    : () => setCurrentTool(button.dataset.tool);
});
$("undoBtn").onclick = () => undoState();
$("redoBtn").onclick = () => redoState();
$("deleteBtn").onclick = () => {
  if (isBoardMode()) {
    if (boardDeleteSelected()) status("Deleted.");
    return;
  }
  if (state.selectedId) executeCommand({ type: "removeById", id: state.selectedId });
};

$("pdfFile").onchange = async () => {
  const file = $("pdfFile").files?.[0];
  setDebugStage(`pdfFile:onchange:${file ? "has-file" : "no-file"}`);
  if (!file) return;
  try {
    // <input type=file> does not grant a writable handle — Save will use picker/download.
    await openDocumentFromFile(file, "", { fileHandle: null, sourcePath: "" });
    setDebugStage("pdfFile:onchange:success");
  } catch (error) {
    setDebugStage(`pdfFile:onchange:error:${error?.name || "unknown"}`);
    handleError(error, "Failed to open file.");
  }
};

document.querySelectorAll('label[for="pdfFile"]').forEach((label) => label.addEventListener("click", async (event) => {
  const canUseDesktopPicker = Boolean(window.electronAPI?.pickPdfFile && window.electronAPI?.readPdfFile);
  setDebugStage(`label:click:${canUseDesktopPicker ? "electron" : canUseFileSystemAccess() ? "fs-access" : "browser"}`);
  if (canUseDesktopPicker) {
    event.preventDefault();
    try {
      const filePath = await window.electronAPI.pickPdfFile();
      setDebugStage(`label:picker:${filePath ? "path" : "cancel"}`);
      if (!filePath) return;
      const read = await window.electronAPI.readPdfFile(filePath);
      await openDocumentFromElectronRead(read, filePath);
    } catch (error) {
      handleError(error, "Desktop picker failed. Use browser file picker instead.");
    }
    return;
  }
  if (canUseFileSystemAccess()) {
    event.preventDefault();
    try {
      const picked = await pickOpenDocumentHandle();
      if (!picked) return;
      await openDocumentFromFile(picked.file, "", { fileHandle: picked.handle, sourcePath: "" });
      setDebugStage("label:fs-access:success");
    } catch (error) {
      handleError(error, "Could not open file. Try the file picker again.");
    }
  }
}));

$("projectFile").onchange = async () => {
  const file = $("projectFile").files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.annotations)) throw new Error("Invalid project file.");
    executeCommand({ type: "replaceAll", annotations: data.annotations });
    pruneEmptyTextAnnotations();
    await persistSession();
    status("Imported editable project.");
  } catch (error) {
    handleError(error, "Import failed. JSON is invalid or unsupported.");
  }
};

$("saveProjectBtn").onclick = async () => {
  if (isBoardMode()) {
    try {
      await flushBoardPersist();
      status("Board saved in this browser.");
    } catch (error) {
      handleError(error, "Could not save board.");
    }
    return;
  }
  if (!state.pdfFingerprint) return alert("Open a PDF first.");
  try {
    writeNotes(state.pdfFingerprint, buildProjectData());
    await persistSession();
    status("Editable project saved in this browser.");
  } catch (error) {
    handleError(error, "Could not save project.");
  }
};

$("downloadProjectBtn").onclick = () => {
  if (!state.pdfFingerprint) return alert("Open a PDF first.");
  try {
    const name = state.pdfName.replace(/\.pdf$/i, "") + "-editable-annotations.json";
    downloadBlob(new Blob([JSON.stringify(buildProjectData(), null, 2)], { type: "application/json" }), name);
  } catch (error) {
    handleError(error, "Could not download project JSON.");
  }
};

$("exportPdfBtn").onclick = exportPdf;
$("saveAsPdfBtn").onclick = () => saveAnnotatedPdfAs();
$("exportSignPkgBtn").onclick = () => exportForSigning();
$("compareBtn").onclick = () => openModal("compareModal");
$("shareDriveBtn").onclick = () => {
  if ($("shareDriveLinkMsg")) {
    $("shareDriveLinkMsg").textContent = isDriveConnected()
      ? "Ready — save & share will upload if needed, then create a link."
      : "Connect Google Drive in Account first.";
  }
  openModal("shareDriveModal");
};
$("searchBtn").onclick = searchPdf;
searchInput.onkeydown = (event) => {
  if (event.key === "Enter") searchPdf();
};

$("thumbTab").onclick = () => showSidebarTab("thumbs");
$("outlineTab").onclick = () => showSidebarTab("outline");
$("resultsTab").onclick = () => showSidebarTab("results");
$("recentTab")?.addEventListener("click", () => showSidebarTab("recent"));
$("driveTab")?.addEventListener("click", () => showSidebarTab("drive"));
$("libraryBtn")?.addEventListener("click", async () => {
  const plan = planOpenLibrary({
    isBoardMode: isBoardMode(),
    hasOpenPdf: Boolean(state.pdfDoc),
  });
  if (plan.leaveBoard) {
    await exitBoardMode({ clearSession: false });
  }
  showDriveLibraryView({ refresh: true });
  status(plan.message);
});

$("zoomSelect").onchange = async (event) => {
  if (isBoardMode()) {
    await setActiveBoardColumnZoom(Number(event.target.value));
    return;
  }
  await animateViewerZoom(() => Number(event.target.value));
};
$("zoomInBtn").onclick = async () => {
  if (isBoardMode()) {
    await zoomActiveBoardColumn(1);
    return;
  }
  await animateViewerZoom((z) => z + 0.25);
};
$("zoomOutBtn").onclick = async () => {
  if (isBoardMode()) {
    await zoomActiveBoardColumn(-1);
    return;
  }
  await animateViewerZoom((z) => z - 0.25);
};

/** Smoothly zoom around the viewport center (buttons / zoom menu). */
async function animateViewerZoom(nextFromCurrent) {
  const ctl = interactiveZoomController;
  const current = ctl?.getEffectiveZoom?.() ?? state.zoom;
  const target = nextFromCurrent(current);
  if (ctl?.animateZoomTo && viewer) {
    const r = viewer.getBoundingClientRect();
    await ctl.animateZoomTo(target, r.left + r.width / 2, r.top + r.height / 2);
    return;
  }
  const focal = recordViewportCenterAnchor(viewer, pagesEl, 1);
  await settleZoomTo(target, { focal });
}
$("rotateBtn").onclick = async () => {
  if (state.pdfDoc) rotateAnnotationsClockwise90();
  state.rotation = (state.rotation + 90) % 360;
  state.basePageSizes = [];
  if (state.pdfDoc) {
    if (state.viewerFitMode === "width" || state.viewerFitMode === "page") {
      await syncViewerLayout();
    } else {
      await renderPages();
      centerViewerHorizontally({ reason: "reset" });
    }
  }
  await persistSession();
};
$("twoPageBtn").onclick = async () => {
  const anchor = getVisiblePage();
  state.twoPage = !state.twoPage;
  $("twoPageBtn").classList.toggle("active", state.twoPage);
  if (state.pdfDoc) {
    await fitWidthToViewer();
    scrollToPage(anchor, false);
  }
  await persistSession();
};
$("fitWidthBtn").onclick = async () => {
  await fitWidthToViewer();
};
$("fitPageBtn").onclick = async () => {
  await fitPageToViewer();
};
$("presentBtn").onclick = () => {
  if (document.body.classList.contains("presentation")) {
    exitPresentation();
  } else {
    enterPresentation().catch(() => {});
  }
};
$("presentExitBtn")?.addEventListener("click", () => {
  exitPresentation();
});
document.addEventListener("fullscreenchange", () => {
  if (!document.fullscreenElement && document.body.classList.contains("presentation")) {
    document.body.classList.remove("presentation");
    syncSidebarEdgeChrome();
  }
  scheduleViewerLayoutSync();
});
$("sidebarToggle")?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleSidebar();
});
$("sidebarBackdrop")?.addEventListener("click", () => setSidebarOpen(false));
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (document.body.classList.contains("presentation")) {
    event.preventDefault();
    exitPresentation();
    return;
  }
  if (closeTopPanelModal()) {
    event.preventDefault();
    setMoreMenuOpen(false);
    return;
  }
  setMoreMenuOpen(false);
  if (document.body.classList.contains("sidebar-open")) setSidebarOpen(false);
});
wireSidebarEdgeGestures();
syncSidebarEdgeChrome();
$("darkBtn").onclick = () => document.body.classList.toggle("dark");
$("setDefaultPdfBtn").onclick = async () => {
  if (!window.electronAPI?.registerAsDefaultPdf) {
    status("Open the desktop app (Open PDF Editor.bat / Offline PDF Editor.exe) to set the default PDF viewer.");
    return;
  }
  try {
    const result = await window.electronAPI.registerAsDefaultPdf();
    if (result && result.ok === false) {
      status(result.message || "Could not register as default PDF app.");
      if (result.needsBuild || result.usingElectron || result.wouldUseBareElectron) {
        window.alert(
          result.message ||
            [
              "Default PDF registration needs the packaged Offline PDF Editor.exe — not bare electron.exe.",
              "",
              "1. Run: npm run dist:dir",
              "2. Launch with Open PDF Editor.bat (not npm start)",
              "3. More → Set as Default PDF again",
            ].join("\n")
        );
      }
      return;
    }
    if (result?.warnBareElectron) {
      window.alert(
        [
          "Registered Offline PDF Editor for .pdf, but this window was launched via electron.exe (npm start).",
          "",
          "Windows defaults and the taskbar name stick reliably only when you use the packaged app:",
          "Open PDF Editor.bat → More → Set as Default PDF.",
          "",
          "Windows Settings should still open — pick Offline PDF Editor for .pdf.",
        ].join("\n")
      );
    }
    status(result?.message || "Opened Windows default-app settings — pick Offline PDF Editor for .pdf.");
  } catch (error) {
    handleError(error, "Could not register as default PDF app.");
  }
};
$("docOpsBtn").onclick = () => {
  openModal("docOpsModal");
  setDocOpsSection("reorder");
  updateDocOpsMeta();
  initDocOpsPanel();
};
$("convertBtn").onclick = () => openModal("convertModal");
$("securityBtn").onclick = () => openModal("securityModal");
$("aiBtn").onclick = () => {
  aiPanel.open(normalizeAiCorpus(window.getSelection()?.toString() || ""));
};
$("accountBtn").onclick = () => {
  openModal("accountModal");
  updateAccountStatus();
  if (isDriveConnected()) refreshDriveFileList();
};
$("docOpsCloseBtn").onclick = () => closeModal("docOpsModal");
$("convertCloseBtn").onclick = () => closeModal("convertModal");
$("securityCloseBtn").onclick = () => closeModal("securityModal");
$("aiCloseBtn").onclick = () => closeModal("aiModal");
$("accountCloseBtn").onclick = () => closeModal("accountModal");

$("docOpsSelectAllBtn").onclick = () => {
  docOpsOrder.forEach((o) => docOpsSelected.add(o));
  refreshDocOpsTileClasses();
};
$("docOpsClearSelBtn").onclick = () => {
  docOpsSelected.clear();
  refreshDocOpsTileClasses();
};

$("docOpsDownloadOrderBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  if (docOpsOrder.length !== state.pdfDoc.numPages) initDocOpsPanel();
  const bytes = await runTask("reorder", async (update) => {
    update({ progress: 40, message: "Building PDF..." });
    return reorderPdf(state.pdfBytes, docOpsOrder);
  });
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-reordered.pdf`);
  status("Exported PDF with the thumbnail order.");
};

$("docOpsApplyOrderBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  if (docOpsOrder.length !== state.pdfDoc.numPages) initDocOpsPanel();
  const orderSnapshot = [...docOpsOrder];
  try {
    const bytes = await runTask("reorder", async (update) => {
      update({ progress: 40, message: "Applying order..." });
      return reorderPdf(state.pdfBytes, orderSnapshot);
    });
    await applyDocOpsBytes(bytes, () => remapAnnotationsForPageReorder(orderSnapshot));
    initDocOpsPanel();
    status("Document page order updated.");
  } catch (error) {
    handleError(error, "Could not apply page order.");
  }
};

function selectedPagesOneBased() {
  return [...docOpsSelected].map((i) => i + 1).filter((p) => p >= 1).sort((a, b) => a - b);
}

function assertNotDeletingAllPages(pages) {
  const total = state.pdfDoc?.numPages || 0;
  if (pages.length >= total && total > 0) {
    status("Cannot delete every page. Deselect at least one page.");
    return false;
  }
  return true;
}

$("docOpsDeleteDownloadBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  if (!assertNotDeletingAllPages(pages)) return;
  try {
    const bytes = await runTask("deletePages", async () => deletePages(state.pdfBytes, pages));
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-deleted-pages.pdf`);
    status("Exported PDF with selected pages removed.");
  } catch (error) {
    handleError(error, "Could not delete pages.");
  }
};

$("docOpsDeleteApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const oldNumPages = state.pdfDoc?.numPages || 0;
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  if (!assertNotDeletingAllPages(pages)) return;
  try {
    const bytes = await runTask("deletePages", async () => deletePages(state.pdfBytes, pages));
    await applyDocOpsBytes(bytes, () => remapAnnotationsAfterPagesDeleted(oldNumPages, pages));
    initDocOpsPanel();
    status("Selected pages removed from the open document.");
  } catch (error) {
    handleError(error, "Could not delete pages.");
  }
};

$("docOpsDupDownloadBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  const bytes = await runTask("duplicatePages", async () => duplicatePages(state.pdfBytes, pages));
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-duplicated-pages.pdf`);
  status("Exported PDF with duplicates appended after the document.");
};

$("docOpsDupApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail.");
  const bytes = await runTask("duplicatePages", async () => duplicatePages(state.pdfBytes, pages));
  await replacePdfFromDocOps(bytes);
  initDocOpsPanel();
  status("Duplicates appended to the open document.");
};

$("mergeRunBtn").onclick = async () => {
  const files = [...($("mergeFilesInput").files || [])];
  if (files.length < 2) return status("Select at least 2 PDFs to merge.");
  const bytes = await runTask("merge", async (update) => {
    update({ progress: 20, message: "Merging PDFs..." });
    const merged = await mergePdfs(files);
    update({ progress: 90, message: "Preparing download..." });
    return merged;
  });
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), "merged.pdf");
  status("Merged PDF downloaded.");
};

$("appendPdfDownloadBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const files = [...($("appendPdfInput").files || [])];
  if (!files.length) return status("Choose one or more PDFs to append.");
  const bytes = await runTask("appendPdf", async (update) => {
    update({ progress: 25, message: "Appending PDFs..." });
    return appendPdfsToBase(state.pdfBytes, files);
  });
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-appended.pdf`);
  status("Appended PDF exported.");
};

$("appendPdfApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const files = [...($("appendPdfInput").files || [])];
  if (!files.length) return status("Choose one or more PDFs to append.");
  const bytes = await runTask("appendPdf", async (update) => {
    update({ progress: 25, message: "Appending PDFs..." });
    return appendPdfsToBase(state.pdfBytes, files);
  });
  await replacePdfFromDocOps(bytes);
  initDocOpsPanel();
  status("PDFs appended to the open document.");
};

$("splitRunBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  const ranges = parseRanges($("splitRangesInput").value, state.pdfDoc.numPages);
  if (!ranges.length) return status("Enter valid ranges, e.g. 1-2,3-4");
  const files = await runTask("split", async (update) => {
    update({ progress: 20, message: "Splitting ranges..." });
    return splitPdfByRanges(state.pdfBytes, ranges);
  });
  files.forEach((bytes, idx) => downloadBlob(new Blob([bytes], { type: "application/pdf" }), `split-${idx + 1}.pdf`));
  status(`Downloaded ${files.length} PDF(s).`);
};

$("splitEachBtn").onclick = async () => {
  if (!state.pdfBytes || !state.pdfDoc) return status("Open a PDF first.");
  const files = await runTask("splitEach", async (update) => {
    update({ progress: 15, message: "Splitting document..." });
    return splitPdfIntoSinglePagePdfs(state.pdfBytes);
  });
  files.forEach((bytes, idx) => downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-page-${idx + 1}.pdf`));
  status(`Downloaded ${files.length} single-page PDFs.`);
};

$("pageNumbersBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getPageNumberOptions();
  const bytes = await runTask("pageNumbers", async () => addPageNumbers(state.pdfBytes, options));
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-numbered.pdf`);
  status("Numbered PDF downloaded.");
};

$("pageNumbersApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getPageNumberOptions();
  const bytes = await runTask("pageNumbers", async () => addPageNumbers(state.pdfBytes, options));
  await replacePdfFromDocOps(bytes);
  initDocOpsPanel();
  status("Page numbers applied to the open document.");
};

async function runRotateSelected(delta) {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  if (!pages.length) return status("Select at least one thumbnail to rotate.");
  const sizeSnap = snapshotPageSizesByPage();
  try {
    const bytes = await runTask("rotatePages", async () => rotatePages(state.pdfBytes, pages, delta));
    await applyDocOpsBytes(bytes, () => rotateAnnotationsOnPages(pages, delta, sizeSnap));
    initDocOpsPanel();
    status(`Rotated ${pages.length} page(s) by ${delta}°.`);
  } catch (error) {
    handleError(error, "Could not rotate pages.");
  }
}

$("docOpsRotateCwBtn").onclick = () => runRotateSelected(90);
$("docOpsRotateCcwBtn").onclick = () => runRotateSelected(-90);

$("docOpsBlankAfterBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const pages = selectedPagesOneBased();
  const targets = pages.length ? pages : [state.pdfDoc?.numPages || 1];
  try {
    const bytes = await runTask("insertBlank", async () => insertBlankAfterPages(state.pdfBytes, targets));
    await applyDocOpsBytes(bytes, () => remapAnnotationsAfterBlankInserts(targets));
    initDocOpsPanel();
    status(pages.length ? "Blank page inserted after each selection." : "Blank page appended at the end.");
  } catch (error) {
    handleError(error, "Could not insert blank page.");
  }
};

$("pdfToImagesBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const format = $("pdfToImageFormat")?.value || "png";
  const scale = Number($("pdfToImageScale")?.value) || 2;
  const rangeText = ($("pdfToImageRange")?.value || "").trim();
  let pages = null;
  if (rangeText && !/^all$/i.test(rangeText)) {
    const parsed = parseRanges(rangeText, state.pdfDoc?.numPages || 1);
    if (!parsed.length) return status("Enter a valid page range, e.g. 1-3,5");
    pages = [];
    for (const r of parsed) {
      for (let p = r.start + 1; p <= r.end + 1; p += 1) pages.push(p);
    }
  }
  const images = await runTask("pdfToImages", async (update) => {
    update({ progress: 5, message: "Rendering pages..." });
    return pdfToImages(state.pdfBytes, {
      format,
      scale,
      quality: 0.92,
      baseName: state.pdfName || "page",
      pages,
      ...(state.pdfPassword ? { password: state.pdfPassword } : {}),
      onProgress: ({ page, progress }) => {
        update({ progress, message: `Rendering page ${page} (${progress}%)…` });
      },
    });
  });
  images.forEach((item) => downloadBlob(item.blob, item.name));
  status(`Downloaded ${images.length} image(s).`);
};

function updateImagesToPdfHint() {
  const files = [...($("imagesToPdfInput")?.files || [])];
  const hint = $("imagesToPdfHint");
  if (!hint) return;
  if (!files.length) {
    hint.textContent = "No images selected.";
    return;
  }
  const names = files.map((f) => f.name).slice(0, 6);
  const more = files.length > 6 ? ` (+${files.length - 6} more)` : "";
  hint.textContent = `${files.length} file(s): ${names.join(", ")}${more}`;
}

$("imagesToPdfInput") && ($("imagesToPdfInput").onchange = updateImagesToPdfHint);

async function buildImagesPdf() {
  const files = [...($("imagesToPdfInput")?.files || [])];
  if (!files.length) {
    status("Select images first.");
    return null;
  }
  const pageSize = $("imagesToPdfPageSize")?.value || "original";
  const sortByName = Boolean($("imagesToPdfSort")?.checked);
  return runTask("imagesToPdf", async (update) => {
    update({ progress: 20, message: "Building PDF from images..." });
    return imagesToPdf(files, { pageSize, sortByName });
  });
}

$("imagesToPdfBtn").onclick = async () => {
  try {
    const bytes = await buildImagesPdf();
    if (!bytes) return;
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), "images-converted.pdf");
    status("Images PDF downloaded.");
  } catch (error) {
    handleError(error, "Could not build PDF from images.");
  }
};

$("imagesToPdfOpenBtn").onclick = async () => {
  try {
    const bytes = await buildImagesPdf();
    if (!bytes) return;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer("images-converted.pdf", buf);
    closeModal("convertModal");
    status("Opened images PDF in the editor.");
  } catch (error) {
    handleError(error, "Could not open images PDF.");
  }
};

async function buildMarkdownPdf() {
  let md = ($("markdownInput")?.value || "").trim();
  const file = $("markdownFileInput")?.files?.[0];
  if (!md && file) md = await file.text();
  if (!md) {
    status("Paste Markdown or choose a .md file first.");
    return null;
  }
  const title = file?.name?.replace(/\.md$/i, "") || "Markdown";
  return runTask("markdownToPdf", async (update) => {
    update({ progress: 30, message: "Rendering Markdown…" });
    return markdownToPdf(md, { title });
  });
}

$("markdownFileInput") &&
  ($("markdownFileInput").onchange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      $("markdownInput").value = await file.text();
      status(`Loaded ${file.name}`);
    } catch (error) {
      handleError(error, "Could not read Markdown file.");
    }
  });

$("markdownToPdfBtn").onclick = async () => {
  try {
    const bytes = await buildMarkdownPdf();
    if (!bytes) return;
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), "markdown.pdf");
    status("Markdown PDF downloaded.");
  } catch (error) {
    handleError(error, "Markdown conversion failed.");
  }
};

$("markdownToPdfOpenBtn").onclick = async () => {
  try {
    const bytes = await buildMarkdownPdf();
    if (!bytes) return;
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer("markdown.pdf", buf);
    closeModal("convertModal");
    status("Opened Markdown PDF in the editor.");
  } catch (error) {
    handleError(error, "Markdown conversion failed.");
  }
};

async function buildHtmlPdf() {
  const file = $("htmlToPdfInput")?.files?.[0];
  if (!file) {
    status("Choose an HTML file first.");
    return null;
  }
  const html = await file.text();
  const title = file.name.replace(/\.html?$/i, "") || "HTML document";
  const pageSize = $("htmlToPdfPageSize")?.value === "a4" ? "a4" : "letter";
  return runTask("htmlToPdf", async (update) =>
    htmlToPdf(html, {
      title,
      pageSize,
      onProgress: ({ progress, message }) => update({ progress, message }),
    }),
  );
}

$("htmlToPdfBtn")?.addEventListener("click", async () => {
  try {
    const bytes = await buildHtmlPdf();
    if (!bytes) return;
    const file = $("htmlToPdfInput")?.files?.[0];
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), htmlNameToPdfName(file?.name || "document.html"));
    status("HTML PDF downloaded.");
  } catch (error) {
    handleError(error, "HTML conversion failed.");
  }
});

$("htmlToPdfOpenBtn")?.addEventListener("click", async () => {
  try {
    const bytes = await buildHtmlPdf();
    if (!bytes) return;
    const file = $("htmlToPdfInput")?.files?.[0];
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const buf = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    await openPdfFromArrayBuffer(htmlNameToPdfName(file?.name || "document.html"), buf);
    closeModal("convertModal");
    status("Opened HTML PDF in the editor.");
  } catch (error) {
    handleError(error, "Could not open HTML PDF.");
  }
});

$("cloudConvertBtn").onclick = async () => {
  const cfg = getRuntimeConfig();
  const adapter = makeCloudConversionAdapter(cfg);
  const file = $("cloudConvertInput")?.files?.[0];
  const target = $("cloudConvertTarget")?.value || "pdf";
  const hint = $("cloudConvertHint");
  if (!cfg.conversionApiUrl || !isFeatureEnabled("docxExcelConversionEnabled")) {
    const msg = "Cloud conversion unavailable. Set conversionApiUrl and enable online modules in Account → Advanced.";
    if (hint) hint.textContent = msg;
    return status(msg);
  }
  if (!file) return status("Select a file to convert first.");
  try {
    const result = await runTask("cloudConvert", async (update) => {
      update({ progress: 25, message: `Converting to ${target}…` });
      return adapter.convert(file, { target });
    });
    if (result?.blob) {
      downloadBlob(result.blob, result.filename || `converted.${target}`);
      if (target === "pdf") {
        try {
          const buf = await result.blob.arrayBuffer();
          await openPdfFromArrayBuffer(result.filename || "converted.pdf", buf);
          closeModal("convertModal");
          status("Converted PDF opened in the editor.");
          return;
        } catch {
          /* download already done */
        }
      }
      status(`Downloaded ${result.filename || "converted file"}.`);
    }
  } catch (error) {
    if (hint) hint.textContent = error?.message || "Cloud conversion failed.";
    handleError(error, "Cloud conversion unavailable.");
  }
};

$("openEncryptedBtn").onclick = async () => {
  const file = $("openEncryptedInput")?.files?.[0];
  if (!file) return status("Select an encrypted PDF first.");
  const bytes = await file.arrayBuffer();
  const typedPassword = ($("unlockPasswordInput")?.value || "").trim();
  try {
    const unlocked = await runTask("unlock", async () =>
      tryOpenEncryptedPdf(bytes, async (_reason, attempts) => {
        if (typedPassword && attempts === 1) return typedPassword;
        return prompt(attempts > 1 ? "Incorrect password. Try again:" : "Enter PDF password:") || "";
      })
    );
    await openPdfFromArrayBuffer(file.name, bytes, unlocked.password || "");
    closeModal("securityModal");
    status("Opened encrypted PDF.");
  } catch (error) {
    handleError(error, "Could not open encrypted PDF.");
  }
};

$("exportUnlockedBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  try {
    const { bytes: sourceBytes, source } = await resolveBytesForSecurityOp("Unlock export");
    const bytes = await runTask("exportUnlocked", async (update) => {
      update({ progress: 40, message: "Building unlocked PDF…" });
      return exportUnlockedPdf(
        sourceBytes,
        source === "plaintext"
          ? {}
          : { password: state.pdfPassword || "", pdfJsDoc: state.pdfDoc },
      );
    });
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-unlocked.pdf`);
    status("Downloaded unlocked PDF copy.");
  } catch (error) {
    if (/cancelled/i.test(String(error?.message || ""))) {
      status("Unlock export cancelled.");
      return;
    }
    handleError(error, "Could not export unlocked PDF. Encrypted content may need the correct password when opening.");
  }
};

$("compressRunBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const level = $("compressLevel")?.value || "medium";
  if (
    (level === "medium" || level === "high") &&
    !confirmHeavyIfNeeded("compressMediumHigh", {
      pageCount: state.pdfDoc?.numPages || 0,
      compressLevel: level,
    })
  ) {
    return;
  }
  const resultMsg = $("compressResultMsg");
  if (resultMsg) resultMsg.textContent = "Compressing…";
  try {
    const { bytes: sourceBytes, source } = await resolveBytesForSecurityOp("Compress");
    const result = await runTask("compress", async (update) =>
      compressPdf(sourceBytes, level, {
        ...(source === "plaintext"
          ? {}
          : { password: state.pdfPassword || "", pdfJsDoc: state.pdfDoc }),
        onProgress: ({ progress, message }) => update({ progress, message }),
      })
    );
    downloadBlob(new Blob([result.bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-compressed-${level}.pdf`);
    const msg = `Compressed ${result.label} (${result.savingsPct}% ${result.savingsPct >= 0 ? "smaller" : "larger"}).`;
    if (resultMsg) resultMsg.textContent = msg;
    status(msg);
  } catch (error) {
    if (/cancelled/i.test(String(error?.message || ""))) {
      if (resultMsg) resultMsg.textContent = "Cancelled.";
      status("Compress cancelled.");
      return;
    }
    if (resultMsg) resultMsg.textContent = "Compression failed.";
    handleError(error, "Compression failed.");
  }
};

$("protectPdfBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const userPassword = ($("protectUserPassword")?.value || "").trim();
  const ownerPassword = ($("protectOwnerPassword")?.value || "").trim();
  try {
    const { bytes: sourceBytes } = await resolveBytesForSecurityOp("Protect");
    const bytes = await runTask("protect", async (update) => {
      update({ progress: 30, message: "Encrypting PDF (AES-256)…" });
      return protectPdfWithPassword(sourceBytes, userPassword, {
        ownerPassword: ownerPassword || userPassword,
        allowCopying: Boolean($("protectAllowCopy")?.checked),
        allowModifying: Boolean($("protectAllowModify")?.checked),
      });
    });
    downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-protected.pdf`);
    status("Protected PDF downloaded. Open it with the user password.");
  } catch (error) {
    if (/cancelled/i.test(String(error?.message || ""))) {
      status("Protect cancelled.");
      return;
    }
    handleError(error, "Password protection failed.");
  }
};

function getBatesOptions() {
  return {
    prefix: $("batesPrefix")?.value || "",
    suffix: $("batesSuffix")?.value || "",
    start: Number($("batesStart")?.value) || 1,
    pad: Number($("batesPad")?.value) || 0,
    position: $("batesPosition")?.value || "bottom-right",
    size: 10,
    margin: 20,
  };
}

$("batesExportBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getBatesOptions();
  const bytes = await runTask("bates", async () => addBatesNumbers(state.pdfBytes, options));
  downloadBlob(new Blob([bytes], { type: "application/pdf" }), `${state.pdfName.replace(/\.pdf$/i, "")}-bates.pdf`);
  status("Bates-numbered PDF downloaded.");
};

$("batesApplyBtn").onclick = async () => {
  if (!state.pdfBytes) return status("Open a PDF first.");
  const options = getBatesOptions();
  const bytes = await runTask("bates", async () => addBatesNumbers(state.pdfBytes, options));
  await replacePdfFromDocOps(bytes);
  status("Bates numbers applied to the open document.");
};

function normalizeAiCorpus(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function aiPageEntry(p) {
  return { page: p.page, text: normalizeAiCorpus(`${p.text || ""} ${p.ocrText || ""}`) };
}

/** Text for the chosen AI scope, with page numbers kept so answers can cite them. */
function getAiScopeContent(scope, selectionStash) {
  if (scope === "selection") {
    const live = normalizeAiCorpus(window.getSelection()?.toString() || "");
    return { text: live || selectionStash || "", pages: null };
  }
  const entries =
    scope === "page"
      ? state.pageTextCache.filter((p) => p.page === getVisiblePage())
      : [...state.pageTextCache].sort((a, b) => a.page - b.page);
  const pages = entries.map(aiPageEntry).filter((p) => p.text);
  return { text: pages.map((p) => p.text).join("\n"), pages };
}

const aiBuiltin = builtinSupported() ? builtinProvider : null;
setBuiltinProvider(aiBuiltin);
const aiPanel = createAiPanel({
  $,
  builtin: aiBuiltin,
  runTask,
  status,
  openModal,
  getScopeContent: getAiScopeContent,
  getLiveSelection: () => normalizeAiCorpus(window.getSelection()?.toString() || ""),
  getDocumentKey: () => state.pdfFingerprint || state.pdfName || "",
  openExternal: (url) => Promise.resolve(openExternalUrl(url)).catch(() => status("Couldn't open that link.")),
});

function aiActionHandler(action, failMessage) {
  return async () => {
    try {
      await aiPanel.run(action);
    } catch (error) {
      handleError(error, failMessage);
    }
  };
}

$("aiSummarizeBtn").onclick = aiActionHandler("summarize", "AI summarize blocked.");
$("aiExplainBtn").onclick = aiActionHandler("explain", "AI explain blocked.");
$("aiTranslateBtn").onclick = aiActionHandler("translate", "AI translate blocked.");
$("aiAskBtn").onclick = aiActionHandler("ask", "AI ask blocked.");
$("aiGenerateQuestionsBtn").onclick = aiActionHandler("questions", "AI generate questions blocked.");
$("aiQuestionInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !aiPanel.isBusy()) $("aiAskBtn").click();
});

$("accountSignInBtn").onclick = () => {
  const email = $("accountEmailInput").value.trim();
  if (!email) return status("Enter an email to sign in.");
  signInMock(email);
  updateAccountStatus();
};

$("googleDriveConnectBtn").onclick = () => {
  const cfg = getRuntimeConfig();
  const clientId = $("cfgGoogleClientId").value.trim() || cfg.googleClientId;
  const clientSecret = $("cfgGoogleClientSecret")?.value.trim() ?? cfg.googleClientSecret;
  runTask("driveConnect", async () => {
    if (clientId && clientId !== cfg.googleClientId) {
      setRuntimeConfig({ googleClientId: clientId });
      $("cfgGoogleClientId").value = clientId;
    }
    if (clientSecret !== cfg.googleClientSecret) {
      setRuntimeConfig({ googleClientSecret: clientSecret });
      // Drop the short-lived token so Connect runs the sign-in that issues a refresh token.
      if (clientSecret) clearDriveToken();
    }
    const account = await connectGoogleDrive(clientId || getRuntimeConfig().googleClientId);
    applyOnlineModuleState(getRuntimeConfig());
    updateAccountStatus();
    await refreshDriveFileList();
    return account;
  })
    .then(() => {
      status("Connected to Google Drive. Files stay in your Drive.");
      refreshDriveLibraryViews().catch(() => {});
      showDriveLibraryView({ refresh: false });
    })
    .catch((error) => handleError(error, "Google Drive connect failed."));
};

$("googleSignInBtn").onclick = () => {
  runTask("googleSignIn", async () => runGooglePopupSignIn())
    .then(() => {
      updateAccountStatus();
      status("Signed in with Google.");
    })
    .catch((error) => handleError(error, "Google sign-in failed."));
};

$("accountSignOutBtn").onclick = () => {
  clearDriveSession();
  signOut();
  state.driveDocs = [];
  updateAccountStatus();
  renderDriveLibraryGrid();
  renderDriveSidebarList();
  renderAccountDriveFileList();
  status("Disconnected from Google Drive.");
};

$("driveRefreshBtn").onclick = () => {
  runTask("driveRefresh", async () => {
    const cfg = getRuntimeConfig();
    await ensureAccessToken(cfg.googleClientId, { interactive: true });
    await refreshDriveFileList();
  }).catch((error) => handleError(error, "Could not refresh Drive list."));
};

$("driveAutoSave").onchange = () => {
  setRuntimeConfig({ driveAutoSave: Boolean($("driveAutoSave").checked) });
  status($("driveAutoSave").checked ? "Drive auto-save on." : "Drive auto-save off.");
};

$("cloudSaveBtn").onclick = () => {
  const cfg = getRuntimeConfig();
  if (cfg.googleClientId && canUseGoogleDrive()) {
    runTask("driveSave", async () => saveCurrentPdfToDrive())
      .catch((error) => handleError(error, "Drive save failed."));
    return;
  }
  const project = currentProjectForCloud();
  if (getCurrentAccount()) {
    if (cfg.cloudApiBaseUrl) {
      const adapter = makeCloudSyncAdapter(cfg);
      runTask("cloudSync", async () => adapter.saveProject(project))
        .then(() => status("Project synced to cloud endpoint."))
        .catch((err) => {
          queueDraftForSync(project);
          handleError(err, "Cloud sync failed; queued offline draft.");
        });
    } else {
      saveCloudProjectMock(project);
      status("Project synced to cloud (mock).");
    }
  } else {
    queueDraftForSync(project);
    status("Offline draft queued for cloud sync.");
  }
};

$("cloudFlushBtn").onclick = () => {
  const count = flushDraftQueue();
  status(`Flushed ${count} queued draft(s).`);
};

$("saveRuntimeConfigBtn").onclick = () => {
  const clientId = $("cfgGoogleClientId").value.trim();
  const clientSecret = $("cfgGoogleClientSecret")?.value.trim() || "";
  if (clientSecret && clientSecret !== getRuntimeConfig().googleClientSecret) clearDriveToken();
  const cfg = setRuntimeConfig({
    enableOnlineModules: Boolean($("cfgEnableOnlineModules")?.checked),
    driveAutoSave: Boolean($("driveAutoSave")?.checked),
    cloudApiBaseUrl: $("cfgCloudApiUrl").value.trim(),
    conversionApiUrl: $("cfgConversionApiUrl").value.trim(),
    aiApiUrl: $("cfgAiApiUrl")?.value.trim() || "",
    authApiUrl: $("cfgAuthApiUrl").value.trim(),
    authToken: $("cfgAuthToken").value.trim(),
    googleClientId: clientId,
    googleClientSecret: clientSecret,
  });
  applyOnlineModuleState(cfg);
  updateAccountStatus();
  status(clientId ? "Client ID saved. Click Connect Google Drive." : "Runtime config saved.");
};

$("serviceHealthBtn").onclick = async () => {
  const cfg = getRuntimeConfig();
  const lines = [];
  lines.push("Running service health checks...");
  $("serviceHealthOutput").textContent = lines.join("\n");

  const authBase = cfg.authApiUrl.replace(/\/$/, "");
  const cloudBase = cfg.cloudApiBaseUrl.replace(/\/$/, "");

  const checks = await runTask("serviceHealth", async (update) => {
    const results = [];
    update({ progress: 20, message: "Checking auth endpoint..." });
    results.push({
      name: "auth/email-login",
      ...(await probeEndpoint(authBase ? `${authBase}/email-login` : "", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "healthcheck@example.com" }),
      })),
    });
    update({ progress: 45, message: "Checking auth/google-login..." });
    results.push({
      name: "auth/google-login",
      ...(await probeEndpoint(authBase ? `${authBase}/google-login` : "", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: "healthcheck-token" }),
      })),
    });
    update({ progress: 70, message: "Checking conversion endpoint..." });
    results.push({
      name: "conversion",
      ...(await probeEndpoint(cfg.conversionApiUrl || "", { method: "OPTIONS" })),
    });
    update({ progress: 90, message: "Checking cloud projects endpoint..." });
    results.push({
      name: "cloud/projects",
      ...(await probeEndpoint(cloudBase ? `${cloudBase}/projects` : "", { method: "OPTIONS" })),
    });
    return results;
  });

  const summary = checks.map((c) => `${c.ok ? "PASS" : "FAIL"} ${c.name}: ${c.detail}`);
  $("serviceHealthOutput").textContent = summary.join("\n");
  const failed = checks.filter((c) => !c.ok).length;
  status(failed ? `Health check completed with ${failed} failure(s).` : "All configured services responded successfully.");
};

$("makeSigBtn").onclick = openSignatureModal;
$("phoneDrawBtn").onclick = async () => {
  try {
    await openPhoneDrawSession();
  } catch (error) {
    handleError(error, "Could not start Phone Draw.");
  }
};
$("phoneDrawCopyBtn").onclick = () => {
  copyPhoneDrawUrl()
    .then(() => status("Phone Draw link copied."))
    .catch(() => status("Could not copy link — select it manually."));
};
$("phoneDrawCancelBtn").onclick = () => {
  closePhoneDrawSession();
  status("Phone Draw cancelled.");
};
$("phoneDrawUseSigBtn").onclick = () => {
  const dataUrl = getImageDataUrl();
  if (!dataUrl) {
    status("No drawing received yet — wait for the phone sync.");
    return;
  }
  state.savedSignature = dataUrl;
  localStorage.setItem("chromeLikePdf.signature", state.savedSignature);
  closePhoneDrawSession();
  setCurrentTool("signature");
  status("Signature saved from phone. Click the PDF to place it.");
};
$("phoneDrawPlaceBtn").onclick = () => {
  const dataUrl = getImageDataUrl();
  if (!dataUrl) {
    status("No drawing received yet — wait for the phone sync.");
    return;
  }
  if (!state.pdfDoc || !state.pageInfo.length) {
    status("Open a PDF first.");
    return;
  }
  const page = getVisiblePage() || state.pageInfo[0]?.page || 1;
  const info = state.pageInfo.find((p) => p.page === page) || state.pageInfo[0];
  const w = Math.min(280, info.width * 0.45);
  const h = Math.min(140, info.height * 0.22);
  const x = Math.max(12, (info.width - w) / 2);
  const y = Math.max(12, (info.height - h) / 2);
  executeCommand({
    type: "add",
    annotation: { id: uid(), type: "signature", page, x, y, w, h, imageDataUrl: dataUrl },
  });
  closePhoneDrawSession();
  setCurrentTool("select");
  status(`Drawing placed on page ${page}.`);
};
$("watermarkBtn").onclick = () => openModal("watermarkModal");
$("compareCloseBtn").onclick = () => closeModal("compareModal");
$("shareDriveCloseBtn").onclick = () => closeModal("shareDriveModal");

$("compareRunBtn").onclick = () => {
  runTask("comparePdfs", async () => {
    const useOpen = Boolean($("compareUseOpenAsA")?.checked);
    let bytesA = null;
    let nameA = "A";
    if (useOpen) {
      if (!state.pdfBytes) throw new Error("Open a PDF first, or uncheck “Use open PDF as A” and pick file A.");
      bytesA = state.pdfBytes.slice(0);
      nameA = state.pdfName || "open.pdf";
    } else {
      const fileA = $("compareFileA")?.files?.[0];
      if (!fileA) throw new Error("Choose PDF A.");
      bytesA = await fileA.arrayBuffer();
      nameA = fileA.name;
    }
    const fileB = $("compareFileB")?.files?.[0];
    if (!fileB) throw new Error("Choose PDF B.");
    const bytesB = await fileB.arrayBuffer();
    const pageHint = state.pdfDoc?.numPages || 0;
    if (!confirmHeavyIfNeeded("compare", { pageCount: pageHint })) {
      throw new Error("Compare cancelled.");
    }
    $("compareSummary").textContent = `Comparing ${nameA} vs ${fileB.name}…`;
    $("compareResults").innerHTML = "";
    const result = await comparePdfs(bytesA, bytesB, {
      scale: 1.1,
      ...(useOpen && state.pdfPassword ? { passwordA: state.pdfPassword } : {}),
      onProgress: ({ message }) => {
        $("compareSummary").textContent = message || "";
      },
    });
    $("compareSummary").textContent = result.summary;
    const host = $("compareResults");
    host.innerHTML = "";
    for (const page of result.pages) {
      const row = document.createElement("div");
      row.className = "comparePageRow";
      const title = document.createElement("h4");
      title.textContent = page.missing
        ? `Page ${page.page} — missing in PDF ${page.missing}`
        : `Page ${page.page} — ${page.changedPct}% changed${page.sizeMismatch ? " (size-normalized)" : ""}`;
      row.append(title);
      if (!page.missing && page.canvasA && page.canvasB && page.diffCanvas) {
        const grid = document.createElement("div");
        grid.className = "compareCanvases";
        const figures = [
          ["A", page.canvasA],
          ["B", page.canvasB],
          ["Diff", page.diffCanvas],
        ];
        for (const [label, canvas] of figures) {
          const fig = document.createElement("figure");
          const cap = document.createElement("figcaption");
          cap.textContent = label;
          fig.append(cap, canvas);
          grid.append(fig);
        }
        row.append(grid);
      }
      host.append(row);
    }
    return result;
  })
    .then(() => status("Compare finished."))
    .catch((error) => handleError(error, "Compare failed."));
};

$("shareDriveRunBtn").onclick = () => {
  runTask("driveShare", async () => {
    if (!isDriveConnected()) throw new Error("Connect Google Drive in Account first.");
    if (!state.pdfBytes) throw new Error("Open a PDF first.");
    const saved = await saveCurrentPdfToDrive({ quiet: true });
    const fileId = saved?.pdfFileId || state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId;
    if (!fileId) throw new Error("Save to Drive failed — no file id.");
    const role = $("shareDriveRole")?.value || "reader";
    const meta = await shareDriveFile(fileId, { role });
    if ($("shareDriveLinkInput")) $("shareDriveLinkInput").value = meta.webViewLink || "";
    if ($("shareDriveLinkMsg")) {
      $("shareDriveLinkMsg").textContent = `Shared “${meta.name || "PDF"}” — anyone with the link can ${role === "writer" ? "edit" : "view"}.`;
    }
    return meta;
  })
    .then((meta) => status(`Share link ready: ${meta.webViewLink}`))
    .catch((error) => handleError(error, "Drive share failed."));
};

$("shareDriveCopyBtn").onclick = async () => {
  const link = $("shareDriveLinkInput")?.value?.trim();
  if (!link) return status("No share link yet — click Save & Share first.");
  try {
    await navigator.clipboard.writeText(link);
    status("Share link copied.");
  } catch {
    $("shareDriveLinkInput").select();
    status("Select the link and copy manually (Ctrl+C).");
  }
};
$("watermarkCancelBtn").onclick = () => closeModal("watermarkModal");
$("watermarkApplyBtn").onclick = () => {
  if (!state.pdfDoc || !state.pageInfo.length) return status("Open a PDF first.");
  const text = ($("watermarkTextInput")?.value || "CONFIDENTIAL").trim() || "CONFIDENTIAL";
  const opacity = Math.max(0.05, Math.min(0.8, Number($("watermarkOpacity")?.value) || 0.18));
  const angle = Number($("watermarkAngle")?.value);
  const fontSizeLayout = Math.max(18, Math.min(120, Number($("watermarkSize")?.value) || 48));
  const z = Math.max(state.zoom, 0.01);
  const fontSize = layoutToPage(fontSizeLayout, z);
  pushHistory();
  for (const info of state.pageInfo) {
    const pw = info.width / z;
    const ph = info.height / z;
    const w = Math.max(180 / z, pw * 0.72);
    const h = Math.max(80 / z, fontSize * 2.2);
    state.annotations.push(
      cleanAnnotation({
        id: uid(),
        type: "watermark",
        page: info.page,
        x: (pw - w) / 2,
        y: (ph - h) / 2,
        w,
        h,
        text,
        color: colorInput.value || "#111827",
        opacity,
        angle: Number.isFinite(angle) ? angle : -32,
        fontSize,
      }),
    );
  }
  sanitizeAllAnnotations();
  scheduleRenderAnnotations();
  closeModal("watermarkModal");
  persistSession().catch(() => {});
  status(`Watermark added to ${state.pageInfo.length} page(s).`);
};
$("cancelSigBtn").onclick = () => ($("sigModal").style.display = "none");
$("clearSigBtn").onclick = () => {
  if (state.signatureMode === "draw") {
    sigCtx.clearRect(0, 0, sigPad.width, sigPad.height);
    state.sigHasInk = false;
  } else if (state.signatureMode === "upload") {
    state.uploadedSignatureDataUrl = "";
    const preview = $("sigUploadPreview");
    if (preview) {
      preview.src = "";
      preview.classList.add("hidden");
    }
    if ($("sigUploadInput")) $("sigUploadInput").value = "";
  } else {
    sigTypeInput.value = "";
    drawTypedSignaturePreview();
  }
};
$("saveSigBtn").onclick = () => {
  if (state.signatureMode === "draw") {
    if (!state.sigHasInk) {
      status("Draw a signature first, or switch to Type / Upload.");
      return;
    }
    state.savedSignature = sigPad.toDataURL("image/png");
  } else if (state.signatureMode === "upload") {
    if (!state.uploadedSignatureDataUrl) {
      status("Upload a signature image first.");
      return;
    }
    state.savedSignature = state.uploadedSignatureDataUrl;
  } else {
    if (!sigTypeInput.value.trim()) {
      status("Type a name for the signature first.");
      return;
    }
    state.savedSignature = saveTypedSignature();
  }
  localStorage.setItem("chromeLikePdf.signature", state.savedSignature);
  $("sigModal").style.display = "none";
  setCurrentTool("signature");
  status("Signature saved. Click the PDF to place it.");
};
$("sigModeDrawBtn").onclick = () => setSignatureMode("draw");
$("sigModeTypeBtn").onclick = () => setSignatureMode("type");
$("sigModeUploadBtn").onclick = () => setSignatureMode("upload");
$("sigUploadInput").onchange = async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    state.uploadedSignatureDataUrl = await readFileAsDataUrl(file);
    const preview = $("sigUploadPreview");
    if (preview) {
      preview.src = state.uploadedSignatureDataUrl;
      preview.classList.remove("hidden");
    }
    status("Signature image loaded. Click Save Signature.");
  } catch (error) {
    handleError(error, "Could not read signature image.");
  }
};
$("imageFileInput").onchange = async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    state.savedImage = await readFileAsDataUrl(file);
    localStorage.setItem("chromeLikePdf.imageStamp", state.savedImage);
    setCurrentTool("image");
    status("Image ready. Click the PDF to place it.");
  } catch (error) {
    handleError(error, "Could not read image file.");
  }
};
sigTypeInput.oninput = drawTypedSignaturePreview;
sigFontSelect.onchange = drawTypedSignaturePreview;

let sigDrawing = false;
let sigLast = null;
resizeSignaturePad();
window.addEventListener("resize", () => {
  resizeSignaturePad();
  drawTypedSignaturePreview();
  scheduleViewerLayoutSync();
});
function bindSigPadDrawing() {
  let activePid = null;
  let baseWidth = 2.2;
  sigPad.addEventListener("pointerdown", (event) => {
    if (!shouldAcceptInkPointer(event)) return;
    if (event.pointerType === "pen") notePenPointerDown(event.pointerId);
    event.preventDefault();
    sigDrawing = true;
    activePid = event.pointerId;
    baseWidth = 2.2;
    try {
      sigPad.setPointerCapture(activePid);
    } catch {
      /* ignore */
    }
    sigLast = inkPointFromEvent(event, sigPad);
    const w = strokeWidthForPressure(baseWidth, sigLast.p);
    sigCtx.beginPath();
    sigCtx.fillStyle = "#111827";
    sigCtx.arc(sigLast.x, sigLast.y, w / 2, 0, Math.PI * 2);
    sigCtx.fill();
    state.sigHasInk = true;
  });
  sigPad.addEventListener("pointermove", (event) => {
    if (!sigDrawing || sigLast == null) return;
    if (!shouldAcceptInkPointer(event, { activePointerId: activePid })) return;
    if (event.pointerType === "pen") notePenActivity();
    const point = inkPointFromEvent(event, sigPad);
    sigCtx.beginPath();
    sigCtx.strokeStyle = "#111827";
    sigCtx.lineCap = "round";
    sigCtx.lineJoin = "round";
    sigCtx.lineWidth = strokeWidthForPressure(baseWidth, point.p);
    sigCtx.moveTo(sigLast.x, sigLast.y);
    sigCtx.lineTo(point.x, point.y);
    sigCtx.stroke();
    sigLast = point;
    state.sigHasInk = true;
  });
  function endSigStroke(event) {
    if (event.pointerId !== activePid) return;
    if (event.pointerType === "pen") notePenPointerUp(event.pointerId);
    sigDrawing = false;
    sigLast = null;
    activePid = null;
    try {
      sigPad.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  }
  sigPad.addEventListener("pointerup", endSigStroke);
  sigPad.addEventListener("pointercancel", endSigStroke);
}
bindSigPadDrawing();

function maybeApplyHighlightFromSelection() {
  if (state.tool === "highlight") addHighlightsFromSelection();
  else if (state.tool === "changetext") addChangeTextFromSelection();
}

viewer.addEventListener("mouseup", maybeApplyHighlightFromSelection);
viewer.addEventListener("pointerup", maybeApplyHighlightFromSelection);

interactiveZoomController = attachInteractiveZoom({
  viewer,
  pagesEl,
  getZoom: () => state.zoom,
  settleZoom: async (z, focal) => {
    await settleZoomTo(z, { focal });
  },
  getTool: () => state.tool,
  isPdfLoaded: () => Boolean(state.pdfDoc) && !isBoardMode(),
});
if (window.pdfEditorZoom) {
  window.pdfEditorZoom.beginInteractiveZoom = () => interactiveZoomController?.beginInteractiveZoom?.();
  window.pdfEditorZoom.commitInteractiveZoom = () => interactiveZoomController?.commitInteractiveZoom?.();
  window.pdfEditorZoom.settleZoom = (z, focal) => settleZoomTo(z, { focal });
}

document.addEventListener("keydown", (event) => {
  // Home covers the document; undo, find and delete must not act on it unseen.
  if (state.libraryVisible) return;
  const editing = document.activeElement?.isContentEditable;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) {
    if (editing) return; // let the browser undo typing inside notes/text
    event.preventDefault();
    cancelActiveInkGesture();
    undoState();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "y" || (event.shiftKey && event.key.toLowerCase() === "z"))) {
    if (editing) return;
    event.preventDefault();
    cancelActiveInkGesture();
    redoState();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
    event.preventDefault();
    searchInput.focus();
  }
  if (!editing && (event.key === "Delete" || event.key === "Backspace")) {
    if (isBoardMode()) {
      if (boardDeleteSelected()) event.preventDefault();
      return;
    }
    if (state.selectedId) executeCommand({ type: "removeById", id: state.selectedId });
  }
});

async function initOcrButtons() {
  const readiness = await ensureOfflineOcrReady();
  if (!readiness.ready) {
    const msg = readiness.hasTextDetector
      ? "OCR unavailable."
      : `OCR offline assets missing: ${readiness.missing.join(", ")}`;
    $("ocrPageBtn").disabled = true;
    $("ocrAllBtn").disabled = true;
    $("ocrPageBtn").title = msg;
    $("ocrAllBtn").title = msg;
    status(msg);
    return;
  }
  wireOcrButtons({
    ocrPageBtn: $("ocrPageBtn"),
    ocrAllBtn: $("ocrAllBtn"),
    ocrCancelBtn: $("ocrCancelBtn"),
    getOcrLang: () => $("ocrLangSelect")?.value || "eng",
    status,
    getPdfLoaded: () => Boolean(state.pdfDoc),
    getPdfDoc: () => state.pdfDoc,
    getVisiblePage: () => getVisiblePage(),
    confirmBeforeAll: async (pageCount) =>
      confirmHeavyIfNeeded("ocrAll", { pageCount }),
    onOcrResult: (page, text) => {
      upsertOcrText(page, text);
    },
    onBeforeRun: () => {
      editorOcrRunning = true;
      $("ocrPageBtn").classList.add("active");
      $("ocrAllBtn").classList.add("active");
    },
    onAfterRun: () => {
      editorOcrRunning = false;
      $("ocrPageBtn").classList.remove("active");
      $("ocrAllBtn").classList.remove("active");
    },
  });
}

setupDropZone();
wireViewerImagePaste();
wireViewerPan();
initDeviceProfile();
bindViewerLayoutSync();
bindPageZoomLock();
applyCapabilityUi();
let lastDrawerSidebarMode = isDrawerSidebarMode();
onDeviceProfileChange(() => {
  applyCapabilityUi();
  const drawerNow = isDrawerSidebarMode();
  if (drawerNow && !lastDrawerSidebarMode) {
    // Entering drawer (narrow/tablet): don't leave an overlay covering the canvas.
    setSidebarOpen(false, { persist: false });
  } else if (!drawerNow && lastDrawerSidebarMode) {
    // Leaving drawer: open docked sidebar instead of staying collapsed.
    setSidebarOpen(true, { persist: false });
  } else if (!drawerNow) {
    setSidebarOpen(readSidebarPref(), { persist: false });
  } else {
    syncSidebarEdgeChrome();
  }
  lastDrawerSidebarMode = drawerNow;
  scheduleViewerLayoutSync();
});
const showDevMock =
  /(?:\?|&)dev=1(?:&|$)/.test(location.search) || localStorage.getItem("chromeLikePdf.devTools") === "1";
if (showDevMock && $("devMockSignInRow")) {
  $("devMockSignInRow").style.display = "";
}
initOcrButtons().catch(() => {});
setSignatureMode("draw");
syncZoomSelect();
renderTaskList();
subscribeTasks(renderTaskList);
updateAccountStatus();
resumeDriveSession()
  .then(() => {
    updateAccountStatus();
    if (isDriveConnected()) {
      // quiet: never auto-launch Google OAuth from boot
      refreshDriveLibraryViews({ quiet: true }).catch(() => {});
    }
  })
  .catch(() => {});
$("protectSupportMsg").textContent = getSecuritySupportMessage();
const runtimeCfg = getRuntimeConfig();
$("cfgCloudApiUrl").value = runtimeCfg.cloudApiBaseUrl || "";
$("cfgConversionApiUrl").value = runtimeCfg.conversionApiUrl || "";
if ($("cfgAiApiUrl")) $("cfgAiApiUrl").value = runtimeCfg.aiApiUrl || "";
$("cfgAuthApiUrl").value = runtimeCfg.authApiUrl || "";
$("cfgAuthToken").value = runtimeCfg.authToken || "";
$("cfgGoogleClientId").value = runtimeCfg.googleClientId || "";
if ($("cfgGoogleClientSecret")) $("cfgGoogleClientSecret").value = runtimeCfg.googleClientSecret || "";
if ($("cfgGoogleClientSecretRow") && !window.electronAPI?.startGoogleOAuth) $("cfgGoogleClientSecretRow").hidden = true;
if ($("cfgEnableOnlineModules")) $("cfgEnableOnlineModules").checked = Boolean(runtimeCfg.enableOnlineModules);
if ($("driveAutoSave")) $("driveAutoSave").checked = Boolean(runtimeCfg.driveAutoSave);
applyOnlineModuleState(runtimeCfg);
window.addEventListener("online", () => applyOnlineModuleState(getRuntimeConfig()));
window.addEventListener("offline", () => applyOnlineModuleState(getRuntimeConfig()));
if (!isFeatureEnabled("aiEnabled")) $("aiBtn").disabled = true;
// Account / Drive is always available so users can paste a Client ID.

window.addEventListener("beforeunload", (event) => {
  if (!state.dirty && !isBoardDirty()) return;
  event.preventDefault();
  event.returnValue = "";
});

async function startNewBoard() {
  try {
    if (state.pdfDoc || state.pdfBytes) {
      const ok = !state.dirty || window.confirm("Leave the current PDF and open a blank board?");
      if (!ok) return;
    }
    if (isBoardMode() && isBoardDirty()) {
      const ok = window.confirm("Replace the current board with a new blank board?");
      if (!ok) return;
    }
    if (isBoardMode()) await exitBoardMode({ clearSession: false });
    closeSingleDocumentForBoard();
    hideDriveLibraryView();
    setMoreMenuOpen(false);
    await enterBoardMode({ name: "Untitled board" });
  } catch (error) {
    handleError(error, "Could not open board.");
  }
}

function closeSingleDocumentForBoard() {
  state.pdfBytes = null;
  state.pdfDoc = null;
  state.annotations = [];
  pagesEl.innerHTML = "";
  thumbsEl.innerHTML = "";
  destroyPageVirtualizer();
  void destroyViewerBackend();
}

/** Home → board: adds a local PDF to the open board, else the last board on this device, else a new one. */
async function addHomeFileToBoard(root, file) {
  const bytes = file.cloud?.id ? await downloadDriveFile(file.cloud.id) : await readRootFile(root, file.rel, { interactive: true });
  if (!isBoardMode()) {
    if (state.pdfDoc || state.pdfBytes) {
      if (state.dirty && !window.confirm(`Leave “${state.pdfName || "the current PDF"}” and add “${file.name}” to your board?`)) return;
      closeSingleDocumentForBoard();
    }
    const meta = peekBoardSessionMeta();
    const saved = meta?.columns?.length ? await loadBoardSession() : null;
    hideDriveLibraryView();
    await enterBoardMode(saved?.columns?.length ? { restore: saved } : { name: "Untitled board" });
  } else {
    hideDriveLibraryView();
  }
  await addPdfBytes(file.name, bytes);
}

$("newBoardBtn")?.addEventListener("click", () => startNewBoard());
$("boardToolbarBtn")?.addEventListener("click", () => startNewBoard());

initBoardController({
  getTool: () => state.tool,
  getColor: () => colorInput?.value || "#111827",
  getSize: () => {
    if (state.tool === "draw") return resolveDrawStrokeSize();
    return Number(sizeInput?.value) || inkSizeByRole.text || 16;
  },
  getSignature: () => state.savedSignature || "",
  getSavedImage: () => state.savedImage || "",
  status,
  handleError,
  sha256,
  scheduleDriveSave: () => scheduleDriveAutoSave(),
  hideSingleDoc: () => {
    emptyEl.classList.add("hidden");
    pagesEl.classList.add("hidden");
    state.libraryVisible = false;
  },
  showSingleDoc: () => {
    pagesEl.classList.remove("hidden");
  },
  setFileNameLabel: (name) => {
    const el = $("fileNameLabel");
    if (el) {
      el.textContent = name || "Untitled board";
      el.title = name || "Untitled board";
    }
  },
  onEntered: () => {
    $("docOpsBtn") && ($("docOpsBtn").disabled = true);
    $("compareBtn") && ($("compareBtn").disabled = true);
    $("presentBtn") && ($("presentBtn").disabled = true);
    $("twoPageBtn") && ($("twoPageBtn").disabled = true);
    syncLibrarySidebarVisibility();
    applySidebarForDocumentSurface();
    status("Board — scroll to move · Ctrl+scroll or +/− to zoom · Space/Hand drag · Save = PDF");
  },
  onExited: () => {
    $("docOpsBtn") && ($("docOpsBtn").disabled = false);
    $("compareBtn") && ($("compareBtn").disabled = false);
    $("presentBtn") && ($("presentBtn").disabled = false);
    $("twoPageBtn") && ($("twoPageBtn").disabled = false);
    syncLibrarySidebarVisibility();
  },
});

if (window.electronAPI?.onOpenPdfPath && window.electronAPI?.readPdfFile) {
  window.electronAPI.onOpenPdfPath(async (filePath) => {
    try {
      const read = await window.electronAPI.readPdfFile(filePath);
      await openDocumentFromElectronRead(read, filePath);
    } catch (error) {
      handleError(error, "Failed to open file from association / Open with.");
    }
  });
  window.electronAPI.notifyReady?.().catch(() => {});
}
if (window.electronAPI?.onConfirmCloseIfDirty) {
  window.electronAPI.onConfirmCloseIfDirty(() => {
    if (!state.dirty && !isBoardDirty()) {
      window.electronAPI.answerConfirmClose(true);
      return;
    }
    const ok = window.confirm("You have unsaved changes. Close anyway?");
    window.electronAPI.answerConfirmClose(ok);
  });
}

initHomeBrowser();

restoreLastSession().then(async (restored) => {
  updateFileNameLabel();
  if (restored) {
    hideDriveLibraryView();
    status("Restored last session.");
    return;
  }
  try {
    const boardRestored = await tryRestoreBoardSession();
    if (boardRestored) {
      status("Restored board session.");
      return;
    }
  } catch (error) {
    console.warn("Board restore failed", error);
  }
  showDriveLibraryView({ refresh: true });
}).catch(() => {
  showDriveLibraryView({ refresh: true });
});

// Additive UI chrome (More menu, ink label, Doc Ops rail, sidebar DnD)
updateInkToolChrome(state.tool);
colorInput?.addEventListener("input", () => syncLinkedInkControls("main"));
colorInput?.addEventListener("change", () => syncLinkedInkControls("main"));
sizeInput?.addEventListener("input", () => syncLinkedInkControls("main"));
sizeInput?.addEventListener("change", () => syncLinkedInkControls("main"));
colorMoreInput?.addEventListener("input", () => syncLinkedInkControls("more"));
colorMoreInput?.addEventListener("change", () => syncLinkedInkControls("more"));
sizeMoreInput?.addEventListener("input", () => syncLinkedInkControls("more"));
sizeMoreInput?.addEventListener("change", () => syncLinkedInkControls("more"));
$("moreBtn")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const menu = $("moreMenu");
  setMoreMenuOpen(!menu?.classList.contains("open"));
});
document.addEventListener("click", (e) => {
  const wrap = e.target.closest?.(".more-wrap");
  if (!wrap) setMoreMenuOpen(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setMoreMenuOpen(false);
    setShapeMenuOpen(false);
    setToolsMenuOpen(false);
    setViewMenuOpen(false);
  }
});
initToolbarItems();
applyToolbarPins();
$("toolsMoreBtn")?.addEventListener("click", () => setToolsMenuOpen(Boolean($("toolsMenu")?.hidden)));
$("viewMenuBtn")?.addEventListener("click", () => setViewMenuOpen(Boolean($("viewMenu")?.hidden)));
$("toolsMenu")?.addEventListener("click", (e) => {
  if (e.target.closest?.("#toolsMenuList > button")) setToolsMenuOpen(false);
});
$("viewMenu")?.addEventListener("click", (e) => {
  if (e.target.closest?.(".tbMenuRow")) setViewMenuOpen(false);
});
$("toolsCustomizeBtn")?.addEventListener("click", () => setToolsCustomizing(true));
$("toolsCustomizeDoneBtn")?.addEventListener("click", () => setToolsMenuOpen(false));
$("toolsCustomizeResetBtn")?.addEventListener("click", () => {
  pinnedTools = new Set(DEFAULT_PINNED_TOOLS);
  savePinnedTools();
  renderToolsCustomizeList();
  applyToolbarPins();
});
document.addEventListener("pointerdown", (e) => {
  if (!$("toolsMenu")?.hidden && !e.target.closest?.("#toolsMenu, #toolsMoreBtn")) setToolsMenuOpen(false);
  if (!$("viewMenu")?.hidden && !e.target.closest?.("#viewMenu, #viewMenuBtn")) setViewMenuOpen(false);
});
try {
  const savedShape = localStorage.getItem(SHAPE_KIND_STORAGE_KEY);
  if (savedShape) setShapeKind(savedShape);
} catch {
  /* ignore */
}
$("shapeMenu")?.addEventListener("click", (e) => {
  const item = e.target.closest?.("[data-shape]");
  if (!item) return;
  setShapeKind(item.dataset.shape);
  if (state.tool !== "shape") setCurrentTool("shape");
  setShapeMenuOpen(false);
});
document.addEventListener("pointerdown", (e) => {
  if ($("shapeMenu")?.hidden) return;
  if (e.target.closest?.("#shapeMenu, #shapeToolBtn")) return;
  setShapeMenuOpen(false);
});
window.addEventListener("resize", () => {
  setShapeMenuOpen(false);
  setMoreMenuOpen(false);
  setToolsMenuOpen(false);
  setViewMenuOpen(false);
});
$("toolbar")?.querySelector(".toolbar-left")?.addEventListener(
  "scroll",
  () => {
    setShapeMenuOpen(false);
    setToolsMenuOpen(false);
    setViewMenuOpen(false);
  },
  { passive: true },
);
$("moreMenu")?.addEventListener("click", (e) => {
  const row = e.target.closest?.(".menu-row, button.menu-row, label.menu-row");
  if (row) setTimeout(() => setMoreMenuOpen(false), 0);
});
document.querySelectorAll(".docOpsRailBtn").forEach((btn) => {
  btn.addEventListener("click", () => setDocOpsSection(btn.dataset.docopsSection || "reorder"));
});
$("docOpsInsertBlankCard")?.addEventListener("click", () => {
  $("docOpsBlankAfterBtn")?.click();
});
wireSidebarThumbReorder();
updateFileNameLabel();

window.__pdfEditorBooted = true;
setDebugStage("boot:complete");

