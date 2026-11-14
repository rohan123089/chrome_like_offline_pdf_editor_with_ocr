/**
 * Next / previous sibling file in a folder (Navigation-Plan B).
 *
 * Pure helpers: natural-numeric name sort (Home order), skip ignored/temp,
 * stop at ends with a status-friendly result. Not wired into app.js — see
 * `folderNavCommands.js` for palette descriptors + Integrator wire points.
 */

import {
  baseName,
  isHomeDocName,
  isMdName,
  isNoteName,
  isPdfName,
  isSyncthingTemp,
  naturalCompare,
  parentRel,
} from "../home/homeModel.js";

/** @typedef {"pdf"|"md"|"txt"|"note"|"other"} SiblingKind */

/**
 * @typedef {object} SiblingFile
 * @property {string} path   Normalized "/" path (or bare name when no folder)
 * @property {string} name   Basename
 * @property {SiblingKind} kind
 */

/**
 * @typedef {object} SiblingList
 * @property {SiblingFile[]} siblings
 * @property {number} index   Index of current in siblings, or -1 if missing
 * @property {SiblingFile|null} current
 * @property {string} parent  Parent folder path ("" for root / bare names)
 * @property {number} total
 */

/**
 * @typedef {object} NavOk
 * @property {true} ok
 * @property {SiblingFile} file
 * @property {number} index
 * @property {number} total
 * @property {string} parent
 */

/**
 * @typedef {object} NavStop
 * @property {false} ok
 * @property {"at-start"|"at-end"|"not-found"|"empty"|"no-siblings"} reason
 * @property {string} message
 * @property {SiblingFile|null} [current]
 * @property {number} index
 * @property {number} total
 * @property {string} parent
 */

/** @typedef {NavOk|NavStop} NavResult */

const TEMP_OR_LOCK = /(?:^~\$|\.tmp$|\.temp$|\.bak$|\.swp$|~$)/i;

/**
 * Normalize path separators and trim trailing slashes (except bare "").
 * @param {string} path
 */
export function normalizePath(path) {
  let p = String(path || "").replace(/\\/g, "/").trim();
  if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

/**
 * Extra ignore beyond Home's syncthing-temp filter: lock/temp/backup/dotfiles.
 * @param {string} name
 */
export function isIgnoredSiblingName(name) {
  const n = String(name || "");
  if (!n) return true;
  if (n.startsWith(".")) return true;
  if (isSyncthingTemp(n)) return true;
  if (TEMP_OR_LOCK.test(n)) return true;
  return false;
}

/**
 * Navigable sibling: PDF or note (.md/.txt), not ignored/temp.
 * @param {string} name
 */
export function isNavigableSiblingName(name) {
  const n = String(name || "");
  if (isIgnoredSiblingName(n)) return false;
  return isHomeDocName(n);
}

/**
 * @param {string} name
 * @returns {SiblingKind}
 */
export function siblingKind(name) {
  if (isPdfName(name)) return "pdf";
  if (isMdName(name)) return "md";
  if (isNoteName(name)) return "txt";
  return "other";
}

/**
 * Coerce a listing entry into { path, name } or null.
 * Accepts strings, or objects with path/rel/name (Home scan shape).
 * @param {unknown} entry
 * @param {string} [fallbackParent]
 * @returns {{ path: string, name: string }|null}
 */
export function coerceEntry(entry, fallbackParent = "") {
  if (entry == null) return null;
  if (typeof entry === "string") {
    const path = normalizePath(entry);
    if (!path) return null;
    return { path, name: baseName(path) };
  }
  if (typeof entry !== "object") return null;
  const o = /** @type {Record<string, unknown>} */ (entry);
  const rawPath = o.path ?? o.rel ?? o.id;
  let path = rawPath != null ? normalizePath(String(rawPath)) : "";
  let name = o.name != null ? String(o.name) : "";
  if (!name && path) name = baseName(path);
  if (!path && name) {
    const parent = normalizePath(fallbackParent);
    path = parent ? `${parent}/${name}` : name;
  }
  if (!name) return null;
  return { path: path || name, name };
}

/**
 * Same-folder check: both share a parent (normalized).
 * Bare names (no "/") are treated as one flat folder.
 * @param {string} entryPath
 * @param {string} currentPath
 */
export function sameFolderAs(entryPath, currentPath) {
  const a = normalizePath(entryPath);
  const b = normalizePath(currentPath);
  if (!a || !b) return false;
  if (a === b) return true;
  return parentRel(a) === parentRel(b);
}

/**
 * List navigable siblings in the same folder as `currentPath`, natural-numeric sorted.
 * @param {Iterable<unknown>|unknown[]} entries
 * @param {string} currentPath
 * @param {{ kinds?: ("pdf"|"note")[] }} [opts]
 *   Default both PDF and notes (Home doc kinds). Pass `["pdf"]` or `["note"]` to narrow.
 * @returns {SiblingList}
 */
export function listFolderSiblings(entries, currentPath, opts = {}) {
  const current = normalizePath(currentPath);
  const parent = current ? parentRel(current) : "";
  const kinds = opts.kinds && opts.kinds.length ? new Set(opts.kinds) : null;

  const byPath = new Map();
  const list = entries == null ? [] : Array.from(entries);
  for (const raw of list) {
    const coerced = coerceEntry(raw, parent);
    if (!coerced) continue;
    if (!isNavigableSiblingName(coerced.name)) continue;
    if (current && !sameFolderAs(coerced.path, current)) continue;
    if (!current && parentRel(coerced.path) !== "") continue;
    const kind = siblingKind(coerced.name);
    if (kinds) {
      const asNote = kind === "md" || kind === "txt";
      if (kind === "pdf" && !kinds.has("pdf")) continue;
      if (asNote && !kinds.has("note")) continue;
    }
    const file = /** @type {SiblingFile} */ ({
      path: coerced.path,
      name: coerced.name,
      kind,
    });
    // Prefer the entry whose path matches current exactly when duplicates collide on name.
    const prev = byPath.get(file.path);
    if (!prev) byPath.set(file.path, file);
  }

  const siblings = [...byPath.values()].sort((a, b) => naturalCompare(a.name, b.name) || naturalCompare(a.path, b.path));

  let index = -1;
  if (current) {
    index = siblings.findIndex((s) => normalizePath(s.path) === current);
    if (index < 0) {
      const curName = baseName(current);
      index = siblings.findIndex((s) => s.name === curName && sameFolderAs(s.path, current));
    }
  }

  return {
    siblings,
    index,
    current: index >= 0 ? siblings[index] : null,
    parent,
    total: siblings.length,
  };
}

/**
 * @param {SiblingList} listed
 * @param {"at-start"|"at-end"|"not-found"|"empty"|"no-siblings"} reason
 * @returns {NavStop}
 */
function stopResult(listed, reason) {
  const messages = {
    "at-start": "Already at the first file in this folder.",
    "at-end": "Already at the last file in this folder.",
    "not-found": "Current file is not in this folder listing.",
    empty: "No navigable files in this folder.",
    "no-siblings": "No other navigable files in this folder.",
  };
  return {
    ok: false,
    reason,
    message: messages[reason],
    current: listed.current,
    index: listed.index,
    total: listed.total,
    parent: listed.parent,
  };
}

/**
 * @param {SiblingList|Iterable<unknown>|unknown[]} listedOrEntries
 * @param {string} [currentPath]
 * @param {{ kinds?: ("pdf"|"note")[] }} [opts]
 * @returns {SiblingList}
 */
function asListed(listedOrEntries, currentPath, opts) {
  if (
    listedOrEntries &&
    typeof listedOrEntries === "object" &&
    !Array.isArray(listedOrEntries) &&
    Array.isArray(/** @type {SiblingList} */ (listedOrEntries).siblings)
  ) {
    return /** @type {SiblingList} */ (listedOrEntries);
  }
  return listFolderSiblings(/** @type {Iterable<unknown>} */ (listedOrEntries), currentPath || "", opts);
}

/**
 * Next sibling after current (does not wrap).
 * @param {SiblingList|Iterable<unknown>|unknown[]} listedOrEntries
 * @param {string} [currentPath] required when passing raw entries
 * @param {{ kinds?: ("pdf"|"note")[] }} [opts]
 * @returns {NavResult}
 */
export function nextFile(listedOrEntries, currentPath, opts) {
  const listed = asListed(listedOrEntries, currentPath, opts);
  if (listed.total === 0) return stopResult(listed, "empty");
  if (listed.index < 0) return stopResult(listed, "not-found");
  if (listed.index >= listed.total - 1) {
    return listed.total === 1 ? stopResult(listed, "no-siblings") : stopResult(listed, "at-end");
  }
  const file = listed.siblings[listed.index + 1];
  return { ok: true, file, index: listed.index + 1, total: listed.total, parent: listed.parent };
}

/**
 * Previous sibling before current (does not wrap).
 * @param {SiblingList|Iterable<unknown>|unknown[]} listedOrEntries
 * @param {string} [currentPath]
 * @param {{ kinds?: ("pdf"|"note")[] }} [opts]
 * @returns {NavResult}
 */
export function prevFile(listedOrEntries, currentPath, opts) {
  const listed = asListed(listedOrEntries, currentPath, opts);
  if (listed.total === 0) return stopResult(listed, "empty");
  if (listed.index < 0) return stopResult(listed, "not-found");
  if (listed.index <= 0) {
    return listed.total === 1 ? stopResult(listed, "no-siblings") : stopResult(listed, "at-start");
  }
  const file = listed.siblings[listed.index - 1];
  return { ok: true, file, index: listed.index - 1, total: listed.total, parent: listed.parent };
}

/**
 * Re-export Home natural compare so callers/tests can assert Lecture 2 < Lecture 10.
 */
export { naturalCompare };
