/**
 * Board camera: pan/zoom of the infinite world (anti-jank, cursor-anchored zoom).
 */

export const CAMERA_MIN = 0.25;
export const CAMERA_MAX = 4;

export function defaultCamera() {
  return { x: 0, y: 0, scale: 1 };
}

export function defaultWorld() {
  return { width: 2400, height: 1800 };
}

export function clampScale(scale) {
  const s = Number(scale);
  if (!Number.isFinite(s)) return 1;
  return Math.min(CAMERA_MAX, Math.max(CAMERA_MIN, s));
}

/**
 * Screen (client) → world coords given camera + viewport rect.
 * world = (client - viewportOrigin - camera.xy) / scale  … with translate then scale from 0,0
 * DOM: transform: translate3d(cx,cy,0) scale(s) on world →
 *   screen = world * s + camera + viewportOrigin
 *   world = (screen - viewportOrigin - camera) / s
 */
export function clientToWorld(clientX, clientY, camera, viewportRect) {
  const s = Math.max(clampScale(camera.scale), 0.001);
  return {
    x: (clientX - viewportRect.left - camera.x) / s,
    y: (clientY - viewportRect.top - camera.y) / s,
  };
}

export function worldToClient(worldX, worldY, camera, viewportRect) {
  const s = clampScale(camera.scale);
  return {
    x: worldX * s + camera.x + viewportRect.left,
    y: worldY * s + camera.y + viewportRect.top,
  };
}

/** CSS transform for #boardWorld */
/** @param {number} [dpr] snap the translation to whole device pixels (fractional offsets blur text) */
export function cameraTransformStyle(camera, dpr = 0) {
  const s = clampScale(camera.scale);
  let x = Number(camera.x) || 0;
  let y = Number(camera.y) || 0;
  if (dpr > 0) {
    x = Math.round(x * dpr) / dpr;
    y = Math.round(y * dpr) / dpr;
  }
  return `translate3d(${x}px, ${y}px, 0) scale(${s})`;
}

/**
 * Zoom toward a client point: keep the world point under the cursor fixed.
 * @returns {{ x: number, y: number, scale: number }}
 */
export function zoomCameraAtClient(camera, clientX, clientY, nextScale, viewportRect) {
  const oldS = Math.max(clampScale(camera.scale), 0.001);
  const newS = clampScale(nextScale);
  const world = clientToWorld(clientX, clientY, camera, viewportRect);
  // world * newS + newCam = client - origin  => newCam = client - origin - world * newS
  return {
    x: clientX - viewportRect.left - world.x * newS,
    y: clientY - viewportRect.top - world.y * newS,
    scale: newS,
    _oldScale: oldS,
  };
}

export function panCamera(camera, dxScreen, dyScreen) {
  return {
    ...camera,
    x: (Number(camera.x) || 0) + dxScreen,
    y: (Number(camera.y) || 0) + dyScreen,
  };
}

/**
 * Fit world AABB into viewport with padding.
 */
export function fitCameraToBounds(bounds, viewportWidth, viewportHeight, { padding = 48, maxScale = 1.5 } = {}) {
  const bw = Math.max(1, bounds.width);
  const bh = Math.max(1, bounds.height);
  const vw = Math.max(1, viewportWidth - padding * 2);
  const vh = Math.max(1, viewportHeight - padding * 2);
  let scale = Math.min(vw / bw, vh / bh, maxScale);
  scale = clampScale(scale);
  const x = padding + (vw - bw * scale) / 2 - bounds.x * scale;
  const y = padding + (vh - bh * scale) / 2 - bounds.y * scale;
  return { x, y, scale };
}

export const WORLD_PAD = 800;
export const DEFAULT_OBJECT_WIDTH = 520;

/**
 * Tight bounds of everything on the board (PDF objects + freeform items), or null when empty.
 */
export function computeContentBounds(board) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const col of board.columns || []) {
    const x = Number(col.x) || 0;
    const y = Number(col.y) || 0;
    const w = Number(col.width) || DEFAULT_OBJECT_WIDTH;
    const h = estimateColumnHeight(col);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }
  for (const item of board.items || []) {
    minX = Math.min(minX, item.x);
    minY = Math.min(minY, item.y);
    maxX = Math.max(maxX, item.x + (item.w || 0));
    maxY = Math.max(maxY, item.y + (item.h || 0));
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/**
 * Content bounds (at least the default sheet) + padding — the region the paper must cover.
 */
export function computeWorldBounds(board) {
  const c = computeContentBounds(board);
  const minX = Math.min(0, c ? c.x : 0);
  const minY = Math.min(0, c ? c.y : 0);
  const maxX = Math.max(1600, c ? c.x + c.width : 0);
  const maxY = Math.max(1200, c ? c.y + c.height : 0);
  return {
    x: minX - WORLD_PAD,
    y: minY - WORLD_PAD,
    width: maxX - minX + WORLD_PAD * 2,
    height: maxY - minY + WORLD_PAD * 2,
  };
}

function estimateColumnHeight(col) {
  if (Array.isArray(col.pageInfo) && col.pageInfo.length) {
    const gap = 18;
    let h = 48; // chrome
    for (const p of col.pageInfo) h += (p.height || 800) + gap;
    return h;
  }
  const pages = col.pdfDoc?.numPages || 3;
  return 48 + pages * ((Number(col.zoom) || 1.25) * 800 + 18);
}
