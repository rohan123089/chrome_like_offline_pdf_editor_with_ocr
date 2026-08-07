/**
 * Device / input profile for tablet & touch adaptive UI.
 * Exposes window.deviceProfile and toggles body classes.
 */

import { resolvePerfTier } from "./core/viewerUx.js";

const NARROW_MAX = 900;
const TABLET_MIN = 600;

function mq(query) {
  try {
    return window.matchMedia(query);
  } catch {
    return { matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
  }
}

function readHardwareHints() {
  const cores = Number(navigator.hardwareConcurrency) || 4;
  const memRaw = navigator.deviceMemory;
  const deviceMemory = Number.isFinite(Number(memRaw)) ? Number(memRaw) : 8;
  return { hardwareConcurrency: cores, deviceMemory };
}

/**
 * Pure tablet classification (unit-tested).
 * Large iPads qualify via short edge; fine-hover touch laptops do not.
 */
export function resolveTabletLike({
  width = 1024,
  height = 768,
  hasTouch = false,
  isCoarsePointer = false,
  hasFineHover = false,
  isNarrow = false,
} = {}) {
  const w = Number(width) || 1024;
  const h = Number(height) || 768;
  const shortEdge = Math.min(w, h);
  // Hybrid laptops: touch + fine pointer + hover → desktop chrome, not drawer.
  const touchLaptop = Boolean(hasTouch && hasFineHover && !isCoarsePointer);
  if (touchLaptop) return false;
  if (!(hasTouch || isCoarsePointer)) return false;
  if (w < TABLET_MIN) return false;
  if (isNarrow) return true;
  if (shortEdge <= 1024) return true;
  if (isCoarsePointer && w <= 1600 && h <= 1200) return true;
  return false;
}

function computeProfile() {
  const coarseMq = mq("(pointer: coarse)");
  const fineMq = mq("(pointer: fine)");
  const hoverMq = mq("(hover: hover)");
  const reducedMq = mq("(prefers-reduced-motion: reduce)");
  const width = window.innerWidth || document.documentElement.clientWidth || 1024;
  const height = window.innerHeight || document.documentElement.clientHeight || 768;
  const maxTouchPoints = Number(navigator.maxTouchPoints) || 0;
  const isCoarsePointer = coarseMq.matches || (maxTouchPoints > 0 && !fineMq.matches);
  const hasTouch = maxTouchPoints > 0 || "ontouchstart" in window;
  const hasFineHover = Boolean(hoverMq.matches && fineMq.matches);
  const isNarrow = width <= NARROW_MAX;
  const isTabletLike = resolveTabletLike({
    width,
    height,
    hasTouch,
    isCoarsePointer,
    hasFineHover,
    isNarrow,
  });
  const isPhoneLike = (hasTouch || isCoarsePointer) && width < TABLET_MIN;
  const prefersReducedMotion = reducedMq.matches;
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  const { hardwareConcurrency, deviceMemory } = readHardwareHints();
  const perfTier = resolvePerfTier({
    hardwareConcurrency,
    deviceMemory,
    isTabletLike,
    isPhoneLike,
    isNarrow,
    prefersReducedMotion,
    hasTouch,
    isCoarsePointer,
  });
  const isLowPower = perfTier === "low";

  return {
    width,
    height,
    maxTouchPoints,
    isCoarsePointer,
    hasTouch,
    hasFineHover,
    isNarrow,
    isTabletLike,
    isPhoneLike,
    prefersReducedMotion,
    isStandalone,
    isElectron: Boolean(window.electronAPI),
    hardwareConcurrency,
    deviceMemory,
    perfTier,
    isLowPower,
  };
}

function applyBodyClasses(profile) {
  const body = document.body;
  if (!body) return;
  body.classList.toggle("touch-ui", Boolean(profile.isCoarsePointer || profile.hasTouch));
  body.classList.toggle("narrow-ui", Boolean(profile.isNarrow));
  body.classList.toggle("tablet-ui", Boolean(profile.isTabletLike || profile.isPhoneLike));
  body.classList.toggle("phone-ui", Boolean(profile.isPhoneLike));
  body.classList.toggle("standalone-ui", Boolean(profile.isStandalone));
  body.classList.toggle("prefers-reduced-motion", Boolean(profile.prefersReducedMotion));
  body.classList.toggle("low-power-ui", Boolean(profile.isLowPower || profile.perfTier === "medium"));
  body.dataset.perfTier = profile.perfTier || "high";
}

let listenersBound = false;
const changeCallbacks = new Set();

export function getDeviceProfile() {
  return window.deviceProfile || computeProfile();
}

export function onDeviceProfileChange(fn) {
  if (typeof fn === "function") changeCallbacks.add(fn);
  return () => changeCallbacks.delete(fn);
}

export function refreshDeviceProfile() {
  const profile = computeProfile();
  window.deviceProfile = profile;
  applyBodyClasses(profile);
  for (const fn of changeCallbacks) {
    try {
      fn(profile);
    } catch {
      /* ignore listener errors */
    }
  }
  return profile;
}

export function initDeviceProfile() {
  const profile = refreshDeviceProfile();
  if (listenersBound) return profile;
  listenersBound = true;

  const onChange = () => refreshDeviceProfile();
  window.addEventListener("resize", onChange);
  window.addEventListener("orientationchange", onChange);

  for (const query of [
    "(pointer: coarse)",
    "(pointer: fine)",
    "(hover: hover)",
    "(prefers-reduced-motion: reduce)",
    "(display-mode: standalone)",
    `(max-width: ${NARROW_MAX}px)`,
  ]) {
    const media = mq(query);
    if (typeof media.addEventListener === "function") media.addEventListener("change", onChange);
    else if (typeof media.addListener === "function") media.addListener(onChange);
  }

  return profile;
}
