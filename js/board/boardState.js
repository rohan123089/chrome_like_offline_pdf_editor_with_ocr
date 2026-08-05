/**
 * Board mode state: locked PDF columns + freeform board items.
 */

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
  const nextColumns = [];
  for (const colSnap of snap.columns || []) {
    const live = liveById.get(colSnap.id);
    if (!live) continue; // structural undo can't recreate unloaded PDF bytes
    live.pdfName = colSnap.pdfName;
    live.pdfFingerprint = colSnap.pdfFingerprint;
    live.annotations = (colSnap.annotations || []).map(cleanPageAnnotation).filter(Boolean);
    live.zoom = colSnap.zoom;
    live.rotation = colSnap.rotation;
    live.widthFrac = colSnap.widthFrac;
    live.scrollTop = colSnap.scrollTop;
    live.drivePdfFileId = colSnap.drivePdfFileId;
    live.driveProjectFileId = colSnap.driveProjectFileId;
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
