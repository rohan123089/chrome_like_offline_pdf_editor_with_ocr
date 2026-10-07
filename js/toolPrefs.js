/**
 * Drawing-tool settings that survive closing the app: each ink role's color and size, the
 * eraser, per-role color palettes, saved pens (favorites) and the last tool.
 * Roles: "draw" (pen and shapes), "highlight", "text" (text box, note, change text), and
 * "markup" (the highlighter's underline/strikethrough/squiggly modes; `markup` picks the mode).
 * Sizes are on-screen px for draw/highlight and pt for text, like the toolbar size box.
 */

import { normalizeMarkupKind } from "./core/textMarkup.js";

export const STORAGE_KEY = "pdfEditor.toolPrefs";

/** Picker grid: rows run light to dark, columns are hues with greys last (same as Android). */
export const COLOR_GRID = [
  ["#fecaca", "#fed7aa", "#fef08a", "#d9f99d", "#bbf7d0", "#a5f3fc", "#bfdbfe", "#ddd6fe", "#fbcfe8", "#f3f4f6"],
  ["#f87171", "#fb923c", "#facc15", "#a3e635", "#4ade80", "#22d3ee", "#60a5fa", "#a78bfa", "#f472b6", "#9ca3af"],
  ["#dc2626", "#ea580c", "#ca8a04", "#65a30d", "#16a34a", "#0891b2", "#2563eb", "#7c3aed", "#db2777", "#4b5563"],
  ["#991b1b", "#9a3412", "#854d0e", "#3f6212", "#166534", "#155e75", "#1e3a8a", "#4c1d95", "#9d174d", "#111827"],
];

/** "markup" is the highlighter tool's underline/strikethrough/squiggly color. */
export const ROLES = ["draw", "highlight", "text", "markup"];
export const PEN_WIDTHS = [1, 2, 3, 5, 8];
export const HIGHLIGHT_WIDTHS = [8, 14, 20, 28];
export const ERASER_MIN = 4;
export const ERASER_MAX = 60;
export const MAX_PALETTE = 16;
export const MAX_FAVORITES = 12;
/** Tools that make sense to reopen with; anything else starts on Select. */
const RESTORABLE = new Set(["select", "draw", "highlight", "erase", "shape", "text", "note"]);
const FAVORITE_TOOLS = new Set(["draw", "highlight"]);
const SIZE_LIMITS = { draw: [1, 96], highlight: [2, 96], text: [4, 96] };

export function defaultToolPrefs() {
  return {
    tool: "select",
    colors: { draw: "#111827", highlight: "#fff200", text: "#111827", markup: "#dc2626" },
    sizes: { draw: 3, highlight: 14, text: 16 },
    eraserSize: 10,
    eraserMode: "stroke",
    markup: "highlight",
    palettes: {
      draw: ["#111827", "#2563eb", "#dc2626", "#16a34a", "#9333ea", "#f59e0b"],
      highlight: ["#fff200", "#a3e635", "#67e8f9", "#f9a8d4", "#fdba74"],
      text: ["#111827", "#2563eb", "#dc2626", "#16a34a"],
      markup: ["#dc2626", "#2563eb", "#16a34a", "#111827", "#9333ea"],
    },
    favorites: [],
  };
}

export function roleForTool(tool) {
  if (tool === "draw" || tool === "shape") return "draw";
  if (tool === "highlight") return "highlight";
  if (tool === "text" || tool === "note" || tool === "changetext") return "text";
  return null;
}

export function isHexColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

/** "#ABC" / "abc123" / "#AbC123" → "#aabbcc" / "#abc123"; anything else → "". */
export function normalizeHex(value) {
  let s = String(value || "").trim().toLowerCase();
  if (!s.startsWith("#")) s = `#${s}`;
  if (/^#[0-9a-f]{3}$/.test(s)) s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return isHexColor(s) ? s : "";
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function cleanSize(role, value, fallback) {
  const n = Number(value);
  const [lo, hi] = SIZE_LIMITS[role];
  return Number.isFinite(n) ? clamp(Math.round(n * 10) / 10, lo, hi) : fallback;
}

function cleanPalette(list, fallback) {
  if (!Array.isArray(list)) return [...fallback];
  const out = [];
  for (const c of list) {
    const hex = normalizeHex(c);
    if (hex && !out.includes(hex)) out.push(hex);
  }
  return out.length ? out.slice(0, MAX_PALETTE) : [...fallback];
}

export function favoriteKey(fav) {
  return `${fav.tool}|${String(fav.color).toLowerCase()}|${Number(fav.size)}`;
}

/** Anything read from storage, made safe; unknown or broken fields fall back to defaults. */
export function normalizeToolPrefs(raw) {
  const d = defaultToolPrefs();
  const o = raw && typeof raw === "object" ? raw : {};
  const prefs = {
    tool: RESTORABLE.has(o.tool) ? o.tool : d.tool,
    colors: {},
    sizes: {},
    eraserSize: Number.isFinite(Number(o.eraserSize)) ? clamp(Math.round(Number(o.eraserSize)), ERASER_MIN, ERASER_MAX) : d.eraserSize,
    eraserMode: o.eraserMode === "partial" ? "partial" : "stroke",
    markup: normalizeMarkupKind(o.markup),
    palettes: {},
    favorites: [],
  };
  for (const role of ROLES) {
    prefs.colors[role] = normalizeHex(o.colors?.[role]) || d.colors[role];
    if (SIZE_LIMITS[role]) prefs.sizes[role] = cleanSize(role, o.sizes?.[role], d.sizes[role]);
    prefs.palettes[role] = cleanPalette(o.palettes?.[role], d.palettes[role]);
  }
  const seen = new Set();
  for (const f of Array.isArray(o.favorites) ? o.favorites : []) {
    if (!f || !FAVORITE_TOOLS.has(f.tool)) continue;
    const color = normalizeHex(f.color);
    if (!color) continue;
    const role = roleForTool(f.tool);
    const fav = { tool: f.tool, color, size: cleanSize(role, f.size, d.sizes[role]) };
    const key = favoriteKey(fav);
    if (seen.has(key)) continue;
    seen.add(key);
    prefs.favorites.push(fav);
    if (prefs.favorites.length >= MAX_FAVORITES) break;
  }
  return prefs;
}

export function loadToolPrefs(storage = globalThis.localStorage) {
  try {
    return normalizeToolPrefs(JSON.parse(storage?.getItem(STORAGE_KEY) || "null"));
  } catch {
    return defaultToolPrefs();
  }
}

export function saveToolPrefs(prefs, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

export function canRestoreTool(tool) {
  return RESTORABLE.has(tool);
}

/** Adds the color to the role's palette (no duplicates, newest last, capped). */
export function addPaletteColor(prefs, role, color) {
  const hex = normalizeHex(color);
  if (!hex || !ROLES.includes(role)) return prefs;
  const list = prefs.palettes[role].filter((c) => c !== hex);
  list.push(hex);
  return { ...prefs, palettes: { ...prefs.palettes, [role]: list.slice(-MAX_PALETTE) } };
}

/** Removes a color; a palette always keeps at least one. */
export function removePaletteColor(prefs, role, color) {
  const hex = normalizeHex(color);
  const list = prefs.palettes[role] || [];
  if (list.length <= 1 || !list.includes(hex)) return prefs;
  return { ...prefs, palettes: { ...prefs.palettes, [role]: list.filter((c) => c !== hex) } };
}

/** The pen the given tool would draw with right now, as a favorite; null for other tools. */
export function currentPen(prefs, tool) {
  if (!FAVORITE_TOOLS.has(tool)) return null;
  const role = roleForTool(tool);
  return { tool, color: prefs.colors[role], size: prefs.sizes[role] };
}

export function hasFavorite(prefs, fav) {
  return Boolean(fav) && prefs.favorites.some((f) => favoriteKey(f) === favoriteKey(fav));
}

export function addFavorite(prefs, fav) {
  if (!fav || !FAVORITE_TOOLS.has(fav.tool) || hasFavorite(prefs, fav)) return prefs;
  const favorites = [...prefs.favorites, { tool: fav.tool, color: normalizeHex(fav.color), size: Number(fav.size) }];
  return { ...prefs, favorites: favorites.slice(-MAX_FAVORITES) };
}

export function removeFavorite(prefs, fav) {
  const key = favoriteKey(fav);
  return { ...prefs, favorites: prefs.favorites.filter((f) => favoriteKey(f) !== key) };
}
