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
  normalizeWidthFracs,
  getActiveColumn,
  findItem,
  uid,
  scaleAnnotationList,
  rememberColumnPayload,
  clearDetachedColumnPayloads,
} from "./boardState.js";
import { mountColumnPages } from "./columnRenderer.js";
import { hitTestBoardPoint, boardSpaceFromClient, attachPointerTracker } from "./hitTest.js";
import { wireBoardClipboard } from "./clipboard.js";
import {
  renderBoardChrome,
  rebuildColumns,
  applyColumnWidths,
  getColumnElements,
  renderFreeformItems,
  renderColumnOverlays,
  syncBoardEmpty,
} from "./boardView.js";
import {
  notePenActivity,
  notePenPointerDown,
  notePenPointerUp,
  shouldAcceptInkPointer,
  normalizePressure,
  tiltWidthBoost,
  maxPointStroke,
} from "../core/stylus.js";
import { overlayTouchActionForTool } from "../core/viewerUx.js";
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
let persistTimer = null;
let driveTimer = null;
/** Bumps on exit so delayed persist/drive callbacks no-op. */
let boardGeneration = 0;
/** @type {object|null} */
let hooks = null;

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
        lastPointer: { x: 40, y: 40 },
      }
    : createEmptyBoard(name);

  hooks.hideSingleDoc?.();
  rootEl.classList.remove("hidden");
  document.body.classList.add("boardMode");
  hooks.setFileNameLabel?.(board.name);
  hooks.onEntered?.();

  const handlers = makeViewHandlers();
  renderBoardChrome(rootEl, board, handlers);

  unwireClipboard?.();
  unwireClipboard = wireBoardClipboard(rootEl, {
    onPdf: (file) => addPdfFile(file),
    onImage: (payload, hit) => placeImage(payload, hit),
    getClientPoint: () => ({
      clientX: board.lastPointer.clientX ?? rootEl.getBoundingClientRect().left + board.lastPointer.x,
      clientY: board.lastPointer.clientY ?? rootEl.getBoundingClientRect().top + board.lastPointer.y,
    }),
    shouldIgnore: () => !isBoardMode(),
  });

  unwirePointer?.();
  unwirePointer = attachPointerTracker(rootEl, (p) => {
    board.lastPointer = p;
  });

  rootEl.addEventListener("pointerdown", onBoardPointerDown);

  // Load pdf.js docs for restored columns
  for (const col of [...board.columns]) {
    if (col.pdfBytes && !col.pdfDoc) {
      await ensurePdfDoc(col);
    }
    if (col.pdfBytes) rememberColumnPayload(col);
  }
  await remountAllColumns();
  refreshAllOverlays();
  schedulePersist({ markDirty: false });
  hooks.status?.(`Board “${board.name}” ready.`);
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
    onResizeColumns: () => applyColumnWidths(rootEl, board),
    onResizeEnd: () => {
      pushBoardHistory(board);
      schedulePersist();
    },
    getTool: () => hooks?.getTool?.() || "select",
    onSelectItem: (id) => {
      board.selectedId = id;
      board.selectedKind = "item";
      board.selectedColumnId = null;
      refreshAllOverlays();
    },
    onSelectAnnotation: (columnId, id) => {
      board.selectedId = id;
      board.selectedKind = "annotation";
      board.selectedColumnId = columnId;
      board.activeColumnId = columnId;
      refreshAllOverlays();
    },
    onItemChange: (id, patch) => {
      const item = findItem(board, id);
      if (!item) return;
      Object.assign(item, patch);
      board.dirty = true;
      if (patch && ("covered" in patch || "checked" in patch || "text" in patch)) {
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
  normalizeWidthFracs(board);
  rebuildColumns(rootEl, board, makeViewHandlers());
  syncBoardEmpty(rootEl, board);

  for (const col of board.columns) {
    await mountOneColumn(col);
  }
}

async function mountOneColumn(col) {
  if (!rootEl) return;
  const els = getColumnElements(rootEl, col.id);
  if (!els?.scrollEl || !els?.pagesEl || !col.pdfDoc) return;

  const mount = await mountColumnPages({
    scrollEl: els.scrollEl,
    pagesEl: els.pagesEl,
    pdfDoc: col.pdfDoc,
    zoom: col.zoom,
    rotation: col.rotation,
    columnId: col.id,
    onPageInfo: (info) => {
      col.pageInfo = info;
    },
    onOverlayReady: (page, overlay) => wireOverlay(col.id, page, overlay),
    onVisibleChange: () => renderColumnOverlays(rootEl, board, col.id, makeViewHandlers()),
  });
  columnMounts.set(col.id, mount);
  els.scrollEl.scrollTop = col.scrollTop || 0;
  els.scrollEl.addEventListener("scroll", () => {
    col.scrollTop = els.scrollEl.scrollTop;
  }, { passive: true });
  renderColumnOverlays(rootEl, board, col.id, makeViewHandlers());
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

export async function addPdfFile(file) {
  if (!board) return;
  try {
    const buf = await file.arrayBuffer();
    await addPdfBytes(file.name || "document.pdf", buf);
  } catch (error) {
    hooks?.handleError?.(error, "Could not add PDF to board.");
  }
}

export async function addPdfBytes(pdfName, arrayBuffer) {
  if (!board) await enterBoardMode();
  const bytes = arrayBuffer.slice(0);
  const col = createColumn({
    pdfName,
    pdfBytes: bytes,
    widthFrac: board.columns.length ? 0.35 : 1,
  });
  await ensurePdfDoc(col);
  await sha256Column(col);
  rememberColumnPayload(col);
  pushBoardHistory(board);
  board.columns.push(col);
  board.activeColumnId = col.id;
  normalizeWidthFracs(board);
  await remountAllColumns();
  renderFreeformItems(rootEl, board, makeViewHandlers());
  syncBoardEmpty(rootEl, board);
  schedulePersist();
  hooks?.status?.(`Added “${pdfName}” as a column.`);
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
  normalizeWidthFracs(board);
  await remountAllColumns();
  renderFreeformItems(rootEl, board, makeViewHandlers());
  syncBoardEmpty(rootEl, board);
  schedulePersist();
}

async function applyColumnZoom(col, newZoom) {
  const oldZoom = Number(col.zoom) || 1.25;
  const next = Math.max(0.5, Math.min(3, Number(newZoom) || 1.25));
  const scale = next / oldZoom;
  if (Number.isFinite(scale) && scale !== 1) {
    col.annotations = scaleAnnotationList(col.annotations, scale);
  }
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
  const col = getActiveColumn(board);
  if (!col) return false;
  await zoomColumn(col.id, dir);
  return true;
}

export async function setActiveBoardColumnZoom(zoom) {
  if (!board) return false;
  const col = getActiveColumn(board);
  if (!col) return false;
  await applyColumnZoom(col, zoom);
  return true;
}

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
    const ann = cleanPageAnnotation({
      id,
      page: hit.page,
      x: hit.x,
      y: hit.y,
      ...partial,
    });
    if (!ann) return;
    // Center-ish for images
    if (ann.type === "image" || ann.type === "signature") {
      ann.x = Math.max(0, hit.x - ann.w / 2);
      ann.y = Math.max(0, hit.y - ann.h / 2);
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
  schedulePersist();
}

function placeFreeform(hit, partial, id = uid()) {
  const x = hit?.kind === "board" ? hit.x : board.lastPointer.x || 40;
  const y = hit?.kind === "board" ? hit.y : board.lastPointer.y || 40;
  const item = cleanBoardItem({
    id,
    x: Math.max(0, x - (partial.w || 40) / 4),
    y: Math.max(0, y - (partial.h || 40) / 4),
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

function onBoardPointerDown(event) {
  if (!board || !isBoardMode()) return;
  if (event.target.closest(".ann") || event.target.closest(".boardColumnChrome") || event.target.closest(".boardGutter")) {
    return;
  }
  // Page overlays have their own handler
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
  overlay.style.touchAction = overlayTouchActionForTool(hooks?.getTool?.() || "select");
  overlay.addEventListener("pointerdown", (event) => {
    if (event.target !== overlay) return;
    if (!shouldAcceptInkPointer(event)) return;
    if (event.pointerType === "pen") {
      cancelActiveBoardInk();
      notePenPointerDown(event.pointerId);
    }
    board.activeColumnId = columnId;
    const tool = hooks?.getTool?.() || "select";
    const rect = overlay.getBoundingClientRect();
    const hit = {
      kind: "page",
      columnId,
      page,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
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
        h = { kind: "page", columnId: hit.columnId, page: hit.page, x: e.clientX - r.left, y: e.clientY - r.top };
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
      const ann = cleanPageAnnotation({ id, page: hit.page, ...partial });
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
    let ann = col.annotations.find((a) => a.id === id);
    if (!ann) {
      ann = { id, type: "drawing", page: hit.page, points: [], color, stroke, ...bounds };
      col.annotations.push(ann);
    }
    Object.assign(ann, bounds, { points: [...points], color, stroke });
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
  if (isPage) {
    const col = board.columns.find((c) => c.id === start.columnId);
    const ann = cleanPageAnnotation({
      id,
      type,
      page: start.page,
      x: start.x,
      y: start.y,
      w: 1,
      h: 1,
      ...extra,
    });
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
      cur = { x: e.clientX - r.left, y: e.clientY - r.top };
      const ann = board.columns.find((c) => c.id === start.columnId)?.annotations.find((a) => a.id === id);
      if (!ann) return;
      ann.x = Math.min(start.x, cur.x);
      ann.y = Math.min(start.y, cur.y);
      ann.w = Math.max(4, Math.abs(cur.x - start.x));
      ann.h = Math.max(4, Math.abs(cur.y - start.y));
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

export function boardUndo() {
  if (!board) return false;
  const ok = undoBoard(board);
  if (ok) remountAfterHistoryChange();
  return ok;
}

export function boardRedo() {
  if (!board) return false;
  const ok = redoBoard(board);
  if (ok) remountAfterHistoryChange();
  return ok;
}

async function remountAfterHistoryChange() {
  const gen = boardGeneration;
  const boardRef = board;
  if (!boardRef) return;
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

function schedulePersist({ markDirty = true } = {}) {
  if (!board) return;
  if (markDirty) board.dirty = true;
  const gen = boardGeneration;
  const boardRef = board;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    if (gen !== boardGeneration || board !== boardRef) return;
    persistBoardSession(boardRef).catch(() => {});
  }, 600);
  clearTimeout(driveTimer);
  driveTimer = setTimeout(() => {
    if (gen !== boardGeneration || board !== boardRef) return;
    if (!markDirty && !boardRef.dirty) return;
    hooks?.scheduleDriveSave?.();
  }, 4000);
}

export async function flushBoardPersist() {
  if (!board) return;
  await persistBoardSession(board);
}
