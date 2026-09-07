/**
 * Open / recenter policy — decides fit + scroll behavior when a PDF first opens,
 * and when horizontal recenter is allowed afterward.
 * Pure; no DOM. Fit/render execution stays in the host (app.js).
 */

import { shouldCenterHorizontally } from "../core/viewerUx.js";

/**
 * @param {"width"|"page"|"manual"|string|null|undefined} viewerFitMode
 * @returns {{
 *   fit: "width"|"page"|null,
 *   centerOnOpen: boolean,
 *   centerScroll: boolean,
 * }}
 */
export function planOpenRecenter(viewerFitMode) {
  if (viewerFitMode === "width") {
    return { fit: "width", centerOnOpen: true, centerScroll: false };
  }
  if (viewerFitMode === "page") {
    return { fit: "page", centerOnOpen: true, centerScroll: false };
  }
  // Manual / unknown: render once, then center horizontally (open only).
  return { fit: null, centerOnOpen: false, centerScroll: true };
}

/**
 * Whether a layout/chrome event should force a horizontal recenter.
 * Sidebar animation and generic resize must not steal user pan.
 * @param {string|null|undefined} reason
 * @returns {boolean}
 */
export function planHorizontalRecenter(reason) {
  return shouldCenterHorizontally(reason);
}
