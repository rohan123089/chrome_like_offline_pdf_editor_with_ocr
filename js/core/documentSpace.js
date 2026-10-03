/**
 * Document-space (page-point) annotation model — Phase 1.
 *
 * Canonical geometry is page-local CSS points at layout zoom = 1
 * (origin = page top-left, Y down). View zoom is a camera only:
 * layoutPx = pagePt * zoom. Never mutate annotation geometry on zoom.
 */

import { mapInkPoint } from "./stylus.js";

export const PROJECT_VERSION_V5 = 5;
export const COORD_SPACE_PAGE_POINTS = "pagePoints";

/** @param {number} zoom */
export function safeZoom(zoom) {
  const z = Number(zoom);
  return Number.isFinite(z) && z > 0.01 ? z : 1;
}

/** Layout (overlay) CSS px → page points. */
export function layoutToPage(value, zoom) {
  return Number(value) / safeZoom(zoom);
}

/** Page points → layout CSS px for DOM. */
export function pageToLayout(value, zoom) {
  return Number(value) * safeZoom(zoom);
}

/**
 * @param {{ x: number, y: number, p?: number }} pt
 * @param {number} zoom
 */
export function layoutPointToPage(pt, zoom) {
  const z = safeZoom(zoom);
  const out = { x: Number(pt.x) / z, y: Number(pt.y) / z };
  if (Number.isFinite(pt.p)) out.p = pt.p;
  return out;
}

/**
 * Scale a full annotation geom between layout and page space.
 * @param {object} ann
 * @param {number} factor multiply all lengths (e.g. 1/zoom layout→page, zoom page→layout)
 */
export function scaleAnnotationGeom(ann, factor) {
  if (!ann) return ann;
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const out = { ...ann };
  // Only scale fields that hold numbers; a missing w/h must stay missing, not become NaN.
  for (const k of ["x", "y", "w", "h"]) {
    const v = Number(ann[k]);
    if (ann[k] != null && Number.isFinite(v)) out[k] = v * f;
  }
  if (Number.isFinite(Number(ann.stroke)) && Number(ann.stroke) > 0) out.stroke = Number(ann.stroke) * f;
  if (Number.isFinite(ann.fontSize)) out.fontSize = Number(ann.fontSize) * f;
  if (Array.isArray(ann.points)) {
    out.points = ann.points
      .filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
      .map((p) => mapInkPoint(p, (pt) => ({ x: Number(pt.x) * f, y: Number(pt.y) * f })));
  }
  return out;
}

/** Annotation stored in page points → CSS layout for overlay rendering. */
export function annotationToLayout(ann, zoom) {
  return scaleAnnotationGeom(ann, safeZoom(zoom));
}

/** Layout-space annotation → page points for storage. */
export function annotationToPage(ann, zoom) {
  return scaleAnnotationGeom(ann, 1 / safeZoom(zoom));
}

/**
 * Migrate project JSON to v5 page-point coords.
 * v4 and earlier stored geometry in CSS px at `project.zoom`.
 * @param {object|null|undefined} project
 */
export function migrateProjectToV5(project) {
  if (!project || typeof project !== "object") return project;
  const version = Number(project.version) || 0;
  if (version >= PROJECT_VERSION_V5 && project.coordSpace === COORD_SPACE_PAGE_POINTS) {
    return project;
  }
  const zoom = safeZoom(project.zoom);
  const annotations = (project.annotations || []).map((ann) => annotationToPage(ann, zoom));
  return {
    ...project,
    version: PROJECT_VERSION_V5,
    coordSpace: COORD_SPACE_PAGE_POINTS,
    annotations,
  };
}

/**
 * Build serializable project payload (v5).
 * @param {object} fields
 */
export function buildV5ProjectData(fields) {
  return {
    app: fields.app || "Chrome-like Offline PDF Editor",
    version: PROJECT_VERSION_V5,
    coordSpace: COORD_SPACE_PAGE_POINTS,
    pdfName: fields.pdfName,
    pdfFingerprint: fields.pdfFingerprint,
    zoom: fields.zoom,
    rotation: fields.rotation,
    twoPage: fields.twoPage,
    savedAt: fields.savedAt || new Date().toISOString(),
    annotations: fields.annotations || [],
  };
}

/**
 * Rotate annotation 90° CW in page-point space (top-left origin).
 * @param {object} ann
 * @param {{ width: number, height: number }} pageSizeAtScale1
 */
export function rotateAnnotationClockwise90(ann, pageSizeAtScale1) {
  if (!ann || !pageSizeAtScale1) return ann;
  const oldH = Number(pageSizeAtScale1.height) || 0;
  const next = {
    ...ann,
    x: oldH - ann.y - ann.h,
    y: ann.x,
    w: ann.h,
    h: ann.w,
  };
  if (Array.isArray(ann.points)) {
    next.points = ann.points.map((p) => mapInkPoint(p, (pt) => ({ x: oldH - pt.y, y: pt.x })));
  }
  return next;
}
