/**
 * Stylus helpers for Apple Pencil / Samsung S Pen (Pointer Events).
 * Pure + small mutable palm-guard window for rejecting accidental touch.
 */

let palmGuardUntil = 0;
let activePenPointerId = null;

/** Call when a pen pointer is seen so palm touches are ignored briefly. */
export function notePenActivity(holdMs = 450) {
  const ms = Math.max(0, Number(holdMs) || 0);
  palmGuardUntil = Math.max(palmGuardUntil, Date.now() + ms);
}

/** Pen went down — reject all touch ink until it lifts (+ hold window). */
export function notePenPointerDown(pointerId, holdMs = 450) {
  if (pointerId != null) activePenPointerId = pointerId;
  notePenActivity(holdMs);
}

export function notePenPointerUp(pointerId, holdMs = 450) {
  if (pointerId != null && activePenPointerId === pointerId) activePenPointerId = null;
  notePenActivity(holdMs);
}

export function clearPalmGuard() {
  palmGuardUntil = 0;
  activePenPointerId = null;
}

export function isPalmGuardActive(now = Date.now()) {
  return now < palmGuardUntil || activePenPointerId != null;
}

export function hasActivePenPointer() {
  return activePenPointerId != null;
}

/**
 * Whether this pointer should start/continue ink (draw / sig / phone pad).
 * Rejects non-primary mouse buttons, other pointerIds mid-stroke, and palm touch
 * while a stylus was recently active or is currently down.
 */
export function shouldAcceptInkPointer(event, { activePointerId = null, now = Date.now() } = {}) {
  if (!event) return false;
  const type = String(event.pointerType || "");
  if (type === "mouse" && event.button != null && event.button !== 0 && event.type === "pointerdown") {
    return false;
  }
  if (activePointerId != null && event.pointerId !== activePointerId) return false;
  if (type === "touch" && (now < palmGuardUntil || activePenPointerId != null)) return false;
  return true;
}

/** Normalize PointerEvent.pressure to 0.05–1 (mouse/unknown → 0.5). */
export function normalizePressure(event) {
  const p = Number(event?.pressure);
  const type = String(event?.pointerType || "");
  if (type === "pen") {
    if (!Number.isFinite(p) || p <= 0) return 0.5;
    return Math.min(1, Math.max(0.05, p));
  }
  if (!Number.isFinite(p) || p <= 0) return 0.5;
  return Math.min(1, Math.max(0.05, p));
}

/** Mild width boost from stylus tilt (degrees). */
export function tiltWidthBoost(event) {
  const tx = Math.abs(Number(event?.tiltX) || 0);
  const ty = Math.abs(Number(event?.tiltY) || 0);
  const mag = Math.min(90, Math.hypot(tx, ty)) / 90;
  return mag * 0.12;
}

/**
 * Map base stroke + pressure (+ optional tilt) → pixel width.
 * Light press ≈ 0.35×, firm ≈ 1.15× base (before tilt).
 */
export function strokeWidthForPressure(baseStroke, pressure, tiltBoost = 0) {
  const base = Math.max(0.5, Number(baseStroke) || 3);
  const p = Number.isFinite(Number(pressure)) ? Number(pressure) : 0.5;
  const clamped = Math.min(1, Math.max(0, p));
  const factor = 0.35 + 0.8 * clamped + (Number(tiltBoost) || 0);
  return Math.max(0.5, base * factor);
}

/** Largest stroke width implied by points (for bbox padding). */
export function maxPointStroke(points, baseStroke) {
  let max = Math.max(0.5, Number(baseStroke) || 3);
  for (const pt of points || []) {
    if (!pt) continue;
    if (Number.isFinite(pt.p)) {
      max = Math.max(max, strokeWidthForPressure(baseStroke, pt.p));
    }
  }
  return max;
}

/** Preserve optional pressure when remapping point geometry. */
export function mapInkPoint(point, mapXy) {
  const next = mapXy({ x: point.x, y: point.y });
  if (Number.isFinite(point?.p)) next.p = point.p;
  return next;
}

/** Pen must not participate in pinch-zoom; palm touch ignored while stylus exclusive. */
export function shouldIgnorePointerForPinch(event, { now = Date.now() } = {}) {
  const type = String(event?.pointerType || "");
  if (type === "pen") return true;
  if (type === "touch" && (now < palmGuardUntil || activePenPointerId != null)) return true;
  return false;
}
