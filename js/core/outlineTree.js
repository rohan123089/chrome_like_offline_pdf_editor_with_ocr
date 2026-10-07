/**
 * Editable bookmarks (the PDF outline).
 *
 * A node is
 *   { id, title, items: Node[], open, page?, top?, dest?, url?, bold?, italic?, color? }
 * - `page` (1-based) + optional `top` (PDF y on that page): a target the user set in the editor.
 * - `dest`: the target exactly as pdf.js read it from the file (a named destination string, or an
 *   explicit array whose first entry is a page ref `{ num, gen }`). Untouched bookmarks keep it, so
 *   saving writes them back unchanged and page moves (which keep page objects) don't break them.
 * - `url`: a web link bookmark.
 * - `open`: whether its children show (written as the sign of /Count).
 * - `color`: [r, g, b] in 0..1; omitted for black.
 *
 * Tree edits return a new tree and never mutate their input. PDF reading/writing takes the
 * pdf-lib namespace so it runs in the save worker, the page, or Node tests.
 */

let idSeq = 0;
export function newBookmarkId() {
  idSeq += 1;
  return `bm${Date.now().toString(36)}${idSeq.toString(36)}`;
}

const MAX_DEPTH = 64;

function cleanColor(c) {
  if (!c || typeof c.length !== "number" || c.length < 3) return null;
  const rgb = [0, 1, 2].map((i) => Number(c[i]));
  if (rgb.some((v) => !Number.isFinite(v))) return null;
  const scale = rgb.some((v) => v > 1) ? 255 : 1;
  const out = rgb.map((v) => Math.min(1, Math.max(0, v / scale)));
  return out.every((v) => v === 0) ? null : out;
}

function cleanDest(dest) {
  if (typeof dest === "string") return dest || undefined;
  if (!Array.isArray(dest) || !dest.length) return undefined;
  return JSON.parse(JSON.stringify(dest));
}

/** Coerce anything tree-shaped into valid nodes (ids filled in, junk dropped). */
export function normalizeOutline(items, depth = 0) {
  if (!Array.isArray(items) || depth > MAX_DEPTH) return [];
  const out = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const node = {
      id: typeof raw.id === "string" && raw.id ? raw.id : newBookmarkId(),
      title: String(raw.title ?? "").replace(/[\r\n\t]+/g, " ").trim() || "Untitled",
      items: normalizeOutline(raw.items, depth + 1),
      open: raw.open !== false,
    };
    const page = Math.floor(Number(raw.page));
    if (page >= 1) {
      node.page = page;
      const top = Number(raw.top);
      if (raw.top != null && Number.isFinite(top)) node.top = top;
    } else {
      const dest = cleanDest(raw.dest);
      if (dest !== undefined) node.dest = dest;
    }
    if (typeof raw.url === "string" && raw.url && node.page == null && node.dest === undefined) node.url = raw.url;
    if (raw.bold) node.bold = true;
    if (raw.italic) node.italic = true;
    const color = cleanColor(raw.color);
    if (color) node.color = color;
    out.push(node);
  }
  return out;
}

/**
 * pdf.js `getOutline()` items → nodes. pdf.js gives /Count as `count` (absent on leaves and in old
 * files); without it, the top two levels start open like before.
 */
export function outlineFromPdfJs(items, depth = 0, expandBelow = 2) {
  if (!Array.isArray(items) || depth > MAX_DEPTH) return [];
  return items.map((it) => {
    const kids = outlineFromPdfJs(it?.items, depth + 1, expandBelow);
    const count = Number(it?.count);
    const node = {
      id: newBookmarkId(),
      title: String(it?.title ?? "").replace(/[\r\n\t]+/g, " ").trim() || "Untitled",
      items: kids,
      open: Number.isFinite(count) && count !== 0 ? count > 0 : depth < expandBelow,
    };
    const dest = cleanDest(it?.dest);
    if (dest !== undefined) node.dest = dest;
    else if (it?.unsafeUrl || it?.url) node.url = String(it.unsafeUrl || it.url);
    if (it?.bold) node.bold = true;
    if (it?.italic) node.italic = true;
    const color = cleanColor(it?.color);
    if (color) node.color = color;
    return node;
  });
}

export function cloneOutline(items) {
  return JSON.parse(JSON.stringify(items || []));
}

export function countBookmarks(items) {
  let n = 0;
  for (const it of items || []) n += 1 + countBookmarks(it.items);
  return n;
}

/** Where a node sits: its parent's list, index, parent node (null at top level) and depth. */
export function findBookmark(items, id, parent = null, depth = 0) {
  for (let i = 0; i < (items || []).length; i += 1) {
    const node = items[i];
    if (node.id === id) return { node, list: items, index: i, parent, depth };
    const hit = findBookmark(node.items, id, node, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function contains(node, id) {
  return node.items.some((k) => k.id === id || contains(k, id));
}

/** Nodes in display order (children of closed nodes included only with `all`). */
export function flattenBookmarks(items, { all = false } = {}, depth = 0, out = []) {
  for (const node of items || []) {
    out.push({ node, depth });
    if (all || node.open) flattenBookmarks(node.items, { all }, depth + 1, out);
  }
  return out;
}

function edit(items, fn) {
  const next = cloneOutline(items);
  return fn(next) === false ? items : next;
}

/**
 * Insert a node. `at`: { after: id } | { before: id } | { inside: id } (as last child) |
 * { index } at top level; default appends at top level.
 */
export function insertBookmark(items, node, at = {}) {
  const [fresh] = normalizeOutline([node]);
  if (!fresh) return items;
  return edit(items, (tree) => {
    const refId = at.after || at.before || at.inside;
    const ref = refId ? findBookmark(tree, refId) : null;
    if (ref && at.inside) {
      ref.node.items.push(fresh);
      ref.node.open = true;
    } else if (ref) {
      ref.list.splice(ref.index + (at.after ? 1 : 0), 0, fresh);
    } else {
      const i = Number.isInteger(at.index) ? Math.max(0, Math.min(tree.length, at.index)) : tree.length;
      tree.splice(i, 0, fresh);
    }
  });
}

export function updateBookmark(items, id, patch) {
  return edit(items, (tree) => {
    const hit = findBookmark(tree, id);
    if (!hit) return false;
    const merged = { ...hit.node, ...patch };
    if (patch.page != null) {
      delete merged.dest;
      delete merged.url;
      if (!("top" in patch)) delete merged.top;
    }
    const [clean] = normalizeOutline([merged]);
    clean.id = id;
    clean.items = hit.node.items;
    hit.list[hit.index] = clean;
  });
}

export function removeBookmark(items, id) {
  return edit(items, (tree) => {
    const hit = findBookmark(tree, id);
    if (!hit) return false;
    hit.list.splice(hit.index, 1);
  });
}

/** Move `id` before/after/inside `targetId`. Refuses to drop a node into itself or its children. */
export function moveBookmark(items, id, targetId, position) {
  if (id === targetId) return items;
  return edit(items, (tree) => {
    const src = findBookmark(tree, id);
    if (!src || contains(src.node, targetId)) return false;
    src.list.splice(src.index, 1);
    const dst = findBookmark(tree, targetId);
    if (!dst) return false;
    if (position === "inside") {
      dst.node.items.push(src.node);
      dst.node.open = true;
    } else {
      dst.list.splice(dst.index + (position === "after" ? 1 : 0), 0, src.node);
    }
  });
}

/** Swap with the previous (-1) or next (+1) sibling. */
export function shiftBookmark(items, id, delta) {
  return edit(items, (tree) => {
    const hit = findBookmark(tree, id);
    if (!hit) return false;
    const j = hit.index + (delta < 0 ? -1 : 1);
    if (j < 0 || j >= hit.list.length) return false;
    [hit.list[hit.index], hit.list[j]] = [hit.list[j], hit.list[hit.index]];
  });
}

/** Make it the last child of the sibling above it. */
export function indentBookmark(items, id) {
  return edit(items, (tree) => {
    const hit = findBookmark(tree, id);
    if (!hit || hit.index === 0) return false;
    const prev = hit.list[hit.index - 1];
    hit.list.splice(hit.index, 1);
    prev.items.push(hit.node);
    prev.open = true;
  });
}

/** Move it out of its parent, right after the parent. */
export function outdentBookmark(items, id) {
  return edit(items, (tree) => {
    const hit = findBookmark(tree, id);
    if (!hit?.parent) return false;
    const up = findBookmark(tree, hit.parent.id);
    hit.list.splice(hit.index, 1);
    up.list.splice(up.index + 1, 0, hit.node);
  });
}

/**
 * Follow a page edit: `map(oldPage)` → new page (0 = removed). Bookmarks the editor targeted by
 * number move with their page; a removed page sends them to the nearest earlier page that's left.
 * File-read targets (`dest`) point at page objects, which the page edit keeps, so they're left alone.
 */
export function remapBookmarkPages(items, map, oldPageCount) {
  const remapPage = (p) => {
    for (let q = p; q >= 1; q -= 1) {
      const to = map(q);
      if (to) return to;
    }
    for (let q = p + 1; q <= oldPageCount; q += 1) {
      const to = map(q);
      if (to) return to;
    }
    return 1;
  };
  const walk = (list) =>
    list.map((n) => {
      const out = { ...n, items: walk(n.items || []) };
      if (out.page) {
        const to = map(out.page);
        out.page = to || remapPage(out.page);
        if (!to) delete out.top;
      }
      return out;
    });
  return walk(items || []);
}

/* ---------------- PDF ---------------- */

function latin1Hex(s) {
  let hex = "";
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    hex += (c > 0xff ? 0x3f : c).toString(16).padStart(2, "0");
  }
  return hex;
}

function pageTop(page) {
  const box = page.getCropBox?.() || page.getMediaBox();
  return box.y + box.height;
}

/** A file-read `dest` as a PDF object, or null when it no longer resolves in this document. */
function destObject(PDFLib, doc, dest) {
  const { PDFName, PDFHexString, PDFRef, PDFDict, PDFNull, PDFNumber } = PDFLib;
  if (typeof dest === "string") {
    // Old-style /Dests dictionaries are keyed by names; the /Names tree by strings.
    const dests = doc.catalog.lookup(PDFName.of("Dests"));
    if (dests instanceof PDFDict && dests.has(PDFName.of(dest))) return PDFName.of(dest);
    return PDFHexString.of(latin1Hex(dest));
  }
  if (!Array.isArray(dest) || !dest.length) return null;
  const [target, ...rest] = dest;
  let first;
  if (target && typeof target === "object" && Number.isInteger(target.num)) {
    const ref = PDFRef.of(target.num, target.gen || 0);
    if (!(doc.context.lookup(ref) instanceof PDFDict)) return null;
    first = ref;
  } else if (Number.isInteger(target)) {
    const page = doc.getPages()[target];
    if (!page) return null;
    first = page.ref;
  } else {
    return null;
  }
  const parts = [first];
  for (const v of rest) {
    if (v && typeof v === "object" && typeof v.name === "string") parts.push(PDFName.of(v.name));
    else if (typeof v === "number" && Number.isFinite(v)) parts.push(PDFNumber.of(v));
    else parts.push(PDFNull);
  }
  return doc.context.obj(parts);
}

/**
 * Replace the document's outline with `items`. An empty list removes the outline.
 * @returns {number} bookmarks written
 */
export function writeOutline(PDFLib, doc, items) {
  const { PDFName, PDFHexString, PDFNumber, PDFNull } = PDFLib;
  const N = (s) => PDFName.of(s);
  const ctx = doc.context;
  const tree = normalizeOutline(items);
  const pages = doc.getPages();
  if (!tree.length) {
    doc.catalog.delete(N("Outlines"));
    const mode = doc.catalog.lookup(N("PageMode"));
    if (mode instanceof PDFName && mode.asString() === "/UseOutlines") doc.catalog.delete(N("PageMode"));
    return 0;
  }
  let written = 0;

  function build(nodes, parentRef) {
    const refs = nodes.map(() => ctx.nextRef());
    let visible = 0;
    nodes.forEach((n, i) => {
      const d = ctx.obj({});
      d.set(N("Title"), PDFHexString.fromText(n.title));
      d.set(N("Parent"), parentRef);
      if (i > 0) d.set(N("Prev"), refs[i - 1]);
      if (i < nodes.length - 1) d.set(N("Next"), refs[i + 1]);
      let dest = null;
      if (n.page) {
        const page = pages[n.page - 1] || pages[pages.length - 1];
        const top = Number.isFinite(n.top) ? n.top : pageTop(page);
        dest = ctx.obj([page.ref, N("XYZ"), PDFNull, PDFNumber.of(top), PDFNull]);
      } else if (n.dest !== undefined) {
        dest = destObject(PDFLib, doc, n.dest);
      }
      if (dest) d.set(N("Dest"), dest);
      else if (n.url) d.set(N("A"), ctx.obj({ S: "URI", URI: PDFHexString.of(latin1Hex(n.url)) }));
      if (n.color) d.set(N("C"), ctx.obj(n.color.map((v) => PDFNumber.of(Math.round(v * 1000) / 1000))));
      const flags = (n.italic ? 1 : 0) | (n.bold ? 2 : 0);
      if (flags) d.set(N("F"), PDFNumber.of(flags));
      let own = 1;
      if (n.items.length) {
        const sub = build(n.items, refs[i]);
        d.set(N("First"), sub.first);
        d.set(N("Last"), sub.last);
        d.set(N("Count"), PDFNumber.of(n.open ? sub.visible : -sub.visible));
        if (n.open) own += sub.visible;
      }
      visible += own;
      ctx.assign(refs[i], d);
      written += 1;
    });
    return { first: refs[0], last: refs[refs.length - 1], visible };
  }

  const rootRef = ctx.nextRef();
  const sub = build(tree, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: "Outlines", First: sub.first, Last: sub.last, Count: PDFNumber.of(sub.visible) }));
  doc.catalog.set(N("Outlines"), rootRef);
  return written;
}

/**
 * Read the outline with pdf-lib (tests, and files the worker already has open). Targets come back
 * as `page` (+ `top` for /XYZ and /FitH) where they resolve to a page of this document.
 */
export function readOutline(PDFLib, doc) {
  const { PDFName, PDFDict, PDFArray, PDFRef, PDFNumber, PDFString, PDFHexString } = PDFLib;
  const N = (s) => PDFName.of(s);
  const root = doc.catalog.lookup(N("Outlines"));
  if (!(root instanceof PDFDict)) return [];
  const pageIndex = new Map(doc.getPages().map((p, i) => [p.ref.toString(), i + 1]));
  const seen = new Set();
  const text = (v) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "");

  function target(dict, node) {
    let dest = dict.lookup(N("Dest"));
    const action = dict.lookup(N("A"));
    if (!dest && action instanceof PDFDict) {
      const s = action.lookup(N("S"));
      if (s instanceof PDFName && s.asString() === "/URI") {
        node.url = text(action.lookup(N("URI")));
        return;
      }
      dest = action.lookup(N("D"));
    }
    if (dest instanceof PDFString || dest instanceof PDFHexString) {
      node.dest = dest.decodeText();
      return;
    }
    if (dest instanceof PDFName) {
      node.dest = dest.decodeText();
      return;
    }
    if (!(dest instanceof PDFArray)) return;
    const first = dest.get(0);
    const page = first instanceof PDFRef ? pageIndex.get(first.toString()) : null;
    if (!page) return;
    node.page = page;
    const kind = dest.lookup(1);
    const kindName = kind instanceof PDFName ? kind.asString() : "";
    const topAt = kindName === "/XYZ" ? 3 : kindName === "/FitH" || kindName === "/FitBH" ? 2 : -1;
    const top = topAt > 0 ? dest.lookup(topAt) : null;
    if (top instanceof PDFNumber) node.top = top.asNumber();
  }

  function walk(firstRef, depth) {
    const out = [];
    let ref = firstRef;
    while (ref instanceof PDFRef && !seen.has(ref.toString()) && depth <= MAX_DEPTH) {
      seen.add(ref.toString());
      const dict = doc.context.lookup(ref);
      if (!(dict instanceof PDFDict)) break;
      const count = dict.lookup(N("Count"));
      const node = {
        id: newBookmarkId(),
        title: text(dict.lookup(N("Title"))) || "Untitled",
        items: walk(dict.get(N("First")), depth + 1),
        open: !(count instanceof PDFNumber && count.asNumber() < 0),
      };
      target(dict, node);
      const c = dict.lookup(N("C"));
      if (c instanceof PDFArray) {
        const color = cleanColor(c.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)));
        if (color) node.color = color;
      }
      const f = dict.lookup(N("F"));
      if (f instanceof PDFNumber) {
        if (f.asNumber() & 1) node.italic = true;
        if (f.asNumber() & 2) node.bold = true;
      }
      out.push(node);
      ref = dict.get(N("Next"));
    }
    return out;
  }
  return walk(root.get(N("First")), 0);
}
