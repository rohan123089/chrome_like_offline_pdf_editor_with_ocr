/**
 * Documents drawer: a structured browser for open tabs, Recents, the current folder, and a
 * Structure map of the open document. Tab open/switch/close/pin stay in docTabs — this is only the UI.
 *
 * Left rail  : SHOW (Open / Recent / Pinned / Folder / Structure) and VIEW (cards / list / details)
 * Main column: breadcrumb → tag chips → the list (or the Structure map)
 */

import { showMenu, isMenuOpen } from "./home/homeView.js";
import { outlineParentFocusId } from "./core/docChromeNavChapters.js";
import {
  DOC_CHROME_DRAG_MIME,
  readDocChromeDrag,
  writeDocChromeDrag,
} from "./core/docChromeNavDrag.js";
import {
  NAV_SHOWS,
  NAV_VIEWS,
  buildBrowseModel,
  collapseTrail,
} from "./core/docChromeNavBrowse.js";

const LEAVE_MS = 280;
const DRAG_LEAVE_GRACE_MS = 1200;
const HIDE_MS = 240; // keep in step with the close transition in CSS
const UI_KEY = "kula.docChromeNav.ui.v1";

const ICONS = {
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
  here: '<circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="8" opacity=".45"/>',
};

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
    /* defaults */
  }
  return ui;
}

function saveUi(ui) {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({ show: ui.show, view: ui.view, sort: ui.sort }));
  } catch {
    /* per-viewer convenience only */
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
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  const d = new Date(t);
  const sod = new Date(now);
  sod.setHours(0, 0, 0, 0);
  if (t >= sod.getTime()) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 7 * 86_400_000) return `${Math.max(1, Math.round(diff / 86_400_000))}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.getFullYear() === sod.getFullYear() ? undefined : "numeric" });
}

/**
 * @param {{
 *   mount: HTMLElement,
 *   trigger: HTMLElement,
 *   getSnapshot: () => object,
 *   onAction: (action: object) => void | Promise<void>,
 *   paintTabPreview?: (el: HTMLElement, tab: object) => void,
 *   paintItemPreview?: (el: HTMLElement, item: object) => void,
 *   getFolder?: (rel: string, rootId?: string) => ({ trail: Array, files: Array, dirs: Array }|null),
 *   getTrail?: () => { rootId?: string, trail: Array<{name:string, rel:string}> },
 *   searchAll?: (query: string) => Promise<object[]>|object[],
 *   searchInside?: (query: string) => Promise<object[]>|object[],
 *   dropRoot?: HTMLElement|null,
 * }} deps
 */
export function createDocChromeNavPanel(deps) {
  const { mount, trigger, getSnapshot, onAction, paintTabPreview, paintItemPreview, getFolder, getTrail, searchAll, searchInside, dropRoot, getFileActions, getDropContext, getLinks, prefetch, resolveDrop, canDropOther } = deps;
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
  let dragLabel = "";
  let dragZone = "right";
  let dragMode = "single";
  let dragFrame = 0;
  let outlineFocusId = null;
  let dropHighlight = false;
  let lastSnap = {};

  /* ---------- shell ---------- */
  const sheet = el("div", {
    class: "docChromeNavSheet",
    id: "docChromeNavSheet",
    role: "dialog",
    "aria-label": "Documents",
    hidden: true,
  });
  const rail = el("nav", { class: "dcnRail", "aria-label": "Show and view" });
  const main = el("div", { class: "dcnMain" });
  const crumbRow = el("div", { class: "dcnTop" });
  const titleEl = el("div", { class: "dcnTitle", text: "Documents" });
  const pathBar = el("nav", { class: "dcnPathBar", "aria-label": "Location", hidden: true });
  const searchWrap = el("label", { class: "dcnSearch" });
  const searchInput = el("input", {
    type: "search",
    placeholder: typeof searchAll === "function" ? "Search everywhere…" : "Filter…",
    "aria-label": "Search documents",
    autocomplete: "off",
    spellcheck: "false",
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

  /* ---------- open / close ---------- */
  function clearLeave() {
    if (leaveTimer) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
    }
  }

  function overlayOpen() {
    // Right-click menus and Move-to pickers mount on document.body, outside the sheet.
    // The quick-open overlay stays mounted (hidden) after first use: only a visible one counts.
    return isMenuOpen() || Boolean(document.querySelector(".homeQO:not(.hidden)"));
  }

  function scheduleClose(ms = LEAVE_MS) {
    clearLeave();
    leaveTimer = setTimeout(() => {
      leaveTimer = 0;
      if (dragging || overlayOpen()) return;
      if (sheet.contains(document.activeElement) && document.activeElement === searchInput) return;
      setOpen(false);
    }, ms);
  }

  /** Keep the drawer up while a body-mounted menu/dialog is open; resume leave-to-close after it goes. */
  function holdOpenWhile(node) {
    if (!node) return;
    clearLeave();
    const done = () => {
      obs.disconnect();
      if (!open) return;
      if (sheet.matches(":hover") || trigger.matches(":hover") || overlayOpen()) return;
      scheduleClose();
    };
    const obs = new MutationObserver(() => {
      if (!node.isConnected) done();
    });
    obs.observe(document.body, { childList: true });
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
        void sheet.offsetWidth; // commit the closed styles so the open transition runs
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

  /* ---------- model ---------- */
  function currentListing() {
    if (ui.folderRel == null || typeof getFolder !== "function") return null;
    try {
      return getFolder(ui.folderRel, ui.folderRootId || undefined) || null;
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
      { show: ui.show, tag: ui.tag, query: ui.query, sort: ui.sort, listing },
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
    // Re-render only the parts that depend on filters — keeps the search box focused.
    const model = buildModel();
    renderRail(model);
    renderTags(model);
    renderStage(model, { animate: false });
  }

  /* ---------- rail ---------- */
  function railButton(group, id, label, hint, count, active, onClick, disabled = false) {
    const btn = el("button", {
      type: "button",
      class: `dcnRailBtn${active ? " is-active" : ""}`,
      title: hint,
      "aria-label": label,
      "aria-pressed": active ? "true" : "false",
      "data-group": group,
      "data-id": id,
      disabled,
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
        }),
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
        }, !isList),
      );
    }
    rail.append(showGroup, viewGroup);
  }

  /* ---------- location bar (bottom-left of the page) ---------- */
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
        const more = el("button", { type: "button", class: "dcnCrumbSeg dcnCrumbMore", title: seg.hidden.map((h) => h.name).join(" › "), "aria-label": "Show hidden folders", text: "…" });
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

  /* ---------- tag chips ---------- */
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
    const sortLabel = ui.sort === "name" ? "A–Z" : ui.sort === "time" ? "Newest" : "Auto";
    const sortBtn = el("button", { type: "button", class: "dcnSortBtn", title: "Sort: Auto → A–Z → Newest", "aria-label": `Sort: ${sortLabel}` });
    sortBtn.append(icon("sort", 14), el("span", { text: sortLabel }));
    sortBtn.addEventListener("click", () => {
      ui.sort = ui.sort === "auto" ? "name" : ui.sort === "name" ? "time" : "auto";
      saveUi(ui);
      restage();
    });
    tagRow.append(list, sortBtn);
  }

  /* ---------- stage ---------- */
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
    const msg = filtered
      ? "Nothing matches that filter."
      : model.show === "open"
        ? "No open documents."
        : model.show === "pinned"
          ? "Nothing pinned yet. Right-click a tab card to pin it."
          : model.show === "recent"
            ? "Nothing in Recents yet."
            : "This folder is empty, or hasn't been scanned yet.";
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
      const head = el("div", { class: "dcnRow dcnRow--head", role: "row" },
        el("span", { text: "Name" }),
        el("span", { text: "Modified" }),
        el("span", { text: "Tags" }),
        el("span", { text: "Type" }),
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
      title: it.path || it.name,
    });
    const when = whenLabel(it.mtime);

    if (view === "cards") {
      const tile = el("div", { class: "dcnTile" });
      if (it.kind !== "dir") {
        try {
          if (paintItemPreview) paintItemPreview(tile, it);
          else if (it.kind === "tab" && paintTabPreview) paintTabPreview(tile, it.tab);
        } catch {
          /* host paint is best-effort */
        }
      }
      if (!tile.querySelector("img, canvas, .dcnIcon")) {
        tile.replaceChildren(icon(it.type, 30));
      }
      const flags = el("span", { class: "dcnFlags" });
      if (it.dirty) flags.append(el("span", { class: "dcnDot", title: "Unsaved changes" }));
      if (it.pinned) flags.append(icon("pinned", 12));
      tile.append(flags);
      row.append(tile, el("div", { class: "dcnName", text: it.name }));
      const meta = el("div", { class: "dcnMeta" }, el("span", { text: typeLabel(it) }));
      if (when) meta.append(el("span", { class: "dcnMetaDot", text: "·" }), el("span", { text: when }));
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
      row.append(name, el("span", { class: "dcnCell dcnWhen", text: when || "—" }), el("span", { class: "dcnCell" }, tagPills(it.tags, 3)), el("span", { class: "dcnCell dcnKind", text: typeLabel(it) }));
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
    // Start reading the file as the pointer settles on it, so the click finds it already loaded.
    const warmPath = it.kind === "recent" ? it.recent?.sourcePath || "" : it.kind === "file" ? it.path || "" : "";
    if (warmPath && typeof prefetch === "function") {
      let warmTimer = 0;
      row.addEventListener("pointerenter", () => {
        clearTimeout(warmTimer);
        warmTimer = setTimeout(() => prefetch(warmPath), 90);
      });
      row.addEventListener("pointerleave", () => clearTimeout(warmTimer));
      row.addEventListener("pointerdown", () => {
        clearTimeout(warmTimer);
        prefetch(warmPath);
      });
    }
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
    row.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      showItemMenu({ x: e.clientX, y: e.clientY }, it, activate);
    });
    wireDrag(row, it);
    return row;
  }

  /** Right-click menu for any row in the drawer (tab, recent, file, folder). */
  function showItemMenu(point, it, activate) {
    const path = it.kind === "recent" ? it.recent?.sourcePath || "" : it.path || "";
    const api = window.electronAPI;
    const base = String(it.fileName || it.name || "").replace(/\.[^./\\]+$/, "");
    const copy = (text) => {
      try {
        void navigator.clipboard?.writeText(text);
      } catch {
        /* clipboard unavailable */
      }
    };
    const items = [];
    items.push({ label: it.kind === "dir" ? "Open folder" : "Open", icon: it.kind === "dir" ? "folder" : "doc", hint: "Enter", onClick: activate });
    if (it.kind !== "dir") {
      items.push({ label: "Open in split", icon: "doc", title: "Open beside the current document", onClick: () => void onAction({ type: "dropSplit", payload: dragPayload(it) }) });
    }
    if (it.kind === "tab") {
      items.push({ label: it.pinned ? "Unpin tab" : "Pin tab", icon: "doc", onClick: () => void onAction({ type: "togglePin", tabId: it.tab.id }) });
      items.push({ label: "Close tab", icon: "doc", onClick: () => void onAction({ type: "closeTab", tabId: it.tab.id }) });
    }
    if (path || it.kind !== "dir") items.push({ divider: true });
    if (path && api?.showInFolder) items.push({ label: "Show in Explorer", icon: "folder", onClick: () => void api.showInFolder(path) });
    if (path && api?.openPathDefault && it.kind !== "dir") items.push({ label: "Open in default app", icon: "external", onClick: () => void api.openPathDefault(path) });
    if (path) items.push({ label: "Copy path", icon: "doc", onClick: () => copy(path) });
    // Notes link without ".md"; PDFs and other files need their extension to resolve.
    const linkName = /\.md$/i.test(String(it.fileName || it.name || "")) ? base : String(it.fileName || it.name || "");
    if (it.kind !== "dir" && linkName) items.push({ label: "Copy [[link]]", icon: "doc", onClick: () => copy(`[[${linkName}]]`) });
    // File operations go through Home (same confirms, Recycle Bin, open tabs follow renames).
    const ops = path && it.kind !== "tab" && it.kind !== "recent" ? getFileActions?.(path, { isDir: it.kind === "dir" }) : null;
    if (ops) {
      const run = (fn) => () => {
        setOpen(false);
        void Promise.resolve(fn()).then(() => onAction({ type: "filesChanged" }));
      };
      items.push({ divider: true });
      if (ops.newFolder) items.push({ label: "New folder inside…", icon: "folder", onClick: run(ops.newFolder) });
      if (ops.rename) items.push({ label: "Rename…", icon: "doc", onClick: run(ops.rename) });
      if (ops.duplicate) items.push({ label: "Duplicate", icon: "doc", onClick: run(ops.duplicate) });
      if (ops.move) items.push({ label: "Move to…", icon: "folder", onClick: run(ops.move) });
      if (ops.remove) items.push({ label: "Delete", icon: "trash", danger: true, title: "Moves to the Recycle Bin", onClick: run(ops.remove) });
    }
    const menu = showMenu(point, items.filter((x, i, a) => !(x.divider && (i === a.length - 1 || i === 0))));
    holdOpenWhile(menu);
  }

  /** What dragging this row carries; "Open in split" sends the same thing. */
  function dragPayload(it) {
    if (it.kind === "tab") return { kind: "tab", tabId: it.tab.id, key: it.tab.key || "", sourcePath: it.path, name: it.fileName };
    if (it.kind === "recent") {
      const r = it.recent;
      return {
        kind: "recent",
        sourcePath: r.sourcePath || "",
        fileHandleKey: r.fileHandleKey || "",
        docId: r.docId || "",
        fingerprint: r.fingerprint || "",
        name: it.fileName,
      };
    }
    return { kind: "chapter-file", sourcePath: it.path, name: it.fileName };
  }

  function beginDrag(e, payload, label) {
    dragging = true;
    dragLabel = String(label || payload?.name || "Document").replace(/\.[^./\\]+$/, "");
    clearLeave();
    writeDocChromeDrag(e.dataTransfer, payload, label);
    void onAction({ type: "dragStart" });
    cancelAnimationFrame(dragFrame);
    // Defer retracting the sheet one frame so the browser captures the native drag image first.
    dragFrame = requestAnimationFrame(() => {
      dragFrame = 0;
      if (!dragging) return;
      document.body.classList.add("docChromeNavDragging");
      showDropOverlay();
    });
  }

  function wireDrag(row, it) {
    if (it.kind === "dir") return;
    row.addEventListener("dragstart", (e) => beginDrag(e, dragPayload(it), it.fileName));
    row.addEventListener("dragend", () => endDrag(false));
  }

  function endDrag(dropped = false) {
    cancelAnimationFrame(dragFrame);
    dragFrame = 0;
    dragging = false;
    dragLabel = "";
    document.body.classList.remove("docChromeNavDragging");
    hideDropOverlay();
    setDropHighlight(false);
    if (dropped) setOpen(false);
    else scheduleClose(LEAVE_MS);
  }

  /* ---------- links: linked from / links to ---------- */
  let linksState = { key: "", data: null, at: 0, busy: false };

  function linkRow(item, hint) {
    const b = el("button", { type: "button", class: "dcnLinkRow", title: item.context || item.path });
    b.append(icon(/\.pdf$/i.test(item.path || "") ? "pdf" : "note", 14), el("span", { class: "dcnLinkName", text: item.name }));
    if (hint) b.append(el("span", { class: "dcnLinkHint", text: hint }));
    if (typeof prefetch === "function") b.addEventListener("pointerenter", () => prefetch(item.path));
    b.addEventListener("click", () => void onAction({ type: "openPath", path: item.path, name: item.name }));
    if (item.path) {
      b.draggable = true;
      b.addEventListener("dragstart", (e) => beginDrag(e, { kind: "chapter-file", sourcePath: item.path, name: item.name }, item.name));
      b.addEventListener("dragend", () => endDrag(false));
    }
    return b;
  }

  function linksSection(st) {
    if (typeof getLinks !== "function") return null;
    const key = st.current.path || st.current.name || "";
    const sec = el("section", { class: "dcnLinks", "aria-label": "Links" });
    if (linksState.key !== key || (!linksState.busy && Date.now() - linksState.at > 15000)) {
      if (!linksState.busy) {
        const was = linksState.key === key ? linksState.data : null;
        linksState = { key, data: was, at: Date.now(), busy: true };
        Promise.resolve(getLinks())
          .catch(() => null)
          .then((data) => {
            linksState = { key, data: data || { from: [], to: [] }, at: Date.now(), busy: false };
            if (open && ui.show === "structure") refresh();
          });
      }
    }
    const data = linksState.key === key ? linksState.data : null;
    const group = (label, rows, empty) => {
      const g = el("div", { class: "dcnLinkGroup" }, el("div", { class: "dcnMapLabel", text: rows ? `${label} · ${rows.length}` : label }));
      if (!rows) g.append(el("p", { class: "dcnHint", text: "Looking…" }));
      else if (!rows.length) g.append(el("p", { class: "dcnHint", text: empty }));
      else rows.slice(0, 40).forEach((r) => g.append(linkRow(r, r.page ? `p. ${r.page}` : r.line ? `line ${r.line}` : "")));
      return g;
    };
    sec.append(
      group("Linked from", data ? data.from : null, "No note links here yet."),
      group("Links to", data ? data.to : null, st.mode === "pdf" ? "PDFs don't link out." : "This note doesn't link to anything yet."),
    );
    return sec;
  }

  /* ---------- structure map ---------- */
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

    /* folder node */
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
          b.addEventListener("dragstart", (e) => beginDrag(e, { kind: "chapter-file", sourcePath: c.path, name: c.name }, c.name));
          b.addEventListener("dragend", () => endDrag(false));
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
        if (s.path) {
          b.draggable = true;
          b.addEventListener("dragstart", (e) => beginDrag(e, { kind: "chapter-file", sourcePath: s.path, name: s.name }, s.name));
          b.addEventListener("dragend", () => endDrag(false));
        }
        chips.append(b);
      }
      sib.append(chips);
      map.append(sib);
    }

    if (st.backlinks?.length) {
      const back = el("div", { class: "dcnSiblings" }, el("div", { class: "dcnMapLabel", text: `Linked from ${st.backlinks.length}` }));
      const chips = el("div", { class: "dcnSibChips" });
      for (const b of st.backlinks) {
        const chip = el("button", { type: "button", class: "dcnSib", title: b.count > 1 ? `${b.name} (${b.count} links)` : b.name, text: b.name });
        chip.addEventListener("click", () => openNote(b.path, b.name));
        if (b.path) {
          chip.draggable = true;
          chip.addEventListener("dragstart", (e) => beginDrag(e, { kind: "chapter-file", sourcePath: b.path, name: b.name }, b.name));
          chip.addEventListener("dragend", () => endDrag(false));
        }
        chips.append(chip);
      }
      back.append(chips);
      map.append(back);
    }

    /* inside this document */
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
      prev.append(icon("back", 14), el("span", { class: "dcnPosText" }, el("small", { text: "Previous" }), el("span", { text: st.position.prev?.name || "—" })));
      prev.addEventListener("click", () => st.position.prev && openNote(st.position.prev.path, st.position.prev.name));
      const next = el("button", { type: "button", class: "dcnPosBtn dcnPosBtn--next", disabled: !st.position.next });
      next.append(el("span", { class: "dcnPosText" }, el("small", { text: "Next" }), el("span", { text: st.position.next?.name || "—" })), icon("chevron", 14));
      next.addEventListener("click", () => st.position.next && openNote(st.position.next.path, st.position.next.name));
      pos.append(
        el("div", { class: "dcnPosCount", text: st.position.n ? `Chapter ${st.position.n} of ${st.position.total}` : `Index · ${st.position.total} chapters` }),
        el("div", { class: "dcnPosBtns" }, prev, next),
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
    const links = linksSection(st);
    if (links) wrap.append(links);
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
        const b = el("button", { type: "button", class: "dcnChapter", title: child.title, draggable: "true" });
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
        b.addEventListener("dragstart", (e) =>
          beginDrag(
            e,
            {
              kind: "chapter-page",
              page: child.page || undefined,
              bookmarkId: child.kind === "bookmark" ? child.id : "",
              name: child.title,
            },
            child.title,
          ),
        );
        b.addEventListener("dragend", () => endDrag(false));
        li.append(b);
        list.append(li);
      });
      pane.append(list);
    }
    const info = el("section", { class: "dcnInside" },
      el("div", { class: "dcnMapLabel", text: "This PDF" }),
      el("div", { class: "dcnInsideHead" }, icon("pdf", 16), el("span", { class: "dcnInsideTitle", text: st.current.name || "PDF" })),
      el("div", { class: "dcnPosCount", text: st.pageCount ? `Page ${st.currentPage} of ${st.pageCount}` : "" }),
    );
    wrap.append(pane, info);
    const links = linksSection(st);
    if (links) wrap.append(links);
    stage.append(wrap);
  }

  /* ---------- search everywhere ---------- */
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
    const my = (searchSeq += 1);
    clearTimeout(insideTimer);
    if (!q) return;
    sr.q = q;
    sr.busy = true;
    Promise.resolve()
      .then(() => searchAll(q))
      .then((rows) => {
        if (my !== searchSeq) return;
        sr.names = Array.isArray(rows) ? rows : [];
        sr.busy = false;
        restage();
      })
      .catch(() => {
        if (my !== searchSeq) return;
        sr.busy = false;
        restage();
      });
    if (typeof searchInside === "function" && q.length >= 3) {
      sr.insideBusy = true;
      insideTimer = setTimeout(() => {
        Promise.resolve()
          .then(() => searchInside(q))
          .then((rows) => {
            if (my !== searchSeq) return;
            sr.inside = Array.isArray(rows) ? rows : [];
            sr.insideBusy = false;
            restage();
          })
          .catch(() => {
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
      body.append(el("span", { class: "dcnHitSnippet" }, ...r.segments.map((s) => (s.hit ? el("mark", { text: s.text }) : s.text))));
    }
    const where = r.type === "hit" ? `${r.sub}${r.page ? ` · ${r.isNote ? "line" : "page"} ${r.page}` : ""}${r.more ? ` · +${r.more} more` : ""}` : r.sub;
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
      else if (r.path) void onAction({ type: "openPath", path: r.path, name: r.name, page: r.page || 0, term: r.type === "hit" ? sr.q : "" });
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
      row.addEventListener("dragstart", (e) => beginDrag(e, payload, r.name));
      row.addEventListener("dragend", () => endDrag(false));
    }
    return row;
  }

  function renderSearch() {
    const wrap = el("div", { class: "dcnSearchResults" });
    const section = (title, rows, busy) => {
      const head = el("div", { class: "dcnSearchHead" }, el("span", { text: title }), busy ? el("span", { class: "dcnSearching", text: "searching…" }) : el("span", { class: "dcnSearchCount", text: String(rows.length) }));
      const list = el("div", { class: "dcnHits", role: "list" });
      rows.forEach((r) => list.append(searchRow(r)));
      wrap.append(head, list);
    };
    if (sr.names.length || sr.busy) section("Files & folders", sr.names, sr.busy && !sr.names.length);
    if (sr.inside.length || sr.insideBusy) section("Inside documents", sr.inside, sr.insideBusy && !sr.inside.length);
    if (!sr.names.length && !sr.inside.length && !sr.busy && !sr.insideBusy) {
      wrap.append(el("div", { class: "dcnEmpty" }, icon("search", 26), el("p", { text: `Nothing found for “${ui.query.trim()}”.` })));
    }
    stage.append(wrap);
  }

  /* ---------- events ---------- */
  closeBtn.addEventListener("click", () => setOpen(false));
  document.addEventListener("pointerdown", (e) => {
    if (!open || overlayOpen()) return;
    const t = e.target;
    if (t instanceof Node && (sheet.contains(t) || trigger?.contains(t))) return;
    setOpen(false);
  });
  // Esc closes the open sheet (a first Esc in a filled search box only clears the search).
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !open || overlayOpen() || e.defaultPrevented) return;
      if (e.target === searchInput && searchInput.value) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    },
    true,
  );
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
    // Ctrl/Cmd+Shift+O — not Ctrl+=/+ (browser/PDF zoom) or Ctrl+\ (split).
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
      // First Esc dismisses an open right-click menu; a second Esc closes the drawer.
      if (overlayOpen()) return;
      e.preventDefault();
      setOpen(false);
    }
  });

  /* ---------- split / replace drop overlay ---------- */
  const dropOverlay = el("div", { class: "splitDropOverlay", id: "splitDropOverlay", hidden: true, "aria-hidden": "true" });
  const dropZoneLeft = el("div", { class: "splitDropZone splitDropZone--left", "data-zone": "left" });
  const dropZoneCenter = el("div", { class: "splitDropZone splitDropZone--center", "data-zone": "center" });
  const dropZoneRight = el("div", { class: "splitDropZone splitDropZone--right", "data-zone": "right" });
  dropOverlay.append(dropZoneLeft, dropZoneCenter, dropZoneRight);
  document.body.append(dropOverlay);

  function setZoneContent(zoneEl, title, sub = "") {
    zoneEl.replaceChildren(
      el("span", { class: "splitDropTitle", text: title }),
      sub ? el("span", { class: "splitDropSub", text: sub }) : null,
    );
  }

  function resolveOverlayZone(clientX, clientY) {
    const r = dropOverlay.getBoundingClientRect();
    if (!r.width || !r.height) return dragMode === "home" ? "center" : "right";
    const fx = (clientX - r.left) / r.width;
    const fy = clientY - r.top;
    if (dragMode === "home") return "center";
    if (dragMode === "split") {
      if (fy <= 76 && fx >= 0.3 && fx <= 0.7) return "center";
      return fx < 0.5 ? "left" : "right";
    }
    if (fx < 0.28) return "left";
    if (fx > 0.72) return "right";
    return "center";
  }

  function setActiveDropZone(zone) {
    dragZone = zone;
    dropZoneLeft.classList.toggle("is-hot", zone === "left");
    dropZoneCenter.classList.toggle("is-hot", zone === "center");
    dropZoneRight.classList.toggle("is-hot", zone === "right");
  }

  function showDropOverlay() {
    const ctx = (typeof getDropContext === "function" ? getDropContext() : null) || {};
    dragMode = ctx.mode === "home" || ctx.mode === "split" ? ctx.mode : "single";
    dropOverlay.dataset.mode = dragMode;
    const ws = document.getElementById("workspace");
    const r = ws?.getBoundingClientRect?.();
    if (r && r.width > 80 && r.height > 80) {
      dropOverlay.style.left = `${Math.round(r.left)}px`;
      dropOverlay.style.top = `${Math.round(r.top)}px`;
      dropOverlay.style.width = `${Math.round(r.width)}px`;
      dropOverlay.style.height = `${Math.round(r.height)}px`;
    } else {
      dropOverlay.style.left = "0px";
      dropOverlay.style.top = "0px";
      dropOverlay.style.width = "100vw";
      dropOverlay.style.height = "100vh";
    }
    const name = dragLabel || "Document";
    if (dragMode === "home") {
      setZoneContent(dropZoneCenter, `Open ${name}`, "Full screen");
      dropZoneLeft.hidden = true;
      dropZoneRight.hidden = true;
      dropZoneCenter.hidden = false;
      setActiveDropZone("center");
    } else if (dragMode === "split") {
      setZoneContent(dropZoneLeft, "Replace left", ctx.leftName || "");
      setZoneContent(dropZoneCenter, "Open full screen", name);
      setZoneContent(dropZoneRight, "Replace right", ctx.rightName || "");
      dropZoneLeft.hidden = false;
      dropZoneCenter.hidden = false;
      dropZoneRight.hidden = false;
      setActiveDropZone("right");
    } else {
      setZoneContent(dropZoneLeft, "Split left", name);
      setZoneContent(dropZoneCenter, "Replace screen", name);
      setZoneContent(dropZoneRight, "Split right", name);
      dropZoneLeft.hidden = false;
      dropZoneCenter.hidden = false;
      dropZoneRight.hidden = false;
      setActiveDropZone("right");
    }
    dropOverlay.hidden = false;
    void dropOverlay.offsetWidth;
    dropOverlay.classList.add("is-visible");
  }

  function hideDropOverlay() {
    dropOverlay.classList.remove("is-visible");
    dropOverlay.hidden = true;
    dropZoneLeft.classList.remove("is-hot");
    dropZoneCenter.classList.remove("is-hot");
    dropZoneRight.classList.remove("is-hot");
  }

  function isDocChromeDragEvent(e) {
    return Boolean(e?.dataTransfer?.types && [...e.dataTransfer.types].includes(DOC_CHROME_DRAG_MIME));
  }
  /** Files from the desktop, or a file dragged out of Home: they get the same replace / split drop zones. */
  function isOtherDragEvent(e) {
    if (typeof resolveDrop !== "function" || (typeof canDropOther === "function" && !canDropOther())) return false;
    const types = e?.dataTransfer?.types ? [...e.dataTransfer.types] : [];
    return types.includes("Files") || types.includes("application/x-pdf-editor-home-file");
  }
  const isAcceptedDrag = (e) => isDocChromeDragEvent(e) || isOtherDragEvent(e);
  /** The drop's payload: the one the sheet wrote, or one made from an outside file. */
  function payloadFromDrop(e) {
    return readDocChromeDrag(e.dataTransfer) || (isOtherDragEvent(e) ? resolveDrop(e.dataTransfer) : null);
  }

  function handleOverlayDragOver(e) {
    if (!isAcceptedDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (dropOverlay.hidden) showDropOverlay();
    setActiveDropZone(resolveOverlayZone(e.clientX, e.clientY));
    setDropHighlight(true);
  }

  function handleOverlayDrop(e) {
    if (!isAcceptedDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const zone = resolveOverlayZone(e.clientX, e.clientY);
    const payload = payloadFromDrop(e);
    if (!payload) {
      endDrag(true);
      return;
    }
    endDrag(true);
    void onAction({ type: "dropSplit", payload, zone });
  }

  dropOverlay.addEventListener("dragover", handleOverlayDragOver);
  dropOverlay.addEventListener("drop", handleOverlayDrop);

  const dropEl = dropRoot || document.getElementById("viewer") || document.body;
  dropEl.addEventListener("dragover", (e) => {
    if (!isAcceptedDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (dropOverlay.hidden && (dragging || isOtherDragEvent(e))) showDropOverlay();
    if (!dropOverlay.hidden) setActiveDropZone(resolveOverlayZone(e.clientX, e.clientY));
    setDropHighlight(true);
  });
  dropEl.addEventListener("drop", (e) => {
    if (!isAcceptedDrag(e)) return;
    e.preventDefault();
    const zone = !dropOverlay.hidden ? resolveOverlayZone(e.clientX, e.clientY) : "right";
    const payload = payloadFromDrop(e);
    endDrag(true);
    if (!payload) return;
    void onAction({ type: "dropSplit", payload, zone });
  });
  window.addEventListener("blur", () => {
    if (dragging) endDrag(false);
  });
  // An outside drag that leaves the window or is cancelled never reaches a drop: put the overlay away.
  document.addEventListener("dragleave", (e) => {
    if (!dropOverlay.hidden && !dragging && e.relatedTarget === null) hideDropOverlay();
  });
  document.addEventListener("dragend", () => {
    if (!dropOverlay.hidden && !dragging) hideDropOverlay();
  });

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    refresh,
    isOpen: () => open,
    get outlineFocusId() {
      return outlineFocusId;
    },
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
