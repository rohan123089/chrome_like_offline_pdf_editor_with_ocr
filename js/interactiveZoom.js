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

/** Map a client point to unscaled coordinates inside pagesEl. */
export function contentPointFromClient(viewer, pagesEl, clientX, clientY, liveScale = 1) {
  const rect = viewer.getBoundingClientRect();
  const scale = liveScale || 1;
  const ox = pagesEl?.offsetLeft || 0;
  const oy = pagesEl?.offsetTop || 0;
  return {
    x: (clientX - rect.left + viewer.scrollLeft - ox) / scale,
    y: (clientY - rect.top + viewer.scrollTop - oy) / scale,
  };
}

/** Record the document point under a screen position (cursor or viewport center). */
export function recordZoomAnchor(viewer, pagesEl, clientX, clientY, liveScale = 1) {
  const content = contentPointFromClient(viewer, pagesEl, clientX, clientY, liveScale);
  return { ...content, clientX, clientY };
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
  if (!viewer || !focal) return;
  const rect = viewer.getBoundingClientRect();
  const s = scale || 1;
  const ox = pagesEl?.offsetLeft || 0;
  const oy = pagesEl?.offsetTop || 0;
  viewer.scrollLeft = ox + focal.x * s - (focal.clientX - rect.left);
  viewer.scrollTop = oy + focal.y * s - (focal.clientY - rect.top);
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

  function contentPoint(clientX, clientY) {
    return contentPointFromClient(viewer, pagesEl, clientX, clientY, liveScale || 1);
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
    pagesEl.style.transformOrigin = "0 0";
    pagesEl.style.transform = liveScale === 1 ? "" : `scale(${liveScale})`;
    pagesEl.classList.toggle("zoom-live", liveScale !== 1);
    applyLiveLayoutSize();
    if (focal) scrollToKeepFocal(viewer, pagesEl, focal, liveScale);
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
    baseLayout = { w: 0, h: 0 };
    pinchContentFocal = null;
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
      // Dom transform should already be cleared by settle; ensure clean.
      if (pagesEl.classList.contains("zoom-live") || pagesEl.style.transform) {
        clearLiveTransformDom();
      }
    }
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
    lastFocal = recordZoomAnchor(viewer, pagesEl, clientX, clientY, liveScale || 1);
    liveScale = clamped / committedZoom;
    applyLiveTransform(lastFocal);
  }

  function onWheel(event) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (!isPdfLoaded()) return;
    if (!gesturing) {
      beginInteractiveZoom();
      wheelLive = 1;
    }
    const step = event.deltaY < 0 ? 1.08 : 1 / 1.08;
    wheelLive *= step;
    const target = committedZoom * wheelLive;
    setLiveFromZoom(target, event.clientX, event.clientY);
    scheduleCommit(resolveZoomCommitDelayMs(getDeviceProfile()) + 20);
  }

  function beginPinch(a, b) {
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
      clearLiveTransform();
    },
    beginInteractiveZoom,
    commitInteractiveZoom,
    isGesturing: () => gesturing || liveScale !== 1,
  };
}
