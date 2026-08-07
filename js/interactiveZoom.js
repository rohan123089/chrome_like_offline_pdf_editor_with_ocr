/**
 * Focal pinch + Ctrl/Cmd+wheel interactive zoom.
 * Uses CSS transform during the gesture; commits via setZoom on end.
 *
 * Contract for dual-pane (future): pass the active pane's viewer + pagesEl.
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
 * @param {{
 *   viewer: HTMLElement,
 *   pagesEl: HTMLElement,
 *   getZoom: () => number,
 *   setZoom: (z: number) => Promise<void> | void,
 *   getTool?: () => string,
 *   isPdfLoaded?: () => boolean,
 * }} opts
 */
export function attachInteractiveZoom(opts) {
  const { viewer, pagesEl, getZoom, setZoom, getTool = () => "select", isPdfLoaded = () => true } = opts;
  if (!viewer || !pagesEl) return { destroy() {}, beginInteractiveZoom() {}, commitInteractiveZoom() {}, isGesturing: () => false };

  let committedZoom = getZoom();
  let liveScale = 1;
  let gesturing = false;
  let commitTimer = 0;
  let pointers = new Map();
  let pinchStartDist = 0;
  let pinchStartLive = 1;
  let wheelLive = 1;
  let lastFocal = null;
  let pendingFocal = null;
  let transformRaf = 0;
  let baseLayout = { w: 0, h: 0 };

  function contentPoint(clientX, clientY) {
    const rect = viewer.getBoundingClientRect();
    const scale = liveScale || 1;
    return {
      x: (clientX - rect.left + viewer.scrollLeft) / scale,
      y: (clientY - rect.top + viewer.scrollTop) / scale,
    };
  }

  function captureBaseLayout() {
    // Measure unscaled layout box so we can grow scrollable area during live scale.
    const prevMinW = pagesEl.style.minWidth;
    const prevMinH = pagesEl.style.minHeight;
    const prevTransform = pagesEl.style.transform;
    pagesEl.style.minWidth = "";
    pagesEl.style.minHeight = "";
    pagesEl.style.transform = "";
    baseLayout = {
      w: Math.max(pagesEl.scrollWidth, pagesEl.offsetWidth, 1),
      h: Math.max(pagesEl.scrollHeight, pagesEl.offsetHeight, 1),
    };
    pagesEl.style.minWidth = prevMinW;
    pagesEl.style.minHeight = prevMinH;
    pagesEl.style.transform = prevTransform;
  }

  function applyLiveLayoutSize() {
    if (liveScale === 1 || !baseLayout.w) {
      pagesEl.style.minWidth = "";
      pagesEl.style.minHeight = "";
      pagesEl.style.width = "";
      pagesEl.style.height = "";
      return;
    }
    // Expand layout to match the visually scaled content so edges stay scrollable.
    pagesEl.style.minWidth = `${baseLayout.w * liveScale}px`;
    pagesEl.style.minHeight = `${baseLayout.h * liveScale}px`;
  }

  function applyLiveTransformNow(focal) {
    pagesEl.style.transformOrigin = "0 0";
    pagesEl.style.transform = liveScale === 1 ? "" : `scale(${liveScale})`;
    pagesEl.classList.toggle("zoom-live", liveScale !== 1);
    applyLiveLayoutSize();
    if (!focal) return;
    const rect = viewer.getBoundingClientRect();
    viewer.scrollLeft = focal.x * liveScale - (focal.clientX - rect.left);
    viewer.scrollTop = focal.y * liveScale - (focal.clientY - rect.top);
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

  function clearLiveTransform() {
    if (transformRaf) {
      cancelAnimationFrame(transformRaf);
      transformRaf = 0;
    }
    pendingFocal = null;
    pagesEl.style.transform = "";
    pagesEl.style.transformOrigin = "";
    pagesEl.style.minWidth = "";
    pagesEl.style.minHeight = "";
    pagesEl.style.width = "";
    pagesEl.style.height = "";
    pagesEl.classList.remove("zoom-live");
    liveScale = 1;
    wheelLive = 1;
    baseLayout = { w: 0, h: 0 };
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
    const focal = lastFocal;
    clearLiveTransform();
    gesturing = false;
    pointers.clear();
    pinchStartDist = 0;
    if (Math.abs(next - getZoom()) < 0.001) return;
    await setZoom(next);
    if (focal) {
      const rect = viewer.getBoundingClientRect();
      // After re-render, approximate focal restore using committed layout (scale 1).
      viewer.scrollLeft = focal.x * (next / committedZoom) - (focal.clientX - rect.left);
      viewer.scrollTop = focal.y * (next / committedZoom) - (focal.clientY - rect.top);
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
    const focalContent = contentPoint(clientX, clientY);
    lastFocal = { ...focalContent, clientX, clientY };
    liveScale = clamped / committedZoom;
    applyLiveTransform(lastFocal);
  }

  function onWheel(event) {
    if (!event.ctrlKey && !event.metaKey) return;
    // Always block browser/Electron page zoom; only app-zoom when a PDF is open.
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
      beginInteractiveZoom();
      pinchStartDist = distance(a, b);
      pinchStartLive = liveScale;
      const mid = midpoint(a, b);
      lastFocal = { ...contentPoint(mid.clientX, mid.clientY), clientX: mid.clientX, clientY: mid.clientY };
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
    const mid = midpoint(a, b);
    const rect = viewer.getBoundingClientRect();
    const contentX = (mid.clientX - rect.left + viewer.scrollLeft) / (liveScale || 1);
    const contentY = (mid.clientY - rect.top + viewer.scrollTop) / (liveScale || 1);
    const targetZoom = clampZoom(committedZoom * pinchStartLive * (distance(a, b) / pinchStartDist));
    liveScale = targetZoom / committedZoom;
    lastFocal = { x: contentX, y: contentY, clientX: mid.clientX, clientY: mid.clientY };
    applyLiveTransform(lastFocal);
  }

  function onPointerUp(event) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (pointers.size < 2 && pinchStartDist) {
      pinchStartDist = 0;
      commitInteractiveZoom().catch(() => {});
    }
  }

  // Touch fallback for browsers that don't emit multi-pointer well during scroll
  function onTouchStart(event) {
    if (!isPdfLoaded()) return;
    if (shouldIgnorePointerForPinch({ pointerType: "touch" })) return;
    if (event.touches.length === 2) {
      const tool = getTool();
      if (BLOCK_PAN_TOOLS.has(tool) || event.touches.length >= 2) {
        event.preventDefault();
      }
      const a = event.touches[0];
      const b = event.touches[1];
      beginInteractiveZoom();
      pinchStartDist = distance(a, b);
      pinchStartLive = liveScale;
      const mid = midpoint(a, b);
      lastFocal = { ...contentPoint(mid.clientX, mid.clientY), clientX: mid.clientX, clientY: mid.clientY };
    }
  }

  function onTouchMove(event) {
    if (event.touches.length < 2 || !pinchStartDist) return;
    event.preventDefault();
    const a = event.touches[0];
    const b = event.touches[1];
    const mid = midpoint(a, b);
    const ratio = distance(a, b) / pinchStartDist;
    const targetZoom = clampZoom(committedZoom * pinchStartLive * ratio);
    const rect = viewer.getBoundingClientRect();
    const contentX = (mid.clientX - rect.left + viewer.scrollLeft) / (liveScale || 1);
    const contentY = (mid.clientY - rect.top + viewer.scrollTop) / (liveScale || 1);
    liveScale = targetZoom / committedZoom;
    lastFocal = { x: contentX, y: contentY, clientX: mid.clientX, clientY: mid.clientY };
    applyLiveTransform(lastFocal);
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
