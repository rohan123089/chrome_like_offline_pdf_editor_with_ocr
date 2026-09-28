/**
 * Board mode controller — orchestrates state, view, lazy render, clipboard, session.
 */

import {
  createEmptyBoard,
  createColumn,
  cleanPageAnnotation,
  cleanBoardItem,
  pushBoardHistory,
  undoBoard,
  redoBoard,
  getActiveColumn,
  findItem,
  uid,
  scaleAnnotationList,
  rememberColumnPayload,
  clearDetachedColumnPayloads,
  ensureBoardV2,
  nextObjectPose,
  refreshWorldSize,
} from "./boardState.js";
import {
  panCamera,
  zoomCameraAtClient,
  clampScale,
  fitCameraToBounds,
  computeContentBounds,
} from "./boardCamera.js";
import { mountColumnPages } from "./columnRenderer.js";
import { hitTestBoardPoint, boardSpaceFromClient, attachPointerTracker, setHitTestCamera } from "./hitTest.js";
import { wireBoardClipboard } from "./clipboard.js";
import {
  renderBoardChrome,
  rebuildColumns,
  appendColumnEl,
  applyColumnWidths,
  getColumnElements,
  renderFreeformItems,
  renderColumnOverlays,
  syncBoardEmpty,
  applyCameraDom,
  applyWorldSize,
  syncHandButton,
} from "./boardView.js";
import { buildBoardPdfBytes } from "./boardExport.js";
import { annotationToPage } from "../core/documentSpace.js";
import {
  notePenActivity,
  notePenPointerDown,
  notePenPointerUp,
  shouldAcceptInkPointer,
  normalizePressure,
  tiltWidthBoost,
  maxPointStroke,
} from "../core/stylus.js";
import {
  persistBoardSession,
  loadBoardSession,
  lastSessionWasBoard,
  clearBoardSession,
} from "./boardSession.js";

/** @type {ReturnType<typeof createEmptyBoard>|null} */
let board = null;
/** @type {Map<string, { destroy: Function, refreshVisible?: Function }>} */
const columnMounts = new Map();
let rootEl = null;
let fileInputEl = null;
/** @type {null | (() => void)} */
let activeBoardDrawCleanup = null;

function cancelActiveBoardInk() {
  if (typeof activeBoardDrawCleanup === "function") {
    try {
      activeBoardDrawCleanup();
    } catch {
      /* ignore */
    }
  }
  activeBoardDrawCleanup = null;
}
let unwireClipboard = null;
let unwirePointer = null;
let unwireCamera = null;
let persistTimer = null;
let driveTimer = null;
/** Bumps on exit so delayed persist/drive callbacks no-op. */
let boardGeneration = 0;
/** @type {object|null} */
let hooks = null;
let spaceDown = false;
let cameraRaf = 0;
let cameraMoving = false;
/** Ends the in-progress pointer pan (set while one is active). */
let activeCameraPanEnd = null;
let zoomSettleTimer = null;
let lastMovingFill = 0;

export function isBoardMode() {
  return Boolean(board);
}

export function getBoard() {
  return board;
}

export function isBoardDirty() {
  return Boolean(board?.dirty);
}

/**
 * @param {object} h
 * @param {() => string} h.getTool
 * @param {() => string} h.getColor
 * @param {() => number} h.getSize
 * @param {() => string} h.getSignature
 * @param {() => string} h.getSavedImage
 * @param {(msg: string) => void} h.status
 * @param {(err: any, msg: string) => void} h.handleError
 * @param {(buf: ArrayBuffer) => Promise<string>} h.sha256
 * @param {() => void} [h.onEntered]
 * @param {() => void} [h.onExited]
 * @param {() => void} [h.scheduleDriveSave]
 * @param {() => Promise<void>} [h.saveBoardToDrive]
 * @param {() => void} [h.hideSingleDoc]
 * @param {() => void} [h.showSingleDoc]
 * @param {(name: string) => void} [h.setFileNameLabel]
 */
export function initBoardController(h) {
  hooks = h;
  rootEl = document.getElementById("board");
  if (!rootEl) return;

  fileInputEl = document.createElement("input");
  fileInputEl.type = "file";
  fileInputEl.accept = "application/pdf";
  fileInputEl.multiple = true;
  fileInputEl.hidden = true;
  document.body.append(fileInputEl);
  fileInputEl.addEventListener("change", async () => {
    const files = [...(fileInputEl.files || [])];
    fileInputEl.value = "";
    for (const file of files) {
      await addPdfFile(file);
    }
  });
}

export async function enterBoardMode({ name = "Untitled board", restore = null } = {}) {
  if (!rootEl || !hooks) return;
  destroyMounts();
  board = restore
    ? {
        ...createEmptyBoard(restore.name || name),
        ...restore,
        history: [],
        redoStack: [],
        selectedId: null,
        selectedKind: null,
        selectedColumnId: null,
        dirty: false,
        lastPointer: { x: 40, y: 40, clientX: 0, clientY: 0 },
      }
    : createEmptyBoard(name);
  ensureBoardV2(board);

  hooks.hideSingleDoc?.();
  rootEl.classList.remove("hidden");
  document.body.classList.add("boardMode");
  hooks.setFileNameLabel?.(board.name);
  hooks.onEntered?.();

  const handlers = makeViewHandlers();
  renderBoardChrome(rootEl, board, handlers);
  setHitTestCamera(rootEl, board.camera);
  syncBoardModeChrome();

  unwireClipboard?.();
  unwireClipboard = wireBoardClipboard(rootEl, {
    onPdf: (file, hit) => addPdfFile(file, hit),
    onImage: (payload, hit) => placeImage(payload, hit),
    getClientPoint: () => {
      // Paste at the cursor when it's over the board; otherwise the viewport centre (never off-screen).
      const r = rootEl.getBoundingClientRect();
      const { clientX, clientY } = board.lastPointer || {};
      const inside = clientX > r.left && clientX < r.right && clientY > r.top && clientY < r.bottom;
      return inside ? { clientX, clientY } : { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    },
    shouldIgnore: () => !isBoardMode(),
  });

  unwirePointer?.();
  unwirePointer = attachPointerTracker(rootEl, (p) => {
    board.lastPointer = p;
  });

  unwireCamera?.();
  unwireCamera = wireBoardCamera();

  rootEl.addEventListener("pointerdown", onBoardPointerDown);

  for (const col of [...board.columns]) {
    if (col.pdfBytes && !col.pdfDoc) {
      await ensurePdfDoc(col);
    }
    if (col.pdfBytes) rememberColumnPayload(col);
  }
  await remountAllColumns();
  onBoardToolChanged(hooks?.getTool?.() || "select");
  schedulePersist({ markDirty: false });
  updateBoardStatus();
}

export async function exitBoardMode({ clearSession = false } = {}) {
  if (!board) return;
  boardGeneration += 1;
  clearTimeout(persistTimer);
  clearTimeout(driveTimer);
  persistTimer = null;
  driveTimer = null;
  destroyMounts();
  unwireClipboard?.();
  unwireClipboard = null;
  unwirePointer?.();
  unwirePointer = null;
  unwireCamera?.();
  unwireCamera = null;
  rootEl?.removeEventListener("pointerdown", onBoardPointerDown);
  if (clearSession) await clearBoardSession();
  board = null;
  clearDetachedColumnPayloads();
  rootEl?.classList.add("hidden");
  rootEl && (rootEl.innerHTML = "");
  document.body.classList.remove("boardMode");
  hooks?.showSingleDoc?.();
  hooks?.onExited?.();
}

export async function tryRestoreBoardSession() {
  if (!lastSessionWasBoard()) return false;
  const data = await loadBoardSession();
  if (!data) return false;
  await enterBoardMode({ restore: data });
  return true;
}

function makeViewHandlers() {
  return {
    onAddPdf: () => fileInputEl?.click(),
    onCloseColumn: (id) => closeColumn(id),
    onActivateColumn: (id) => {
      if (!board) return;
      board.activeColumnId = id;
      applyColumnWidths(rootEl, board);
    },
    onZoomColumn: (id, dir) => zoomColumn(id, dir),
    onFitAll: () => fitAllCamera({ animate: true }),
    onZoomCamera: (dir) => zoomBoardCamera(dir > 0 ? 1.12 : 1 / 1.12),
    onToggleHand: () => toggleHandMode(),
    onDragObjectStart: (e, id) => beginObjectDrag(e, id),
    onResizeObjectStart: (e, id) => beginObjectResize(e, id),
    getTool: () => hooks?.getTool?.() || "select",
    getInteractionMode: () => (spaceDown ? "hand" : board?.interactionMode || "select"),
    getCameraScale: () => board?.camera?.scale || 1,
    onSelectItem: (id) => {
      board.selectedId = id;
      board.selectedKind = "item";
      board.selectedColumnId = null;
      refreshAllOverlays();
    },
    onSelectAnnotation: (columnId, id) => {
      const same =
        board.selectedId === id &&
        board.selectedKind === "annotation" &&
        board.selectedColumnId === columnId;
      board.selectedId = id;
      board.selectedKind = "annotation";
      board.selectedColumnId = columnId;
      board.activeColumnId = columnId;
      if (!same) refreshAllOverlays();
    },
    onItemChange: (id, patch) => {
      const item = findItem(board, id);
      if (!item) return;
      Object.assign(item, patch);
      board.dirty = true;
      if (patch && ("covered" in patch || "checked" in patch || "text" in patch || "x" in patch || "y" in patch)) {
        refreshWorldSize(board);
        applyWorldSize(rootEl, board);
        refreshAllOverlays();
      }
      schedulePersist();
    },
    onAnnotationChange: (columnId, id, patch) => {
      const col = board.columns.find((c) => c.id === columnId);
      const ann = col?.annotations.find((a) => a.id === id);
      if (!ann) return;
      Object.assign(ann, patch);
      board.dirty = true;
      if (patch && ("covered" in patch || "checked" in patch || "text" in patch)) {
        refreshAllOverlays();
      }
      schedulePersist();
    },
    onDragStart: () => {
      if (board) pushBoardHistory(board);
    },
  };
}

async function remountAllColumns() {
  destroyMounts();
  if (!board || !rootEl) return;
  ensureBoardV2(board);
  rebuildColumns(rootEl, board, makeViewHandlers());
  applyCameraDom(rootEl, board);
  applyWorldSize(rootEl, board);
  setHitTestCamera(rootEl, board.camera);
  syncBoardEmpty(rootEl, board);
  syncHandButton(rootEl, board);
  syncBoardModeChrome();

  for (const col of board.columns) {
    await mountOneColumn(col);
  }
  refreshVisibleAll();
}

async function mountOneColumn(col) {
  if (!rootEl) return;
  const els = getColumnElements(rootEl, col.id);
  if (!els?.scrollEl || !els?.pagesEl || !col.pdfDoc) return;

  // Visibility root = board viewport (no inner scroll); pages stack in world space.
  const mount = await mountColumnPages({
    scrollEl: rootEl,
    pagesEl: els.pagesEl,
    pdfDoc: col.pdfDoc,
    zoom: col.zoom,
    rotation: col.rotation,
    columnId: col.id,
    onPageInfo: (info) => {
      col.pageInfo = info;
      // Frame hugs the pages (16px padding each side) so page zoom never spills outside it.
      const widest = info.reduce((m, p) => Math.max(m, p.width || 0), 0);
      if (widest > 0) col.width = Math.round(widest + 32);
      applyColumnWidths(rootEl, board);
      refreshWorldSize(board);
      applyWorldSize(rootEl, board);
    },
    getCameraScale: () => board?.camera?.scale || 1,
    onOverlayReady: (page, overlay) => wireOverlay(col.id, page, overlay),
  });
  columnMounts.set(col.id, mount);
  renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
}

function refreshVisibleAll() {
  for (const [, m] of columnMounts) m.refreshVisible?.();
}

function destroyMounts() {
  for (const [, m] of columnMounts) m.destroy?.();
  columnMounts.clear();
}

async function ensurePdfDoc(col) {
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib) throw new Error("pdf.js not loaded");
  const loadingTask = pdfjsLib.getDocument({ data: col.pdfBytes.slice(0) });
  col.pdfDoc = await loadingTask.promise;
}

async function sha256Column(col) {
  if (col.pdfFingerprint) return col.pdfFingerprint;
  col.pdfFingerprint = await hooks.sha256(col.pdfBytes);
  return col.pdfFingerprint;
}

export async function addPdfFile(file, hit = null) {
  if (!board) return;
  try {
    const buf = await file.arrayBuffer();
    await addPdfBytes(file.name || "document.pdf", buf, hit);
  } catch (error) {
    hooks?.handleError?.(error, "Could not add PDF to board.");
  }
}

export async function addPdfBytes(pdfName, arrayBuffer, hit = null) {
  if (!board) await enterBoardMode();
  const bytes = arrayBuffer.slice(0);
  const pose =
    hit?.kind === "board"
      ? { x: hit.x, y: hit.y, width: 520 }
      : nextObjectPose(board);
  const col = createColumn({
    pdfName,
    pdfBytes: bytes,
    x: pose.x,
    y: pose.y,
    width: pose.width,
  });
  await ensurePdfDoc(col);
  await sha256Column(col);
  rememberColumnPayload(col);
  pushBoardHistory(board);
  board.columns.push(col);
  board.activeColumnId = col.id;
  refreshWorldSize(board);
  // Mount only the new PDF — re-rendering every open PDF on each add is slow on big boards.
  appendColumnEl(rootEl, board, col, makeViewHandlers());
  applyColumnWidths(rootEl, board);
  applyWorldSize(rootEl, board);
  await mountOneColumn(col);
  col.pdfDoc && columnMounts.get(col.id)?.refreshVisible?.();
  syncBoardEmpty(rootEl, board);
  schedulePersist();
  hooks?.status?.(`Added “${pdfName}” to the board.`);
}

async function closeColumn(id) {
  if (!board) return;
  const closing = board.columns.find((c) => c.id === id);
  if (closing) rememberColumnPayload(closing);
  pushBoardHistory(board);
  const mount = columnMounts.get(id);
  mount?.destroy?.();
  columnMounts.delete(id);
  board.columns = board.columns.filter((c) => c.id !== id);
  if (board.activeColumnId === id) board.activeColumnId = board.columns[0]?.id || null;
  getColumnElements(rootEl, id)?.colEl.remove();
  applyColumnWidths(rootEl, board);
  refreshWorldSize(board);
  applyWorldSize(rootEl, board);
  syncBoardEmpty(rootEl, board);
  schedulePersist();
}

async function applyColumnZoom(col, newZoom) {
  const next = Math.max(0.5, Math.min(3, Number(newZoom) || 1.25));
  // Phase 1: column annotations are page points — zoom is camera only.
  col.zoom = next;
  board.activeColumnId = col.id;
  const mount = columnMounts.get(col.id);
  mount?.destroy?.();
  columnMounts.delete(col.id);
  await mountOneColumn(col);
  schedulePersist();
}

async function zoomColumn(id, dir) {
  const col = board?.columns.find((c) => c.id === id);
  if (!col) return;
  const steps = [0.75, 1, 1.25, 1.5, 2, 2.5];
  let idx = steps.findIndex((z) => z >= col.zoom - 0.01);
  if (idx < 0) idx = 2;
  idx = Math.max(0, Math.min(steps.length - 1, idx + dir));
  await applyColumnZoom(col, steps[idx]);
}

export async function zoomActiveBoardColumn(dir) {
  if (!board) return false;
  // Toolbar +/- zooms the shared camera (OneNote-beat: one scroll surface).
  zoomBoardCamera(dir > 0 ? 1.12 : 1 / 1.12);
  return true;
}

export async function setActiveBoardColumnZoom(zoom) {
  if (!board) return false;
  const rect = rootEl.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  board.camera = zoomCameraAtClient(board.camera, cx, cy, zoom, rect);
  flushCameraDom();
  return true;
}

function schedulePersist({ markDirty = true } = {}) {
  if (!board) return;
  if (markDirty) board.dirty = true;
  const gen = boardGeneration;
  const boardRef = board;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (gen !== boardGeneration || board !== boardRef) return;
    persistBoardSession(boardRef).catch(() => {});
  }, 1200);
  clearTimeout(driveTimer);
  driveTimer = setTimeout(() => {
    if (gen !== boardGeneration || board !== boardRef) return;
    if (!markDirty && !boardRef.dirty) return;
    hooks?.scheduleDriveSave?.();
  }, 5000);
}

export async function flushBoardPersist() {
  if (!board) return;
  await persistBoardSession(board);
}

function syncBoardModeChrome() {
  if (!rootEl || !board) return;
  rootEl.classList.toggle("board-hand", board.interactionMode === "hand" || spaceDown);
  syncHandButton(rootEl, board);
}

function updateBoardStatus() {
  if (!board) return;
  const mode =
    board.interactionMode === "hand" || spaceDown
      ? "Hand"
      : (hooks?.getTool?.() || "select");
  const label = typeof mode === "string" ? mode : "select";
  hooks?.status?.(
    `Board · ${label.charAt(0).toUpperCase()}${label.slice(1)} · ${board.columns.length} PDF(s) · scroll to move · Ctrl+scroll or +/− to zoom`,
  );
}

function flushCameraDom({ settle = false } = {}) {
  if (!board || !rootEl) return;
  setHitTestCamera(rootEl, board.camera);
  applyCameraDom(rootEl, board);
  const moving = cameraMoving && !settle;
  rootEl.querySelector("#boardWorld")?.classList.toggle("moving", moving);
  // During pan/zoom motion: no re-rasterizing, but fill newly exposed blank pages (throttled).
  if (moving) {
    const now = performance.now();
    if (now - lastMovingFill > 90) {
      lastMovingFill = now;
      for (const [, m] of columnMounts) m.refreshVisible?.({ moving: true });
    }
    return;
  }
  if (!cameraRaf) {
    cameraRaf = requestAnimationFrame(() => {
      cameraRaf = 0;
      refreshVisibleAll();
    });
  }
}

function zoomBoardCamera(factor, clientX, clientY) {
  if (!board || !rootEl) return;
  const rect = rootEl.getBoundingClientRect();
  const cx = Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2;
  const cy = Number.isFinite(clientY) ? clientY : rect.top + rect.height / 2;
  const next = clampScale((board.camera.scale || 1) * factor);
  board.camera = zoomCameraAtClient(board.camera, cx, cy, next, rect);
  // Repeated +/−/Ctrl+wheel steps re-render pages once, after the last step.
  cameraMoving = true;
  flushCameraDom();
  clearTimeout(zoomSettleTimer);
  zoomSettleTimer = setTimeout(() => {
    cameraMoving = false;
    flushCameraDom({ settle: true });
  }, 160);
  schedulePersist({ markDirty: false });
}

function fitAllCamera({ animate = false } = {}) {
  if (!board || !rootEl) return;
  refreshWorldSize(board);
  applyWorldSize(rootEl, board);
  const bounds = computeContentBounds(board);
  const rect = rootEl.getBoundingClientRect();
  board.camera = bounds
    ? fitCameraToBounds(bounds, rect.width, rect.height, { padding: 56, maxScale: 1.25 })
    : { x: 0, y: 0, scale: 1 };
  flushCameraDom();
  schedulePersist({ markDirty: false });
  updateBoardStatus();
}

function toggleHandMode() {
  if (!board) return;
  board.interactionMode = board.interactionMode === "hand" ? "select" : "hand";
  syncBoardModeChrome();
  updateBoardStatus();
}

function beginCameraPan(event, { tapDeselects = false } = {}) {
  if (!board || !rootEl) return;
  // A second finger becomes a pinch (touch handlers), not a second concurrent pan.
  if (activeCameraPanEnd) return;
  event.preventDefault();
  const pid = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  let lastX = event.clientX;
  let lastY = event.clientY;
  rootEl.classList.add("board-panning");
  cameraMoving = true;
  try {
    rootEl.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  const move = (e) => {
    if (e.pointerId !== pid) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    board.camera = panCamera(board.camera, dx, dy);
    flushCameraDom();
  };
  const up = (e) => {
    if (e && e.pointerId !== pid) return;
    activeCameraPanEnd = null;
    rootEl.removeEventListener("pointermove", move);
    rootEl.removeEventListener("pointerup", up);
    rootEl.removeEventListener("pointercancel", up);
    rootEl.classList.remove("board-panning");
    cameraMoving = false;
    flushCameraDom({ settle: true });
    schedulePersist({ markDirty: false });
    if (tapDeselects && e?.type === "pointerup" && Math.hypot(e.clientX - startX, e.clientY - startY) < 6) {
      board.selectedId = null;
      board.selectedKind = null;
      refreshAllOverlays();
    }
  };
  activeCameraPanEnd = up;
  rootEl.addEventListener("pointermove", move);
  rootEl.addEventListener("pointerup", up);
  rootEl.addEventListener("pointercancel", up);
}

function beginObjectDrag(event, columnId) {
  if (!board || isPanGesture(event)) return;
  const col = board.columns.find((c) => c.id === columnId);
  if (!col) return;
  event.preventDefault();
  event.stopPropagation();
  const pid = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  const origX = col.x;
  const origY = col.y;
  const grid = 24;
  let moved = false;
  const move = (e) => {
    if (e.pointerId !== pid) return;
    const s = Math.max(board.camera.scale || 1, 0.001);
    if (!moved) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < 3) return;
      moved = true;
      pushBoardHistory(board);
    }
    let nx = origX + (e.clientX - startX) / s;
    let ny = origY + (e.clientY - startY) / s;
    if (!e.shiftKey) {
      nx = Math.round(nx / grid) * grid;
      ny = Math.round(ny / grid) * grid;
    }
    col.x = nx;
    col.y = ny;
    applyColumnWidths(rootEl, board);
  };
  const up = (e) => {
    if (e && e.pointerId !== pid) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (!moved) return;
    refreshWorldSize(board);
    applyWorldSize(rootEl, board);
    schedulePersist();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

function beginObjectResize(event, columnId) {
  const col = board?.columns.find((c) => c.id === columnId);
  if (!col) return;
  event.preventDefault();
  const pid = event.pointerId;
  const startX = event.clientX;
  const origW = col.width || 520;
  let resized = false;
  const move = (e) => {
    if (e.pointerId !== pid) return;
    if (!resized) {
      if (Math.abs(e.clientX - startX) < 3) return;
      resized = true;
      pushBoardHistory(board);
    }
    const s = Math.max(board.camera.scale || 1, 0.001);
    col.width = Math.max(240, origW + (e.clientX - startX) / s);
    applyColumnWidths(rootEl, board);
  };
  const up = async (e) => {
    if (e && e.pointerId !== pid) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    if (!resized) return;
    // Remount pages at new display width: scale pageZoom so content fits width roughly
    const info0 = col.pageInfo?.[0];
    if (info0?.width && col.width) {
      const baseZoom = col.zoom || 1.25;
      const layoutAtZoom1 = info0.width / baseZoom;
      if (layoutAtZoom1 > 0) {
        const target = (col.width - 32) / layoutAtZoom1;
        await applyColumnZoom(col, Math.max(0.5, Math.min(3, target)));
      }
    }
    refreshWorldSize(board);
    applyWorldSize(rootEl, board);
    schedulePersist();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

function wireBoardCamera() {
  /** @type {Map<number, {x:number,y:number}>} */
  const touches = new Map();
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let lastPinchMid = null;

  const onWheel = (event) => {
    if (!isBoardMode() || !board) return;
    event.preventDefault();
    event.stopPropagation();
    cameraMoving = true;
    if (event.ctrlKey || event.metaKey) {
      // Ctrl+wheel (and trackpad pinch, which Chromium reports as ctrl+wheel) zooms at the cursor.
      const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
      zoomBoardCamera(factor, event.clientX, event.clientY);
    } else {
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rootEl.clientHeight : 1;
      let dx = event.deltaX * unit;
      let dy = event.deltaY * unit;
      if (event.shiftKey && !dx) {
        dx = dy;
        dy = 0;
      }
      board.camera = panCamera(board.camera, -dx, -dy);
      flushCameraDom();
      schedulePersist({ markDirty: false });
    }
    clearTimeout(onWheel._settle);
    onWheel._settle = setTimeout(() => {
      cameraMoving = false;
      flushCameraDom({ settle: true });
    }, 140);
  };
  const onKeyDown = (event) => {
    if (!isBoardMode() || !board) return;
    if (event.target?.closest?.("input,textarea,[contenteditable=true]")) return;
    if (event.code === "Space" && !event.repeat) {
      spaceDown = true;
      syncBoardModeChrome();
      event.preventDefault();
    }
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    if (plain && (event.key === "h" || event.key === "H")) toggleHandMode();
    if (plain && (event.key === "v" || event.key === "V")) setBoardInteractionMode("select");
    if (plain && event.key === "0") fitAllCamera({ animate: true });
    if (event.key === "+" || event.key === "=") zoomBoardCamera(1.12);
    if (event.key === "-" || event.key === "_") zoomBoardCamera(1 / 1.12);
    if (board.selectedKind === "item" && board.selectedId && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      const item = findItem(board, board.selectedId);
      if (item) {
        event.preventDefault();
        const step = event.shiftKey ? 24 : 4;
        if (event.key === "ArrowLeft") item.x -= step;
        if (event.key === "ArrowRight") item.x += step;
        if (event.key === "ArrowUp") item.y -= step;
        if (event.key === "ArrowDown") item.y += step;
        renderFreeformItems(rootEl, board, makeViewHandlers());
        schedulePersist();
      }
    }
  };
  const onKeyUp = (event) => {
    if (event.code === "Space") {
      // A focused toolbar button would otherwise "click" on Space release after a pan.
      if (isBoardMode() && !event.target?.closest?.("input,textarea,[contenteditable=true]")) {
        event.preventDefault();
      }
      spaceDown = false;
      syncBoardModeChrome();
    }
  };
  // Alt-tab while holding Space never delivers keyup; don't leave the board stuck in pan mode.
  const onBlur = () => {
    if (!spaceDown) return;
    spaceDown = false;
    syncBoardModeChrome();
  };
  const onTouchStart = (event) => {
    if (!isBoardMode() || !board) return;
    for (const t of event.changedTouches) touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    if (touches.size === 2) {
      // The first finger may already have started a stroke or a pan; the pinch takes over.
      cancelActiveBoardInk();
      activeCameraPanEnd?.();
      const pts = [...touches.values()];
      pinchStartDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      pinchStartScale = board.camera.scale || 1;
      lastPinchMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      cameraMoving = true;
    }
  };
  const onTouchMove = (event) => {
    if (!isBoardMode() || !board || touches.size < 2) return;
    event.preventDefault();
    for (const t of event.changedTouches) touches.set(t.identifier, { x: t.clientX, y: t.clientY });
    const pts = [...touches.values()];
    if (pts.length < 2) return;
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
    const midX = (pts[0].x + pts[1].x) / 2;
    const midY = (pts[0].y + pts[1].y) / 2;
    const next = clampScale(pinchStartScale * (dist / pinchStartDist));
    const rect = rootEl.getBoundingClientRect();
    board.camera = zoomCameraAtClient(board.camera, midX, midY, next, rect);
    if (lastPinchMid) {
      board.camera = panCamera(board.camera, midX - lastPinchMid.x, midY - lastPinchMid.y);
    }
    lastPinchMid = { x: midX, y: midY };
    flushCameraDom();
  };
  const onTouchEnd = (event) => {
    for (const t of event.changedTouches) touches.delete(t.identifier);
    if (touches.size < 2) {
      lastPinchMid = null;
      if (cameraMoving) {
        cameraMoving = false;
        flushCameraDom({ settle: true });
        schedulePersist({ markDirty: false });
      }
    }
  };
  rootEl.addEventListener("wheel", onWheel, { passive: false });
  rootEl.addEventListener("touchstart", onTouchStart, { passive: true });
  rootEl.addEventListener("touchmove", onTouchMove, { passive: false });
  rootEl.addEventListener("touchend", onTouchEnd);
  rootEl.addEventListener("touchcancel", onTouchEnd);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  return () => {
    window.removeEventListener("blur", onBlur);
    rootEl.removeEventListener("wheel", onWheel);
    rootEl.removeEventListener("touchstart", onTouchStart);
    rootEl.removeEventListener("touchmove", onTouchMove);
    rootEl.removeEventListener("touchend", onTouchEnd);
    rootEl.removeEventListener("touchcancel", onTouchEnd);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}

export function setBoardInteractionMode(mode) {
  if (!board) return;
  board.interactionMode = mode === "hand" ? "hand" : "select";
  syncBoardModeChrome();
  updateBoardStatus();
}

export function getBoardSourcePath() {
  return board?.boardSourcePath || "";
}

export function setBoardSourcePath(path) {
  if (!board) return;
  board.boardSourcePath = path || "";
}

/**
 * Build PDF bytes for Save (same button as single-doc).
 */
/**
 * @param {{ buildColumnBytes: Function, buildPaperBytes: Function }} builders full-fidelity page bakers from the app
 */
export async function exportBoardPdfBytes(builders) {
  if (!board) throw new Error("No board open.");
  cancelActiveBoardInk();
  return buildBoardPdfBytes(board, builders);
}

export { fitAllCamera, toggleHandMode, zoomBoardCamera };

function placeImage(payload, hit) {
  if (!board) return;
  const toolDefaults = {
    type: "image",
    w: payload.w,
    h: payload.h,
    imageDataUrl: payload.dataUrl,
  };
  placeAtHit(hit, toolDefaults);
}

function placeAtHit(hit, partial) {
  if (!board) return;
  pushBoardHistory(board);
  const id = uid();
  if (hit?.kind === "page") {
    const col = board.columns.find((c) => c.id === hit.columnId);
    if (!col) return placeFreeform(hit, partial, id);
    const z = Math.max(Number(col.zoom) || 1, 0.01);
    const ann = cleanPageAnnotation({
      id,
      page: hit.page,
      x: hit.x / z,
      y: hit.y / z,
      ...partial,
      ...(Number.isFinite(partial?.w) ? { w: partial.w / z } : {}),
      ...(Number.isFinite(partial?.h) ? { h: partial.h / z } : {}),
      ...(Number.isFinite(partial?.fontSize) ? { fontSize: partial.fontSize / z } : {}),
      ...(Number.isFinite(partial?.stroke) ? { stroke: partial.stroke / z } : {}),
    });
    if (!ann) return;
    // Center-ish for images
    if (ann.type === "image" || ann.type === "signature") {
      ann.x = Math.max(0, hit.x / z - ann.w / 2);
      ann.y = Math.max(0, hit.y / z - ann.h / 2);
    }
    col.annotations.push(ann);
    board.selectedId = id;
    board.selectedKind = "annotation";
    board.selectedColumnId = col.id;
    board.activeColumnId = col.id;
    renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
  } else {
    placeFreeform(hit, partial, id);
  }
  refreshWorldSize(board);
  applyWorldSize(rootEl, board);
  schedulePersist();
}

function placeFreeform(hit, partial, id = uid()) {
  const x = hit?.kind === "board" ? hit.x : board.lastPointer.x || 40;
  const y = hit?.kind === "board" ? hit.y : board.lastPointer.y || 40;
  const item = cleanBoardItem({
    id,
    x: x - (partial.w || 40) / 4,
    y: y - (partial.h || 40) / 4,
    ...partial,
  });
  if (!item) return;
  board.items.push(item);
  board.selectedId = id;
  board.selectedKind = "item";
  board.selectedColumnId = null;
  renderFreeformItems(rootEl, board, makeViewHandlers());
  syncBoardEmpty(rootEl, board);
}

function placeWithTool(tool, hit) {
  if (tool === "text" || tool === "note") {
    placeAtHit(hit, {
      type: tool,
      w: 190,
      h: tool === "note" ? 110 : 36,
      text: "",
      color: hooks.getColor?.() || "#111827",
      fontSize: hooks.getSize?.() || 16,
    });
    return;
  }
  if (tool === "signature") {
    const dataUrl = hooks.getSignature?.() || "";
    if (!dataUrl) {
      hooks.status?.("Create a signature first (More → Create Signature).");
      return;
    }
    placeAtHit(hit, { type: "signature", w: 190, h: 72, imageDataUrl: dataUrl });
    return;
  }
  if (tool === "image") {
    const dataUrl = hooks.getSavedImage?.() || "";
    if (!dataUrl) {
      hooks.status?.("Pick an image first, or paste a screenshot.");
      return;
    }
    placeAtHit(hit, { type: "image", w: 180, h: 140, imageDataUrl: dataUrl });
  }
}

function isPanGesture(event) {
  return event.button === 1 || spaceDown || board?.interactionMode === "hand";
}

/** One finger in Select mode moves the paper (like any touch canvas); items handle their own drags first. */
function isTouchSelectPan(event) {
  return event.pointerType === "touch" && (hooks?.getTool?.() || "select") === "select";
}

/**
 * App tool changed while on the board: leave Hand mode so the tool actually works, drop any
 * half-drawn stroke, and re-render overlays (text boxes are editable only in some tools).
 */
export function onBoardToolChanged(tool) {
  if (!board || !rootEl) return;
  cancelActiveBoardInk();
  if (tool !== "select" && board.interactionMode === "hand") {
    board.interactionMode = "select";
    syncBoardModeChrome();
  }
  const crosshair = ["draw", "highlight", "redact", "sticker", "formtext", "formcheck", "sigfield", "shape", "erase"];
  rootEl.classList.toggle("board-crosshair", crosshair.includes(tool));
  refreshAllOverlays();
}

function onBoardPointerDown(event) {
  if (!board || !isBoardMode()) return;
  // Buttons must stay clickable in Hand mode: pointer capture would retarget the click.
  if (event.button !== 1 && event.target.closest("button, .boardCamToolbar, .boardEmptyActions, .boardColResize")) {
    return;
  }
  if (isPanGesture(event)) {
    beginCameraPan(event);
    return;
  }
  if (event.target.closest(".ann") || event.target.closest(".boardColumnChrome")) {
    return;
  }
  if (isTouchSelectPan(event)) {
    beginCameraPan(event, { tapDeselects: true });
    return;
  }
  if (event.target.closest(".overlay")) return;
  if (!shouldAcceptInkPointer(event)) return;
  if (event.pointerType === "pen") {
    cancelActiveBoardInk();
    notePenPointerDown(event.pointerId);
  }

  const tool = hooks?.getTool?.() || "select";
  const hit = hitTestBoardPoint(event.clientX, event.clientY, rootEl);

  if (tool === "select") {
    board.selectedId = null;
    board.selectedKind = null;
    refreshAllOverlays();
    return;
  }

  if (tool === "draw") {
    beginDraw(event, hit);
    return;
  }

  const dragRectTools = new Set(["highlight", "redact", "sticker", "formtext", "formcheck", "sigfield"]);
  if (dragRectTools.has(tool)) {
    beginDragRect(event, hit, tool);
    return;
  }

  placeWithTool(tool, hit);
}

function wireOverlay(columnId, page, overlay) {
  // The board has no native scroll: touch pans/pinches are handled here, never by the browser.
  overlay.style.touchAction = "none";
  overlay.addEventListener("pointerdown", (event) => {
    if (event.target !== overlay) return;
    // Let the board root own panning so the gesture isn't started twice.
    if (isPanGesture(event) || isTouchSelectPan(event)) return;
    if (!shouldAcceptInkPointer(event)) return;
    if (event.pointerType === "pen") {
      cancelActiveBoardInk();
      notePenPointerDown(event.pointerId);
    }
    board.activeColumnId = columnId;
    const tool = hooks?.getTool?.() || "select";
    const rect = overlay.getBoundingClientRect();
    const s = Math.max(board.camera?.scale || 1, 0.001);
    const hit = {
      kind: "page",
      columnId,
      page,
      x: (event.clientX - rect.left) / s,
      y: (event.clientY - rect.top) / s,
    };

    if (tool === "select") {
      board.selectedId = null;
      board.selectedKind = null;
      refreshAllOverlays();
      return;
    }
    if (tool === "draw") {
      beginDraw(event, hit);
      return;
    }
    const dragRectTools = new Set(["highlight", "redact", "sticker", "formtext", "formcheck", "sigfield"]);
    if (dragRectTools.has(tool)) {
      beginDragRect(event, hit, tool);
      return;
    }
    placeWithTool(tool, hit);
  });
}

function beginDraw(event, hit) {
  if (!shouldAcceptInkPointer(event)) return;
  if (event.pointerType === "pen") notePenPointerDown(event.pointerId);
  event.preventDefault();
  pushBoardHistory(board);
  const id = uid();
  const color = hooks.getColor?.() || "#111827";
  const stroke = Math.max(1, Number(hooks.getSize?.()) || 3);
  const points = [];
  const pid = event.pointerId;

  const pressureOf = (e) => {
    const p = normalizePressure(e);
    return Math.min(1, p + tiltWidthBoost(e) * 0.5);
  };

  const addPoint = (e, h) => {
    const p = pressureOf(e);
    if (h?.kind === "page") {
      points.push({ x: h.x, y: h.y, p });
    } else if (h?.kind === "board") {
      points.push({ x: h.x, y: h.y, p });
    }
  };

  const isPage = hit?.kind === "page";
  addPoint(event, hit);

  const move = (e) => {
    if (!shouldAcceptInkPointer(e, { activePointerId: pid })) return;
    if (e.pointerType === "pen") notePenActivity();
    let h = hit;
    if (isPage) {
      const colEls = getColumnElements(rootEl, hit.columnId);
      const shell = colEls?.pagesEl?.querySelector(`.pageShell[data-page="${hit.page}"]`);
      if (shell) {
        const r = shell.getBoundingClientRect();
        const s = Math.max(board.camera?.scale || 1, 0.001);
        h = {
          kind: "page",
          columnId: hit.columnId,
          page: hit.page,
          x: (e.clientX - r.left) / s,
          y: (e.clientY - r.top) / s,
        };
      }
    } else {
      h = boardSpaceFromClient(e.clientX, e.clientY, rootEl);
    }
    addPoint(e, h);
    // live preview via temporary assignment
    previewDrawing(id, isPage ? hit : h, points, color, stroke);
  };

  const finishListeners = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    activeBoardDrawCleanup = null;
  };

  const up = (e) => {
    if (e && e.pointerId !== pid) return;
    if (event.pointerType === "pen" || e?.pointerType === "pen") notePenPointerUp(pid);
    finishListeners();
    if (points.length < 2) return;
    const pad = maxPointStroke(points, stroke);
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const bounds = {
      x: Math.min(...xs) - pad - 2,
      y: Math.min(...ys) - pad - 2,
      w: Math.max(10, Math.max(...xs) - Math.min(...xs) + pad * 2 + 4),
      h: Math.max(10, Math.max(...ys) - Math.min(...ys) + pad * 2 + 4),
    };
    const partial = {
      type: "drawing",
      ...bounds,
      points,
      color,
      stroke,
    };
    if (isPage) {
      const col = board.columns.find((c) => c.id === hit.columnId);
      const layoutAnn = { id, page: hit.page, ...partial };
      const pageAnn = annotationToPage(layoutAnn, col?.zoom || 1);
      const ann = cleanPageAnnotation(pageAnn);
      if (ann && col) {
        // remove preview if added
        col.annotations = col.annotations.filter((a) => a.id !== id);
        col.annotations.push(ann);
        board.selectedId = id;
        board.selectedKind = "annotation";
        board.selectedColumnId = col.id;
        renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
      }
    } else {
      board.items = board.items.filter((i) => i.id !== id);
      const item = cleanBoardItem({ id, ...partial });
      if (item) {
        board.items.push(item);
        board.selectedId = id;
        board.selectedKind = "item";
        renderFreeformItems(rootEl, board, makeViewHandlers());
      }
    }
    schedulePersist();
  };

  activeBoardDrawCleanup = () => {
    if (event.pointerType === "pen") notePenPointerUp(pid);
    finishListeners();
    // Drop unfinished preview stroke.
    if (isPage) {
      const col = board.columns.find((c) => c.id === hit.columnId);
      if (col) {
        col.annotations = col.annotations.filter((a) => a.id !== id);
        renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
      }
    } else {
      board.items = board.items.filter((i) => i.id !== id);
      renderFreeformItems(rootEl, board, makeViewHandlers());
    }
  };

  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

function previewDrawing(id, hit, points, color, stroke) {
  if (!points.length) return;
  const pad = maxPointStroke(points, stroke);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const bounds = {
    x: Math.min(...xs) - pad - 2,
    y: Math.min(...ys) - pad - 2,
    w: Math.max(10, Math.max(...xs) - Math.min(...xs) + pad * 2 + 4),
    h: Math.max(10, Math.max(...ys) - Math.min(...ys) + pad * 2 + 4),
  };
  if (hit?.kind === "page") {
    const col = board.columns.find((c) => c.id === hit.columnId);
    if (!col) return;
    const layoutAnn = { id, type: "drawing", page: hit.page, points: [...points], color, stroke, ...bounds };
    const pageAnn = annotationToPage(layoutAnn, col.zoom || 1);
    let ann = col.annotations.find((a) => a.id === id);
    if (!ann) {
      ann = { ...pageAnn };
      col.annotations.push(ann);
    } else {
      Object.assign(ann, pageAnn);
    }
    renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
  } else {
    let item = board.items.find((i) => i.id === id);
    if (!item) {
      item = { id, type: "drawing", points: [], color, stroke, ...bounds };
      board.items.push(item);
    }
    Object.assign(item, bounds, { points: [...points], color, stroke });
    renderFreeformItems(rootEl, board, makeViewHandlers());
  }
}

function beginDragRect(event, hit, type) {
  event.preventDefault();
  pushBoardHistory(board);
  const id = uid();
  const start = hit?.kind === "page"
    ? { ...hit }
    : boardSpaceFromClient(event.clientX, event.clientY, rootEl) || { kind: "board", x: 0, y: 0 };

  const extra =
    type === "highlight"
      ? { color: hooks.getColor?.() || "#fff200", opacity: 0.35 }
      : type === "redact"
        ? { color: "#111827", opacity: 1 }
        : type === "sticker"
          ? { label: "Tap to reveal", covered: true }
          : type === "formcheck"
            ? { checked: false }
            : type === "sigfield"
              ? { label: "Sign here" }
              : { text: "", fontSize: hooks.getSize?.() || 13 };

  const isPage = start?.kind === "page";
  const colZoom = isPage
    ? (board.columns.find((c) => c.id === start.columnId)?.zoom || 1)
    : 1;
  if (isPage) {
    const col = board.columns.find((c) => c.id === start.columnId);
    const layoutAnn = {
      id,
      type,
      page: start.page,
      x: start.x,
      y: start.y,
      w: 1,
      h: 1,
      ...extra,
    };
    const ann = cleanPageAnnotation(annotationToPage(layoutAnn, colZoom));
    if (ann && col) col.annotations.push(ann);
  } else {
    const item = cleanBoardItem({
      id,
      type,
      x: start?.x || 0,
      y: start?.y || 0,
      w: 1,
      h: 1,
      ...extra,
    });
    if (item) board.items.push(item);
  }

  const move = (e) => {
    let cur;
    if (isPage) {
      const shell = rootEl.querySelector(
        `.boardColumn[data-column-id="${CSS.escape(start.columnId)}"] .pageShell[data-page="${start.page}"]`
      );
      if (!shell) return;
      const r = shell.getBoundingClientRect();
      const s = Math.max(board.camera?.scale || 1, 0.001);
      cur = { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s };
      const ann = board.columns.find((c) => c.id === start.columnId)?.annotations.find((a) => a.id === id);
      if (!ann) return;
      const layout = {
        x: Math.min(start.x, cur.x),
        y: Math.min(start.y, cur.y),
        w: Math.max(4, Math.abs(cur.x - start.x)),
        h: Math.max(4, Math.abs(cur.y - start.y)),
      };
      const pageGeom = annotationToPage(layout, colZoom);
      Object.assign(ann, pageGeom);
      renderColumnOverlays(rootEl, board, start.columnId, makeViewHandlers());
    } else {
      cur = boardSpaceFromClient(e.clientX, e.clientY, rootEl);
      const item = board.items.find((i) => i.id === id);
      if (!item || !cur) return;
      item.x = Math.min(start.x, cur.x);
      item.y = Math.min(start.y, cur.y);
      item.w = Math.max(4, Math.abs(cur.x - start.x));
      item.h = Math.max(4, Math.abs(cur.y - start.y));
      renderFreeformItems(rootEl, board, makeViewHandlers());
    }
  };

  const up = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    board.selectedId = id;
    board.selectedKind = isPage ? "annotation" : "item";
    board.selectedColumnId = isPage ? start.columnId : null;
    if (!isPage) {
      refreshWorldSize(board);
      applyWorldSize(rootEl, board);
    }
    schedulePersist();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

function refreshAllOverlays() {
  if (!board || !rootEl) return;
  for (const col of board.columns) {
    renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
  }
  renderFreeformItems(rootEl, board, makeViewHandlers());
}

/** Columns that need a fresh page mount (added/removed, re-zoomed, rotated). */
function columnMountSignature(b) {
  return b.columns.map((c) => `${c.id}:${c.zoom}:${c.rotation || 0}`).join("|");
}

export function boardUndo() {
  if (!board) return false;
  cancelActiveBoardInk();
  const before = columnMountSignature(board);
  const ok = undoBoard(board);
  if (ok) remountAfterHistoryChange(before);
  return ok;
}

export function boardRedo() {
  if (!board) return false;
  cancelActiveBoardInk();
  const before = columnMountSignature(board);
  const ok = redoBoard(board);
  if (ok) remountAfterHistoryChange(before);
  return ok;
}

async function remountAfterHistoryChange(beforeSignature = null) {
  const gen = boardGeneration;
  const boardRef = board;
  if (!boardRef) return;
  if (beforeSignature !== null && beforeSignature === columnMountSignature(boardRef)) {
    // Only annotations/items/poses changed — re-rasterizing every PDF would flash the board.
    applyColumnWidths(rootEl, boardRef);
    refreshWorldSize(boardRef);
    applyWorldSize(rootEl, boardRef);
    refreshAllOverlays();
    syncBoardEmpty(rootEl, boardRef);
    schedulePersist();
    return;
  }
  for (const col of boardRef.columns) {
    if (col.pdfBytes && !col.pdfDoc) {
      try {
        await ensurePdfDoc(col);
        rememberColumnPayload(col);
      } catch {
        /* ignore */
      }
    }
  }
  if (gen !== boardGeneration || board !== boardRef) return;
  await remountAllColumns();
  if (gen !== boardGeneration || board !== boardRef) return;
  renderFreeformItems(rootEl, boardRef, makeViewHandlers());
  schedulePersist();
}

export function boardDeleteSelected() {
  if (!board?.selectedId) return false;
  pushBoardHistory(board);
  if (board.selectedKind === "item") {
    board.items = board.items.filter((i) => i.id !== board.selectedId);
  } else if (board.selectedKind === "annotation") {
    for (const col of board.columns) {
      col.annotations = col.annotations.filter((a) => a.id !== board.selectedId);
    }
  }
  board.selectedId = null;
  board.selectedKind = null;
  refreshAllOverlays();
  syncBoardEmpty(rootEl, board);
  schedulePersist();
  return true;
}

export function getActiveColumnForExport() {
  return getActiveColumn(board);
}
