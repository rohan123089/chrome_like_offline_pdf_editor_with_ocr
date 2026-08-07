/**
 * Board mode state: locked PDF columns + freeform board items.
 */

import { mapInkPoint } from "../core/stylus.js";

export function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const ALLOWED_TYPES = new Set([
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

/** Heavy column payloads kept so undo can restore closed/added columns. */
const detachedColumnPayloads = new Map();

export function rememberColumnPayload(col) {
  if (!col?.id || !col.pdfBytes) return;
  detachedColumnPayloads.set(col.id, {
    pdfBytes: col.pdfBytes,
    pdfDoc: col.pdfDoc || null,
    pdfFingerprint: col.pdfFingerprint || "",
    pageInfo: Array.isArray(col.pageInfo) ? col.pageInfo : [],
  });
}

export function clearDetachedColumnPayloads() {
  detachedColumnPayloads.clear();
}

export function getDetachedColumnPayload(id) {
  return detachedColumnPayloads.get(id) || null;
}

/** Scale annotation/item geometry by zoom ratio (mirror of main-viewer scaleAnnotations). */
export function scaleAnnotationList(annotations, scale) {
  if (!Number.isFinite(scale) || scale === 1) return annotations || [];
  return (annotations || []).map((annotation) => {
    const out = {
      ...annotation,
      x: annotation.x * scale,
      y: annotation.y * scale,
      w: annotation.w * scale,
      h: annotation.h * scale,
    };
    if (annotation.stroke) out.stroke = annotation.stroke * scale;
    if (Number.isFinite(annotation.fontSize)) out.fontSize = annotation.fontSize * scale;
    if (annotation.points) {
      out.points = annotation.points.map((p) => mapInkPoint(p, (pt) => ({ x: pt.x * scale, y: pt.y * scale })));
    }
    return out;
  });
}

export function cleanPageAnnotation(ann) {
  if (!ALLOWED_TYPES.has(ann?.type) || !ann.id || !ann.page) return null;
  return normalizeGeom({ ...ann });
}

export function cleanBoardItem(item) {
  if (!ALLOWED_TYPES.has(item?.type) || !item.id) return null;
  return normalizeGeom({ ...item });
}

function normalizeGeom(obj) {
  obj.x = Number.isFinite(obj.x) ? obj.x : 0;
  obj.y = Number.isFinite(obj.y) ? obj.y : 0;
  obj.w = Number.isFinite(obj.w) ? Math.max(2, obj.w) : 20;
  obj.h = Number.isFinite(obj.h) ? Math.max(2, obj.h) : 20;
  if (obj.type === "formcheck") obj.checked = Boolean(obj.checked);
  if (obj.type === "sigfield" && !obj.label) obj.label = "Sign here";
  if (obj.type === "formtext" && obj.text == null) obj.text = "";
  if (obj.type === "sticker") {
    obj.covered = obj.covered !== false;
    if (obj.label == null) obj.label = "Tap to reveal";
  }
  return obj;
}

export function createEmptyBoard(name = "Untitled board") {
  return {
    name,
    driveFolderId: null,
    driveBoardJsonId: null,
    columns: [],
    items: [],
    history: [],
    redoStack: [],
    selectedId: null,
    selectedKind: null, // "item" | "annotation"
    selectedColumnId: null,
    activeColumnId: null,
    dirty: false,
    lastPointer: { x: 40, y: 40 },
  };
}

export function createColumn({
  id = uid(),
  pdfName,
  pdfBytes,
  pdfDoc = null,
  pdfFingerprint = "",
  annotations = [],
  zoom = 1.25,
  rotation = 0,
  widthFrac = null,
  scrollTop = 0,
  pageInfo = [],
  drivePdfFileId = null,
  driveProjectFileId = null,
} = {}) {
  return {
    id,
    pdfName: pdfName || "document.pdf",
    pdfBytes,
    pdfDoc,
    pdfFingerprint,
    annotations: annotations.map(cleanPageAnnotation).filter(Boolean),
    zoom,
    rotation,
    widthFrac,
    scrollTop,
    pageInfo,
    drivePdfFileId,
    driveProjectFileId,
  };
}

export function snapshotBoard(board) {
  return {
    name: board.name,
    driveFolderId: board.driveFolderId,
    driveBoardJsonId: board.driveBoardJsonId,
    columns: board.columns.map((c) => ({
      id: c.id,
      pdfName: c.pdfName,
      pdfFingerprint: c.pdfFingerprint,
      annotations: clone(c.annotations),
      zoom: c.zoom,
      rotation: c.rotation,
      widthFrac: c.widthFrac,
      scrollTop: c.scrollTop,
      drivePdfFileId: c.drivePdfFileId,
      driveProjectFileId: c.driveProjectFileId,
    })),
    items: clone(board.items),
    activeColumnId: board.activeColumnId,
  };
}

export function pushBoardHistory(board) {
  board.dirty = true;
  board.history.push(snapshotBoard(board));
  if (board.history.length > 80) board.history.shift();
  board.redoStack = [];
}

export function undoBoard(board) {
  if (!board.history.length) return false;
  board.redoStack.push(snapshotBoard(board));
  const prev = board.history.pop();
  applySnapshotMeta(board, prev);
  board.dirty = true;
  return true;
}

export function redoBoard(board) {
  if (!board.redoStack.length) return false;
  board.history.push(snapshotBoard(board));
  const next = board.redoStack.pop();
  applySnapshotMeta(board, next);
  board.dirty = true;
  return true;
}

function applySnapshotMeta(board, snap) {
  board.name = snap.name;
  board.driveFolderId = snap.driveFolderId;
  board.driveBoardJsonId = snap.driveBoardJsonId;
  board.items = snap.items || [];
  board.activeColumnId = snap.activeColumnId;

  const liveById = new Map(board.columns.map((c) => [c.id, c]));
  // Keep payloads for columns that fall off the live set (undo of add).
  for (const col of board.columns) rememberColumnPayload(col);

  const nextColumns = [];
  for (const colSnap of snap.columns || []) {
    let live = liveById.get(colSnap.id);
    if (!live) {
      const payload = getDetachedColumnPayload(colSnap.id);
      if (!payload?.pdfBytes) continue;
      live = createColumn({
        id: colSnap.id,
        pdfName: colSnap.pdfName,
        pdfBytes: payload.pdfBytes,
        pdfDoc: payload.pdfDoc,
        pdfFingerprint: colSnap.pdfFingerprint || payload.pdfFingerprint || "",
        annotations: colSnap.annotations || [],
        zoom: colSnap.zoom,
        rotation: colSnap.rotation,
        widthFrac: colSnap.widthFrac,
        scrollTop: colSnap.scrollTop,
        pageInfo: payload.pageInfo || [],
        drivePdfFileId: colSnap.drivePdfFileId,
        driveProjectFileId: colSnap.driveProjectFileId,
      });
      rememberColumnPayload(live);
    } else {
      live.pdfName = colSnap.pdfName;
      live.pdfFingerprint = colSnap.pdfFingerprint;
      live.annotations = (colSnap.annotations || []).map(cleanPageAnnotation).filter(Boolean);
      live.zoom = colSnap.zoom;
      live.rotation = colSnap.rotation;
      live.widthFrac = colSnap.widthFrac;
      live.scrollTop = colSnap.scrollTop;
      live.drivePdfFileId = colSnap.drivePdfFileId;
      live.driveProjectFileId = colSnap.driveProjectFileId;
    }
    nextColumns.push(live);
  }
  board.columns = nextColumns;
}

export function normalizeWidthFracs(board) {
  const n = board.columns.length;
  if (!n) return;
  const sum = board.columns.reduce((s, c) => s + (Number(c.widthFrac) || 0), 0);
  if (sum <= 0.01) {
    const eq = 1 / n;
    board.columns.forEach((c) => {
      c.widthFrac = eq;
    });
    return;
  }
  board.columns.forEach((c) => {
    c.widthFrac = Math.max(0.12, (Number(c.widthFrac) || 1 / n) / sum);
  });
  const sum2 = board.columns.reduce((s, c) => s + c.widthFrac, 0);
  board.columns.forEach((c) => {
    c.widthFrac /= sum2;
  });
}

export function getActiveColumn(board) {
  if (!board.columns.length) return null;
  return (
    board.columns.find((c) => c.id === board.activeColumnId) ||
    board.columns[0]
  );
}

export function findAnnotation(board, id) {
  for (const col of board.columns) {
    const ann = col.annotations.find((a) => a.id === id);
    if (ann) return { column: col, annotation: ann };
  }
  return null;
}

export function findItem(board, id) {
  return board.items.find((i) => i.id === id) || null;
}
