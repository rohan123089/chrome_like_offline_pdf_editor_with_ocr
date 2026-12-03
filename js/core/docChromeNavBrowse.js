/**
 * Browse model for the Documents drawer: what to list for each "Show" choice,
 * tag chips, sorting, and the Structure map (where the open note sits and what is inside it).
 * Pure data in, plain objects out — no DOM.
 */

import { buildDocChromeNavModel } from "./docChromeNavModel.js";

export const NAV_SHOWS = [
  { id: "open", label: "Open", hint: "Documents open in tabs" },
  { id: "recent", label: "Recent", hint: "Recently opened files" },
  { id: "pinned", label: "Pinned", hint: "Pinned tabs" },
  { id: "folder", label: "Folder", hint: "Browse the folder you're in" },
  { id: "structure", label: "Structure", hint: "Where this document sits and what it contains" },
];
export const NAV_VIEWS = ["cards", "list", "details"];
export const NAV_SORTS = ["auto", "name", "time"];

const slash = (p) => String(p || "").replace(/\\/g, "/");

/** Stable comparison key for a file path. */
export const pathId = (p) => slash(p).toLowerCase();

export function stripExt(name) {
  return String(name || "").replace(/\.(md|markdown|txt|pdf)$/i, "");
}

/** "pdf" | "note" | "file" from a file name. */
export function kindOfName(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
  const e = (m ? m[1] : "").toLowerCase();
  if (e === "pdf") return "pdf";
  if (e === "md" || e === "markdown" || e === "txt" || !e) return "note";
  return "file";
}

const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });

/**
 * Fold a long breadcrumb: first segment, an ellipsis holding the middle, then the last (max - 2).
 * @param {Array<{name:string, rel?:string}>} trail
 */
export function collapseTrail(trail, max = 4) {
  const segs = Array.isArray(trail) ? trail : [];
  const m = Math.max(3, Math.floor(max));
  if (segs.length <= m) return segs.map((s) => ({ type: "seg", ...s }));
  const tailLen = m - 2;
  return [
    { type: "seg", ...segs[0] },
    { type: "ellipsis", hidden: segs.slice(1, segs.length - tailLen) },
    ...segs.slice(segs.length - tailLen).map((s) => ({ type: "seg", ...s })),
  ];
}

function tagsFor(path, tagsByPath) {
  return (tagsByPath && tagsByPath[pathId(path)]) || [];
}

function tabItem(t, tagsByPath) {
  const path = t.sourcePath || "";
  return {
    key: `tab:${t.id}`,
    kind: "tab",
    type: t.kind === "note" ? "note" : "pdf",
    name: stripExt(t.name) || "Document",
    fileName: t.name || "",
    path,
    mtime: 0,
    tags: tagsFor(path, tagsByPath),
    active: Boolean(t.active),
    dirty: Boolean(t.dirty),
    pinned: Boolean(t.pinned),
    tab: t,
  };
}

function recentItem(r, tagsByPath) {
  const fileName = r.pdfName || r.sourcePath || "File";
  const path = r.sourcePath || "";
  return {
    key: `recent:${r.fingerprint || r.docId || path || fileName}`,
    kind: "recent",
    type: kindOfName(fileName),
    name: stripExt(fileName.split(/[\\/]/).pop()) || "File",
    fileName,
    path,
    mtime: Date.parse(r.lastEditedAt || r.lastOpenedAt || 0) || 0,
    tags: tagsFor(path, tagsByPath),
    recent: r,
  };
}

function fileItem(f, tagsByPath) {
  const path = f.path || "";
  return {
    key: `file:${f.rel || path}`,
    kind: "file",
    type: kindOfName(f.name),
    name: stripExt(f.name),
    fileName: f.name,
    path,
    rel: f.rel || "",
    mtime: Number(f.mtime) || 0,
    size: Number(f.size) || 0,
    tags: (f.tags && f.tags.length ? f.tags : tagsFor(path, tagsByPath)) || [],
  };
}

function dirItem(d) {
  return { key: `dir:${d.rel}`, kind: "dir", type: "dir", name: d.name, fileName: d.name, path: "", rel: d.rel || "", mtime: 0, tags: [] };
}

function sortItems(items, show, sort) {
  const eff = sort === "auto" ? (show === "recent" ? "time" : show === "folder" ? "name" : "keep") : sort;
  const dirs = items.filter((i) => i.kind === "dir");
  const rest = items.filter((i) => i.kind !== "dir");
  if (eff === "name") rest.sort((a, b) => natural(a.name, b.name));
  else if (eff === "time") rest.sort((a, b) => (b.mtime || 0) - (a.mtime || 0) || natural(a.name, b.name));
  dirs.sort((a, b) => natural(a.name, b.name));
  return [...dirs, ...rest];
}

/**
 * Where the open document sits and what it holds.
 * @returns {{
 *   mode: "none"|"pdf"|"binder"|"links"|"solo",
 *   trail: Array, folder: {name:string,count:number},
 *   index: null | {name:string,path:string,isCurrent:boolean},
 *   chapters: Array<{path:string,name:string,num:number,current:boolean}>,
 *   position: null | {n:number,total:number,prev:object|null,next:object|null},
 *   current: {name:string,path:string,tags:string[],headings:Array,kind:string},
 *   siblings: Array<{name:string,path:string}>,
 *   pdf: object|null, pageCount: number, currentPage: number,
 * }}
 */
export function buildStructure(snap = {}, base = null) {
  const model = base || buildDocChromeNavModel(snap);
  const browse = snap.browse || {};
  const cur = browse.current || {};
  const trail = browse.trail || [];
  const surface = snap.surface || "none";
  const out = {
    mode: "none",
    trail,
    folder: { name: trail.length ? trail[trail.length - 1].name : "", count: (browse.files || []).length },
    index: null,
    chapters: [],
    position: null,
    current: {
      name: stripExt(cur.name || ""),
      path: cur.path || snap.noteCurrentPath || "",
      tags: cur.tags || [],
      headings: cur.headings || [],
      kind: surface === "pdf" ? "pdf" : "note",
    },
    siblings: [],
    backlinks: (snap.backlinks || []).map((b) => ({ path: b.path, name: stripExt(b.name || ""), count: b.count || 1 })),
    pdf: null,
    pageCount: 0,
    currentPage: 1,
  };
  if (surface === "none") return out;
  if (surface === "pdf") {
    out.mode = "pdf";
    out.pdf = model.chapter;
    out.pageCount = snap.pageCount || 0;
    out.currentPage = snap.currentPage || 1;
    return out;
  }

  const curId = pathId(snap.noteCurrentPath || cur.path || "");
  let indexPath = "";
  if (snap.binder?.indexPath) {
    out.mode = "binder";
    indexPath = snap.binder.indexPath;
    out.index = {
      name: stripExt(snap.binder.indexName || indexPath.split(/[\\/]/).pop() || ""),
      path: indexPath,
      isCurrent: pathId(indexPath) === curId,
    };
    out.chapters = (snap.binder.chapters || []).filter((c) => c?.path && pathId(c.path) !== pathId(indexPath));
  } else if ((snap.noteKids || []).length && snap.noteParent?.path) {
    out.mode = "links";
    indexPath = snap.noteParent.path;
    out.index = {
      name: stripExt(snap.noteParent.name || indexPath.split(/[\\/]/).pop() || ""),
      path: indexPath,
      isCurrent: pathId(indexPath) === curId,
    };
    out.chapters = (snap.noteKids || []).filter((c) => c?.path && pathId(c.path) !== pathId(indexPath));
  } else {
    out.mode = "solo";
  }

  out.chapters = out.chapters.map((c, i) => ({
    path: c.path,
    name: stripExt(c.name || c.path.split(/[\\/]/).pop() || ""),
    num: i + 1,
    current: pathId(c.path) === curId,
  }));

  const ci = out.chapters.findIndex((c) => c.current);
  if (ci >= 0) {
    out.position = { n: ci + 1, total: out.chapters.length, prev: out.chapters[ci - 1] || null, next: out.chapters[ci + 1] || null };
  } else if (out.index?.isCurrent && out.chapters.length) {
    out.position = { n: 0, total: out.chapters.length, prev: null, next: out.chapters[0] };
  }

  const taken = new Set(out.chapters.map((c) => pathId(c.path)));
  taken.add(curId);
  if (indexPath) taken.add(pathId(indexPath));
  out.siblings = (browse.files || [])
    .filter((f) => f.path && !taken.has(pathId(f.path)))
    .slice(0, 8)
    .map((f) => ({ name: stripExt(f.name), path: f.path }));
  return out;
}

/**
 * @param {object} snap  host snapshot (see docChromeNavModel) plus `browse`:
 *   { trail, files, dirs, current:{name,path,tags,headings}, tagsByPath }
 * @param {{ show?:string, tag?:string, query?:string, sort?:string, listing?:object|null }} ui
 */
export function buildBrowseModel(snap = {}, ui = {}) {
  const base = buildDocChromeNavModel(snap);
  const browse = snap.browse || {};
  const tagsByPath = browse.tagsByPath || {};
  const listing = ui.listing || browse;

  const open = base.openTabs.map((t) => tabItem(t, tagsByPath));
  const recent = base.recents.map((r) => recentItem(r, tagsByPath));
  const pinned = open.filter((i) => i.pinned);
  const folder = [
    ...(listing.dirs || []).map(dirItem),
    ...(listing.files || []).map((f) => fileItem(f, tagsByPath)),
  ];
  const sets = { open, recent, pinned, folder };
  const show = NAV_SHOWS.some((s) => s.id === ui.show) ? ui.show : "open";
  const counts = { open: open.length, recent: recent.length, pinned: pinned.length, folder: folder.length };

  const all = sets[show] || [];
  const tally = new Map();
  for (const it of all) {
    for (const t of it.tags || []) {
      const k = t.toLowerCase();
      const e = tally.get(k) || { tag: t, count: 0 };
      e.count += 1;
      tally.set(k, e);
    }
  }
  const tagChips = [...tally.values()].sort((a, b) => b.count - a.count || natural(a.tag, b.tag));

  const tag = String(ui.tag || "").toLowerCase();
  const q = String(ui.query || "").trim().toLowerCase();
  let items = all.filter(
    (it) =>
      (!tag || (it.tags || []).some((t) => t.toLowerCase() === tag)) &&
      (!q || it.name.toLowerCase().includes(q) || (it.tags || []).some((t) => t.toLowerCase().includes(q))),
  );
  items = sortItems(items, show, ui.sort || "auto");

  return {
    show,
    counts,
    items,
    total: all.length,
    tagChips,
    activeTag: tag,
    trail: listing.trail || [],
    docTrail: browse.trail || [],
    current: browse.current || null,
    structure: buildStructure(snap, base),
    continueRow: base.continueRow,
    base,
  };
}
