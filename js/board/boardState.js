/**
 * Board mode state: free PDF objects on infinite paper + freeform items.
 * columns[] retained as the PDF-object array (v2 adds x/y/width/camera).
 */

import { defaultCamera, defaultWorld, DEFAULT_OBJECT_WIDTH, computeWorldBounds } from "./boardCamera.js";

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

/** Scale annotation/item geometry by zoom ratio — page-point model (no-op). */
export function scaleAnnotationList(annotations, _scale) {
  return annotations || [];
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
    boardVersion: 2,
    name,
    driveFolderId: null,
    driveBoardJsonId: null,
    boardSourcePath: "",
    camera: defaultCamera(),
    world: defaultWorld(),
    interactionMode: "select",
    columns: [],
    items: [],
    history: [],
    redoStack: [],
    selectedId: null,
    selectedKind: null,
    selectedColumnId: null,
    activeColumnId: null,
    dirty: false,
    lastPointer: { x: 40, y: 40, clientX: 0, clientY: 0 },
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
  x = null,
  y = null,
  width = null,
} = {}) {
  return {
    id,
    type: "pdf",
    pdfName: pdfName || "document.pdf",
    pdfBytes,
    pdfDoc,
    pdfFingerprint,
    annotations: annotations.map(cleanPageAnnotation).filter(Boolean),
    zoom,
    pageZoom: zoom,
    rotation,
    widthFrac,
    scrollTop: 0,
    pageInfo,
    drivePdfFileId,
    driveProjectFileId,
    x: Number.isFinite(x) ? x : 80,
    y: Number.isFinite(y) ? y : 80,
    width: Number.isFinite(width) ? width : DEFAULT_OBJECT_WIDTH,
  };
}

/**
 * Ensure v2 fields; migrate v1 widthFrac columns → free objects left-to-right.
 */
export function ensureBoardV2(board) {
  if (!board) return board;
  if (!board.camera) board.camera = defaultCamera();
  else {
    board.camera.scale = Number(board.camera.scale) || 1;
    board.camera.x = Number(board.camera.x) || 0;
    board.camera.y = Number(board.camera.y) || 0;
  }
  if (!board.world) board.world = defaultWorld();
  if (!board.interactionMode) board.interactionMode = "select";
  if (board.boardSourcePath == null) board.boardSourcePath = "";
  if (!Array.isArray(board.columns)) board.columns = [];
  if (!Array.isArray(board.items)) board.items = [];

  const needsLayout =
    board.boardVersion !== 2 ||
    board.columns.some((c) => !Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(c.width));

  if (needsLayout && board.columns.length) {
    migrateColumnsToFreeObjects(board);
  }

  board.boardVersion = 2;
  for (const col of board.columns) {
    col.type = "pdf";
    if (!Number.isFinite(col.width)) col.width = DEFAULT_OBJECT_WIDTH;
    if (!Number.isFinite(col.x)) col.x = 80;
    if (!Number.isFinite(col.y)) col.y = 80;
    col.pageZoom = col.zoom = Number(col.zoom) || 1.25;
    col.scrollTop = 0;
  }
  refreshWorldSize(board);
  return board;
}

export function migrateColumnsToFreeObjects(board) {
  const n = board.columns.length;
  if (!n) return;
  const gap = 48;
  let cursorX = 80;
  const baseY = 80;
  const totalFrac = board.columns.reduce((s, c) => s + (Number(c.widthFrac) || 1 / n), 0) || n;
  for (const col of board.columns) {
    const frac = (Number(col.widthFrac) || 1 / n) / totalFrac;
    const w = Math.max(280, Math.round(frac * 1400));
    col.x = cursorX;
    col.y = baseY;
    col.width = w;
    col.scrollTop = 0;
    cursorX += w + gap;
  }
}

export function refreshWorldSize(board) {
  const b = computeWorldBounds(board);
  board.world = {
    width: Math.max(2400, b.width + Math.max(0, b.x)),
    height: Math.max(1800, b.height + Math.max(0, b.y)),
    originX: b.x,
    originY: b.y,
  };
  return board.world;
}

export function nextObjectPose(board) {
  const n = board.columns.length;
  return {
    x: 80 + (n % 4) * 40 + n * 24,
    y: 80 + (n % 3) * 40,
    width: DEFAULT_OBJECT_WIDTH,
  };
}

export function snapshotBoard(board) {
  return {
    boardVersion: 2,
    name: board.name,
    driveFolderId: board.driveFolderId,
    driveBoardJsonId: board.driveBoardJsonId,
    boardSourcePath: board.boardSourcePath || "",
    camera: { ...board.camera },
    world: { ...board.world },
    interactionMode: board.interactionMode,
    columns: board.columns.map((c) => ({
      id: c.id,
      type: "pdf",
      pdfName: c.pdfName,
      pdfFingerprint: c.pdfFingerprint,
      annotations: clone(c.annotations),
      zoom: c.zoom,
      rotation: c.rotation,
      x: c.x,
      y: c.y,
      width: c.width,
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
  if (snap.boardSourcePath != null) board.boardSourcePath = snap.boardSourcePath;
  if (snap.camera) board.camera = { ...snap.camera };
  if (snap.world) board.world = { ...snap.world };
  board.items = snap.items || [];
  board.activeColumnId = snap.activeColumnId;

  const liveById = new Map(board.columns.map((c) => [c.id, c]));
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
        pageInfo: payload.pageInfo || [],
        drivePdfFileId: colSnap.drivePdfFileId,
        driveProjectFileId: colSnap.driveProjectFileId,
        x: colSnap.x,
        y: colSnap.y,
        width: colSnap.width,
      });
      rememberColumnPayload(live);
    } else {
      live.pdfName = colSnap.pdfName;
      live.pdfFingerprint = colSnap.pdfFingerprint;
      live.annotations = (colSnap.annotations || []).map(cleanPageAnnotation).filter(Boolean);
      live.zoom = live.pageZoom = colSnap.zoom;
      live.rotation = colSnap.rotation;
      live.x = colSnap.x;
      live.y = colSnap.y;
      live.width = colSnap.width;
      live.drivePdfFileId = colSnap.drivePdfFileId;
      live.driveProjectFileId = colSnap.driveProjectFileId;
    }
    nextColumns.push(live);
  }
  board.columns = nextColumns;
  ensureBoardV2(board);
}

/** @deprecated gutters removed */
export function normalizeWidthFracs(_board) {}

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
