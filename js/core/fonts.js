/**
 * Kula font library — bundled OFL registry + custom-folder loading.
 *
 * Not wired into the UI yet. Consumers (later): design tokens, Word/Reading
 * picker, app chrome font setting. This module only catalogs faces and can
 * register user-supplied .woff2/.ttf/.otf/.woff files.
 */

/** @typedef {'sans'|'serif'|'mono'|'reading-aid'|'custom'} FontGroup */

/**
 * @typedef {object} FontFaceInfo
 * @property {string} file
 * @property {number|string} weight
 * @property {string} [style]
 * @property {boolean} [variable]
 */

/**
 * @typedef {object} FontEntry
 * @property {string} id
 * @property {string} family
 * @property {FontGroup} group
 * @property {boolean} variable
 * @property {string} [license]
 * @property {{ wght?: { min: number, max: number } }|null} [axes]
 * @property {FontFaceInfo[]} [faces]
 * @property {string} cssFamily
 * @property {string} sample
 * @property {boolean} [custom]
 * @property {string} [sourceFile]
 */

/** Default sample sentence for picker previews. */
export const DEFAULT_FONT_SAMPLE = "The quick brown fox reads a lecture note.";

/** Bundled library (mirrors fonts/manifest.json). */
export const BUNDLED_FONTS = Object.freeze([
  Object.freeze({
    id: "atkinson-hyperlegible",
    family: "Atkinson Hyperlegible",
    group: "sans",
    variable: false,
    license: "OFL-1.1",
    axes: null,
    faces: Object.freeze([
      Object.freeze({ file: "atkinson-hyperlegible-400.woff2", weight: 400, style: "normal", variable: false }),
      Object.freeze({ file: "atkinson-hyperlegible-700.woff2", weight: 700, style: "normal", variable: false }),
    ]),
    cssFamily: "Atkinson Hyperlegible",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "lexend",
    family: "Lexend",
    group: "sans",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 100, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "lexend-variable.woff2", weight: "100 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Lexend",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "source-sans-3",
    family: "Source Sans 3",
    group: "sans",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 200, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "source-sans-3-variable.woff2", weight: "200 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Source Sans 3",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "public-sans",
    family: "Public Sans",
    group: "sans",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 100, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "public-sans-variable.woff2", weight: "100 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Public Sans",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "ibm-plex-sans",
    family: "IBM Plex Sans",
    group: "sans",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 100, max: 700 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "ibm-plex-sans-variable.woff2", weight: "100 700", style: "normal", variable: true }),
    ]),
    cssFamily: "IBM Plex Sans",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "instrument-sans",
    family: "Instrument Sans",
    group: "sans",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 400, max: 700 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "instrument-sans-variable.woff2", weight: "400 700", style: "normal", variable: true }),
    ]),
    cssFamily: "Instrument Sans",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "hanken-grotesk",
    family: "Hanken Grotesk",
    group: "sans",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 100, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "hanken-grotesk-variable.woff2", weight: "100 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Hanken Grotesk",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "source-serif-4",
    family: "Source Serif 4",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 200, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "source-serif-4-variable.woff2", weight: "200 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Source Serif 4",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "literata",
    family: "Literata",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 200, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "literata-variable.woff2", weight: "200 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Literata",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "newsreader",
    family: "Newsreader",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 200, max: 800 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "newsreader-variable.woff2", weight: "200 800", style: "normal", variable: true }),
    ]),
    cssFamily: "Newsreader",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "lora",
    family: "Lora",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 400, max: 700 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "lora-variable.woff2", weight: "400 700", style: "normal", variable: true }),
    ]),
    cssFamily: "Lora",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "crimson-pro",
    family: "Crimson Pro",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 200, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "crimson-pro-variable.woff2", weight: "200 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Crimson Pro",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "eb-garamond",
    family: "EB Garamond",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 400, max: 800 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "eb-garamond-variable.woff2", weight: "400 800", style: "normal", variable: true }),
    ]),
    cssFamily: "EB Garamond",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "merriweather",
    family: "Merriweather",
    group: "serif",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 300, max: 900 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "merriweather-variable.woff2", weight: "300 900", style: "normal", variable: true }),
    ]),
    cssFamily: "Merriweather",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "jetbrains-mono",
    family: "JetBrains Mono",
    group: "mono",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 100, max: 800 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "jetbrains-mono-variable.woff2", weight: "100 800", style: "normal", variable: true }),
    ]),
    cssFamily: "JetBrains Mono",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "ibm-plex-mono",
    family: "IBM Plex Mono",
    group: "mono",
    variable: false,
    license: "OFL-1.1",
    axes: null,
    faces: Object.freeze([
      Object.freeze({ file: "ibm-plex-mono-400.woff2", weight: 400, style: "normal", variable: false }),
      Object.freeze({ file: "ibm-plex-mono-700.woff2", weight: 700, style: "normal", variable: false }),
    ]),
    cssFamily: "IBM Plex Mono",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "fira-code",
    family: "Fira Code",
    group: "mono",
    variable: true,
    license: "OFL-1.1",
    axes: Object.freeze({ wght: Object.freeze({ min: 300, max: 700 }) }),
    faces: Object.freeze([
      Object.freeze({ file: "fira-code-variable.woff2", weight: "300 700", style: "normal", variable: true }),
    ]),
    cssFamily: "Fira Code",
    sample: DEFAULT_FONT_SAMPLE,
  }),
  Object.freeze({
    id: "opendyslexic",
    family: "OpenDyslexic",
    group: "reading-aid",
    variable: false,
    license: "OFL-1.1",
    axes: null,
    faces: Object.freeze([
      Object.freeze({ file: "opendyslexic-400.woff2", weight: 400, style: "normal", variable: false }),
      Object.freeze({ file: "opendyslexic-700.woff2", weight: 700, style: "normal", variable: false }),
    ]),
    cssFamily: "OpenDyslexic",
    sample: DEFAULT_FONT_SAMPLE,
  }),
]);

export const FONT_GROUPS = Object.freeze(["sans", "serif", "mono", "reading-aid", "custom"]);

const FONT_EXT = /\.(woff2|woff|ttf|otf)$/i;

/** @type {Map<string, FontEntry>} */
const customFonts = new Map();

/** @type {Map<string, string>} object URLs created for custom faces (browser) */
const customObjectUrls = new Map();

/** @type {Map<string, FontFace>} */
const loadedFontFaces = new Map();

function cloneEntry(entry) {
  return {
    ...entry,
    axes: entry.axes ? { wght: entry.axes.wght ? { ...entry.axes.wght } : undefined } : null,
    faces: entry.faces ? entry.faces.map((f) => ({ ...f })) : [],
  };
}

/** @returns {FontEntry[]} */
export function listBundledFonts() {
  return BUNDLED_FONTS.map(cloneEntry);
}

/** @returns {FontEntry[]} */
export function listCustomFonts() {
  return [...customFonts.values()].map(cloneEntry);
}

/**
 * Bundled + custom, optionally filtered by group.
 * @param {{ group?: FontGroup|string|null }} [opts]
 * @returns {FontEntry[]}
 */
export function listFonts(opts = {}) {
  const group = opts.group == null || opts.group === "" ? null : String(opts.group);
  const all = [...listBundledFonts(), ...listCustomFonts()];
  if (!group) return all;
  return all.filter((f) => f.group === group);
}

/**
 * @param {string} id
 * @returns {FontEntry|null}
 */
export function getFont(id) {
  const key = String(id || "");
  const bundled = BUNDLED_FONTS.find((f) => f.id === key);
  if (bundled) return cloneEntry(bundled);
  const custom = customFonts.get(key);
  return custom ? cloneEntry(custom) : null;
}

/**
 * @param {string} id
 * @returns {boolean}
 */
export function isVariableFont(id) {
  const entry = getFont(id);
  return Boolean(entry?.variable);
}

/**
 * @param {string} id
 * @returns {string}
 */
export function getFontSample(id) {
  return getFont(id)?.sample || DEFAULT_FONT_SAMPLE;
}

/**
 * CSS font-family stack for an entry id.
 * @param {string} id
 * @returns {string}
 */
export function cssStackFor(id) {
  const entry = getFont(id);
  if (!entry) return "system-ui, sans-serif";
  const fallback =
    entry.group === "mono"
      ? "ui-monospace, monospace"
      : entry.group === "serif"
        ? "Georgia, serif"
        : "system-ui, sans-serif";
  return `"${entry.cssFamily}", ${fallback}`;
}

/**
 * Relative asset path for a bundled face file.
 * @param {string} fontId
 * @param {string} fileName
 */
export function bundledFaceUrl(fontId, fileName) {
  return `./fonts/${fontId}/${fileName}`;
}

/**
 * @param {string} fileName
 * @returns {boolean}
 */
export function isFontFileName(fileName) {
  return FONT_EXT.test(String(fileName || ""));
}

/**
 * Turn "My-Cool_Font.woff2" into "My Cool Font".
 * @param {string} fileName
 */
export function familyNameFromFileName(fileName) {
  const base = String(fileName || "")
    .replace(/^.*[\\/]/, "")
    .replace(FONT_EXT, "");
  const spaced = base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  if (!spaced) return "Custom Font";
  return spaced.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

/**
 * Stable id from a file name (custom-my-cool-font).
 * @param {string} fileName
 */
export function customIdFromFileName(fileName) {
  const base = String(fileName || "")
    .replace(/^.*[\\/]/, "")
    .replace(FONT_EXT, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `custom-${base || "font"}`;
}

function formatFromName(fileName) {
  const ext = String(fileName).toLowerCase().match(FONT_EXT)?.[1];
  if (ext === "woff2") return "woff2";
  if (ext === "woff") return "woff";
  if (ext === "ttf") return "truetype";
  if (ext === "otf") return "opentype";
  return "woff2";
}

/**
 * Normalize folder entries into { name, data?|url?|file?|path? }.
 * Accepts File objects, path strings (with a reader), or plain descriptors.
 * Prefers a full `path` when the descriptor has one.
 * @param {Iterable<any>} files
 * @returns {{ name: string, file?: File, data?: ArrayBuffer|Uint8Array|Blob, url?: string, path?: string, id?: string, family?: string, weight?: number|string, variable?: boolean }[]}
 */
export function normalizeFontFolderEntries(files) {
  const out = [];
  if (!files) return out;
  for (const item of files) {
    if (!item) continue;
    if (typeof File !== "undefined" && item instanceof File) {
      if (!isFontFileName(item.name)) continue;
      out.push({ name: item.name, file: item });
      continue;
    }
    if (typeof item === "string") {
      if (!isFontFileName(item)) continue;
      out.push({
        name: item.replace(/^.*[\\/]/, ""),
        path: item,
        url: item,
      });
      continue;
    }
    const fullPath = item.path || null;
    const name = item.name || item.fileName || fullPath || "";
    if (!isFontFileName(name)) continue;
    out.push({
      name: String(name).replace(/^.*[\\/]/, ""),
      path: fullPath ? String(fullPath) : undefined,
      file: item.file,
      data: item.data || item.buffer || item.bytes,
      url: item.url || item.href,
      id: item.id,
      family: item.family,
      weight: item.weight,
      variable: item.variable,
    });
  }
  return out;
}

function entryMergeKey(entry) {
  return String(entry?.name || "").toLowerCase();
}

/**
 * Resolve a filesystem path for opts.readFile. Prefer full path when present.
 * @param {any} raw
 * @returns {string|null}
 */
function pathForReadFile(raw) {
  if (typeof File !== "undefined" && raw instanceof File) return null;
  if (typeof raw === "string") return raw;
  if (!raw || typeof raw !== "object") return null;
  if (raw.path) return String(raw.path);
  // Descriptor that is path-only (no in-memory payload / File)
  if (!raw.file && !raw.data && !raw.buffer && !raw.bytes && !raw.url && !raw.href) {
    const candidate = raw.name || raw.fileName;
    if (candidate && /[\\/]/.test(String(candidate))) return String(candidate);
  }
  return null;
}

async function bytesFromEntry(entry) {
  if (entry.data instanceof ArrayBuffer) return new Uint8Array(entry.data);
  if (entry.data instanceof Uint8Array) return entry.data;
  if (typeof Blob !== "undefined" && entry.data instanceof Blob) {
    return new Uint8Array(await entry.data.arrayBuffer());
  }
  if (entry.file && typeof entry.file.arrayBuffer === "function") {
    return new Uint8Array(await entry.file.arrayBuffer());
  }
  if (entry.url && typeof fetch === "function") {
    const res = await fetch(entry.url);
    if (!res.ok) throw new Error(`Failed to fetch font ${entry.name}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
  return null;
}

/**
 * Register one custom font into the library (and optionally into document.fonts).
 * @param {{
 *   name: string,
 *   file?: File,
 *   data?: ArrayBuffer|Uint8Array|Blob,
 *   url?: string,
 *   family?: string,
 *   id?: string,
 *   weight?: number|string,
 *   variable?: boolean,
 * }} entry
 * @param {{ document?: Document|null, registerFace?: boolean }} [opts]
 * @returns {Promise<FontEntry>}
 */
export async function registerCustomFont(entry, opts = {}) {
  const name = entry?.name || entry?.fileName;
  if (!isFontFileName(name)) {
    throw new Error(`Not a supported font file: ${name}`);
  }
  const id = entry.id || customIdFromFileName(name);
  const family = entry.family || familyNameFromFileName(name);
  const weight = entry.weight !== undefined && entry.weight !== null ? entry.weight : 400;
  const variable = entry.variable !== undefined && entry.variable !== null ? Boolean(entry.variable) : false;
  const registerFace = opts.registerFace !== false;
  const doc = opts.document !== undefined ? opts.document : typeof document !== "undefined" ? document : null;

  let objectUrl = entry.url || null;
  const bytes = await bytesFromEntry(entry);
  if (!objectUrl && bytes && typeof URL !== "undefined" && typeof Blob !== "undefined") {
    const blob = new Blob([bytes], { type: "font/" + formatFromName(name).replace("truetype", "ttf") });
    objectUrl = URL.createObjectURL(blob);
    const prev = customObjectUrls.get(id);
    if (prev) {
      try {
        URL.revokeObjectURL(prev);
      } catch {
        /* ignore */
      }
    }
    customObjectUrls.set(id, objectUrl);
  }

  if (registerFace && objectUrl && typeof FontFace !== "undefined" && doc?.fonts) {
    const face = new FontFace(family, `url(${objectUrl})`, {
      style: "normal",
      weight: String(weight),
      display: "swap",
    });
    await face.load();
    const prevFace = loadedFontFaces.get(id);
    if (prevFace) {
      try {
        doc.fonts.delete(prevFace);
      } catch {
        /* ignore */
      }
    }
    doc.fonts.add(face);
    loadedFontFaces.set(id, face);
  }

  /** @type {FontEntry} */
  const record = {
    id,
    family,
    group: "custom",
    variable: Boolean(variable),
    license: "user",
    axes: variable && typeof weight === "string"
      ? (() => {
          const parts = String(weight).split(/\s+/).map(Number);
          if (parts.length === 2 && parts.every(Number.isFinite)) {
            return { wght: { min: parts[0], max: parts[1] } };
          }
          return null;
        })()
      : null,
    faces: [{ file: name, weight, style: "normal", variable: Boolean(variable) }],
    cssFamily: family,
    sample: DEFAULT_FONT_SAMPLE,
    custom: true,
    sourceFile: name,
  };
  customFonts.set(id, record);
  return cloneEntry(record);
}

/**
 * Scan a custom fonts folder (File list, descriptors, or paths+reader) and register each face.
 *
 * @param {Iterable<any>} files
 * @param {{
 *   document?: Document|null,
 *   registerFace?: boolean,
 *   readFile?: (path: string) => Promise<ArrayBuffer|Uint8Array|Blob>,
 * }} [opts]
 * @returns {Promise<{ loaded: FontEntry[], skipped: string[], errors: { name: string, message: string }[] }>}
 */
export async function loadCustomFontFolder(files, opts = {}) {
  const loaded = [];
  const skipped = [];
  const errors = [];
  const fileList = [...(files || [])];

  // Start from File / descriptor normalization, then MERGE path reads (do not replace).
  const byKey = new Map();
  for (const entry of normalizeFontFolderEntries(fileList)) {
    byKey.set(entryMergeKey(entry), entry);
  }

  if (opts.readFile) {
    for (const raw of fileList) {
      const fullPath = pathForReadFile(raw);
      if (!fullPath) continue;
      if (!isFontFileName(fullPath)) {
        skipped.push(String(fullPath));
        continue;
      }
      const base = String(fullPath).replace(/^.*[\\/]/, "");
      try {
        const data = await opts.readFile(fullPath);
        const prev = byKey.get(base.toLowerCase()) || {};
        byKey.set(base.toLowerCase(), {
          ...prev,
          name: base,
          path: fullPath,
          data,
        });
      } catch (err) {
        errors.push({ name: String(fullPath), message: err?.message || String(err) });
      }
    }
  }

  const entries = [...byKey.values()];
  const claimedIds = new Set([
    ...BUNDLED_FONTS.map((f) => f.id),
    ...customFonts.keys(),
  ]);

  for (const entry of entries) {
    if (!isFontFileName(entry.name)) {
      skipped.push(entry.name);
      continue;
    }
    let id = entry.id || customIdFromFileName(entry.name);
    if (claimedIds.has(id)) {
      // Suffix instead of silently overwriting; report the collision.
      let n = 2;
      let candidate = `${id}-${n}`;
      while (claimedIds.has(candidate)) {
        n += 1;
        candidate = `${id}-${n}`;
      }
      errors.push({
        name: entry.path || entry.name,
        message: `id collision: ${id} → ${candidate}`,
      });
      id = candidate;
    }
    try {
      const record = await registerCustomFont({ ...entry, id }, opts);
      claimedIds.add(record.id);
      loaded.push(record);
    } catch (err) {
      errors.push({ name: entry.path || entry.name, message: err?.message || String(err) });
    }
  }
  return { loaded, skipped, errors };
}

/**
 * Remove all custom fonts and revoke object URLs / FontFace registrations.
 * @param {{ document?: Document|null }} [opts]
 */
export function clearCustomFonts(opts = {}) {
  const doc = opts.document !== undefined ? opts.document : typeof document !== "undefined" ? document : null;
  for (const [id, face] of loadedFontFaces) {
    if (doc?.fonts) {
      try {
        doc.fonts.delete(face);
      } catch {
        /* ignore */
      }
    }
    loadedFontFaces.delete(id);
  }
  for (const [id, url] of customObjectUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* ignore */
    }
    customObjectUrls.delete(id);
  }
  customFonts.clear();
}

/** Counts by group for tests / diagnostics. */
export function fontLibraryStats() {
  const byGroup = Object.fromEntries(FONT_GROUPS.map((g) => [g, 0]));
  for (const f of listFonts()) {
    byGroup[f.group] = (byGroup[f.group] || 0) + 1;
  }
  return {
    bundled: BUNDLED_FONTS.length,
    custom: customFonts.size,
    total: BUNDLED_FONTS.length + customFonts.size,
    variable: listFonts().filter((f) => f.variable).length,
    byGroup,
  };
}
