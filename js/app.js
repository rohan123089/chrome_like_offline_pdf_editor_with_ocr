import { setFeatureFlag, isFeatureEnabled } from "./core/featureFlags.js";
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
import { requireConsent, runAiAction } from "./core/ai.js";
import { getCurrentAccount, signInMock, signOut, saveCloudProjectMock, queueDraftForSync, flushDraftQueue, makeCloudSyncAdapter } from "./core/accountSync.js";
import { getRuntimeConfig, setRuntimeConfig } from "./core/runtimeConfig.js";
import {
  canUseGoogleDrive,
  clearDriveSession,
  connectGoogleDrive,
  ensureAccessToken,
  resumeDriveSession,
  getDriveAccount,
  getLinkForFingerprint,
  isDriveConnected,
  listDriveDocuments,
  listDriveBoards,
  openDriveDocument,
  openBoardFromDrive,
  savePdfBundleToDrive,
  saveBoardBundleToDrive,
  shareDriveFile,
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
  getActiveColumnForExport,
  flushBoardPersist,
  zoomActiveBoardColumn,
  setActiveBoardColumnZoom,
} from "./board/boardController.js";
import { initDeviceProfile, onDeviceProfileChange, getDeviceProfile } from "./deviceProfile.js";
import { applyCapabilityUi, confirmHeavyIfNeeded } from "./capabilities.js";
import { attachInteractiveZoom } from "./interactiveZoom.js";
import {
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
  resolveMostVisiblePage,
} from "./core/viewerUx.js";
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
import { peekBoardSessionMeta, loadBoardSession, markLastSessionLibrary } from "./board/boardSession.js";

const SIDEBAR_PREF_KEY = "pdfEditor.sidebarOpen";

const state = {
  pdfBytes: null,
  pdfName: "",
  pdfFingerprint: "",
  pdfPassword: "",
  pdfDoc: null,
  pageInfo: [],
  pageTextCache: [],
  annotations: [],
  selectedId: null,
  tool: "select",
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
  driveDocs: [],
  driveBoards: [],
  driveLibraryQuery: "",
  libraryVisible: true,
};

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
const inkSizeByRole = { draw: 3, text: 16 };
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
/** @type {null | { cancel: () => void }} */
let activePageRenderTask = null;

function cancelActivePageRender() {
  if (!activePageRenderTask) return;
  try {
    activePageRenderTask.cancel();
  } catch {
    /* ignore */
  }
  activePageRenderTask = null;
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
  const drawLike = state.tool === "draw";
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
  if (tool === "draw") inkSizeByRole.draw = n;
  else if (tool === "text" || tool === "note" || tool === "changetext") inkSizeByRole.text = n;
  syncInkSizeLabel();
}

function applyInkSizeForTool(tool) {
  if (!sizeInput) return;
  if (tool === "draw") sizeInput.value = String(inkSizeByRole.draw);
  else if (tool === "text" || tool === "note" || tool === "changetext") sizeInput.value = String(inkSizeByRole.text);
  syncLinkedInkControls("main");
}

function updateInkToolChrome(tool) {
  const inkTools = new Set(["draw", "text", "note", "highlight", "changetext"]);
  document.body.classList.toggle("ink-tool-active", inkTools.has(tool));
  applyInkSizeForTool(tool);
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

function selectAnnotation(id) {
  state.selectedId = id;
  pruneEmptyTextAnnotations({ keepSelected: true });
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
  state.annotations = [];
  state.selectedId = null;
  state.history = [];
  state.redoStack = [];
  state.pageInfo = [];
  state.pageTextCache = [];
  state.pdfPassword = "";
  state.pendingFocusAnnId = null;
  state.dirty = false;
  state.zoom = 1.5;
  state.viewerFitMode = "width";
  docOpsOrder = [];
  docOpsSelected.clear();
  docOpsAnchorSlot = null;
}

function setCurrentTool(tool) {
  cancelActiveInkGesture();
  state.tool = tool;
  document.querySelectorAll(".tool").forEach((button) => {
    button.classList.toggle("active", button.dataset.tool === tool);
  });
  applyPointerMode();
  updateInkToolChrome(tool);
  if (tool === "image" && !state.savedImage) {
    status("Image tool: pick an image, then click the PDF to place it.");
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
  root.querySelectorAll(".overlay").forEach((overlay) => {
    overlay.style.pointerEvents = allowTextSelection ? "none" : "auto";
    overlay.style.touchAction = touchAction;
    overlay.style.cursor = dragRectTools.has(state.tool) ? "crosshair" : "";
  });
  root.querySelectorAll(".textLayer").forEach((layer) => {
    layer.style.pointerEvents = allowTextSelection ? "auto" : "none";
    layer.classList.toggle("changetextMode", state.tool === "changetext");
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
  const shells = [...(pagesEl?.querySelectorAll(".pageShell") || [])];
  if (!shells.length || !viewer) return 1;
  const vRect = viewer.getBoundingClientRect();
  const entries = shells.map((shell) => {
    const r = shell.getBoundingClientRect();
    return { page: Number(shell.dataset.page), top: r.top, bottom: r.bottom };
  });
  return resolveMostVisiblePage(entries, vRect.top, vRect.bottom);
}

function scrollToPage(page, smooth = true) {
  const shell = pagesEl?.querySelector(`.pageShell[data-page="${page}"]`)
    || document.querySelector(`#pages .pageShell[data-page="${page}"]`);
  if (!shell) return;
  const profile = getDeviceProfile();
  const useSmooth = Boolean(smooth) && shouldUseSmoothScroll(profile);
  shell.scrollIntoView({ behavior: useSmooth ? "smooth" : "instant", block: "start" });
  if (profile.isNarrow || profile.isTabletLike || profile.isPhoneLike) setSidebarOpen(false);
  scheduleActiveThumbSync();
}

/** Reset vertical scroll and center the page(s) horizontally in the viewer. */
function centerViewerOnOpen() {
  if (!viewer) return;
  viewer.scrollTop = 0;
  requestAnimationFrame(() => {
    if (!viewer) return;
    viewer.scrollLeft = computeCenteredScrollLeft(viewer.scrollWidth, viewer.clientWidth);
  });
}

/** Keep the page centered horizontally after the viewer width changes. */
function centerViewerHorizontally() {
  if (!viewer) return;
  const apply = () => {
    if (!viewer) return;
    viewer.scrollLeft = computeCenteredScrollLeft(viewer.scrollWidth, viewer.clientWidth);
  };
  apply();
  requestAnimationFrame(apply);
}

let viewerLayoutSyncRaf = 0;
let viewerLayoutSyncTimer = 0;
let viewerLayoutSyncRunning = false;
let viewerLayoutSyncQueued = false;
let suppressViewerLayoutSync = false;

/**
 * After sidebar / window / presentation size changes: re-fit when in fit mode,
 * otherwise re-center horizontally and preserve vertical scroll position.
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
    centerViewerHorizontally();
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
    // Instant horizontal recenter for sidebar / resize; debounce expensive re-fits.
    if (state.viewerFitMode === "manual") {
      centerViewerHorizontally();
      return;
    }
    centerViewerHorizontally();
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

function inkPointFromEvent(event, target) {
  const { x, y } = pointFromEvent(event, target);
  const p = normalizePressure(event);
  const tilt = tiltWidthBoost(event);
  // Bake a small tilt influence into stored pressure so export/render stay simple.
  const boosted = Math.min(1, p + tilt * 0.5);
  return { x, y, p: boosted };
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
  root.querySelectorAll(".overlay").forEach((overlay) => {
    overlay.innerHTML = "";
  });
  for (const annotation of state.annotations) {
    const overlay = root.querySelector(`.overlay[data-page="${annotation.page}"]`);
    if (!overlay) continue;
    const el = document.createElement("div");
    el.className = `ann ${annotation.type}${annotation.id === state.selectedId ? " selected" : ""}`;
    el.dataset.id = annotation.id;
    Object.assign(el.style, {
      left: `${annotation.x}px`,
      top: `${annotation.y}px`,
      width: `${annotation.w}px`,
      height: `${annotation.h}px`,
    });
    if (annotation.type === "text" || annotation.type === "note" || annotation.type === "changetext") {
      el.textContent = annotation.text || "";
      el.style.color = annotation.color || "#111827";
      el.style.fontSize = `${annotation.fontSize || 16}px`;
      if (annotation.type === "changetext") {
        el.style.background = annotation.coverColor || "#ffffff";
      }
      const canEdit =
        annotation.id === state.selectedId &&
        (state.tool === "select" || state.tool === "text" || state.tool === "note" || state.tool === "changetext");
      if (canEdit) {
        el.contentEditable = "true";
      }
      el.onfocus = () => {
        el.dataset.textSnapshot = annotation.text || "";
      };
      el.oninput = () => {
        annotation.text = el.textContent || "";
        annotation.h = Math.max(annotation.h, el.offsetHeight);
      };
      el.onblur = () => {
        const next = (el.textContent || "").trim();
        const prev = el.dataset.textSnapshot ?? "";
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
    } else if (annotation.type === "highlight") {
      el.style.background = annotation.color || "#fff200";
      el.style.opacity = String(annotation.opacity ?? 0.38);
      // Highlights must stay clickable for erase/select; stay out of the way during text highlight.
      el.style.pointerEvents = state.tool === "highlight" || state.tool === "changetext" ? "none" : "auto";
    } else if (annotation.type === "redact") {
      el.style.background = annotation.color || "#111827";
      el.style.opacity = String(annotation.opacity ?? 1);
    } else if (annotation.type === "sticker") {
      const covered = annotation.covered !== false;
      el.classList.add(covered ? "covered" : "uncovered");
      el.title = covered ? "Click to reveal" : "Click to cover again";
      const cue = document.createElement("div");
      cue.className = "stickerCue";
      cue.textContent = covered
        ? (annotation.label || "Tap to reveal")
        : "Covered concept — click to hide";
      el.append(cue);
    } else if (annotation.type === "formtext") {
      el.textContent = annotation.text || "";
      el.style.fontSize = `${annotation.fontSize || 13}px`;
      const canEdit =
        annotation.id === state.selectedId &&
        (state.tool === "select" || state.tool === "formtext");
      if (canEdit) el.contentEditable = "true";
      el.onfocus = () => {
        el.dataset.textSnapshot = annotation.text || "";
      };
      el.oninput = () => {
        annotation.text = el.textContent || "";
      };
      el.onblur = () => {
        const next = el.textContent || "";
        const prev = el.dataset.textSnapshot ?? "";
        if (next !== prev) {
          annotation.text = prev;
          pushHistory();
          annotation.text = next;
        } else {
          annotation.text = next;
        }
        persistSession().catch(() => {});
      };
    } else if (annotation.type === "formcheck") {
      el.textContent = annotation.checked ? "✓" : "";
      el.title = "Click to toggle checkbox";
    } else if (annotation.type === "sigfield") {
      el.textContent = annotation.label || "Sign here";
    } else if (annotation.type === "watermark") {
      el.textContent = annotation.text || "WATERMARK";
      el.style.color = annotation.color || "#111827";
      el.style.opacity = String(annotation.opacity ?? 0.18);
      el.style.fontSize = `${annotation.fontSize || 48}px`;
      el.style.transform = `rotate(${annotation.angle || -32}deg)`;
      el.style.pointerEvents = annotation.id === state.selectedId ? "auto" : "none";
    } else if (annotation.type === "signature" || annotation.type === "image") {
      const image = document.createElement("img");
      image.src = annotation.imageDataUrl;
      el.append(image);
    } else if (annotation.type === "drawing") {
      renderAnnotationDrawing(annotation, el);
    }
    const resizeHandle = document.createElement("div");
    resizeHandle.className = "resize";
    el.append(resizeHandle);
    el.onclick = (event) => {
      event.stopPropagation();
      if (state.tool === "erase") {
        executeCommand({ type: "removeById", id: annotation.id });
        return;
      }
      if (annotation.type === "formcheck" && (state.tool === "select" || state.tool === "formcheck")) {
        executeCommand({ type: "updateById", id: annotation.id, patch: { checked: !annotation.checked } });
        persistSession().catch(() => {});
        return;
      }
      selectAnnotation(annotation.id);
    };
    el.addEventListener("pointerdown", (event) => beginMoveOrResize(event, annotation, resizeHandle));
    overlay.append(el);
    if (state.pendingFocusAnnId === annotation.id && el.contentEditable === "true") {
      state.pendingFocusAnnId = null;
      requestAnimationFrame(() => {
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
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

  if (state.tool === "erase") {
    const erased = new Set([annotation.id]);
    pushHistory();
    state.annotations = state.annotations.filter((a) => a.id !== annotation.id);
    if (state.selectedId === annotation.id) state.selectedId = null;
    scheduleRenderAnnotations();
    const pid = event.pointerId;
    function eraseMove(eventMove) {
      if (eventMove.pointerId !== pid) return;
      const hit = document.elementFromPoint(eventMove.clientX, eventMove.clientY)?.closest("#pages .ann");
      const id = hit?.dataset?.id;
      if (!id || erased.has(id)) return;
      erased.add(id);
      state.annotations = state.annotations.filter((a) => a.id !== id);
      if (state.selectedId === id) state.selectedId = null;
      scheduleRenderAnnotations();
    }
    function eraseStop(eventUp) {
      if (eventUp && eventUp.pointerId !== pid) return;
      window.removeEventListener("pointermove", eraseMove);
      window.removeEventListener("pointerup", eraseStop);
      window.removeEventListener("pointercancel", eraseStop);
      persistSession().catch(() => {});
    }
    window.addEventListener("pointermove", eraseMove);
    window.addEventListener("pointerup", eraseStop);
    window.addEventListener("pointercancel", eraseStop);
    return;
  }

  if (
    state.tool !== "select" &&
    state.tool !== "signature" &&
    state.tool !== "image" &&
    state.tool !== "formtext" &&
    state.tool !== "formcheck" &&
    state.tool !== "sigfield" &&
    state.tool !== "sticker"
  ) {
    return;
  }

  // Let contentEditable receive caret/selection unless grabbing the resize handle.
  if (!resizing && el?.isContentEditable && event.target !== resizeHandle) {
    selectAnnotation(annotation.id);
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
    node.style.left = `${annotation.x}px`;
    node.style.top = `${annotation.y}px`;
    node.style.width = `${annotation.w}px`;
    node.style.height = `${annotation.h}px`;
    if (annotation.type === "drawing") {
      node.querySelectorAll("canvas").forEach((c) => c.remove());
      renderAnnotationDrawing(annotation, node);
    }
  }

  function move(eventMove) {
    if (eventMove.pointerId !== pid) return;
    if (!shouldAcceptInkPointer(eventMove, { activePointerId: pid })) return;
    if (eventMove.pointerType === "pen") notePenActivity();
    const dx = eventMove.clientX - startX;
    const dy = eventMove.clientY - startY;
    if (!resizing && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
    if (!historyPushed) {
      pushHistory();
      historyPushed = true;
    }
    if (resizing) {
      const nw = Math.max(20, start.w + dx);
      const nh = Math.max(20, start.h + dy);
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
  const page = String(getVisiblePage());
  const thumbs = thumbsEl?.querySelectorAll(".thumb") || [];
  thumbs.forEach((thumb) => {
    thumb.classList.toggle("active", thumb.dataset.page === page);
  });
}

async function renderThumbnail(pageNumber, page, { displayIndex = pageNumber, renderToken = null } = {}) {
  if (renderToken != null && !renderGate.isCurrent(renderToken)) return;
  const viewport = page.getViewport({ scale: 0.2, rotation: state.rotation });
  const wrapper = document.createElement("div");
  wrapper.className = "thumb";
  wrapper.dataset.page = String(pageNumber);
  wrapper.dataset.display = String(displayIndex);
  const handle = document.createElement("span");
  handle.className = "thumb-handle";
  handle.title = "Drag to reorder";
  handle.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="17" r="1.5"/><circle cx="15" cy="17" r="1.5"/></svg>';
  handle.draggable = true;
  handle.addEventListener("dragstart", (e) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/x-sidebar-page", String(pageNumber));
    wrapper.classList.add("dragging");
  });
  handle.addEventListener("dragend", () => wrapper.classList.remove("dragging"));
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const label = document.createElement("div");
  label.className = "thumbLabel";
  label.textContent = thumbDisplayLabel(displayIndex);
  label.title = `PDF page ${pageNumber}`;
  wrapper.append(handle, canvas, label);
  wrapper.onclick = (e) => {
    if (e.target.closest(".thumb-handle")) return;
    scrollToPage(pageNumber);
  };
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

function wireSidebarThumbReorder() {
  if (!thumbsEl || thumbsEl.dataset.dndWired === "1") return;
  thumbsEl.dataset.dndWired = "1";
  thumbsEl.addEventListener("dragover", (e) => {
    if (!e.dataTransfer.types.includes("application/x-sidebar-page")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  });
  thumbsEl.addEventListener("drop", async (e) => {
    e.preventDefault();
    if (thumbReorderBusy) {
      status("Still reordering…");
      return;
    }
    const fromPage = Number(e.dataTransfer.getData("application/x-sidebar-page"));
    const toThumb = e.target.closest?.(".thumb");
    if (!fromPage || !toThumb || !state.pdfDoc) return;
    const toPage = Number(toThumb.dataset.page);
    const order = movePageInOrder(state.pdfDoc.numPages, fromPage, toPage);
    if (!order) return;
    thumbReorderBusy = true;
    status("Reordering pages…");
    try {
      docOpsOrder = order;
      if (typeof $("docOpsApplyOrderBtn")?.onclick === "function") {
        await $("docOpsApplyOrderBtn").onclick();
      }
      status("Pages reordered.");
    } catch (error) {
      handleError(error, "Could not reorder pages.");
    } finally {
      thumbReorderBusy = false;
    }
  });
}

async function renderTextLayer(page, textLayer, viewportCss) {
  textLayer.innerHTML = "";
  const textContent = await page.getTextContent();
  for (const item of textContent.items) {
    const tx = pdfjsLib.Util.transform(viewportCss.transform, item.transform);
    const span = document.createElement("span");
    span.textContent = item.str;
    span.style.left = `${tx[4]}px`;
    span.style.top = `${tx[5] - tx[3]}px`;
    span.style.fontSize = `${Math.abs(tx[3])}px`;
    span.style.fontFamily = item.fontName || "sans-serif";
    span.style.transform = `scaleX(${tx[0] / Math.abs(tx[3] || 1)})`;
    textLayer.append(span);
  }
}

/**
 * Serialize page renders and abort superseded ones so scrolling/zoom
 * cannot leave duplicate shells or a half-built document.
 */
function renderPages(opts = {}) {
  if (!state.pdfDoc) return Promise.resolve();
  // Invalidate + cancel immediately so an in-flight loop cannot append
  // more shells while a newer render is only queued on the runner chain.
  cancelActivePageRender();
  renderGate.bump();
  return runPageRender(async (_id, isLatest) => {
    if (!isLatest() || !state.pdfDoc) return;
    const token = renderGate.bump();
    cancelActivePageRender();
    const skipThumbs = Boolean(opts.skipThumbs);
    const prevScroll = viewer
      ? { top: viewer.scrollTop, left: viewer.scrollLeft, height: viewer.scrollHeight, width: viewer.scrollWidth }
      : null;
    pagesEl.innerHTML = "";
    if (!skipThumbs) thumbsEl.innerHTML = "";
    state.pageInfo = [];
    pagesEl.classList.toggle("twoPage", state.twoPage);
    const deferThumbs = Boolean(opts.deferThumbs) && !skipThumbs;
    const dpr = resolveRenderDpr(window.devicePixelRatio || 1, getDeviceProfile());
    const numPages = state.pdfDoc.numPages;
    const thumbJobs = [];

    for (let pageNumber = 1; pageNumber <= numPages; pageNumber += 1) {
      if (!isLatest() || !renderGate.isCurrent(token)) {
        cancelActivePageRender();
        return;
      }
      if (pageNumber > 1) await yieldToMain();
      if (!isLatest() || !renderGate.isCurrent(token)) {
        cancelActivePageRender();
        return;
      }
      const page = await state.pdfDoc.getPage(pageNumber);
      if (!isLatest() || !renderGate.isCurrent(token)) return;

      const viewportCss = page.getViewport({ scale: state.zoom, rotation: state.rotation });
      const viewportRender = page.getViewport({ scale: state.zoom * dpr, rotation: state.rotation });
      const shell = document.createElement("div");
      shell.className = "pageShell";
      shell.dataset.page = String(pageNumber);
      shell.dataset.renderToken = String(token);
      shell.style.width = `${viewportCss.width}px`;
      shell.style.height = `${viewportCss.height}px`;
      shell.innerHTML = `<div class="pageLabel">Page ${pageNumber}</div>`;
      const canvas = document.createElement("canvas");
      canvas.className = "pdfCanvas";
      canvas.width = Math.floor(viewportRender.width);
      canvas.height = Math.floor(viewportRender.height);
      canvas.style.width = `${viewportCss.width}px`;
      canvas.style.height = `${viewportCss.height}px`;
      const textLayer = document.createElement("div");
      textLayer.className = "textLayer";
      textLayer.dataset.page = String(pageNumber);
      const overlay = document.createElement("div");
      overlay.className = "overlay";
      overlay.dataset.page = String(pageNumber);
      overlay.addEventListener("click", (event) => handleOverlayClick(event, pageNumber, overlay));
      overlay.addEventListener("pointerdown", (event) => handleOverlayDown(event, pageNumber, overlay));
      shell.append(canvas, textLayer, overlay);

      if (!appendIfCurrent(renderGate, token, pagesEl, shell)) {
        cancelActivePageRender();
        return;
      }
      if (opts.centerScroll && pageNumber === 1) centerViewerOnOpen();

      cancelActivePageRender();
      const task = page.render({ canvasContext: canvas.getContext("2d"), viewport: viewportRender });
      activePageRenderTask = task;
      try {
        await task.promise;
      } catch (error) {
        if (error?.name === "RenderingCancelledException") {
          shell.remove();
          return;
        }
        throw error;
      } finally {
        if (activePageRenderTask === task) activePageRenderTask = null;
      }

      if (!isLatest() || !renderGate.isCurrent(token)) {
        shell.remove();
        return;
      }

      await renderTextLayer(page, textLayer, viewportCss);
      if (!isLatest() || !renderGate.isCurrent(token)) {
        shell.remove();
        return;
      }

      state.pageInfo.push({ page: pageNumber, width: viewportCss.width, height: viewportCss.height });
      if (!skipThumbs) {
        const thumbJob = () => renderThumbnail(pageNumber, page, { displayIndex: pageNumber, renderToken: token });
        if (deferThumbs) thumbJobs.push(thumbJob);
        else await thumbJob();
      }
    }

    if (!isLatest() || !renderGate.isCurrent(token)) return;
    renderAnnotations();
    observePages();
    applyPointerMode();
    if (opts.centerScroll) {
      centerViewerOnOpen();
    } else if (prevScroll && viewer) {
      const ratioY = prevScroll.height > 0 ? prevScroll.top / prevScroll.height : 0;
      viewer.scrollTop = ratioY * viewer.scrollHeight;
      centerViewerHorizontally();
    }

    if (deferThumbs && thumbJobs.length) {
      for (const job of thumbJobs) {
        if (!isLatest() || !renderGate.isCurrent(token)) return;
        await job();
      }
    }
  });
}

function addTextAt(page, x, y) {
  const id = uid();
  executeCommand({
    type: "add",
    annotation: {
      id,
      type: "text",
      page,
      x,
      y,
      w: 190,
      h: 36,
      text: "",
      color: colorInput.value,
      fontSize: Number(sizeInput.value) || 16,
    },
  });
  state.pendingFocusAnnId = id;
  setCurrentTool("select");
  selectAnnotation(id);
}

function addNoteAt(page, x, y) {
  const id = uid();
  executeCommand({
    type: "add",
    annotation: {
      id,
      type: "note",
      page,
      x,
      y,
      w: 190,
      h: 110,
      text: "",
      color: "#111827",
      fontSize: 14,
    },
  });
  state.pendingFocusAnnId = id;
  setCurrentTool("select");
  selectAnnotation(id);
}

function addSignatureAt(page, x, y) {
  if (!state.savedSignature) {
    openSignatureModal();
    return;
  }
  executeCommand({
    type: "add",
    annotation: { id: uid(), type: "signature", page, x, y, w: 190, h: 72, imageDataUrl: state.savedSignature },
  });
  setCurrentTool("select");
}

function addImageAt(page, x, y) {
  if (!state.savedImage) {
    $("imageFileInput")?.click();
    status("Pick an image first, then click the PDF to place it.");
    return;
  }
  executeCommand({
    type: "add",
    annotation: { id: uid(), type: "image", page, x, y, w: 180, h: 140, imageDataUrl: state.savedImage },
  });
  setCurrentTool("select");
  status("Image placed. Drag or resize with Select.");
}

function handleOverlayClick(event, page, overlay) {
  if (event.target !== overlay) return;
  const point = pointFromEvent(event, overlay);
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
        x: rect.left - shellRect.left,
        y: rect.top - shellRect.top,
        w: rect.width,
        h: rect.height,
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
  const byPage = new Map();
  for (const rect of rects) {
    const shell = document.elementFromPoint(rect.left + 1, rect.top + 1)?.closest(".pageShell");
    if (!shell) continue;
    const page = Number(shell.dataset.page);
    const shellRect = shell.getBoundingClientRect();
    const box = {
      x: rect.left - shellRect.left,
      y: rect.top - shellRect.top,
      w: rect.width,
      h: rect.height,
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
          w: Math.max(union.w, 40),
          h: Math.max(union.h, avgH),
          text: selectedText,
          color: colorInput.value || "#111827",
          coverColor: "#ffffff",
          fontSize: Math.max(10, Math.min(48, Math.round(avgH * 0.92))),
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
          w: Math.max(union.w, 8),
          h: Math.max(union.h, 8),
          text: "",
          color: colorInput.value || "#111827",
          coverColor: "#ffffff",
          fontSize: Math.max(10, Math.min(48, Math.round(avgH * 0.92))),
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
  setCurrentTool("select");
  persistSession().catch(() => {});
  status("Text covered. Edit the replacement, then export PDF.");
  return true;
}

function beginDragRectAnnotation(event, page, overlay, type, extra = {}) {
  event.preventDefault();
  const point = pointFromEvent(event, overlay);
  const id = uid();
  const startX = point.x;
  const startY = point.y;
  executeCommand({
    type: "add",
    annotation: {
      id,
      type,
      page,
      x: startX,
      y: startY,
      w: 1,
      h: 1,
      ...extra,
    },
  });
  const pid = event.pointerId;
  try {
    overlay.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  function move(eventMove) {
    const p = pointFromEvent(eventMove, overlay);
    const current = state.annotations.find((a) => a.id === id);
    if (!current) return;
    current.x = Math.min(startX, p.x);
    current.y = Math.min(startY, p.y);
    current.w = Math.max(4, Math.abs(p.x - startX));
    current.h = Math.max(4, Math.abs(p.y - startY));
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
    if (current && (current.w < 6 || current.h < 6)) {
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

function handleOverlayDown(event, page, overlay) {
  if (state.tool === "highlight" || state.tool === "changetext") return;
  if (event.target !== overlay) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  if (!shouldAcceptInkPointer(event)) return;
  if (event.pointerType === "pen") {
    cancelActiveInkGesture();
    notePenPointerDown(event.pointerId);
  }
  const point = state.tool === "draw" ? inkPointFromEvent(event, overlay) : pointFromEvent(event, overlay);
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
  if (state.tool === "draw") {
    event.preventDefault();
    const id = uid();
    executeCommand({
      type: "add",
      annotation: {
        id,
        type: "drawing",
        page,
        x: point.x,
        y: point.y,
        w: 1,
        h: 1,
        color: colorInput.value,
        stroke: resolveDrawStrokeSize(),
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
      const p = inkPointFromEvent(eventMove, overlay);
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
      // Drop sub-threshold tap noise only if we want — keep single-point dots (they export now).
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
  if (idx < 0) {
    state.pageTextCache.push({ page: pageNumber, text: "", ocrText });
    return;
  }
  state.pageTextCache[idx].ocrText = ocrText || "";
}

async function buildOutline() {
  outlineEl.innerHTML = "";
  try {
    const outline = await state.pdfDoc.getOutline();
    if (!outline?.length) {
      outlineEl.innerHTML = '<div class="mini">No document outline/table of contents found.</div>';
      return;
    }
    const addItems = (items, depth = 0) => {
      items.forEach((item) => {
        const row = document.createElement("div");
        row.className = "outlineItem";
        row.style.marginLeft = `${depth * 12}px`;
        row.textContent = item.title || "Untitled";
        row.onclick = async () => {
          try {
            const destination = typeof item.dest === "string" ? await state.pdfDoc.getDestination(item.dest) : item.dest;
            if (destination?.[0]) {
              const index = await state.pdfDoc.getPageIndex(destination[0]);
              scrollToPage(index + 1);
            }
          } catch {
            status("Could not navigate to outline item.");
          }
        };
        outlineEl.append(row);
        if (item.items?.length) addItems(item.items, depth + 1);
      });
    };
    addItems(outline);
  } catch (error) {
    handleError(error, "Could not read outline.");
  }
}

function scaleAnnotations(scale) {
  if (!Number.isFinite(scale) || scale === 1) return;
  state.annotations = state.annotations.map((annotation) => {
    const out = { ...annotation, x: annotation.x * scale, y: annotation.y * scale, w: annotation.w * scale, h: annotation.h * scale };
    if (annotation.stroke) out.stroke = annotation.stroke * scale;
    if (Number.isFinite(annotation.fontSize)) out.fontSize = annotation.fontSize * scale;
    if (annotation.points) out.points = annotation.points.map((p) => mapInkPoint(p, (pt) => ({ x: pt.x * scale, y: pt.y * scale })));
    return out;
  });
}

function rotateAnnotationsClockwise90() {
  // Transform overlay coords when page shell rotates +90° (top-left origin).
  state.annotations = state.annotations.map((ann) => {
    const info = getPageInfo(ann.page);
    if (!info) return ann;
    const oldH = info.height;
    const next = {
      ...ann,
      x: oldH - ann.y - ann.h,
      y: ann.x,
      w: ann.h,
      h: ann.w,
    };
    if (Array.isArray(ann.points)) {
      next.points = ann.points.map((p) => mapInkPoint(p, (pt) => ({ x: oldH - pt.y, y: pt.x })));
    }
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

async function setZoom(zoom, { deferThumbs = true, fitMode = "manual" } = {}) {
  const old = state.zoom;
  state.zoom = Math.max(0.25, Math.min(3, zoom));
  state.viewerFitMode = fitMode === "width" || fitMode === "page" ? fitMode : "manual";
  scaleAnnotations(state.zoom / old);
  syncZoomSelect();
  // Thumbs are fixed-scale previews — do not wipe/rebuild the sidebar on zoom.
  if (state.pdfDoc) await renderPages({ deferThumbs, skipThumbs: true });
  centerViewerHorizontally();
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
  if (!keepMode) centerViewerHorizontally();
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
  if (!keepMode) centerViewerHorizontally();
}

/** Interactive zoom API for dual-pane agents: begin/commit via interactiveZoomController. */
window.pdfEditorZoom = {
  getZoom: () => state.zoom,
  setZoom: (z) => setZoom(z),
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
  // Recenter immediately as the sidebar width animates, then again after transition.
  centerViewerHorizontally();
  scheduleViewerLayoutSync();
  const sidebar = $("sidebar");
  if (sidebar && !isDrawerSidebarMode()) {
    const onEnd = (event) => {
      if (event.target !== sidebar) return;
      if (event.propertyName !== "width" && event.propertyName !== "padding") return;
      sidebar.removeEventListener("transitionend", onEnd);
      centerViewerHorizontally();
      scheduleViewerLayoutSync();
    };
    sidebar.addEventListener("transitionend", onEnd);
    window.setTimeout(() => {
      sidebar.removeEventListener("transitionend", onEnd);
      centerViewerHorizontally();
    }, 280);
  }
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
    if (event.target.closest("button,input,a,.thumb-handle")) return;
    begin(event, "close");
  });
}

async function loadPdf(arrayBuffer, password = "") {
  setDebugStage("loadPdf:start");
  suppressViewerLayoutSync = true;
  window.clearTimeout(viewerLayoutSyncTimer);
  if (viewerLayoutSyncRaf) {
    cancelAnimationFrame(viewerLayoutSyncRaf);
    viewerLayoutSyncRaf = 0;
  }
  try {
    hideDriveLibraryView();
    applySidebarForDocumentSurface();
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
    if (state.viewerFitMode === "width") {
      await fitWidthToViewer({ keepMode: true });
      centerViewerOnOpen();
    } else if (state.viewerFitMode === "page") {
      await fitPageToViewer({ keepMode: true });
      centerViewerOnOpen();
    } else {
      await renderPages({ centerScroll: true });
    }
    await buildOutline();
    await extractText();
    status(`Opened ${state.pdfName || "PDF"} · ${state.pdfDoc.numPages} page(s).`);
  } finally {
    suppressViewerLayoutSync = false;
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
  $("resultsTab").classList.toggle("active", name === "results");
  $("recentTab")?.classList.toggle("active", name === "recent");
  $("driveTab")?.classList.toggle("active", name === "drive");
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
  updateDriveLibraryChrome();
  if (refresh) refreshDriveLibraryViews().catch((error) => handleError(error, "Could not load workspace."));
  status(isDriveConnected() ? "Workspace — choose a document to continue." : "Workspace — open a document or connect sync when you’re ready.");
}

function hideDriveLibraryView() {
  state.libraryVisible = false;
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
  const account = getDriveAccount();
  const connected = isDriveConnected();
  const statusEl = $("driveLibraryStatus");
  const connectBtn = $("driveLibraryConnectBtn");
  const lead = $("driveLibraryLead");
  const continueBtn = $("libraryContinueBtn");
  if (continueBtn) {
    const canContinue = Boolean(state.pdfDoc) || Boolean(peekBoardSessionMeta()?.columns?.length);
    continueBtn.classList.toggle("hidden", !canContinue);
    continueBtn.disabled = !canContinue;
  }
  if (connectBtn) {
    connectBtn.textContent = connected ? "Account" : "Connect sync";
    connectBtn.classList.toggle("primary", !connected);
  }
  if (statusEl) {
    if (!canUseGoogleDrive() && !window.electronAPI) {
      statusEl.textContent = "Open via Start-Web.bat or the desktop app for cloud sync.";
    } else if (connected && account) {
      statusEl.textContent = `Signed in as ${account.email}`;
    } else if (account?.email) {
      statusEl.textContent = `Signed in as ${account.email} — refreshing…`;
    } else {
      statusEl.textContent = "Not connected — sync is optional.";
    }
  }
  if (lead) {
    lead.textContent = connected
      ? "Your synced documents are ready. Open one to edit, or save from the editor anytime."
      : "Pick up where you left off, or open a document to start editing.";
  }
}

function filteredDriveDocs() {
  const q = String(state.driveLibraryQuery || "").trim().toLowerCase();
  if (!q) return state.driveDocs || [];
  return (state.driveDocs || []).filter((doc) => String(doc.name || "").toLowerCase().includes(q));
}

function driveDocIconSvg() {
  return `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/></svg>`;
}

async function openDriveDocInEditor(doc) {
  if (!doc?.id) return;
  return runTask("driveOpen", async () => {
    const opened = await openDriveDocument(doc);
    await openPdfFromArrayBuffer(opened.pdfName, opened.pdfBytes);
    let localProject = null;
    try {
      const raw = localStorage.getItem(projectStorageKey());
      localProject = raw ? JSON.parse(raw) : null;
    } catch {
      localProject = null;
    }
    const winner = resolveProjectMerge(localProject, opened.project || null);
    applyProjectAnnotationsQuiet(winner);
    if (winner) {
      try {
        localStorage.setItem(
          projectStorageKey(),
          JSON.stringify({
            app: "Chrome-like Offline PDF Editor",
            version: 4,
            pdfName: state.pdfName,
            pdfFingerprint: state.pdfFingerprint,
            zoom: state.zoom,
            rotation: state.rotation,
            twoPage: state.twoPage,
            savedAt: winner.savedAt || winner.drive?.savedAt || new Date().toISOString(),
            annotations: state.annotations,
          }),
        );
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
  const grid = $("driveLibraryGrid");
  if (!grid) return;
  const docs = filteredDriveDocs();
  const boards = filteredDriveBoards();
  if (!isDriveConnected()) {
    grid.innerHTML = `<div class="driveCard" style="cursor:default;grid-column:1/-1">
      <div class="driveCardName">Sync is optional</div>
      <div class="driveCardMeta">Connect from Account when you want the same documents on phone and desktop. Or just open something from this device.</div>
    </div>`;
    return;
  }
  if (!(state.driveDocs || []).length && !(state.driveBoards || []).length) {
    grid.innerHTML = `<div class="driveCard" style="cursor:default;grid-column:1/-1">
      <div class="driveCardName">Nothing here yet</div>
      <div class="driveCardMeta">Open a document or start a board, then save — it will show up in your workspace.</div>
    </div>`;
    return;
  }
  if (!docs.length && !boards.length) {
    grid.innerHTML = `<div class="driveCard" style="cursor:default;grid-column:1/-1">
      <div class="driveCardName">No matches</div>
      <div class="driveCardMeta">Try another search term.</div>
    </div>`;
    return;
  }
  grid.innerHTML = "";
  for (const board of boards) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "driveCard";
    card.innerHTML = `
      <div class="driveCardIcon">${driveDocIconSvg()}<span class="driveCardBadge">board</span></div>
      <div class="driveCardName"></div>
      <div class="driveCardMeta"></div>`;
    card.querySelector(".driveCardName").textContent = board.name || "Untitled board";
    card.querySelector(".driveCardMeta").textContent = `${board.modifiedTime ? new Date(board.modifiedTime).toLocaleString() : "Unknown date"} · board`;
    card.onclick = () => {
      if (isBoardMode() && getBoard()?.driveFolderId && board.id === getBoard().driveFolderId) {
        hideDriveLibraryView();
        status(`Board “${board.name || "Untitled board"}” is already open.`);
        return;
      }
      openDriveBoardInEditor(board).catch((error) => handleError(error, "Failed to open Drive board."));
    };
    grid.append(card);
  }
  for (const doc of docs) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "driveCard";
    card.innerHTML = `
      <div class="driveCardIcon">${driveDocIconSvg()}${doc.projectFileId ? '<span class="driveCardBadge">editable</span>' : ""}</div>
      <div class="driveCardName"></div>
      <div class="driveCardMeta"></div>`;
    card.querySelector(".driveCardName").textContent = doc.name || "Untitled.pdf";
    card.querySelector(".driveCardMeta").textContent = `${doc.modifiedTime ? new Date(doc.modifiedTime).toLocaleString() : "Unknown date"} · ${formatDriveBytes(doc.size)}`;
    card.onclick = () => {
      const fp = doc.appProperties?.fingerprint || "";
      if (state.pdfDoc && (doc.id === state._drivePdfFileId || (fp && fp === state.pdfFingerprint))) {
        hideDriveLibraryView();
        showSidebarTab("thumbs");
        status(`${doc.name || "PDF"} is already open.`);
        return;
      }
      openDriveDocInEditor(doc).catch((error) => handleError(error, "Failed to open Drive PDF."));
    };
    grid.append(card);
  }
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
  updateDriveLibraryChrome();
  if (!isDriveConnected()) {
    state.driveDocs = [];
    state.driveBoards = [];
    renderDriveLibraryGrid();
    renderDriveSidebarList();
    renderAccountDriveFileList();
    return [];
  }
  if (!quiet) {
    const statusEl = $("driveLibraryStatus");
    if (statusEl) statusEl.textContent = "Loading Drive files…";
    const listEl = $("driveFileList");
    if (listEl) listEl.innerHTML = `<p class="mini">Loading Drive files…</p>`;
  }
  try {
    const cfg = getRuntimeConfig();
    await ensureAccessToken(cfg.googleClientId);
    const [docs, boards] = await Promise.all([listDriveDocuments(), listDriveBoards().catch(() => [])]);
    state.driveDocs = docs;
    state.driveBoards = boards;
    renderDriveLibraryGrid();
    renderDriveSidebarList();
    renderAccountDriveFileList();
    updateDriveLibraryChrome();
    if (!quiet) {
      const statusEl = $("driveLibraryStatus");
      const account = getDriveAccount();
      if (statusEl && account) {
        statusEl.textContent = `${docs.length} PDF${docs.length === 1 ? "" : "s"} · ${boards.length} board${boards.length === 1 ? "" : "s"} · ${account.email}`;
      }
    }
    return docs;
  } catch (error) {
    const msg = error?.message || String(error);
    const statusEl = $("driveLibraryStatus");
    if (statusEl) statusEl.textContent = `Could not load Drive: ${msg}`;
    const listEl = $("driveFileList");
    if (listEl) listEl.innerHTML = `<p class="mini">Could not list Drive files: ${msg}</p>`;
    throw error;
  }
}

async function refreshDriveFileList() {
  return refreshDriveLibraryViews();
}

function projectStorageKey() {
  return `chromeLikePdf.project.${state.pdfFingerprint}`;
}

function buildProjectData() {
  pruneEmptyTextAnnotations();
  return {
    app: "Chrome-like Offline PDF Editor",
    version: 4,
    pdfName: state.pdfName,
    pdfFingerprint: state.pdfFingerprint,
    zoom: state.zoom,
    rotation: state.rotation,
    twoPage: state.twoPage,
    savedAt: new Date().toISOString(),
    annotations: state.annotations,
  };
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
  localStorage.setItem(projectStorageKey(), JSON.stringify(buildProjectData()));
  scheduleDriveAutoSave();
  recordRecentPdf({ edited: Boolean(state.dirty), cacheBytes: true }).catch(() => {});
}

async function autoLoadProject() {
  const raw = localStorage.getItem(projectStorageKey());
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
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
  state.annotations = (project.annotations || []).map(cleanAnnotation).filter(Boolean);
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
    state.viewerFitMode = session.viewerFitMode === "width" || session.viewerFitMode === "page"
      ? session.viewerFitMode
      : "manual";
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

async function chooseStickerExportMode() {
  const stickers = state.annotations.filter((a) => a.type === "sticker");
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
  const { PDFDocument, rgb, StandardFonts } = PDFLib;
  const hasRedacts = state.annotations.some((a) => a.type === "redact");
  let sourceBytes;
  if (hasRedacts && state.pdfDoc) {
    status("Secure redacting pages (flattening)…");
    const scaled = scaleRedactAnnsForBurn(state.annotations, state.zoom, 2);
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
    const viewport = pdfJsPage.getViewport({ scale: state.zoom, rotation: state.rotation });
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
    const unit = 1 / Math.max(state.zoom, 0.01);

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

function confirmSecureRedactExportIfNeeded() {
  const redactPages = new Set(state.annotations.filter((a) => a.type === "redact").map((a) => a.page));
  if (!redactPages.size) return true;
  return confirmHeavyIfNeeded("secureRedactExport", { redactPageCount: redactPages.size });
}

async function exportPdf() {
  if (isBoardMode()) {
    await exportBoardActiveColumn();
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

async function exportBoardActiveColumn() {
  const col = getActiveColumnForExport();
  if (!col?.pdfBytes) return alert("Add a PDF column first.");
  const prev = {
    pdfBytes: state.pdfBytes,
    pdfName: state.pdfName,
    annotations: state.annotations,
    pdfDoc: state.pdfDoc,
    pageInfo: state.pageInfo,
    dirty: state.dirty,
    pdfFingerprint: state.pdfFingerprint,
    zoom: state.zoom,
    rotation: state.rotation,
  };
  state.pdfBytes = col.pdfBytes;
  state.pdfName = col.pdfName;
  state.annotations = col.annotations || [];
  state.pdfDoc = col.pdfDoc;
  state.pageInfo = col.pageInfo || [];
  state.pdfFingerprint = col.pdfFingerprint || "";
  state.zoom = Number(col.zoom) || state.zoom || 1.25;
  state.rotation = Number(col.rotation) || 0;
  try {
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
    status("Exporting active board column…");
    const { bytes, formFieldCount } = await buildAnnotatedPdfBytes({ stickerExport });
    downloadBlob(
      new Blob([bytes], { type: "application/pdf" }),
      (col.pdfName || "column").replace(/\.pdf$/i, "") + "-annotated.pdf"
    );
    status(
      formFieldCount
        ? `Downloaded column with ${formFieldCount} fillable field(s).`
        : `Downloaded annotated column “${col.pdfName}”.`
    );
  } catch (error) {
    handleError(error, "Failed to export board column.");
  } finally {
    state.pdfBytes = prev.pdfBytes;
    state.pdfName = prev.pdfName;
    state.annotations = prev.annotations;
    state.pdfDoc = prev.pdfDoc;
    state.pageInfo = prev.pageInfo;
    state.dirty = prev.dirty;
    state.pdfFingerprint = prev.pdfFingerprint;
    state.zoom = prev.zoom;
    state.rotation = prev.rotation;
  }
}

async function saveAnnotatedPdfAs() {
  if (!state.pdfBytes) return alert("Open a PDF first.");
  if (!window.electronAPI?.savePdfFile) {
    return exportPdf();
  }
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
    const savedPath = await window.electronAPI.savePdfFile({
      defaultPath: state.pdfName.replace(/\.pdf$/i, "") + "-annotated.pdf",
      buffer: bytes,
    });
    if (!savedPath) {
      status("Save cancelled.");
      return;
    }
    state.dirty = false;
    status(
      formFieldCount
        ? `Saved annotated PDF with ${formFieldCount} fillable field(s).`
        : `Saved annotated PDF to ${savedPath}`
    );
  } catch (error) {
    handleError(error, "Failed to save PDF.");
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

async function openPdfFromFile(file, password = "") {
  setDebugStage("openPdfFromFile:entry");
  const arrayBuffer = await file.arrayBuffer();
  setDebugStage(`openPdfFromFile:bytes:${arrayBuffer?.byteLength || 0}`);
  await openPdfFromArrayBuffer(file.name, arrayBuffer, password);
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

async function openDocumentFromFile(file, password = "") {
  if (!file) return;
  if (isHtmlFile(file)) {
    setDebugStage("openDocumentFromFile:html");
    await openHtmlAsPdf(file);
    return;
  }
  if (isPdfFile(file)) {
    await openPdfFromFile(file, password);
    return;
  }
  throw new Error("Unsupported file type. Open a PDF or HTML file.");
}

async function openDocumentFromElectronRead(read) {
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
  await openPdfFromArrayBuffer(fileName, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

async function openPdfFromArrayBuffer(fileName, arrayBuffer, password = "") {
  if (isBoardMode()) {
    const dirty = isBoardDirty();
    const ok = !dirty || window.confirm("Leave the board and open this PDF? Unsaved board changes are kept in local session until Drive save.");
    if (!ok) return;
    await exitBoardMode({ clearSession: false });
  }
  state.pdfName = fileName;
  updateFileNameLabel();
  state.pdfBytes = arrayBuffer.slice(0);
  state.pdfFingerprint = await sha256(arrayBuffer);
  resetForNewPdf();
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
    const file = [...(event.dataTransfer?.files || [])].find((f) => isPdfFile(f) || isHtmlFile(f));
    if (!file) return status("Drop a PDF or HTML file to open.");
    try {
      await openDocumentFromFile(file);
    } catch (error) {
      handleError(error, "Failed to open dropped file.");
    }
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
  if (id === "aiModal") aiSelectionStash = "";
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

let aiSelectionStash = "";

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
  if (isDriveConnected() && driveAccount) {
    $("accountStatus").textContent = `Connected as ${driveAccount.email} (Google Drive)`;
  } else if (driveAccount?.provider === "google-drive") {
    $("accountStatus").textContent = `Linked as ${driveAccount.email} — reconnecting Drive access…`;
  } else if (otherAccount) {
    $("accountStatus").textContent = `Signed in as ${otherAccount.email} (${otherAccount.provider || "account"})`;
  } else {
    $("accountStatus").textContent = "Not connected.";
  }
  if (hintEl) {
    if (!canUseGoogleDrive() && !window.electronAPI) {
      hintEl.textContent = "Drive sync needs Start-Web.bat (http://localhost) or the desktop app.";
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
  await ensureAccessToken(cfg.googleClientId);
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

async function saveCurrentPdfToDrive({ quiet = false } = {}) {
  if (isBoardMode()) return saveBoardToDrive({ quiet });
  if (!state.pdfBytes) {
    if (!quiet) alert("Open a PDF first.");
    return null;
  }
  const cfg = getRuntimeConfig();
  if (!cfg.googleClientId) throw new Error("Paste and save a Google OAuth Client ID first.");
  await ensureAccessToken(cfg.googleClientId);
  const result = await savePdfBundleToDrive({
    pdfName: state.pdfName || "document.pdf",
    pdfBytes: state.pdfBytes,
    projectData: buildProjectData(),
    fingerprint: state.pdfFingerprint,
    existingPdfFileId: state._drivePdfFileId || getLinkForFingerprint(state.pdfFingerprint)?.pdfFileId,
    existingProjectFileId: state._driveProjectFileId || getLinkForFingerprint(state.pdfFingerprint)?.projectFileId,
  });
  state._drivePdfFileId = result.pdfFileId;
  state._driveProjectFileId = result.projectFileId;
  recordRecentPdf({ edited: true, cacheBytes: true }).catch(() => {});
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

document.querySelectorAll(".tool").forEach((button) => (button.onclick = () => setCurrentTool(button.dataset.tool)));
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
    await openDocumentFromFile(file);
    setDebugStage("pdfFile:onchange:success");
  } catch (error) {
    setDebugStage(`pdfFile:onchange:error:${error?.name || "unknown"}`);
    handleError(error, "Failed to open file.");
  }
};

document.querySelector('label[for="pdfFile"]')?.addEventListener("click", async (event) => {
  const canUseDesktopPicker = Boolean(window.electronAPI?.pickPdfFile && window.electronAPI?.readPdfFile);
  setDebugStage(`label:click:${canUseDesktopPicker ? "electron" : "browser"}`);
  if (!canUseDesktopPicker) return;
  event.preventDefault();
  try {
    const filePath = await window.electronAPI.pickPdfFile();
    setDebugStage(`label:picker:${filePath ? "path" : "cancel"}`);
    if (!filePath) return;
    const read = await window.electronAPI.readPdfFile(filePath);
    await openDocumentFromElectronRead(read);
  } catch (error) {
    handleError(error, "Desktop picker failed. Use browser file picker instead.");
  }
});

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
    localStorage.setItem(projectStorageKey(), JSON.stringify(buildProjectData()));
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
$("libraryContinueBtn")?.addEventListener("click", () => {
  continueFromLibrary().catch((error) => handleError(error, "Could not continue editing."));
});
$("driveLibraryRefreshBtn")?.addEventListener("click", () => {
  refreshDriveLibraryViews().catch((error) => handleError(error, "Refresh failed."));
});
$("driveLibraryConnectBtn")?.addEventListener("click", () => {
  openModal("accountModal");
  updateAccountStatus();
  if (isDriveConnected()) refreshDriveLibraryViews().catch(() => {});
});
$("driveLibrarySearch")?.addEventListener("input", (event) => {
  state.driveLibraryQuery = String(event.target.value || "");
  renderDriveLibraryGrid();
  renderDriveSidebarList();
});

$("zoomSelect").onchange = async (event) => {
  if (isBoardMode()) {
    await setActiveBoardColumnZoom(Number(event.target.value));
    return;
  }
  await setZoom(Number(event.target.value));
};
$("zoomInBtn").onclick = async () => {
  if (isBoardMode()) {
    await zoomActiveBoardColumn(1);
    return;
  }
  await setZoom(state.zoom + 0.25);
};
$("zoomOutBtn").onclick = async () => {
  if (isBoardMode()) {
    await zoomActiveBoardColumn(-1);
    return;
  }
  await setZoom(state.zoom - 0.25);
};
$("rotateBtn").onclick = async () => {
  if (state.pdfDoc) rotateAnnotationsClockwise90();
  state.rotation = (state.rotation + 90) % 360;
  if (state.pdfDoc) {
    if (state.viewerFitMode === "width" || state.viewerFitMode === "page") {
      await syncViewerLayout();
    } else {
      await renderPages();
      centerViewerHorizontally();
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
    status("Open the desktop app (npm start / Offline PDF Editor.exe) to set the default PDF viewer.");
    return;
  }
  try {
    const result = await window.electronAPI.registerAsDefaultPdf();
    if (result && result.ok === false) {
      status(result.message || "Could not register as default PDF app.");
      return;
    }
    status(result?.message || "Opened Windows default-app settings.");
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
  const cfg = getRuntimeConfig();
  if ($("aiPreferCloud") && cfg.aiApiUrl) $("aiPreferCloud").checked = true;
  aiSelectionStash = normalizeAiCorpus(window.getSelection()?.toString() || "");
  openModal("aiModal");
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

function getVisiblePageText() {
  const page = getVisiblePage();
  const entry = state.pageTextCache.find((p) => p.page === page);
  return normalizeAiCorpus(`${entry?.text || ""} ${entry?.ocrText || ""}`);
}

function getDocumentText() {
  return normalizeAiCorpus(
    state.pageTextCache.map((p) => `${p.text || ""}\n${p.ocrText || ""}`).join("\n"),
  );
}

function normalizeAiCorpus(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim();
}

function getAiScopeText() {
  const scope = $("aiScope")?.value || "document";
  if (scope === "selection") {
    const live = normalizeAiCorpus(window.getSelection()?.toString() || "");
    return live || aiSelectionStash;
  }
  if (scope === "page") return getVisiblePageText();
  return getDocumentText();
}

function setAiOutput(result) {
  const text = typeof result === "string" ? result : result?.text || "";
  $("aiOutput").value = text;
  const engine = $("aiEngineMsg");
  if (engine) {
    const mode = typeof result === "object" && result?.mode ? result.mode : "local";
    engine.textContent = `Engine: ${mode}${result?.empty ? " · no usable text" : ""}`;
  }
}

async function runAiUi(action) {
  requireConsent($("aiConsent")?.checked);
  const cfg = getRuntimeConfig();
  const preferCloud = Boolean($("aiPreferCloud")?.checked);
  let text = getAiScopeText();
  if (action === "explain" || action === "translate") {
    const selected = normalizeAiCorpus(window.getSelection()?.toString() || "") || aiSelectionStash;
    if (selected) text = selected;
  }
  if ((action === "summarize" || action === "ask" || action === "explain") && !text) {
    setAiOutput({
      mode: "none",
      empty: true,
      text: "No text available for this scope. Open a text PDF, run OCR, or select text.",
    });
    return;
  }
  const question = ($("aiQuestionInput")?.value || "").trim();
  if (action === "ask" && !question) {
    setAiOutput({ mode: "none", empty: true, text: "Type a question, then click Ask." });
    return;
  }
  status("Running AI…");
  const result = await runTask(`ai-${action}`, async (update) => {
    update({ progress: 35, message: preferCloud && cfg.aiApiUrl ? "Calling cloud AI…" : "Running local AI…" });
    return runAiAction({
      action,
      text,
      question,
      targetLang: $("aiTargetLang")?.value || "es",
      preferCloud,
      config: {
        ...cfg,
        enableOnlineModules: Boolean(cfg.enableOnlineModules),
        onlineModulesEnabled: Boolean(cfg.enableOnlineModules && navigator.onLine),
      },
    });
  });
  setAiOutput(result);
  status(result?.empty ? "AI finished (no usable text)." : "AI finished.");
}

$("aiSummarizeBtn").onclick = async () => {
  try {
    await runAiUi("summarize");
  } catch (error) {
    handleError(error, "AI summarize blocked.");
  }
};

$("aiExplainBtn").onclick = async () => {
  try {
    await runAiUi("explain");
  } catch (error) {
    handleError(error, "AI explain blocked.");
  }
};

$("aiTranslateBtn").onclick = async () => {
  try {
    await runAiUi("translate");
  } catch (error) {
    handleError(error, "AI translate blocked.");
  }
};

$("aiAskBtn").onclick = async () => {
  try {
    await runAiUi("ask");
  } catch (error) {
    handleError(error, "AI ask blocked.");
  }
};

$("accountSignInBtn").onclick = () => {
  const email = $("accountEmailInput").value.trim();
  if (!email) return status("Enter an email to sign in.");
  signInMock(email);
  updateAccountStatus();
};

$("googleDriveConnectBtn").onclick = () => {
  const cfg = getRuntimeConfig();
  const clientId = $("cfgGoogleClientId").value.trim() || cfg.googleClientId;
  runTask("driveConnect", async () => {
    if (clientId && clientId !== cfg.googleClientId) {
      setRuntimeConfig({ googleClientId: clientId });
      $("cfgGoogleClientId").value = clientId;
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
    await ensureAccessToken(cfg.googleClientId);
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
  const cfg = setRuntimeConfig({
    enableOnlineModules: Boolean($("cfgEnableOnlineModules")?.checked),
    driveAutoSave: Boolean($("driveAutoSave")?.checked),
    cloudApiBaseUrl: $("cfgCloudApiUrl").value.trim(),
    conversionApiUrl: $("cfgConversionApiUrl").value.trim(),
    aiApiUrl: $("cfgAiApiUrl")?.value.trim() || "",
    authApiUrl: $("cfgAuthApiUrl").value.trim(),
    authToken: $("cfgAuthToken").value.trim(),
    googleClientId: clientId,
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
  const fontSize = Math.max(18, Math.min(120, Number($("watermarkSize")?.value) || 48));
  pushHistory();
  for (const info of state.pageInfo) {
    const w = Math.max(180, info.width * 0.72);
    const h = Math.max(80, fontSize * 2.2);
    state.annotations.push(
      cleanAnnotation({
        id: uid(),
        type: "watermark",
        page: info.page,
        x: (info.width - w) / 2,
        y: (info.height - h) / 2,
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
  setZoom: async (z) => {
    await setZoom(z);
    if (viewerLayoutSyncQueued) scheduleViewerLayoutSync();
  },
  getTool: () => state.tool,
  isPdfLoaded: () => Boolean(state.pdfDoc),
});
if (window.pdfEditorZoom) {
  window.pdfEditorZoom.beginInteractiveZoom = () => interactiveZoomController?.beginInteractiveZoom?.();
  window.pdfEditorZoom.commitInteractiveZoom = () => interactiveZoomController?.commitInteractiveZoom?.();
}

document.addEventListener("keydown", (event) => {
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
      $("ocrPageBtn").classList.add("active");
      $("ocrAllBtn").classList.add("active");
    },
    onAfterRun: () => {
      $("ocrPageBtn").classList.remove("active");
      $("ocrAllBtn").classList.remove("active");
    },
  });
}

setupDropZone();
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
      refreshDriveLibraryViews().catch(() => {});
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
    state.pdfBytes = null;
    state.pdfDoc = null;
    state.annotations = [];
    pagesEl.innerHTML = "";
    thumbsEl.innerHTML = "";
    hideDriveLibraryView();
    setMoreMenuOpen(false);
    await enterBoardMode({ name: "Untitled board" });
  } catch (error) {
    handleError(error, "Could not open board.");
  }
}

$("newBoardBtn")?.addEventListener("click", () => startNewBoard());
$("emptyNewBoardBtn")?.addEventListener("click", () => startNewBoard());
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
    status("Board — drop PDFs into columns, paste screenshots anywhere.");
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
      await openDocumentFromElectronRead(read);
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
  if (e.key === "Escape") setMoreMenuOpen(false);
});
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

