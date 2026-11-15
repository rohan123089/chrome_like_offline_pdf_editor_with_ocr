/**
 * Writing / eye-comfort prefs — Standard / Comfort / Dim presets, per-surface
 * memory (note | pdf | app), and CSS-variable apply helpers.
 *
 * Not wired into the UI. Consumers (Session 2A+): note Word surface, palette
 * "Comfort", later PDF page tint. Fonts resolve through js/core/fonts.js.
 *
 * Storage argument (get/set/reset/getAll):
 *   - `undefined` — use localStorage under STORAGE_KEY + module cache
 *   - `null` — shared in-memory store for this session (survives across calls
 *     until clearComfortCache(); never touches localStorage)
 *   - Storage-like object — read/write that store (no module cache)
 *
 * Preset field:
 *   `preset` is the **last-selected named preset (metadata)**. Passing a named
 *   preset expands its visuals, then any other fields in the same patch win
 *   (e.g. dim + pdfTint grey keeps preset "dim"). Field edits that omit
 *   `preset` flip to "custom" only when looksCustom() detects divergence from
 *   the named PRESETS visuals.
 *
 * Persist failures (quota / missing localStorage / setItem throw) do not throw:
 * prefs are still returned/applied in memory. Check lastPersistOk() after
 * setComfort / resetComfort.
 */

import { cssStackFor, getFont, listFonts } from "./fonts.js";

export const STORAGE_KEY = "kula.writingComfort.v1";

/** @typedef {'note'|'pdf'|'app'} ComfortSurface */
/** @typedef {'standard'|'comfort'|'dim'|'custom'} ComfortPresetId */

/**
 * @typedef {object} ComfortPresetDefaults
 * @property {Exclude<ComfortPresetId,'custom'>} id
 * @property {string} pageColor
 * @property {string} textColor
 * @property {number} lineHeight
 * @property {number} brightness  1 = full; dim lowers overall brightness
 * @property {string|null} pdfTint  null | 'warm' | 'grey' | 'dim'
 */

/**
 * @typedef {object} ComfortPrefs
 * @property {ComfortPresetId} preset
 * @property {string} fontId        Writing / Word body font id
 * @property {string} appFontId     App chrome font id
 * @property {string} monoFontId    Source / mono font id
 * @property {number} fontSizePx
 * @property {number} lineHeight
 * @property {string} pageColor
 * @property {string} textColor
 * @property {number} brightness
 * @property {string|null} pdfTint
 */

export const SURFACES = Object.freeze(/** @type {const} */ (["note", "pdf", "app"]));

/** Named presets. Comfort = softer ink, warmer page, ~1.65 line height; Dim = lower brightness. */
export const PRESETS = Object.freeze({
  standard: Object.freeze(/** @type {ComfortPresetDefaults} */ ({
    id: "standard",
    pageColor: "#FFFFFF",
    textColor: "#1F1B16",
    lineHeight: 1.5,
    brightness: 1,
    pdfTint: null,
  })),
  comfort: Object.freeze(/** @type {ComfortPresetDefaults} */ ({
    id: "comfort",
    pageColor: "#F6F1E7",
    textColor: "#2B2620",
    lineHeight: 1.65,
    brightness: 1,
    pdfTint: "warm",
  })),
  dim: Object.freeze(/** @type {ComfortPresetDefaults} */ ({
    id: "dim",
    pageColor: "#E8E2D6",
    textColor: "#2B2620",
    lineHeight: 1.6,
    brightness: 0.85,
    pdfTint: "dim",
  })),
});

const PRESET_IDS = new Set(Object.keys(PRESETS));
const SURFACE_SET = new Set(SURFACES);

/** Theme-A–aligned defaults when no prefs are stored. */
export const DEFAULT_FONT_IDS = Object.freeze({
  fontId: "source-serif-4",
  appFontId: "ibm-plex-sans",
  monoFontId: "ibm-plex-mono",
});

const FONT_SIZE_MIN = 10;
const FONT_SIZE_MAX = 32;
const LINE_HEIGHT_MIN = 1.2;
const LINE_HEIGHT_MAX = 2.4;
const BRIGHTNESS_MIN = 0.5;
const BRIGHTNESS_MAX = 1;
const PDF_TINTS = new Set([null, "warm", "grey", "dim"]);

const HEX_RE = /^#[0-9a-f]{6}$/i;

/** @type {Map<ComfortSurface, ComfortPrefs>|null} localStorage-backed cache (storage === undefined) */
let cache = null;

/** @type {Map<ComfortSurface, ComfortPrefs>|null} session memory when storage === null */
let memoryOnly = null;

/**
 * Per-surface remembered prefs for each named preset (Dim ↔ Comfort keeps your tweaks).
 * @type {Map<ComfortSurface, Partial<Record<Exclude<ComfortPresetId,'custom'>, ComfortPrefs>>>|null}
 */
let slotsCache = null;

/** @type {Map<ComfortSurface, Partial<Record<Exclude<ComfortPresetId,'custom'>, ComfortPrefs>>>|null} */
let slotsMemoryOnly = null;

/** Last setComfort/resetComfort persist outcome (true if written or in-memory-only). */
let lastPersistOkFlag = true;

function emptySlots() {
  return /** @type {Partial<Record<Exclude<ComfortPresetId,'custom'>, ComfortPrefs>>} */ ({});
}

function snapshotPrefs(prefs) {
  return normalizeComfort(prefs);
}

function defaultStorage() {
  if (typeof globalThis !== "undefined" && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return null;
}

/**
 * @param {string} value
 * @param {string} fallback
 */
export function normalizeHex(value, fallback = "#1F1B16") {
  let s = String(value || "").trim().toLowerCase();
  if (!s) return fallback;
  if (!s.startsWith("#")) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return HEX_RE.test(s) ? s : fallback;
}

/**
 * @param {unknown} n
 * @param {number} lo
 * @param {number} hi
 * @param {number} fallback
 */
function clampNum(n, lo, hi, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(v * 1000) / 1000));
}

/**
 * @param {string|null|undefined} id
 * @param {string} fallback
 */
function resolveFontId(id, fallback) {
  const key = String(id || "").trim();
  if (key && getFont(key)) return key;
  return fallback;
}

/**
 * Baseline prefs for a surface (Standard preset + default font trio).
 * @param {ComfortSurface|string} [surface]
 * @returns {ComfortPrefs}
 */
export function defaultComfort(surface = "note") {
  void surface;
  const base = PRESETS.standard;
  return {
    preset: "standard",
    fontId: DEFAULT_FONT_IDS.fontId,
    appFontId: DEFAULT_FONT_IDS.appFontId,
    monoFontId: DEFAULT_FONT_IDS.monoFontId,
    fontSizePx: 16,
    lineHeight: base.lineHeight,
    pageColor: base.pageColor,
    textColor: base.textColor,
    brightness: base.brightness,
    pdfTint: base.pdfTint,
  };
}

/**
 * Expand a named preset onto a prefs object (fonts / size kept unless overridden).
 * @param {Exclude<ComfortPresetId,'custom'>|string} presetId
 * @param {Partial<ComfortPrefs>} [base]
 * @returns {ComfortPrefs}
 */
export function prefsFromPreset(presetId, base = {}) {
  const id = PRESET_IDS.has(String(presetId)) ? String(presetId) : "standard";
  const p = PRESETS[id];
  const d = defaultComfort();
  // Named preset owns page/ink/spacing/brightness/tint; fonts/size come from base.
  return normalizeComfort({
    ...d,
    ...base,
    preset: id,
    pageColor: p.pageColor,
    textColor: p.textColor,
    lineHeight: p.lineHeight,
    brightness: p.brightness,
    pdfTint: p.pdfTint,
  });
}

/**
 * @param {unknown} raw
 * @returns {ComfortPrefs}
 */
export function normalizeComfort(raw) {
  const d = defaultComfort();
  const o = raw && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};

  let preset = String(o.preset || d.preset);
  if (preset !== "custom" && !PRESET_IDS.has(preset)) preset = d.preset;

  const fontId = resolveFontId(/** @type {string} */ (o.fontId), d.fontId);
  const appFontId = resolveFontId(/** @type {string} */ (o.appFontId), d.appFontId);
  const monoFontId = resolveFontId(/** @type {string} */ (o.monoFontId), d.monoFontId);

  let pdfTint = o.pdfTint === undefined ? d.pdfTint : o.pdfTint;
  if (pdfTint === "" || pdfTint === "none" || pdfTint === false) pdfTint = null;
  if (typeof pdfTint === "string") pdfTint = pdfTint.toLowerCase();
  if (!PDF_TINTS.has(pdfTint)) pdfTint = d.pdfTint;

  return {
    preset: /** @type {ComfortPresetId} */ (preset),
    fontId,
    appFontId,
    monoFontId,
    fontSizePx: clampNum(o.fontSizePx, FONT_SIZE_MIN, FONT_SIZE_MAX, d.fontSizePx),
    lineHeight: clampNum(o.lineHeight, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX, d.lineHeight),
    pageColor: normalizeHex(/** @type {string} */ (o.pageColor), d.pageColor),
    textColor: normalizeHex(/** @type {string} */ (o.textColor), d.textColor),
    brightness: clampNum(o.brightness, BRIGHTNESS_MIN, BRIGHTNESS_MAX, d.brightness),
    pdfTint: /** @type {string|null} */ (pdfTint),
  };
}

/**
 * @param {unknown} surface
 * @returns {ComfortSurface}
 */
export function normalizeSurface(surface) {
  const s = String(surface || "note").toLowerCase();
  return SURFACE_SET.has(s) ? /** @type {ComfortSurface} */ (s) : "note";
}

/**
 * CSS font-family stack for a registry id (bundled or custom).
 * @param {string} fontId
 * @returns {string}
 */
export function resolveFontStack(fontId) {
  return cssStackFor(fontId);
}

/**
 * Re-export for Comfort UI pickers — same catalog as fonts.js.
 * @param {{ group?: string|null }} [opts]
 */
export function listComfortFonts(opts) {
  return listFonts(opts);
}

/**
 * @param {string} id
 */
export function getComfortFont(id) {
  return getFont(id);
}

/**
 * @param {Storage|null|undefined} storage
 * @returns {Record<ComfortSurface, ComfortPrefs>}
 */
function emptyStore() {
  return {
    note: defaultComfort("note"),
    pdf: defaultComfort("pdf"),
    app: defaultComfort("app"),
  };
}

/**
 * @param {Storage|null|undefined} storage
 * @returns {Map<ComfortSurface, ComfortPrefs>}
 */
/**
 * @param {Storage|null|undefined} storage
 * @returns {{ prefs: Map<ComfortSurface, ComfortPrefs>, slots: Map<ComfortSurface, Partial<Record<Exclude<ComfortPresetId,'custom'>, ComfortPrefs>>> }}
 */
function loadAll(storage) {
  const store = storage === undefined ? defaultStorage() : storage;
  const out = emptyStore();
  /** @type {Map<ComfortSurface, Partial<Record<Exclude<ComfortPresetId,'custom'>, ComfortPrefs>>>} */
  const slots = new Map(SURFACES.map((s) => [s, emptySlots()]));
  if (!store || typeof store.getItem !== "function") {
    return {
      prefs: new Map(/** @type {[ComfortSurface, ComfortPrefs][]} */ (Object.entries(out))),
      slots,
    };
  }
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        prefs: new Map(/** @type {[ComfortSurface, ComfortPrefs][]} */ (Object.entries(out))),
        slots,
      };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return {
        prefs: new Map(/** @type {[ComfortSurface, ComfortPrefs][]} */ (Object.entries(out))),
        slots,
      };
    }
    for (const surface of SURFACES) {
      if (parsed[surface] != null) {
        const entry = parsed[surface];
        out[surface] = normalizeComfort(entry);
        const rawSlots = entry && typeof entry === "object" ? entry.slots : null;
        if (rawSlots && typeof rawSlots === "object") {
          const slotOut = emptySlots();
          for (const id of Object.keys(PRESETS)) {
            if (rawSlots[id] != null) slotOut[id] = normalizeComfort({ ...rawSlots[id], preset: id });
          }
          slots.set(surface, slotOut);
        }
      }
    }
  } catch {
    /* fall through to defaults */
  }
  return {
    prefs: new Map(/** @type {[ComfortSurface, ComfortPrefs][]} */ (Object.entries(out))),
    slots,
  };
}

/**
 * @param {Map<ComfortSurface, ComfortPrefs>} map
 * @param {Map<ComfortSurface, Partial<Record<Exclude<ComfortPresetId,'custom'>, ComfortPrefs>>>} slotMap
 * @param {Storage|null|undefined} storage
 * @returns {boolean}
 */
function persistAll(map, slotMap, storage) {
  // null = in-memory session store; map is already the source of truth.
  if (storage === null) return true;
  const store = storage === undefined ? defaultStorage() : storage;
  if (!store || typeof store.setItem !== "function") return false;
  const payload = {};
  for (const surface of SURFACES) {
    const prefs = map.get(surface) || defaultComfort(surface);
    const surfaceSlots = slotMap.get(surface) || emptySlots();
    const slotsPayload = {};
    for (const id of Object.keys(PRESETS)) {
      if (surfaceSlots[id]) slotsPayload[id] = surfaceSlots[id];
    }
    payload[surface] = {
      ...prefs,
      ...(Object.keys(slotsPayload).length ? { slots: slotsPayload } : {}),
    };
  }
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {Storage|null|undefined} [storage]
 * @returns {Map<ComfortSurface, ComfortPrefs>}
 */
function ensureCache(storage) {
  if (storage === null) {
    if (!memoryOnly) {
      const loaded = loadAll(null);
      memoryOnly = loaded.prefs;
      slotsMemoryOnly = loaded.slots;
    }
    return memoryOnly;
  }
  if (storage !== undefined) {
    const loaded = loadAll(storage);
    // Explicit storage: keep prefs+slots together on the returned maps for this call path
    // via side maps keyed by identity — callers use ensureSlots with same storage.
    ensureSlots._explicit = ensureSlots._explicit || new WeakMap();
    ensureSlots._explicit.set(storage, loaded.slots);
    return loaded.prefs;
  }
  if (!cache) {
    const loaded = loadAll(undefined);
    cache = loaded.prefs;
    slotsCache = loaded.slots;
  }
  return cache;
}

/**
 * @param {Storage|null|undefined} [storage]
 */
function ensureSlots(storage) {
  if (storage === null) {
    ensureCache(null);
    return slotsMemoryOnly || new Map(SURFACES.map((s) => [s, emptySlots()]));
  }
  if (storage !== undefined) {
    ensureCache(storage);
    const map = ensureSlots._explicit?.get(storage);
    if (map) return map;
    const loaded = loadAll(storage);
    ensureSlots._explicit = ensureSlots._explicit || new WeakMap();
    ensureSlots._explicit.set(storage, loaded.slots);
    return loaded.slots;
  }
  ensureCache(undefined);
  return slotsCache || new Map(SURFACES.map((s) => [s, emptySlots()]));
}

/** Drop localStorage cache + null-storage session memory (tests / external writes). */
export function clearComfortCache() {
  cache = null;
  memoryOnly = null;
  slotsCache = null;
  slotsMemoryOnly = null;
}

/** Whether the most recent setComfort/resetComfort persist succeeded. */
export function lastPersistOk() {
  return lastPersistOkFlag;
}

/**
 * @param {ComfortSurface|string} surface
 * @param {Storage|null|undefined} [storage]
 * @returns {ComfortPrefs}
 */
export function getComfort(surface, storage) {
  const s = normalizeSurface(surface);
  const map = ensureCache(storage);
  return { ...(map.get(s) || defaultComfort(s)) };
}

/**
 * Merge a partial update. Passing `preset` (standard|comfort|dim) switches to
 * that named look — restoring the last tweaks saved for it when present.
 * Field edits while a named preset is selected stay on that preset and are
 * remembered for the next time you pick it (Dim ↔ Comfort keeps your colors).
 * @param {ComfortSurface|string} surface
 * @param {Partial<ComfortPrefs>} partial
 * @param {Storage|null|undefined} [storage]
 * @returns {ComfortPrefs}
 */
export function setComfort(surface, partial, storage) {
  const s = normalizeSurface(surface);
  const map = ensureCache(storage);
  const slotMap = ensureSlots(storage);
  const current = map.get(s) || defaultComfort(s);
  const slots = { ...(slotMap.get(s) || emptySlots()) };
  const patch = partial && typeof partial === "object" ? { ...partial } : {};

  let next;
  if (patch.preset != null && PRESET_IDS.has(String(patch.preset))) {
    const presetId = /** @type {Exclude<ComfortPresetId,'custom'>} */ (String(patch.preset));
    const { preset: _p, ...rest } = patch;
    if (String(current.preset) !== presetId) {
      if (PRESET_IDS.has(String(current.preset))) {
        slots[/** @type {Exclude<ComfortPresetId,'custom'>} */ (current.preset)] = snapshotPrefs(current);
      }
      const saved = slots[presetId];
      next = normalizeComfort({
        ...(saved || prefsFromPreset(presetId, current)),
        ...rest,
        preset: presetId,
      });
    } else {
      // Same named preset + field patch (or re-select): keep current look, apply rest.
      next = normalizeComfort({
        ...current,
        ...rest,
        preset: presetId,
      });
    }
    slots[presetId] = snapshotPrefs(next);
  } else {
    next = normalizeComfort({ ...current, ...patch });
    const named = PRESET_IDS.has(String(current.preset)) ? String(current.preset) : null;
    // Keep the named radio (Comfort/Dim/…) when tweaking; only mark custom if none selected.
    if (named && patch.preset !== "custom") {
      next = { ...next, preset: /** @type {ComfortPresetId} */ (named) };
      slots[named] = snapshotPrefs(next);
    } else if (patch.preset === "custom" || (patch.preset == null && looksCustom(next))) {
      next = { ...next, preset: "custom" };
    }
  }

  map.set(s, next);
  slotMap.set(s, slots);
  if (storage === undefined) {
    cache = map;
    slotsCache = slotMap;
  }
  if (storage === null) {
    memoryOnly = map;
    slotsMemoryOnly = slotMap;
  }
  lastPersistOkFlag = persistAll(map, slotMap, storage);
  return { ...next };
}

/**
 * @param {ComfortPrefs} prefs
 */
function looksCustom(prefs) {
  if (!PRESET_IDS.has(prefs.preset) && prefs.preset !== "custom") return true;
  if (prefs.preset === "custom") return true;
  const p = PRESETS[prefs.preset];
  if (!p) return true;
  return (
    prefs.pageColor.toLowerCase() !== p.pageColor.toLowerCase() ||
    prefs.textColor.toLowerCase() !== p.textColor.toLowerCase() ||
    Math.abs(prefs.lineHeight - p.lineHeight) > 0.001 ||
    Math.abs(prefs.brightness - p.brightness) > 0.001 ||
    prefs.pdfTint !== p.pdfTint
  );
}

/**
 * Restore a surface to Standard defaults (and persist).
 * @param {ComfortSurface|string} surface
 * @param {Storage|null|undefined} [storage]
 * @returns {ComfortPrefs}
 */
export function resetComfort(surface, storage) {
  const s = normalizeSurface(surface);
  const map = ensureCache(storage);
  const slotMap = ensureSlots(storage);
  const next = defaultComfort(s);
  map.set(s, next);
  slotMap.set(s, emptySlots());
  if (storage === undefined) {
    cache = map;
    slotsCache = slotMap;
  }
  if (storage === null) {
    memoryOnly = map;
    slotsMemoryOnly = slotMap;
  }
  lastPersistOkFlag = persistAll(map, slotMap, storage);
  return { ...next };
}

/**
 * Apply comfort as data attributes + CSS variables on an element or documentElement.
 * Does not touch global theme tokens ownership (tokens.css / 2A).
 *
 * Variables:
 *   --comfort-page, --comfort-ink, --comfort-line-height, --comfort-font-size,
 *   --comfort-font-writing, --comfort-font-app, --comfort-font-mono,
 *   --comfort-brightness, --comfort-pdf-tint
 * Attrs: data-comfort-preset, data-comfort-pdf-tint
 *
 * @param {Element|{style?: CSSStyleDeclaration, setAttribute?: Function}|null|undefined} elOrRoot
 * @param {ComfortPrefs|Partial<ComfortPrefs>|null|undefined} comfort
 * @returns {ComfortPrefs}
 */
export function applyComfortCssVars(elOrRoot, comfort) {
  const prefs = normalizeComfort(comfort);
  const el =
    elOrRoot ||
    (typeof document !== "undefined" ? document.documentElement : null);
  if (!el || typeof el.setAttribute !== "function" || !el.style?.setProperty) {
    return prefs;
  }

  el.setAttribute("data-comfort-preset", prefs.preset);
  if (prefs.pdfTint) el.setAttribute("data-comfort-pdf-tint", prefs.pdfTint);
  else el.removeAttribute("data-comfort-pdf-tint");

  const style = el.style;
  style.setProperty("--comfort-page", prefs.pageColor);
  style.setProperty("--comfort-ink", prefs.textColor);
  style.setProperty("--comfort-line-height", String(prefs.lineHeight));
  style.setProperty("--comfort-font-size", `${prefs.fontSizePx}px`);
  style.setProperty("--comfort-font-writing", resolveFontStack(prefs.fontId));
  style.setProperty("--comfort-font-app", resolveFontStack(prefs.appFontId));
  style.setProperty("--comfort-font-mono", resolveFontStack(prefs.monoFontId));
  style.setProperty("--comfort-brightness", String(prefs.brightness));
  style.setProperty("--comfort-pdf-tint", prefs.pdfTint || "none");

  return prefs;
}

/**
 * Snapshot of all surfaces (for diagnostics / export).
 * @param {Storage|null|undefined} [storage]
 */
export function getAllComfort(storage) {
  const map = ensureCache(storage);
  /** @type {Record<string, ComfortPrefs>} */
  const out = {};
  for (const surface of SURFACES) {
    out[surface] = { ...(map.get(surface) || defaultComfort(surface)) };
  }
  return out;
}
