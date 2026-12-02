(() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // js/core/outlineTree.js
  function findBookmark(items, id, parent = null, depth = 0) {
    for (let i = 0; i < (items || []).length; i += 1) {
      const node = items[i];
      if (node.id === id) return { node, list: items, index: i, parent, depth };
      const hit = findBookmark(node.items, id, node, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  var init_outlineTree = __esm({
    "js/core/outlineTree.js"() {
    }
  });

  // js/core/docChromeNavChapters.js
  function chapterPaneFromOutline(items, focusId = null) {
    const roots = Array.isArray(items) ? items : [];
    if (!roots.length) {
      return { mode: "empty", breadcrumb: [], children: [], currentId: null };
    }
    if (!focusId) {
      return {
        mode: "pdf-outline",
        breadcrumb: [],
        children: roots.map((n) => ({
          id: n.id,
          title: n.title || "Untitled",
          page: n.page,
          hasChildren: Boolean(n.items?.length),
          kind: "bookmark"
        })),
        currentId: null
      };
    }
    const hit = findBookmark(roots, focusId);
    if (!hit) return chapterPaneFromOutline(roots, null);
    const breadcrumb = [];
    let walk = hit.parent;
    const stack = [];
    while (walk) {
      stack.push({ id: walk.id, title: walk.title || "Untitled" });
      const parentHit = findBookmark(roots, walk.id);
      walk = parentHit?.parent || null;
    }
    breadcrumb.push(...stack.reverse());
    breadcrumb.push({ id: hit.node.id, title: hit.node.title || "Untitled" });
    const kids = hit.node.items || [];
    if (!kids.length) {
      return {
        mode: "pdf-outline",
        breadcrumb,
        children: [
          {
            id: hit.node.id,
            title: hit.node.title || "Untitled",
            page: hit.node.page,
            hasChildren: false,
            kind: "bookmark"
          }
        ],
        currentId: hit.node.id
      };
    }
    return {
      mode: "pdf-outline",
      breadcrumb,
      children: kids.map((n) => ({
        id: n.id,
        title: n.title || "Untitled",
        page: n.page,
        hasChildren: Boolean(n.items?.length),
        kind: "bookmark"
      })),
      currentId: hit.node.id
    };
  }
  function chapterPaneFromPages(pageCount, currentPage = 1) {
    const n = Math.max(0, Math.floor(Number(pageCount) || 0));
    const cur = Math.max(1, Math.floor(Number(currentPage) || 1));
    const children = [];
    for (let p = 1; p <= n; p += 1) {
      children.push({ id: `page:${p}`, title: `Page ${p}`, page: p, kind: "page" });
    }
    return {
      mode: n ? "pages" : "empty",
      breadcrumb: [],
      children,
      currentId: n ? `page:${cur}` : null
    };
  }
  function chapterPaneFromNoteLinks({ parent = null, kids = [], currentPath = "" } = {}) {
    const list = Array.isArray(kids) ? kids : [];
    const children = [];
    if (parent?.path) {
      children.push({
        id: `note:${parent.path}`,
        title: parent.name || parent.path,
        path: parent.path,
        kind: "parent"
      });
    }
    for (const k of list) {
      if (!k?.path) continue;
      children.push({
        id: `note:${k.path}`,
        title: k.name || k.path,
        path: k.path,
        kind: "note"
      });
    }
    const cur = currentPath ? `note:${currentPath}` : null;
    return {
      mode: children.length ? "note-links" : "empty",
      breadcrumb: parent?.path ? [{ id: `note:${parent.path}`, title: parent.name || parent.path }] : [],
      children,
      currentId: cur
    };
  }
  function outlineParentFocusId(items, focusId) {
    if (!focusId) return null;
    const hit = findBookmark(items, focusId);
    return hit?.parent?.id || null;
  }
  var init_docChromeNavChapters = __esm({
    "js/core/docChromeNavChapters.js"() {
      init_outlineTree();
    }
  });

  // js/core/docChromeNavDrag.js
  function serializeDocChromeDrag(payload) {
    if (!payload || typeof payload !== "object" || !payload.kind) {
      throw new Error("docChrome drag needs a kind");
    }
    return JSON.stringify({
      kind: payload.kind,
      tabId: payload.tabId || "",
      key: payload.key || "",
      sourcePath: payload.sourcePath || "",
      fileHandleKey: payload.fileHandleKey || "",
      docId: payload.docId || "",
      fingerprint: payload.fingerprint || "",
      name: payload.name || "",
      page: payload.page != null ? Number(payload.page) : void 0,
      bookmarkId: payload.bookmarkId || ""
    });
  }
  function parseDocChromeDrag(raw) {
    if (!raw || typeof raw !== "string") return null;
    try {
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object" || !o.kind) return null;
      const kind = String(o.kind);
      if (!["tab", "recent", "chapter-file", "chapter-page"].includes(kind)) return null;
      const out = { kind: (
        /** @type {DocChromeDragKind} */
        kind
      ) };
      if (o.tabId) out.tabId = String(o.tabId);
      if (o.key) out.key = String(o.key);
      if (o.sourcePath) out.sourcePath = String(o.sourcePath);
      if (o.fileHandleKey) out.fileHandleKey = String(o.fileHandleKey);
      if (o.docId) out.docId = String(o.docId);
      if (o.fingerprint) out.fingerprint = String(o.fingerprint);
      if (o.name) out.name = String(o.name);
      if (o.bookmarkId) out.bookmarkId = String(o.bookmarkId);
      const page = Number(o.page);
      if (Number.isFinite(page) && page >= 1) out.page = Math.floor(page);
      return out;
    } catch {
      return null;
    }
  }
  function readDocChromeDrag(dt) {
    if (!dt?.getData) return null;
    return parseDocChromeDrag(dt.getData(DOC_CHROME_DRAG_MIME) || "");
  }
  function writeDocChromeDrag(dt, payload, label = "") {
    const raw = serializeDocChromeDrag(payload);
    dt.setData(DOC_CHROME_DRAG_MIME, raw);
    dt.setData("text/plain", label || payload.name || payload.sourcePath || payload.kind);
    dt.effectAllowed = "copyMove";
  }
  var DOC_CHROME_DRAG_MIME;
  var init_docChromeNavDrag = __esm({
    "js/core/docChromeNavDrag.js"() {
      DOC_CHROME_DRAG_MIME = "application/x-kula-doc-chrome";
    }
  });

  // js/home/homeModel.js
  var collator, DAY, FRECENCY_BUCKETS;
  var init_homeModel = __esm({
    "js/home/homeModel.js"() {
      collator = typeof Intl !== "undefined" ? new Intl.Collator(void 0, { numeric: true, sensitivity: "base" }) : null;
      DAY = 864e5;
      FRECENCY_BUCKETS = [
        [DAY, 100],
        [7 * DAY, 70],
        [30 * DAY, 40],
        [90 * DAY, 20]
      ];
    }
  });

  // js/core/imageZoom.js
  var init_imageZoom = __esm({
    "js/core/imageZoom.js"() {
    }
  });

  // js/core/mdTableColumns.js
  var init_mdTableColumns = __esm({
    "js/core/mdTableColumns.js"() {
    }
  });

  // js/core/obsidianMarkdown.js
  var init_obsidianMarkdown = __esm({
    "js/core/obsidianMarkdown.js"() {
      init_homeModel();
      init_imageZoom();
      init_mdTableColumns();
    }
  });

  // js/core/linkListNav.js
  var init_linkListNav = __esm({
    "js/core/linkListNav.js"() {
      init_obsidianMarkdown();
    }
  });

  // js/core/binderNav.js
  function chapterPaneFromBinder({
    indexPath = "",
    indexName = "",
    chapters = [],
    currentPath = ""
  } = {}) {
    const list = Array.isArray(chapters) ? chapters : [];
    const children = [];
    if (indexPath) {
      children.push({
        id: `note:${indexPath}`,
        title: indexName || indexPath,
        path: indexPath,
        kind: "parent"
      });
    }
    for (const k of list) {
      if (!k?.path) continue;
      children.push({
        id: `note:${k.path}`,
        title: k.name || k.path,
        path: k.path,
        kind: "note"
      });
    }
    const cur = currentPath ? `note:${currentPath}` : null;
    return {
      mode: children.length ? "binder" : "empty",
      breadcrumb: indexPath ? [{ id: `note:${indexPath}`, title: indexName || indexPath }] : [],
      children,
      currentId: cur
    };
  }
  var init_binderNav = __esm({
    "js/core/binderNav.js"() {
      init_homeModel();
      init_obsidianMarkdown();
      init_linkListNav();
    }
  });

  // js/docTabs.js
  function tabKey({ sourcePath = "", fileHandleKey = "", docId = "" } = {}) {
    if (sourcePath) return `path:${String(sourcePath).replace(/\//g, "\\").toLowerCase()}`;
    if (fileHandleKey) return `handle:${fileHandleKey}`;
    return docId ? `doc:${docId}` : "";
  }
  var init_docTabs = __esm({
    "js/docTabs.js"() {
    }
  });

  // js/core/docChromeNavRecents.js
  function filterRecentsForSheet(recent, openTabs, { limit = 12 } = {}) {
    const tabs = Array.isArray(openTabs) ? openTabs : [];
    const openKeys = new Set(tabs.map((t) => t?.key).filter(Boolean));
    const openPaths = new Set(
      tabs.map((t) => String(t?.sourcePath || "").replace(/\//g, "\\").toLowerCase()).filter(Boolean)
    );
    const out = [];
    for (const item of Array.isArray(recent) ? recent : []) {
      if (!item) continue;
      if (!(item.pdfName || item.sourcePath)) continue;
      const key = tabKey({
        sourcePath: item.sourcePath || "",
        fileHandleKey: item.fileHandleKey || "",
        docId: item.docId || item.fingerprint || ""
      });
      if (key && openKeys.has(key)) continue;
      const p = String(item.sourcePath || "").replace(/\//g, "\\").toLowerCase();
      if (p && openPaths.has(p)) continue;
      out.push(item);
      if (out.length >= limit) break;
    }
    return out;
  }
  var init_docChromeNavRecents = __esm({
    "js/core/docChromeNavRecents.js"() {
      init_docTabs();
    }
  });

  // js/core/docChromeNavModel.js
  function buildDocChromeNavModel(snap = {}) {
    const openTabs = (Array.isArray(snap.openTabs) ? snap.openTabs : []).map((t) => ({
      ...t,
      active: Boolean(t.active || snap.shownId && t.id === snap.shownId)
    }));
    const recents = filterRecentsForSheet(snap.recents || [], openTabs, {
      limit: snap.recentLimit ?? 12
    });
    const surface = snap.surface || "none";
    let chapter;
    if (surface === "note") {
      if (snap.binder?.indexPath) {
        chapter = chapterPaneFromBinder({
          indexPath: snap.binder.indexPath,
          indexName: snap.binder.indexName || "",
          chapters: snap.binder.chapters || [],
          currentPath: snap.noteCurrentPath || ""
        });
      } else {
        chapter = chapterPaneFromNoteLinks({
          parent: snap.noteParent || null,
          kids: snap.noteKids || [],
          currentPath: snap.noteCurrentPath || ""
        });
      }
    } else if (surface === "pdf") {
      const items = snap.outlineItems || [];
      if (items.length) {
        chapter = chapterPaneFromOutline(items, snap.outlineFocusId || null);
      } else {
        chapter = chapterPaneFromPages(snap.pageCount || 0, snap.currentPage || 1);
      }
    } else {
      chapter = { mode: "empty", breadcrumb: [], children: [], currentId: null };
    }
    const cont = snap.continueTarget;
    const continueRow = cont?.title && (surface === "none" || cont.kind === "board" || cont.kind === "pdf" && surface !== "pdf") ? { title: cont.title, kind: cont.kind || "pdf" } : null;
    return { openTabs, recents, chapter, surface, continueRow };
  }
  var init_docChromeNavModel = __esm({
    "js/core/docChromeNavModel.js"() {
      init_binderNav();
      init_docChromeNavChapters();
      init_docChromeNavRecents();
    }
  });

  // js/core/docChromeNavBrowse.js
  function stripExt(name) {
    return String(name || "").replace(/\.(md|markdown|txt|pdf)$/i, "");
  }
  function kindOfName(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ""));
    const e = (m ? m[1] : "").toLowerCase();
    if (e === "pdf") return "pdf";
    if (e === "md" || e === "markdown" || e === "txt" || !e) return "note";
    return "file";
  }
  function collapseTrail(trail, max = 4) {
    const segs = Array.isArray(trail) ? trail : [];
    const m = Math.max(3, Math.floor(max));
    if (segs.length <= m) return segs.map((s) => ({ type: "seg", ...s }));
    const tailLen = m - 2;
    return [
      { type: "seg", ...segs[0] },
      { type: "ellipsis", hidden: segs.slice(1, segs.length - tailLen) },
      ...segs.slice(segs.length - tailLen).map((s) => ({ type: "seg", ...s }))
    ];
  }
  function tagsFor(path, tagsByPath) {
    return tagsByPath && tagsByPath[pathId(path)] || [];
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
      tab: t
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
      recent: r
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
      tags: (f.tags && f.tags.length ? f.tags : tagsFor(path, tagsByPath)) || []
    };
  }
  function dirItem(d) {
    return { key: `dir:${d.rel}`, kind: "dir", type: "dir", name: d.name, fileName: d.name, path: "", rel: d.rel || "", mtime: 0, tags: [] };
  }
  function sortItems(items, show, sort) {
    const eff = sort === "auto" ? show === "recent" ? "time" : show === "folder" ? "name" : "keep" : sort;
    const dirs = items.filter((i) => i.kind === "dir");
    const rest = items.filter((i) => i.kind !== "dir");
    if (eff === "name") rest.sort((a, b) => natural(a.name, b.name));
    else if (eff === "time") rest.sort((a, b) => (b.mtime || 0) - (a.mtime || 0) || natural(a.name, b.name));
    dirs.sort((a, b) => natural(a.name, b.name));
    return [...dirs, ...rest];
  }
  function buildStructure(snap = {}, base = null) {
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
        kind: surface === "pdf" ? "pdf" : "note"
      },
      siblings: [],
      pdf: null,
      pageCount: 0,
      currentPage: 1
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
        isCurrent: pathId(indexPath) === curId
      };
      out.chapters = (snap.binder.chapters || []).filter((c) => c?.path && pathId(c.path) !== pathId(indexPath));
    } else if ((snap.noteKids || []).length && snap.noteParent?.path) {
      out.mode = "links";
      indexPath = snap.noteParent.path;
      out.index = {
        name: stripExt(snap.noteParent.name || indexPath.split(/[\\/]/).pop() || ""),
        path: indexPath,
        isCurrent: pathId(indexPath) === curId
      };
      out.chapters = (snap.noteKids || []).filter((c) => c?.path && pathId(c.path) !== pathId(indexPath));
    } else {
      out.mode = "solo";
    }
    out.chapters = out.chapters.map((c, i) => ({
      path: c.path,
      name: stripExt(c.name || c.path.split(/[\\/]/).pop() || ""),
      num: i + 1,
      current: pathId(c.path) === curId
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
    out.siblings = (browse.files || []).filter((f) => f.path && !taken.has(pathId(f.path))).slice(0, 8).map((f) => ({ name: stripExt(f.name), path: f.path }));
    return out;
  }
  function buildBrowseModel(snap = {}, ui = {}) {
    const base = buildDocChromeNavModel(snap);
    const browse = snap.browse || {};
    const tagsByPath = browse.tagsByPath || {};
    const listing = ui.listing || browse;
    const open = base.openTabs.map((t) => tabItem(t, tagsByPath));
    const recent = base.recents.map((r) => recentItem(r, tagsByPath));
    const pinned = open.filter((i) => i.pinned);
    const folder = [
      ...(listing.dirs || []).map(dirItem),
      ...(listing.files || []).map((f) => fileItem(f, tagsByPath))
    ];
    const sets = { open, recent, pinned, folder };
    const show = NAV_SHOWS.some((s) => s.id === ui.show) ? ui.show : "open";
    const counts = { open: open.length, recent: recent.length, pinned: pinned.length, folder: folder.length };
    const all = sets[show] || [];
    const tally = /* @__PURE__ */ new Map();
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
      (it) => (!tag || (it.tags || []).some((t) => t.toLowerCase() === tag)) && (!q || it.name.toLowerCase().includes(q) || (it.tags || []).some((t) => t.toLowerCase().includes(q)))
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
      base
    };
  }
  var NAV_SHOWS, NAV_VIEWS, slash, pathId, natural;
  var init_docChromeNavBrowse = __esm({
    "js/core/docChromeNavBrowse.js"() {
      init_docChromeNavModel();
      NAV_SHOWS = [
        { id: "open", label: "Open", hint: "Documents open in tabs" },
        { id: "recent", label: "Recent", hint: "Recently opened files" },
        { id: "pinned", label: "Pinned", hint: "Pinned tabs" },
        { id: "folder", label: "Folder", hint: "Browse the folder you're in" },
        { id: "structure", label: "Structure", hint: "Where this document sits and what it contains" }
      ];
      NAV_VIEWS = ["cards", "list", "details"];
      slash = (p) => String(p || "").replace(/\\/g, "/");
      pathId = (p) => slash(p).toLowerCase();
      natural = (a, b) => String(a).localeCompare(String(b), void 0, { numeric: true, sensitivity: "base" });
    }
  });

  // js/docChromeNavPanel.js
  function icon(name, size = 18) {
    const span = document.createElement("span");
    span.className = "dcnIcon";
    span.setAttribute("aria-hidden", "true");
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ICONS.file}</svg>`;
    return span;
  }
  function loadUi() {
    const ui = { show: "open", view: "cards", sort: "auto" };
    try {
      const saved = JSON.parse(localStorage.getItem(UI_KEY) || "{}");
      if (NAV_SHOWS.some((s) => s.id === saved.show)) ui.show = saved.show;
      if (NAV_VIEWS.includes(saved.view)) ui.view = saved.view;
      if (["auto", "name", "time"].includes(saved.sort)) ui.sort = saved.sort;
    } catch {
    }
    return ui;
  }
  function saveUi(ui) {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ show: ui.show, view: ui.view, sort: ui.sort }));
    } catch {
    }
  }
  function tagHue(tag) {
    let h = 0;
    for (const ch of String(tag)) h = (h * 31 + ch.charCodeAt(0)) % 360;
    return h;
  }
  function whenLabel(ms, now = Date.now()) {
    const t = Number(ms) || 0;
    if (!t) return "";
    const diff = now - t;
    if (diff < 6e4) return "Just now";
    if (diff < 36e5) return `${Math.floor(diff / 6e4)}m ago`;
    const d = new Date(t);
    const sod = new Date(now);
    sod.setHours(0, 0, 0, 0);
    if (t >= sod.getTime()) return `${Math.floor(diff / 36e5)}h ago`;
    if (diff < 7 * 864e5) return `${Math.max(1, Math.round(diff / 864e5))}d ago`;
    return d.toLocaleDateString(void 0, { month: "short", day: "numeric", year: d.getFullYear() === sod.getFullYear() ? void 0 : "numeric" });
  }
  function createDocChromeNavPanel(deps) {
    const { mount, trigger, getSnapshot, onAction, paintTabPreview, getFolder, getTrail, searchAll, searchInside, dropRoot } = deps;
    const ui = { ...loadUi(), tag: "", query: "", folderRel: null, folderRootId: "", trailOpen: false };
    const sr = { q: "", names: [], inside: [], busy: false, insideBusy: false };
    let searchSeq = 0;
    let insideTimer = 0;
    let pendingNav = null;
    let pathKey = "";
    let open = false;
    let leaveTimer = 0;
    let hideTimer = 0;
    let dragging = false;
    let outlineFocusId = null;
    let dropHighlight = false;
    let lastSnap = {};
    const sheet = el("div", {
      class: "docChromeNavSheet",
      id: "docChromeNavSheet",
      role: "dialog",
      "aria-label": "Documents",
      hidden: true
    });
    const rail = el("nav", { class: "dcnRail", "aria-label": "Show and view" });
    const main = el("div", { class: "dcnMain" });
    const crumbRow = el("div", { class: "dcnTop" });
    const titleEl = el("div", { class: "dcnTitle", text: "Documents" });
    const pathBar = el("nav", { class: "dcnPathBar", "aria-label": "Location", hidden: true });
    const searchWrap = el("label", { class: "dcnSearch" });
    const searchInput = el("input", {
      type: "search",
      placeholder: typeof searchAll === "function" ? "Search everywhere\u2026" : "Filter\u2026",
      "aria-label": "Search documents",
      autocomplete: "off",
      spellcheck: "false"
    });
    searchWrap.append(icon("search", 15), searchInput);
    const closeBtn = el("button", { type: "button", class: "dcnClose", title: "Close (Esc)", "aria-label": "Close" });
    closeBtn.append(icon("close", 16));
    crumbRow.append(titleEl, searchWrap, closeBtn);
    const tagRow = el("div", { class: "dcnTags", "aria-label": "Filter by tag" });
    const stage = el("div", { class: "dcnStage" });
    main.append(crumbRow, tagRow, stage);
    sheet.append(rail, main);
    mount.append(sheet);
    document.body.append(pathBar);
    function clearLeave() {
      if (leaveTimer) {
        clearTimeout(leaveTimer);
        leaveTimer = 0;
      }
    }
    function scheduleClose(ms = LEAVE_MS) {
      clearLeave();
      leaveTimer = setTimeout(() => {
        leaveTimer = 0;
        if (dragging) return;
        if (sheet.contains(document.activeElement) && document.activeElement === searchInput) return;
        setOpen(false);
      }, ms);
    }
    function setOpen(next) {
      const wasOpen = open;
      open = Boolean(next);
      trigger.setAttribute("aria-expanded", open ? "true" : "false");
      if (mount) mount.setAttribute("aria-hidden", open ? "false" : "true");
      document.body.classList.toggle("docChromeNavOpen", open);
      clearTimeout(hideTimer);
      if (open) {
        if (!wasOpen) {
          ui.tag = "";
          ui.query = "";
          ui.folderRel = null;
          ui.folderRootId = "";
          ui.trailOpen = false;
          searchInput.value = "";
          clearSearch();
        }
        if (pendingNav) {
          ui.show = "folder";
          ui.folderRel = pendingNav.rel;
          ui.folderRootId = pendingNav.rootId || "";
          ui.tag = "";
          pendingNav = null;
        }
        if (sheet.hidden) {
          sheet.hidden = false;
          void sheet.offsetWidth;
        }
        refresh();
        sheet.classList.add("is-open");
      } else {
        clearLeave();
        setDropHighlight(false);
        sheet.classList.remove("is-open");
        searchInput.blur();
        hideTimer = setTimeout(() => {
          if (!open) sheet.hidden = true;
        }, HIDE_MS);
      }
    }
    function setDropHighlight(on) {
      dropHighlight = Boolean(on);
      document.body.classList.toggle("docChromeNavDropTarget", dropHighlight);
    }
    function currentListing() {
      if (ui.folderRel == null || typeof getFolder !== "function") return null;
      try {
        return getFolder(ui.folderRel, ui.folderRootId || void 0) || null;
      } catch {
        return null;
      }
    }
    function buildModel() {
      lastSnap = getSnapshot() || {};
      const snap = lastSnap;
      if (snap.surface !== "pdf") outlineFocusId = null;
      const listing = ui.show === "folder" ? currentListing() : null;
      return buildBrowseModel(
        { ...snap, outlineFocusId: snap.surface === "pdf" ? outlineFocusId : null },
        { show: ui.show, tag: ui.tag, query: ui.query, sort: ui.sort, listing }
      );
    }
    function refresh() {
      renderPathBar();
      if (!open && !dragging) return;
      const model = buildModel();
      renderRail(model);
      renderTags(model);
      renderStage(model);
    }
    function restage() {
      const model = buildModel();
      renderRail(model);
      renderTags(model);
      renderStage(model, { animate: false });
    }
    function railButton(group, id, label, hint, count, active, onClick, disabled = false) {
      const btn = el("button", {
        type: "button",
        class: `dcnRailBtn${active ? " is-active" : ""}`,
        title: hint,
        "aria-label": label,
        "aria-pressed": active ? "true" : "false",
        "data-group": group,
        "data-id": id,
        disabled
      });
      btn.append(icon(id === "sort" ? "sort" : id, 18), el("span", { class: "dcnRailLabel", text: label }));
      if (count != null && count > 0) btn.append(el("span", { class: "dcnRailCount", text: String(count) }));
      btn.addEventListener("click", onClick);
      return btn;
    }
    function renderRail(model) {
      rail.replaceChildren();
      const showGroup = el("div", { class: "dcnRailGroup" }, el("div", { class: "dcnRailHead", text: "Show" }));
      for (const s of NAV_SHOWS) {
        showGroup.append(
          railButton("show", s.id, s.label, s.hint, model.counts[s.id], model.show === s.id, () => {
            clearSearch();
            ui.show = s.id;
            ui.tag = "";
            if (s.id === "folder") {
              ui.folderRel = null;
              ui.folderRootId = "";
            }
            saveUi(ui);
            refresh();
          })
        );
      }
      const isList = model.show !== "structure";
      const viewGroup = el("div", { class: "dcnRailGroup" }, el("div", { class: "dcnRailHead", text: "View" }));
      const viewHints = { cards: "Cards", list: "Compact list", details: "Details table" };
      for (const v of NAV_VIEWS) {
        viewGroup.append(
          railButton("view", v, v === "cards" ? "Cards" : v === "list" ? "List" : "Details", viewHints[v], null, isList && ui.view === v, () => {
            ui.view = v;
            saveUi(ui);
            restage();
          }, !isList)
        );
      }
      rail.append(showGroup, viewGroup);
    }
    function renderPathBar() {
      let info = null;
      try {
        info = typeof getTrail === "function" ? getTrail() : null;
      } catch {
        info = null;
      }
      const trail = Array.isArray(info?.trail) ? info.trail : [];
      const key = `${info?.rootId || ""}|${trail.map((s) => `${s.name}:${s.rel}`).join("/")}|${ui.trailOpen ? 1 : 0}`;
      if (key === pathKey) return;
      pathKey = key;
      pathBar.replaceChildren();
      pathBar.hidden = !trail.length;
      if (!trail.length) return;
      const segs = ui.trailOpen ? trail.map((s) => ({ type: "seg", ...s })) : collapseTrail(trail, 4);
      segs.forEach((seg, i) => {
        if (i > 0) pathBar.append(icon("chevron", 11));
        if (seg.type === "ellipsis") {
          const more = el("button", { type: "button", class: "dcnCrumbSeg dcnCrumbMore", title: seg.hidden.map((h) => h.name).join(" \u203A "), "aria-label": "Show hidden folders", text: "\u2026" });
          more.addEventListener("click", () => {
            ui.trailOpen = true;
            pathKey = "";
            renderPathBar();
          });
          pathBar.append(more);
          return;
        }
        const isRoot = seg.rel === trail[0].rel && seg.name === trail[0].name;
        const isHere = i === segs.length - 1;
        const btn = el("button", { type: "button", class: `dcnCrumbSeg${isRoot ? " is-root" : ""}${isHere ? " is-here" : ""}`, title: `Browse ${seg.name}` });
        if (isRoot) btn.append(icon("folder", 13));
        btn.append(el("span", { class: "dcnCrumbText", text: seg.name }));
        btn.addEventListener("click", () => {
          pendingNav = { rel: seg.rel || "", rootId: info?.rootId || "" };
          if (open) {
            ui.show = "folder";
            ui.folderRel = pendingNav.rel;
            ui.folderRootId = pendingNav.rootId;
            pendingNav = null;
            clearSearch();
            refresh();
          } else {
            setOpen(true);
          }
        });
        pathBar.append(btn);
      });
    }
    queueMicrotask(renderPathBar);
    const pathTimer = setInterval(() => {
      if (!document.body.contains(pathBar)) return clearInterval(pathTimer);
      if (!document.hidden) renderPathBar();
    }, 1200);
    function renderTags(model) {
      tagRow.replaceChildren();
      if (model.show === "structure" || searching()) {
        tagRow.hidden = true;
        return;
      }
      tagRow.hidden = false;
      const list = el("div", { class: "dcnTagList" });
      if (model.tagChips.length) {
        const all = el("button", { type: "button", class: `dcnTag dcnTagAll${model.activeTag ? "" : " is-active"}`, text: "All" });
        all.append(el("span", { class: "dcnTagCount", text: String(model.total) }));
        all.addEventListener("click", () => {
          ui.tag = "";
          restage();
        });
        list.append(all);
        for (const t of model.tagChips) {
          const active = model.activeTag === t.tag.toLowerCase();
          const chip = el("button", { type: "button", class: `dcnTag${active ? " is-active" : ""}`, title: `Filter by ${t.tag}` });
          chip.style.setProperty("--h", String(tagHue(t.tag)));
          chip.append(el("span", { text: t.tag }), el("span", { class: "dcnTagCount", text: String(t.count) }));
          chip.addEventListener("click", () => {
            ui.tag = active ? "" : t.tag;
            restage();
          });
          list.append(chip);
        }
      } else if (model.show === "folder") {
        list.append(el("span", { class: "dcnTagsHint", text: "No tags in this folder yet" }));
      }
      const sortLabel = ui.sort === "name" ? "A\u2013Z" : ui.sort === "time" ? "Newest" : "Auto";
      const sortBtn = el("button", { type: "button", class: "dcnSortBtn", title: "Sort: Auto \u2192 A\u2013Z \u2192 Newest", "aria-label": `Sort: ${sortLabel}` });
      sortBtn.append(icon("sort", 14), el("span", { text: sortLabel }));
      sortBtn.addEventListener("click", () => {
        ui.sort = ui.sort === "auto" ? "name" : ui.sort === "name" ? "time" : "auto";
        saveUi(ui);
        restage();
      });
      tagRow.append(list, sortBtn);
    }
    function renderStage(model, { animate = true } = {}) {
      stage.replaceChildren();
      stage.dataset.show = model.show;
      stage.dataset.view = ui.view;
      if (searching()) {
        renderSearch();
      } else if (model.show === "structure") {
        renderStructure(model.structure);
      } else {
        renderItems(model);
      }
      if (animate) {
        stage.classList.remove("is-entering");
        void stage.offsetWidth;
        stage.classList.add("is-entering");
      }
    }
    function emptyState(model) {
      const filtered = model.total > 0;
      const msg = filtered ? "Nothing matches that filter." : model.show === "open" ? "No open documents." : model.show === "pinned" ? "Nothing pinned yet. Right-click a tab card to pin it." : model.show === "recent" ? "Nothing in Recents yet." : "This folder is empty, or hasn't been scanned yet.";
      const box = el("div", { class: "dcnEmpty" }, icon(model.show === "recent" ? "recent" : model.show === "folder" ? "folder" : "open", 26), el("p", { text: msg }));
      if (filtered) {
        const reset = el("button", { type: "button", class: "dcnLink", text: "Clear filters" });
        reset.addEventListener("click", () => {
          ui.tag = "";
          clearSearch();
          restage();
        });
        box.append(reset);
      }
      return box;
    }
    function renderItems(model) {
      if (model.continueRow?.title && model.show === "recent") {
        const cont = el("button", { type: "button", class: "dcnContinue", title: `Continue ${model.continueRow.title}` });
        cont.append(el("span", { class: "dcnContinueLabel", text: "Continue" }), el("span", { class: "dcnContinueTitle", text: model.continueRow.title }), icon("chevron", 14));
        cont.addEventListener("click", () => void onAction({ type: "continue" }));
        stage.append(cont);
      }
      if (model.show === "folder" && model.trail.length) {
        const here = model.trail[model.trail.length - 1];
        const head = el("div", { class: "dcnFolderHead" });
        if (model.trail.length > 1) {
          const up = el("button", { type: "button", class: "dcnUp", title: "Up one folder" });
          up.append(icon("up", 14), el("span", { text: "Up" }));
          up.addEventListener("click", () => {
            ui.folderRel = model.trail[model.trail.length - 2].rel || "";
            ui.tag = "";
            refresh();
          });
          head.append(up);
        }
        head.append(icon("folder", 15), el("span", { class: "dcnFolderName", text: here.name }), el("span", { class: "dcnFolderCount", text: `${model.total} item${model.total === 1 ? "" : "s"}` }));
        stage.append(head);
      }
      if (!model.items.length) {
        stage.append(emptyState(model));
        return;
      }
      const view = ui.view;
      const wrap = el("div", { class: `dcnItems dcnItems--${view}`, role: "list" });
      if (view === "details") {
        const head = el(
          "div",
          { class: "dcnRow dcnRow--head", role: "row" },
          el("span", { text: "Name" }),
          el("span", { text: "Modified" }),
          el("span", { text: "Tags" }),
          el("span", { text: "Type" })
        );
        wrap.append(head);
      }
      for (const it of model.items) wrap.append(renderItem(it, view));
      stage.append(wrap);
    }
    function tagPills(tags, max = 3) {
      const box = el("span", { class: "dcnPills" });
      (tags || []).slice(0, max).forEach((t) => {
        const p = el("span", { class: "dcnPill", text: t });
        p.style.setProperty("--h", String(tagHue(t)));
        box.append(p);
      });
      if ((tags || []).length > max) box.append(el("span", { class: "dcnPill dcnPill--more", text: `+${tags.length - max}` }));
      return box;
    }
    function typeLabel(it) {
      return it.kind === "dir" ? "Folder" : it.type === "pdf" ? "PDF" : it.type === "note" ? "Note" : "File";
    }
    function renderItem(it, view) {
      const classes = ["dcnItem", `dcnItem--${it.kind}`, `dcnType--${it.type}`];
      if (it.active) classes.push("is-active");
      if (it.pinned) classes.push("is-pinned");
      const row = el("div", {
        class: classes.join(" "),
        role: view === "details" ? "row" : "listitem",
        tabindex: "0",
        draggable: it.kind === "dir" ? false : "true",
        title: it.path || it.name
      });
      const when = whenLabel(it.mtime);
      if (view === "cards") {
        const tile = el("div", { class: "dcnTile" });
        if (it.kind === "tab" && paintTabPreview) {
          try {
            paintTabPreview(tile, it.tab);
          } catch {
          }
        }
        if (!tile.childNodes.length || it.kind === "tab" && tile.textContent === "MD") {
          tile.replaceChildren(icon(it.type, 30));
        }
        const flags = el("span", { class: "dcnFlags" });
        if (it.dirty) flags.append(el("span", { class: "dcnDot", title: "Unsaved changes" }));
        if (it.pinned) flags.append(icon("pinned", 12));
        tile.append(flags);
        row.append(tile, el("div", { class: "dcnName", text: it.name }));
        const meta = el("div", { class: "dcnMeta" }, el("span", { text: typeLabel(it) }));
        if (when) meta.append(el("span", { class: "dcnMetaDot", text: "\xB7" }), el("span", { text: when }));
        row.append(meta);
        if (it.tags.length) row.append(tagPills(it.tags, 2));
      } else if (view === "list") {
        row.append(icon(it.type, 16), el("span", { class: "dcnName", text: it.name }));
        if (it.dirty) row.append(el("span", { class: "dcnDot", title: "Unsaved changes" }));
        if (it.pinned) row.append(icon("pinned", 12));
        row.append(tagPills(it.tags, 2), el("span", { class: "dcnWhen", text: when }));
      } else {
        const name = el("span", { class: "dcnCell dcnCell--name" }, icon(it.type, 16), el("span", { class: "dcnName", text: it.name }));
        if (it.dirty) name.append(el("span", { class: "dcnDot", title: "Unsaved changes" }));
        if (it.pinned) name.append(icon("pinned", 12));
        row.append(name, el("span", { class: "dcnCell dcnWhen", text: when || "\u2014" }), el("span", { class: "dcnCell" }, tagPills(it.tags, 3)), el("span", { class: "dcnCell dcnKind", text: typeLabel(it) }));
        row.classList.add("dcnRow");
      }
      if (it.kind === "tab") {
        const x = el("button", { type: "button", class: "dcnItemClose", title: "Close tab", "aria-label": `Close ${it.name}` });
        x.append(icon("close", 12));
        x.addEventListener("click", (e) => {
          e.stopPropagation();
          void onAction({ type: "closeTab", tabId: it.tab.id });
        });
        row.append(x);
      }
      const activate = () => {
        if (it.kind === "tab") void onAction({ type: "activateTab", tabId: it.tab.id });
        else if (it.kind === "recent") void onAction({ type: "openRecent", item: it.recent });
        else if (it.kind === "file") void onAction({ type: "openPath", path: it.path, name: it.fileName });
        else if (it.kind === "dir") {
          ui.folderRel = it.rel;
          ui.tag = "";
          refresh();
        }
      };
      row.addEventListener("click", (e) => {
        if (e.target.closest(".dcnItemClose")) return;
        activate();
      });
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
      if (it.kind === "tab") {
        row.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          void onAction({ type: "togglePin", tabId: it.tab.id });
        });
      }
      wireDrag(row, it);
      return row;
    }
    function wireDrag(row, it) {
      if (it.kind === "dir") return;
      row.addEventListener("dragstart", (e) => {
        dragging = true;
        clearLeave();
        if (it.kind === "tab") {
          writeDocChromeDrag(e.dataTransfer, { kind: "tab", tabId: it.tab.id, key: it.tab.key || "", sourcePath: it.path, name: it.fileName }, it.fileName);
        } else if (it.kind === "recent") {
          const r = it.recent;
          writeDocChromeDrag(e.dataTransfer, {
            kind: "recent",
            sourcePath: r.sourcePath || "",
            fileHandleKey: r.fileHandleKey || "",
            docId: r.docId || "",
            fingerprint: r.fingerprint || "",
            name: it.fileName
          }, it.fileName);
        } else {
          writeDocChromeDrag(e.dataTransfer, { kind: "chapter-file", sourcePath: it.path, name: it.fileName }, it.fileName);
        }
        void onAction({ type: "dragStart" });
      });
      row.addEventListener("dragend", endDrag);
    }
    function endDrag() {
      dragging = false;
      setDropHighlight(false);
      scheduleClose(LEAVE_MS);
    }
    function openNote(path, name) {
      if (path) void onAction({ type: "goNote", path, role: "note", name });
    }
    function renderStructure(st) {
      if (st.mode === "none") {
        stage.append(el("div", { class: "dcnEmpty" }, icon("structure", 28), el("p", { text: "Open a note or PDF to see where it sits and what it contains." })));
        return;
      }
      if (st.mode === "pdf") {
        renderPdfStructure(st);
        return;
      }
      const wrap = el("div", { class: "dcnStruct" });
      const map = el("section", { class: "dcnMap", "aria-label": "Where it sits" });
      const inside = el("section", { class: "dcnInside", "aria-label": "Inside this document" });
      const folderNode = el("div", { class: "dcnNode dcnNode--folder" });
      folderNode.append(icon("folder", 16), el("span", { class: "dcnNodeTitle", text: st.folder.name || "This folder" }));
      folderNode.append(el("span", { class: "dcnNodeMeta", text: st.folder.count ? `${st.folder.count} file${st.folder.count === 1 ? "" : "s"}` : "" }));
      map.append(el("div", { class: "dcnMapLabel", text: "Folder" }), folderNode);
      if (st.index) {
        const isLinks = st.mode === "links";
        map.append(el("div", { class: "dcnLink-v" }));
        map.append(el("div", { class: "dcnMapLabel", text: isLinks ? "Opened from" : "Index" }));
        const idx = el("button", { type: "button", class: `dcnNode dcnNode--index${st.index.isCurrent ? " is-current" : ""}` });
        idx.append(icon("diamond", 15), el("span", { class: "dcnNodeTitle", text: st.index.name }));
        idx.append(el("span", { class: "dcnNodeMeta", text: `${st.chapters.length} ${isLinks ? "linked note" : "chapter"}${st.chapters.length === 1 ? "" : "s"}` }));
        if (st.index.isCurrent) idx.append(el("span", { class: "dcnHere", text: "You are here" }));
        idx.addEventListener("click", () => openNote(st.index.path, st.index.name));
        map.append(idx);
        if (st.chapters.length) {
          const list = el("ol", { class: "dcnChapters" });
          for (const c of st.chapters) {
            const li = el("li", { class: c.current ? "is-current" : "" });
            const b = el("button", { type: "button", class: "dcnChapter", title: c.name, draggable: "true" });
            b.append(el("span", { class: "dcnChapterNum", text: String(c.num) }), el("span", { class: "dcnChapterTitle", text: c.name }));
            if (c.current) b.append(el("span", { class: "dcnHere", text: "You are here" }));
            b.addEventListener("click", () => openNote(c.path, c.name));
            b.addEventListener("dragstart", (e) => {
              dragging = true;
              clearLeave();
              writeDocChromeDrag(e.dataTransfer, { kind: "chapter-file", sourcePath: c.path, name: c.name }, c.name);
              void onAction({ type: "dragStart" });
            });
            b.addEventListener("dragend", endDrag);
            li.append(b);
            list.append(li);
          }
          map.append(list);
          requestAnimationFrame(() => list.querySelector(".is-current")?.scrollIntoView({ block: "nearest" }));
        }
      } else {
        map.append(el("div", { class: "dcnLink-v" }));
        const solo = el("div", { class: "dcnNode dcnNode--solo is-current" });
        solo.append(icon("note", 15), el("span", { class: "dcnNodeTitle", text: st.current.name || "This note" }), el("span", { class: "dcnHere", text: "You are here" }));
        map.append(solo);
        map.append(el("p", { class: "dcnHint", text: "Not part of an index. Add binder: [[Index]] to its frontmatter, or open it from a note that links to it, to place it in a structure." }));
      }
      if (st.siblings.length) {
        const sib = el("div", { class: "dcnSiblings" }, el("div", { class: "dcnMapLabel", text: "Also in this folder" }));
        const chips = el("div", { class: "dcnSibChips" });
        for (const s of st.siblings) {
          const b = el("button", { type: "button", class: "dcnSib", title: s.name, text: s.name });
          b.addEventListener("click", () => void onAction({ type: "openPath", path: s.path, name: s.name }));
          chips.append(b);
        }
        sib.append(chips);
        map.append(sib);
      }
      inside.append(el("div", { class: "dcnMapLabel", text: "Inside" }));
      const head = el("div", { class: "dcnInsideHead" }, icon("note", 16), el("span", { class: "dcnInsideTitle", text: st.current.name || "This note" }));
      inside.append(head);
      if (st.current.tags?.length) {
        const tr = el("div", { class: "dcnInsideTags" });
        for (const t of st.current.tags) {
          const p = el("span", { class: "dcnPill", text: t });
          p.style.setProperty("--h", String(tagHue(t)));
          tr.append(p);
        }
        inside.append(tr);
      }
      if (st.position) {
        const pos = el("div", { class: "dcnPos" });
        const prev = el("button", { type: "button", class: "dcnPosBtn", disabled: !st.position.prev });
        prev.append(icon("back", 14), el("span", { class: "dcnPosText" }, el("small", { text: "Previous" }), el("span", { text: st.position.prev?.name || "\u2014" })));
        prev.addEventListener("click", () => st.position.prev && openNote(st.position.prev.path, st.position.prev.name));
        const next = el("button", { type: "button", class: "dcnPosBtn dcnPosBtn--next", disabled: !st.position.next });
        next.append(el("span", { class: "dcnPosText" }, el("small", { text: "Next" }), el("span", { text: st.position.next?.name || "\u2014" })), icon("chevron", 14));
        next.addEventListener("click", () => st.position.next && openNote(st.position.next.path, st.position.next.name));
        pos.append(
          el("div", { class: "dcnPosCount", text: st.position.n ? `Chapter ${st.position.n} of ${st.position.total}` : `Index \xB7 ${st.position.total} chapters` }),
          el("div", { class: "dcnPosBtns" }, prev, next)
        );
        inside.append(pos);
      }
      const heads = st.current.headings || [];
      if (heads.length) {
        const minLevel = Math.min(...heads.map((h) => h.level));
        const tree = el("ul", { class: "dcnHeads" });
        for (const h of heads.slice(0, 60)) {
          const li = el("li", { class: `dcnHead dcnHead--l${Math.min(3, h.level - minLevel + 1)}` });
          const b = el("button", { type: "button", class: "dcnHeadBtn", title: h.text, text: h.text });
          b.addEventListener("click", () => void onAction({ type: "goHeading", path: st.current.path, text: h.text }));
          li.append(b);
          tree.append(li);
        }
        inside.append(tree);
      } else {
        inside.append(el("p", { class: "dcnHint", text: "No headings in this note yet." }));
      }
      wrap.append(map, inside);
      stage.append(wrap);
    }
    function renderPdfStructure(st) {
      const wrap = el("div", { class: "dcnStruct dcnStruct--pdf" });
      const pane = el("section", { class: "dcnMap" });
      const chapter = st.pdf || { mode: "empty", breadcrumb: [], children: [], currentId: null };
      pane.append(el("div", { class: "dcnMapLabel", text: chapter.mode === "pages" ? "Pages" : "Chapters" }));
      if (chapter.mode === "pdf-outline" && (chapter.breadcrumb.length || outlineFocusId)) {
        const crumb = el("div", { class: "dcnOutlineCrumb" });
        const top = el("button", { type: "button", class: "dcnLink", text: "Top" });
        top.addEventListener("click", () => {
          outlineFocusId = null;
          refresh();
        });
        crumb.append(top);
        if (outlineFocusId) {
          const up = el("button", { type: "button", class: "dcnLink", text: "Up" });
          up.addEventListener("click", () => {
            outlineFocusId = outlineParentFocusId(lastSnap.outlineItems || [], outlineFocusId);
            refresh();
          });
          crumb.append(up);
        }
        for (const c of chapter.breadcrumb) crumb.append(el("span", { class: "dcnOutlineSeg", text: c.title }));
        pane.append(crumb);
      }
      if (!chapter.children.length) {
        pane.append(el("p", { class: "dcnHint", text: "This PDF has no bookmarks or pages to list." }));
      } else {
        const list = el("ol", { class: "dcnChapters" });
        chapter.children.forEach((child, i) => {
          const li = el("li", { class: child.id === chapter.currentId ? "is-current" : "" });
          const b = el("button", { type: "button", class: "dcnChapter", title: child.title });
          b.append(el("span", { class: "dcnChapterNum", text: String(i + 1) }), el("span", { class: "dcnChapterTitle", text: child.title }));
          if (child.hasChildren) b.append(icon("chevron", 12));
          if (child.page) b.append(el("span", { class: "dcnChapterPage", text: `p.${child.page}` }));
          b.addEventListener("click", () => {
            if (child.kind === "bookmark" && child.hasChildren) {
              outlineFocusId = child.id;
              refresh();
            }
            void onAction({ type: "goPage", page: child.page, bookmarkId: child.kind === "bookmark" ? child.id : "" });
          });
          li.append(b);
          list.append(li);
        });
        pane.append(list);
      }
      const info = el(
        "section",
        { class: "dcnInside" },
        el("div", { class: "dcnMapLabel", text: "This PDF" }),
        el("div", { class: "dcnInsideHead" }, icon("pdf", 16), el("span", { class: "dcnInsideTitle", text: st.current.name || "PDF" })),
        el("div", { class: "dcnPosCount", text: st.pageCount ? `Page ${st.currentPage} of ${st.pageCount}` : "" })
      );
      wrap.append(pane, info);
      stage.append(wrap);
    }
    function searching() {
      return typeof searchAll === "function" && ui.query.trim().length > 0;
    }
    function clearSearch() {
      searchSeq += 1;
      clearTimeout(insideTimer);
      ui.query = "";
      searchInput.value = "";
      sr.q = "";
      sr.names = [];
      sr.inside = [];
      sr.busy = false;
      sr.insideBusy = false;
    }
    function runSearch() {
      const q = ui.query.trim();
      const my = searchSeq += 1;
      clearTimeout(insideTimer);
      if (!q) return;
      sr.q = q;
      sr.busy = true;
      Promise.resolve().then(() => searchAll(q)).then((rows) => {
        if (my !== searchSeq) return;
        sr.names = Array.isArray(rows) ? rows : [];
        sr.busy = false;
        restage();
      }).catch(() => {
        if (my !== searchSeq) return;
        sr.busy = false;
        restage();
      });
      if (typeof searchInside === "function" && q.length >= 3) {
        sr.insideBusy = true;
        insideTimer = setTimeout(() => {
          Promise.resolve().then(() => searchInside(q)).then((rows) => {
            if (my !== searchSeq) return;
            sr.inside = Array.isArray(rows) ? rows : [];
            sr.insideBusy = false;
            restage();
          }).catch(() => {
            if (my !== searchSeq) return;
            sr.insideBusy = false;
            restage();
          });
        }, 220);
      } else {
        sr.inside = [];
        sr.insideBusy = false;
      }
    }
    function hitDragPayload(r) {
      if (r.type === "recent" && r.recent) {
        const x = r.recent;
        return { kind: "recent", sourcePath: x.sourcePath || "", fileHandleKey: x.fileHandleKey || "", docId: x.docId || "", fingerprint: x.fingerprint || "", name: r.name };
      }
      return r.path ? { kind: "chapter-file", sourcePath: r.path, name: r.name } : null;
    }
    function searchRow(r) {
      const kindIcon = r.type === "folder" ? "folder" : r.isPdf ? "pdf" : "note";
      const row = el("div", { class: `dcnHit dcnHit--${r.type}`, role: "listitem", tabindex: "0" });
      const tile = el("span", { class: "dcnHitIcon" }, icon(kindIcon, 18));
      const body = el("span", { class: "dcnHitBody" });
      body.append(el("span", { class: "dcnHitTitle", text: r.label || r.name }));
      if (r.type === "hit" && r.segments?.length) {
        body.append(el("span", { class: "dcnHitSnippet" }, ...r.segments.map((s) => s.hit ? el("mark", { text: s.text }) : s.text)));
      }
      const where = r.type === "hit" ? `${r.sub}${r.page ? ` \xB7 ${r.isNote ? "line" : "page"} ${r.page}` : ""}${r.more ? ` \xB7 +${r.more} more` : ""}` : r.sub;
      if (where) body.append(el("span", { class: "dcnHitSub", text: where }));
      row.append(tile, body);
      const go = () => {
        if (r.type === "folder") {
          clearSearch();
          ui.show = "folder";
          ui.folderRel = r.rel || "";
          ui.folderRootId = r.rootId || "";
          ui.tag = "";
          saveUi(ui);
          refresh();
        } else if (r.type === "recent") void onAction({ type: "openRecent", item: r.recent });
        else if (r.path) void onAction({ type: "openPath", path: r.path, name: r.name, page: r.page || 0 });
      };
      row.addEventListener("click", go);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          go();
        }
      });
      const payload = hitDragPayload(r);
      if (payload) {
        row.draggable = true;
        row.addEventListener("dragstart", (e) => {
          dragging = true;
          clearLeave();
          writeDocChromeDrag(e.dataTransfer, payload, r.name);
          void onAction({ type: "dragStart" });
        });
        row.addEventListener("dragend", endDrag);
      }
      return row;
    }
    function renderSearch() {
      const wrap = el("div", { class: "dcnSearchResults" });
      const section = (title, rows, busy) => {
        const head = el("div", { class: "dcnSearchHead" }, el("span", { text: title }), busy ? el("span", { class: "dcnSearching", text: "searching\u2026" }) : el("span", { class: "dcnSearchCount", text: String(rows.length) }));
        const list = el("div", { class: "dcnHits", role: "list" });
        rows.forEach((r) => list.append(searchRow(r)));
        wrap.append(head, list);
      };
      if (sr.names.length || sr.busy) section("Files & folders", sr.names, sr.busy && !sr.names.length);
      if (sr.inside.length || sr.insideBusy) section("Inside documents", sr.inside, sr.insideBusy && !sr.inside.length);
      if (!sr.names.length && !sr.inside.length && !sr.busy && !sr.insideBusy) {
        wrap.append(el("div", { class: "dcnEmpty" }, icon("search", 26), el("p", { text: `Nothing found for \u201C${ui.query.trim()}\u201D.` })));
      }
      stage.append(wrap);
    }
    closeBtn.addEventListener("click", () => setOpen(false));
    searchInput.addEventListener("input", () => {
      ui.query = searchInput.value;
      if (searching()) runSearch();
      restage();
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && searchInput.value) {
        e.preventDefault();
        e.stopPropagation();
        clearSearch();
        restage();
      }
    });
    trigger.addEventListener("pointerenter", () => {
      clearLeave();
      setOpen(true);
    });
    trigger.addEventListener("pointerleave", () => scheduleClose());
    trigger.addEventListener("click", (e) => {
      e.preventDefault();
      setOpen(!open);
    });
    sheet.addEventListener("pointerenter", () => clearLeave());
    sheet.addEventListener("pointerleave", () => scheduleClose(dragging ? DRAG_LEAVE_GRACE_MS : LEAVE_MS));
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.key === "O" || e.key === "o")) {
        e.preventDefault();
        setOpen(!open);
        return;
      }
      if (open && e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && document.activeElement !== searchInput) {
        const t = e.target;
        if (!(t instanceof HTMLElement) || !(t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) {
          e.preventDefault();
          searchInput.focus();
          return;
        }
      }
      if (e.key === "Escape" && open && !e.defaultPrevented) {
        e.preventDefault();
        setOpen(false);
      }
    });
    const dropEl = dropRoot || document.getElementById("viewer") || document.body;
    dropEl.addEventListener("dragover", (e) => {
      if (![...e.dataTransfer.types].includes(DOC_CHROME_DRAG_MIME)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDropHighlight(true);
    });
    dropEl.addEventListener("dragleave", (e) => {
      if (e.target === dropEl) setDropHighlight(false);
    });
    dropEl.addEventListener("drop", (e) => {
      const payload = readDocChromeDrag(e.dataTransfer);
      if (!payload) return;
      e.preventDefault();
      setDropHighlight(false);
      dragging = false;
      void onAction({ type: "dropSplit", payload });
    });
    return {
      open: () => setOpen(true),
      close: () => setOpen(false),
      toggle: () => setOpen(!open),
      refresh,
      isOpen: () => open,
      get outlineFocusId() {
        return outlineFocusId;
      }
    };
  }
  function el(tag, attrs = {}, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "text") node.textContent = v;
      else if (k === "class") node.className = v;
      else if (v === false || v == null) continue;
      else if (v === true) node.setAttribute(k, "");
      else node.setAttribute(k, String(v));
    }
    for (const kid of kids) {
      if (kid == null || kid === false) continue;
      node.append(kid);
    }
    return node;
  }
  var LEAVE_MS, DRAG_LEAVE_GRACE_MS, HIDE_MS, UI_KEY, ICONS;
  var init_docChromeNavPanel = __esm({
    "js/docChromeNavPanel.js"() {
      init_docChromeNavChapters();
      init_docChromeNavDrag();
      init_docChromeNavBrowse();
      LEAVE_MS = 280;
      DRAG_LEAVE_GRACE_MS = 1200;
      HIDE_MS = 240;
      UI_KEY = "kula.docChromeNav.ui.v1";
      ICONS = {
        open: '<rect x="3" y="7" width="13" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-3"/>',
        recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
        pinned: '<path d="M9 4h6l-1 6 3 3H7l3-3-1-6z"/><path d="M12 13v7"/>',
        folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
        structure: '<rect x="9" y="3" width="6" height="5" rx="1.2"/><rect x="3" y="16" width="6" height="5" rx="1.2"/><rect x="15" y="16" width="6" height="5" rx="1.2"/><path d="M12 8v4M6 16v-4h12v4"/>',
        cards: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
        list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
        details: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M9 9v11"/>',
        note: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
        pdf: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/><path d="M9 15.5h6M9 18h4"/>',
        file: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5"/>',
        dir: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>',
        chevron: '<path d="M9 6l6 6-6 6"/>',
        up: '<path d="M6 15l6-6 6 6"/>',
        back: '<path d="M15 6l-6 6 6 6"/>',
        search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
        close: '<path d="M6 6l12 12M18 6L6 18"/>',
        sort: '<path d="M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3"/>',
        diamond: '<path d="M12 3l7.5 9-7.5 9-7.5-9z"/>',
        here: '<circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="8" opacity=".45"/>'
      };
    }
  });

  // sandbox/dcn-preview/entry.js
  var require_entry = __commonJS({
    "sandbox/dcn-preview/entry.js"() {
      init_docChromeNavPanel();
      var DAY2 = 864e5;
      var now = Date.now();
      var base = "C:/Users/Rohan Waghray/Organized/Medical School/Course Materials/Micro/Exam 4/";
      var chNames = ["Oral Normal Flora and the Caries to Periodontal Disease Spectrum", "Deep Oral Space Infections \u2014 Actinomycosis and Ludwig's Angina", "Oral Candidiasis (Thrush) and Dental Stomatitis", "Oral Herpesviruses \u2014 Latency and Age-Dependent Manifestations", "Mumps", "Herpangina vs Hand-Foot-Mouth Disease (Enteroviruses)", "Conjunctivitis \u2014 Bacterial vs Viral, by Age and Mechanism", "Ophthalmia Neonatorum \u2014 Gonococcal, Chlamydial, and Herpetic", "Trachoma and Chlamydial Inclusion Conjunctivitis", "Blepharitis, Dacryocystitis, and Their Complications", "Keratitis \u2014 Bacterial, Viral, and the Emergency Framework", "Uveitis \u2014 Anterior vs Posterior, Infectious vs Autoimmune Causes"];
      var tagsFor2 = (i) => i < 5 ? ["oral", "micro"] : i < 10 ? ["eye", "micro"] : ["respiratory", "micro"];
      var files = [
        { name: "Exam 4 Study Journey.md", rel: "x/Exam 4 Study Journey.md", path: base + "Exam 4 Study Journey.md", mtime: now - 36e5, tags: ["micro", "exam-4", "index"] },
        ...chNames.map((n, i) => ({ name: n + ".md", rel: "x/" + n + ".md", path: base + n + ".md", mtime: now - (i + 1) * DAY2 * 1.3, tags: tagsFor2(i) })),
        { name: "Exam 4 Practice Questions.pdf", rel: "x/q.pdf", path: base + "Exam 4 Practice Questions.pdf", mtime: now - 9 * DAY2, tags: [] },
        { name: "L41 - Oral Infections.pdf", rel: "x/l41.pdf", path: base + "L41 - Oral Infections.pdf", mtime: now - 20 * DAY2, tags: [] }
      ];
      var trail = [{ name: "Organized", rel: "" }, { name: "Medical School", rel: "Medical School" }, { name: "Course Materials", rel: "Medical School/Course Materials" }, { name: "Micro", rel: "Medical School/Course Materials/Micro" }, { name: "Exam 4", rel: "Medical School/Course Materials/Micro/Exam 4" }];
      var cur = base + chNames[1] + ".md";
      var snap = () => ({
        surface: "note",
        shownId: "t4",
        openTabs: ["Exam 7 Practice Questions.md", "Enteric adenoviruses.md", "Exam 7 Study Journey.md", "Exam 4 Study Journey.md"].map((n, i) => ({ id: "t" + (i + 1), name: n, kind: "note", sourcePath: "C:/v/" + n, active: i === 3, dirty: i === 1, pinned: i === 2 })),
        recents: ["Norovirus \u2014 outbreak virus with 10-virion dose and vomiting.md", "Rotavirus \u2014 the dsRNA virus behind severe infant diarrhea.md", "Enterobius vermicularis \u2014 pinworm.md", "EPEC \u2014 pedestal formation and brush-border destruction.md", "Giardia lamblia \u2014 the small-intestine parasite that causes greasy diarrhea.md", "Epidemiology Core Vocabulary and Herd Immunity Thresholds.md"].map((n, i) => ({ pdfName: n, sourcePath: "C:/v/" + n, docId: "d" + i, fingerprint: "f" + i, lastOpenedAt: new Date(now - (i * 0.7 + 0.1) * DAY2).toISOString() })),
        noteCurrentPath: cur,
        binder: { indexPath: base + "Exam 4 Study Journey.md", indexName: "Exam 4 Study Journey", chapters: chNames.map((n) => ({ path: base + n + ".md", name: n + ".md" })) },
        browse: { rootId: "r", trail, files, dirs: [], current: { name: chNames[1] + ".md", path: cur, tags: ["oral", "micro"], headings: [
          { level: 1, text: chNames[1] },
          { level: 2, text: "Why it matters" },
          { level: 2, text: "Actinomycosis \u2014 the sulfur-granule infection" },
          { level: 3, text: "Presentation" },
          { level: 3, text: "Diagnosis and treatment" },
          { level: 2, text: "Ludwig's angina \u2014 the airway emergency" },
          { level: 3, text: "Spaces involved" },
          { level: 3, text: "Management" },
          { level: 2, text: "Compare and contrast" }
        ] }, tagsByPath: {} },
        continueTarget: null
      });
      var folders = {
        "Medical School/Course Materials/Micro": { trail: trail.slice(0, 4), dirs: ["Exam 1", "Exam 2", "Exam 3", "Exam 4", "Exam 5"].map((n) => ({ name: n, rel: "Medical School/Course Materials/Micro/" + n })), files: [{ name: "Micro Syllabus.pdf", rel: "s", path: "C:/v/Micro Syllabus.pdf", mtime: now - 60 * DAY2, tags: [] }] }
      };
      var panel = createDocChromeNavPanel({
        mount: document.getElementById("docChromeNavHost"),
        trigger: document.getElementById("docChromeNavTrigger"),
        getSnapshot: snap,
        getFolder: (rel) => folders[rel] || (rel === trail[4].rel ? { trail, files, dirs: [] } : { trail: trail.slice(0, trail.findIndex((t) => t.rel === rel) + 1), files: [], dirs: [] }),
        getTrail: () => ({ rootId: "r", trail }),
        searchAll: async (q) => {
          const all = [
            ...files.map((f) => ({ type: "file", name: f.name, label: f.name.replace(/\.(md|pdf)$/, ""), sub: "Organized / Medical School / Micro / Exam 4", rootId: "r", rel: f.rel, isNote: f.name.endsWith(".md"), isPdf: f.name.endsWith(".pdf"), path: f.path })),
            { type: "folder", name: "Exam 7", label: "Exam 7", sub: "Organized / Medical School / Micro \xB7 14 notes", rootId: "r", rel: "Medical School/Course Materials/Micro/Exam 7" },
            { type: "file", name: "Mumps Case Review.md", label: "Mumps Case Review", sub: "Organized / Peds / Cases", rootId: "r", rel: "Peds/Cases/Mumps.md", isNote: true, path: "C:/v/Peds/Cases/Mumps.md" }
          ];
          return all.filter((r) => r.name.toLowerCase().includes(q.toLowerCase())).slice(0, 12);
        },
        searchInside: async (q) => [{ type: "hit", name: "Exam 4 Study Journey.md", label: "Exam 4 Study Journey", sub: "Organized / Medical School / Micro / Exam 4", rootId: "r", rel: "x", isNote: true, page: 42, more: 2, path: base + "Exam 4 Study Journey.md", segments: [{ text: "\u2026parotitis from ", hit: false }, { text: q, hit: true }, { text: " virus with orchitis in post-pubertal males\u2026", hit: false }] }],
        onAction: (a) => {
          console.log("action", JSON.stringify(a));
          window.__last = a;
          (window.__log = window.__log || []).push(a);
        },
        paintTabPreview: (el2) => {
          el2.textContent = "MD";
        }
      });
      window.__panel = panel;
    }
  });
  require_entry();
})();
