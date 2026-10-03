/**
 * Phase 3 zoom: CSS transform:scale during the gesture (GPU, no re-raster).
 * On settle: resize placeholders, restore scroll anchor, re-rasterize, clear transform.
 *
 * Live zoom must NOT set minWidth/Height to base*scale on the same node that
 * has transform:scale — that double-counts. Use margins to expand scroll range.
 */

import { getDeviceProfile } from "./deviceProfile.js";
import { resolveZoomCommitDelayMs } from "./core/viewerUx.js";
import { shouldIgnorePointerForPinch, notePenActivity } from "./core/stylus.js";

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 3;
const BLOCK_PAN_TOOLS = new Set(["draw", "erase", "redact", "sticker", "formtext", "formcheck", "sigfield"]);

function clampZoom(z) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

function distance(a, b) {
  const dx = a.clientX - b.clientX;
  const dy = a.clientY - b.clientY;
  return Math.hypot(dx, dy) || 1;
}

function midpoint(a, b) {
  return { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 };
}

/**
 * Map a client point to unscaled coordinates inside pagesEl.
 * `tx`/`ty` is the live translate applied before scale (edge compensation).
 */
export function contentPointFromClient(viewer, pagesEl, clientX, clientY, liveScale = 1, tx = 0, ty = 0) {
  const rect = viewer.getBoundingClientRect();
  const scale = liveScale || 1;
  const ox = pagesEl?.offsetLeft || 0;
  const oy = pagesEl?.offsetTop || 0;
  return {
    x: (clientX - rect.left + viewer.scrollLeft - ox - tx) / scale,
    y: (clientY - rect.top + viewer.scrollTop - oy - ty) / scale,
  };
}

/** Record the document point under a screen position (cursor or viewport center). */
export function recordZoomAnchor(viewer, pagesEl, clientX, clientY, liveScale = 1, tx = 0, ty = 0) {
  const content = contentPointFromClient(viewer, pagesEl, clientX, clientY, liveScale, tx, ty);
  return { ...content, clientX, clientY };
}

/**
 * Anchor a screen point to a page-relative fraction (reads live-transformed
 * rects). Page gaps and horizontal centering do not scale with zoom, so a
 * page-relative anchor is the only one that survives the settle re-layout.
 * @returns {{ page: number, fx: number, fy: number, clientX: number, clientY: number } | null}
 */
export function capturePageAnchor(pagesEl, clientX, clientY) {
  if (!pagesEl?.querySelectorAll) return null;
  let best = null;
  let bestDist = Infinity;
  for (const shell of pagesEl.querySelectorAll(".pageShell")) {
    const r = shell.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
    const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
    const d = dx * dx + dy * dy;
    if (d < bestDist) {
      bestDist = d;
      best = { shell, r };
      if (d === 0) break;
    }
  }
  if (!best) return null;
  const page = Number(best.shell.dataset.page);
  if (!Number.isFinite(page)) return null;
  return {
    page,
    fx: (clientX - best.r.left) / best.r.width,
    fy: (clientY - best.r.top) / best.r.height,
    clientX,
    clientY,
  };
}

/**
 * Scroll so the anchored page fraction sits under its original client pixel.
 * @returns {{ dx: number, dy: number }} residual (actual − desired) when scroll clamps
 */
export function restorePageAnchor(viewer, pagesEl, anchor) {
  const none = { dx: 0, dy: 0 };
  if (!viewer || !pagesEl || !anchor) return none;
  const shell = pagesEl.querySelector(`.pageShell[data-page="${anchor.page}"]`);
  if (!shell) return none;
  const at = () => {
    const r = shell.getBoundingClientRect();
    return { x: r.left + anchor.fx * r.width, y: r.top + anchor.fy * r.height };
  };
  const before = at();
  viewer.scrollLeft += before.x - anchor.clientX;
  viewer.scrollTop += before.y - anchor.clientY;
  const after = at();
  return { dx: after.x - anchor.clientX, dy: after.y - anchor.clientY };
}

/**
 * When scroll can't fully honour the anchor (edges, centering when zoomed out),
 * glide the remainder instead of snapping.
 */
export function easeResidualOffset(pagesEl, residual, ms = 200) {
  if (!pagesEl || !residual) return;
  if (Math.abs(residual.dx) < 1 && Math.abs(residual.dy) < 1) return;
  pagesEl.style.transition = "none";
  pagesEl.style.transformOrigin = "0 0";
  pagesEl.style.transform = `translate(${-residual.dx}px, ${-residual.dy}px)`;
  void pagesEl.offsetWidth;
  pagesEl.style.transition = `transform ${ms}ms cubic-bezier(.2,.8,.2,1)`;
  pagesEl.style.transform = "";
  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    pagesEl.removeEventListener("transitionend", done);
    if (!pagesEl.classList.contains("zoom-live")) pagesEl.style.transition = "";
  };
  pagesEl.addEventListener("transitionend", done);
  setTimeout(done, ms + 60);
}

/** Viewport-center anchor helper. */
export function recordViewportCenterAnchor(viewer, pagesEl, liveScale = 1) {
  if (!viewer) return null;
  const rect = viewer.getBoundingClientRect();
  return recordZoomAnchor(
    viewer,
    pagesEl,
    rect.left + rect.width / 2,
    rect.top + rect.height / 2,
    liveScale,
  );
}

/**
 * Keep a content-space focal point under the same client pixel.
 * `scale` is the layout multiplier for content coords (1 after placeholders
 * are resized to the final zoom; liveScale during CSS-only live zoom).
 */
export function scrollToKeepFocal(viewer, pagesEl, focal, scale) {
  if (!viewer || !focal) return { dx: 0, dy: 0 };
  const rect = viewer.getBoundingClientRect();
  const s = scale || 1;
  const ox = pagesEl?.offsetLeft || 0;
  const oy = pagesEl?.offsetTop || 0;
  const wantLeft = ox + focal.x * s - (focal.clientX - rect.left);
  const wantTop = oy + focal.y * s - (focal.clientY - rect.top);
  viewer.scrollLeft = wantLeft;
  viewer.scrollTop = wantTop;
  // Positive when scroll clamped short of the target (e.g. at 0 while zooming out).
  return { dx: viewer.scrollLeft - wantLeft, dy: viewer.scrollTop - wantTop };
}

/**
 * After placeholders resize by zoomRatio, map an old-layout anchor into new
 * content coords and restore it under the same screen pixel.
 */
export function restoreZoomAnchorAfterResize(viewer, pagesEl, anchor, zoomRatio) {
  if (!viewer || !anchor) return;
  const ratio = Number(zoomRatio);
  const r = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  scrollToKeepFocal(
    viewer,
    pagesEl,
    {
      x: anchor.x * r,
      y: anchor.y * r,
      clientX: anchor.clientX,
      clientY: anchor.clientY,
    },
    1,
  );
}

/**
 * @param {{
 *   viewer: HTMLElement,
 *   pagesEl: HTMLElement,
 *   getZoom: () => number,
 *   settleZoom: (z: number, focal: { x: number, y: number, clientX: number, clientY: number } | null) => Promise<void> | void,
 *   getTool?: () => string,
 *   isPdfLoaded?: () => boolean,
 *   setZoom?: (z: number) => Promise<void> | void,
 * }} opts
 */
export function attachInteractiveZoom(opts) {
  const {
    viewer,
    pagesEl,
    getZoom,
    settleZoom,
    setZoom,
    getTool = () => "select",
    isPdfLoaded = () => true,
  } = opts;
  const settle =
    typeof settleZoom === "function"
      ? settleZoom
      : async (z, focal) => {
          // Back-compat: old setZoom path
          await setZoom?.(z);
          if (focal) restoreZoomAnchorAfterResize(viewer, pagesEl, focal, z / Math.max(getZoom(), 0.0001));
        };

  if (!viewer || !pagesEl) {
    return { destroy() {}, beginInteractiveZoom() {}, commitInteractiveZoom() {}, isGesturing: () => false };
  }

  let committedZoom = getZoom();
  let liveScale = 1;
  let gesturing = false;
  let commitTimer = 0;
  let pointers = new Map();
  let pinchStartDist = 0;
  let pinchStartLive = 1;
  let pinchContentFocal = null;
  let wheelLive = 1;
  let lastFocal = null;
  let pendingFocal = null;
  let transformRaf = 0;
  let baseLayout = { w: 0, h: 0 };
  let liveTx = 0;
  let liveTy = 0;
  let animRaf = 0;
  /** @type {null | (() => void)} */
  let animResolve = null;

  function contentPoint(clientX, clientY) {
    return contentPointFromClient(viewer, pagesEl, clientX, clientY, liveScale || 1, liveTx, liveTy);
  }

  function captureBaseLayout() {
    const prevTransform = pagesEl.style.transform;
    const prevOrigin = pagesEl.style.transformOrigin;
    const prevMarginRight = pagesEl.style.marginRight;
    const prevMarginBottom = pagesEl.style.marginBottom;
    const prevMarginLeft = pagesEl.style.marginLeft;
    const prevMarginTop = pagesEl.style.marginTop;
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.marginRight = "";
    pagesEl.style.marginBottom = "";
    pagesEl.style.marginLeft = "";
    pagesEl.style.marginTop = "";
    baseLayout = {
      w: Math.max(pagesEl.scrollWidth, pagesEl.offsetWidth, 1),
      h: Math.max(pagesEl.scrollHeight, pagesEl.offsetHeight, 1),
    };
    pagesEl.style.transform = prevTransform;
    pagesEl.style.transformOrigin = prevOrigin;
    pagesEl.style.marginRight = prevMarginRight;
    pagesEl.style.marginBottom = prevMarginBottom;
    pagesEl.style.marginLeft = prevMarginLeft;
    pagesEl.style.marginTop = prevMarginTop;
  }

  function applyLiveLayoutSize() {
    if (liveScale === 1 || !baseLayout.w) {
      pagesEl.style.marginRight = "";
      pagesEl.style.marginBottom = "";
      pagesEl.style.marginLeft = "";
      pagesEl.style.marginTop = "";
      return;
    }
    const dw = Math.max(0, baseLayout.w * (liveScale - 1));
    const dh = Math.max(0, baseLayout.h * (liveScale - 1));
    pagesEl.style.marginLeft = "0";
    pagesEl.style.marginTop = "0";
    pagesEl.style.marginRight = `${dw}px`;
    pagesEl.style.marginBottom = `${dh}px`;
  }

  function applyLiveTransformNow(focal) {
    // Instant GPU feedback only — never re-rasterize here.
    pagesEl.style.transition = "";
    pagesEl.style.transformOrigin = "0 0";
    pagesEl.classList.toggle("zoom-live", liveScale !== 1);
    applyLiveLayoutSize();
    liveTx = 0;
    liveTy = 0;
    if (focal) {
      // Scroll can't go past its edges (zooming out near the top/left); make up
      // the rest with a translate so the focal point never drifts.
      const res = scrollToKeepFocal(viewer, pagesEl, focal, liveScale);
      liveTx = res.dx;
      liveTy = res.dy;
    }
    const moved = Math.abs(liveTx) > 0.01 || Math.abs(liveTy) > 0.01;
    pagesEl.style.transform =
      liveScale === 1 && !moved ? "" : `translate(${liveTx}px, ${liveTy}px) scale(${liveScale})`;
  }

  function applyLiveTransform(focal) {
    pendingFocal = focal || null;
    if (transformRaf) return;
    transformRaf = requestAnimationFrame(() => {
      transformRaf = 0;
      applyLiveTransformNow(pendingFocal);
    });
  }

  function flushLiveTransform() {
    if (transformRaf) {
      cancelAnimationFrame(transformRaf);
      transformRaf = 0;
    }
    applyLiveTransformNow(pendingFocal || lastFocal);
  }

  function clearLiveTransformDom() {
    pagesEl.style.transition = "";
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.marginRight = "";
    pagesEl.style.marginBottom = "";
    pagesEl.style.marginLeft = "";
    pagesEl.style.marginTop = "";
    pagesEl.style.minWidth = "";
    pagesEl.style.minHeight = "";
    pagesEl.style.width = "";
    pagesEl.style.height = "";
    pagesEl.classList.remove("zoom-live");
  }

  function resetLiveState() {
    if (transformRaf) {
      cancelAnimationFrame(transformRaf);
      transformRaf = 0;
    }
    pendingFocal = null;
    liveScale = 1;
    wheelLive = 1;
    liveTx = 0;
    liveTy = 0;
    baseLayout = { w: 0, h: 0 };
    pinchContentFocal = null;
  }

  function cancelAnimation() {
    if (animRaf) {
      cancelAnimationFrame(animRaf);
      animRaf = 0;
    }
    const resolve = animResolve;
    animResolve = null;
    resolve?.();
  }

  function clearLiveTransform() {
    resetLiveState();
    clearLiveTransformDom();
  }

  function beginInteractiveZoom() {
    if (gesturing) return;
    gesturing = true;
    committedZoom = getZoom();
    liveScale = 1;
    wheelLive = 1;
    liveTx = 0;
    liveTy = 0;
    // A residual glide from the previous settle must not leak into the new gesture.
    pagesEl.style.transition = "";
    pagesEl.style.transform = "";
    captureBaseLayout();
  }

  async function commitInteractiveZoom() {
    window.clearTimeout(commitTimer);
    commitTimer = 0;
    if (!gesturing && liveScale === 1) return;
    flushLiveTransform();
    const next = clampZoom(committedZoom * liveScale);
    const focal = lastFocal ? { ...lastFocal } : null;
    gesturing = false;
    pointers.clear();
    pinchStartDist = 0;
    pinchContentFocal = null;

    if (Math.abs(next - getZoom()) < 0.001) {
      clearLiveTransform();
      return;
    }

    try {
      // Settle owns: placeholder resize, anchor restore, re-raster, clear transform.
      await settle(next, focal);
    } finally {
      resetLiveState();
      // Settle clears zoom-live; any remaining transform is its residual glide.
      if (pagesEl.classList.contains("zoom-live")) {
        clearLiveTransformDom();
      }
    }
  }

  function getEffectiveZoom() {
    return gesturing ? clampZoom(committedZoom * liveScale) : getZoom();
  }

  /**
   * Animate to `targetZoom` around a screen point (buttons / zoom menu), then
   * commit through the same settle path as pinch.
   */
  function animateZoomTo(targetZoom, clientX, clientY, ms = 180) {
    cancelAnimation();
    if (!isPdfLoaded()) return Promise.resolve(settle(clampZoom(targetZoom), null));
    window.clearTimeout(commitTimer);
    commitTimer = 0;
    if (!gesturing) beginInteractiveZoom();
    const from = liveScale;
    const to = clampZoom(targetZoom) / committedZoom;
    if (Math.abs(to - from) < 0.0005) return commitInteractiveZoom();
    lastFocal = recordZoomAnchor(viewer, pagesEl, clientX, clientY, liveScale || 1, liveTx, liveTy);
    const focal = lastFocal;
    const t0 = performance.now();
    return new Promise((resolve) => {
      animResolve = resolve;
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        const eased = 1 - (1 - t) ** 3;
        liveScale = from + (to - from) * eased;
        applyLiveTransformNow(focal);
        if (t < 1) {
          animRaf = requestAnimationFrame(step);
          return;
        }
        animRaf = 0;
        animResolve = null;
        commitInteractiveZoom().then(resolve, resolve);
      };
      animRaf = requestAnimationFrame(step);
    });
  }

  function scheduleCommit(delay) {
    const ms = Number.isFinite(delay) ? delay : resolveZoomCommitDelayMs(getDeviceProfile());
    window.clearTimeout(commitTimer);
    commitTimer = window.setTimeout(() => {
      commitInteractiveZoom().catch(() => {});
    }, ms);
  }

  function setLiveFromZoom(targetZoom, clientX, clientY) {
    const clamped = clampZoom(targetZoom);
    if (!gesturing) beginInteractiveZoom();
    // Zoom toward the cursor: refresh anchor each event at the pointer.
    lastFocal = recordZoomAnchor(viewer, pagesEl, clientX, clientY, liveScale || 1, liveTx, liveTy);
    liveScale = clamped / committedZoom;
    applyLiveTransform(lastFocal);
  }

  function onWheel(event) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!isPdfLoaded()) return;
    if (animRaf) {
      cancelAnimation();
      wheelLive = liveScale;
    }
    if (!gesturing) {
      beginInteractiveZoom();
      wheelLive = 1;
    }
    const step = event.deltaY < 0 ? 1.08 : 1 / 1.08;
    // Keep the multiplier inside the zoom limits, or extra notches past max/min have to
    // be scrolled back before the zoom moves again.
    const target = clampZoom(committedZoom * wheelLive * step);
    wheelLive = target / committedZoom;
    setLiveFromZoom(target, event.clientX, event.clientY);
    scheduleCommit(resolveZoomCommitDelayMs(getDeviceProfile()) + 20);
  }

  function beginPinch(a, b) {
    cancelAnimation();
    beginInteractiveZoom();
    pinchStartDist = distance(a, b);
    pinchStartLive = liveScale;
    const mid = midpoint(a, b);
    pinchContentFocal = contentPoint(mid.clientX, mid.clientY);
    lastFocal = { ...pinchContentFocal, clientX: mid.clientX, clientY: mid.clientY };
  }

  function updatePinch(a, b) {
    if (!pinchStartDist || !pinchContentFocal) return;
    const mid = midpoint(a, b);
    const targetZoom = clampZoom(committedZoom * pinchStartLive * (distance(a, b) / pinchStartDist));
    liveScale = targetZoom / committedZoom;
    lastFocal = {
      x: pinchContentFocal.x,
      y: pinchContentFocal.y,
      clientX: mid.clientX,
      clientY: mid.clientY,
    };
    applyLiveTransform(lastFocal);
  }

  function onPointerDown(event) {
    if (!isPdfLoaded()) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (shouldIgnorePointerForPinch(event)) {
      if (event.pointerType === "pen") notePenActivity();
      return;
    }
    pointers.set(event.pointerId, event);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      beginPinch(a, b);
      try {
        viewer.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    }
  }

  function onPointerMove(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, event);
    if (pointers.size < 2 || !pinchStartDist) return;
    event.preventDefault();
    const [a, b] = [...pointers.values()];
    updatePinch(a, b);
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pointers.size < 2 && pinchStartDist) {
      pinchStartDist = 0;
      commitInteractiveZoom().catch(() => {});
    }
  }

  function onTouchStart(event) {
    if (!isPdfLoaded()) return;
    if (shouldIgnorePointerForPinch({ pointerType: "touch" })) return;
    if (event.touches.length === 2) {
      const tool = getTool();
      if (BLOCK_PAN_TOOLS.has(tool) || event.touches.length >= 2) {
        event.preventDefault();
      }
      beginPinch(event.touches[0], event.touches[1]);
    }
  }

  function onTouchMove(event) {
    if (event.touches.length < 2 || !pinchStartDist) return;
    event.preventDefault();
    updatePinch(event.touches[0], event.touches[1]);
  }

  function onTouchEnd(event) {
    if (event.touches.length < 2 && pinchStartDist) {
      pinchStartDist = 0;
      commitInteractiveZoom().catch(() => {});
    }
  }

  viewer.addEventListener("wheel", onWheel, { passive: false });
  viewer.addEventListener("pointerdown", onPointerDown);
  viewer.addEventListener("pointermove", onPointerMove, { passive: false });
  viewer.addEventListener("pointerup", onPointerUp);
  viewer.addEventListener("pointercancel", onPointerUp);
  viewer.addEventListener("touchstart", onTouchStart, { passive: false });
  viewer.addEventListener("touchmove", onTouchMove, { passive: false });
  viewer.addEventListener("touchend", onTouchEnd);
  viewer.addEventListener("touchcancel", onTouchEnd);

  return {
    destroy() {
      viewer.removeEventListener("wheel", onWheel);
      viewer.removeEventListener("pointerdown", onPointerDown);
      viewer.removeEventListener("pointermove", onPointerMove);
      viewer.removeEventListener("pointerup", onPointerUp);
      viewer.removeEventListener("pointercancel", onPointerUp);
      viewer.removeEventListener("touchstart", onTouchStart);
      viewer.removeEventListener("touchmove", onTouchMove);
      viewer.removeEventListener("touchend", onTouchEnd);
      viewer.removeEventListener("touchcancel", onTouchEnd);
      window.clearTimeout(commitTimer);
      if (transformRaf) cancelAnimationFrame(transformRaf);
      cancelAnimation();
      clearLiveTransform();
    },
    beginInteractiveZoom,
    commitInteractiveZoom,
    clearLiveTransform,
    animateZoomTo,
    getEffectiveZoom,
    isGesturing: () => gesturing || liveScale !== 1,
  };
}
