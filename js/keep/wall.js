/**
 * The Keep wall: masonry placed by transform, only the cards on screen are in the page, drag with the
 * shared motion signature, keyboard moves, a rail of labels. All logic that can be tested is in
 * wallModel.js, layout.js, rank.js and cardModel.js; this file is the screen.
 */
import { flip } from "../ui/motion.js";
import { faceLines } from "./cardModel.js";
import { columnCount, masonry, visibleRange, dropIndex } from "./layout.js";
import { wallOrder, railLabels, railCounts, planMove, keyboardTarget, neighbour } from "./wallModel.js";
import { openCard } from "./cardEditor.js";
import { ensureKeepCss } from "./keepCss.js";
import { h, icon } from "./dom.js";
import { fetchPreview, hostOf } from "../capture/linkPreview.js";
import { openSketch } from "./sketchPad.js";
import { voiceSupported, startVoice } from "../capture/voiceCapture.js";
import { BACKGROUNDS, SIZES, MIN_COL_BY_SIZE, PAGE_COLORS, pageRel } from "./wallStyle.js";

const MIN_COL = MIN_COL_BY_SIZE.comfortable; // narrowest a column gets before the wall drops a column (the Style panel changes it)
const DRAG_START = 4; // mouse: pixels moved before the card is pulled out
const HOLD_MS = 230; // touch / pen: press and hold this long to pick a card up (a quick swipe still scrolls)
const HOLD_SLOP = 12; // touch / pen: moving more than this before the hold finishes means "scroll", not "pick up"
const FINGER_LEAD = 34; // touch: the card rides this far above the fingertip so the finger does not hide it
const DWELL_MS = 55; // a new drop spot must be held this long before the others slide, so sweeping past does not thrash
const FACE_LINES = 10;

const fileSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

/** A first guess at a card's height before it has been drawn (replaced by the measured height). */
export function estimateHeight(entry, colWidth) {
  const c = entry.card;
  const perLine = Math.max(12, Math.floor(colWidth / 8));
  const lines = faceLines(c.body, { max: FACE_LINES }).slice(0, FACE_LINES);
  let rows = c.title ? 1.6 : 0;
  for (const l of lines) rows += Math.max(1, Math.ceil(l.text.length / perLine)) * 1.4;
  let px = 28 + rows * 20 + (c.labels.length ? 30 : 0);
  if (c.props.image || c.kind === "photo") px += 150;
  else if (c.kind === "link" || c.kind === "file" || c.kind === "voice") px += 56;
  return Math.round(px);
}

/**
 * @param {{ store: ReturnType<import("./store.js").createStore>, bridge: any, root: string,
 *           status?: (m: string) => void, onOpenTodo?: () => void, onOpenNote?: (path: string) => void, onImport?: () => void }} deps
 */
export function createWall(deps) {
  const { store, bridge, root, status, onOpenTodo, onOpenNote, onImport } = deps;
  ensureKeepCss();

  let minCol = MIN_COL;
  let rail = { kind: "all" };
  let pageId = ""; // the page being shown ("" = the first page)
  let namingPage = false; // the "New page" box is open
  let query = "";
  let shown = []; // ordered entries on the wall right now
  let lay = { items: [], height: 0, colWidth: 0 };
  let columns = 1;
  const heights = new Map(); // id -> measured height
  const els = new Map(); // id -> slot element (only cards on screen)
  let selected = ""; // id of the card with keyboard focus
  let drag = null;
  let suppressClick = false;
  let opened = null;
  let relayoutQueued = false;
  let syncQueued = false;
  /** @type {{ phase: "ready" | "loading" | "error", message?: string, onRetry?: () => void }} */
  let loadState = { phase: "ready" };

  // ---- DOM ----
  const live = h("div", { class: "kpLive", "aria-live": "polite", role: "status" });
  const search = h("input", { class: "kpSearch", type: "search", placeholder: "Search the wall", "aria-label": "Search the wall" });
  const railEl = h("nav", { class: "kpRail", "aria-label": "Keep" });
  const space = h("div", { class: "kpSpace" });
  const scroll = h("div", { class: "kpScroll", tabindex: "-1" }, space);
  const gap = h("div", { class: "kpGap", hidden: true });
  space.append(gap);
  const addBox = h("textarea", { placeholder: "Take a note…", "aria-label": "Take a note. Enter opens it; Shift+Enter adds a line.", rows: "1" });
  const compose = h("div", { class: "kpCompose" }, addBox);
  const searchBox = h("label", { class: "kpSearchBox" }, icon("search"), search);
  const closeBtn = h("button", { class: "kpBtn kpClose", type: "button", text: "Close" });
  const viewBar = h("div", { class: "kpViewBar", role: "toolbar", "aria-label": "Wall look" });
  const pageBtn = h("button", { class: "kpBtn kpStyleBtn", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", hidden: true }, icon("style"), h("span", { text: "Page" }));
  const stylePanel = h("div", { class: "kpStylePanel", role: "dialog", "aria-label": "This page", hidden: true });
  const bar = h("header", { class: "kpToolbar" }, compose, searchBox, viewBar, pageBtn, closeBtn, stylePanel);
  const main = h("div", { class: "kpMain" }, bar, scroll);
  const layer = h("div", { class: "kpLayer", role: "dialog", "aria-label": "Keep" }, railEl, main, live);

  const say = (m) => {
    live.textContent = "";
    queueMicrotask(() => (live.textContent = m));
    status?.(m);
  };

  // ---- pages ----
  /** Cards on the current page (the rail's counts and labels are about this page). */
  const pageEntries = () => [...store.entries.values()].filter((e) => store.pageOfCard(e) === pageId);
  /** What the wall draws from: the page, or every page while a search is typed. */
  const pool = () => (query ? [...store.entries.values()] : pageEntries());

  function setPage(id) {
    if (id === pageId) return;
    pageId = id;
    rail = { kind: "all" };
    namingPage = false;
    scroll.scrollTop = 0;
    setStyleOpen(false);
    applyStyle();
    refresh({ rail: true });
  }

  async function makePage(name) {
    namingPage = false;
    const r = await store.createPage(name);
    if (!r.ok) {
      renderRail();
      return say(r.error || "Could not make the page.");
    }
    setPage(r.id);
    say(`Made the page ${name.trim()}.`);
  }

  // ---- rail ----
  function renderRail() {
    const entries = pageEntries();
    const counts = railCounts(entries);
    const item = (label, ico, on, attrs = {}) =>
      h("button", { class: "kpRailItem", type: "button", "aria-current": on ? "true" : "false", onClick: attrs.onClick, ...(attrs.data || {}) }, icon(ico), h("span", { class: "t", text: label }), attrs.count ? h("span", { class: "n", text: String(attrs.count) }) : null);
    const isAll = rail.kind === "all";
    railEl.replaceChildren(
      h("div", { class: "kpBrand" }, h("span", { class: "kpDot" }), h("span", { text: "Keep" })),
      item("Notes", "notes", isAll, { onClick: () => setRail({ kind: "all" }), count: counts.all }),
      item("To-do", "todo", false, { onClick: () => onOpenTodo?.() }),
      ...railLabels(entries).map((l) => item(l.label, "tag", rail.kind === "label" && rail.label === l.label, { onClick: () => setRail({ kind: "label", label: l.label }), data: { "data-label": l.label }, count: l.count })),
      item("Archive", "archive", rail.kind === "archive", { onClick: () => setRail({ kind: "archive" }), data: { "data-archive": "1" }, count: counts.archive }),
      item("Trash", "trash", rail.kind === "trash", { onClick: () => setRail({ kind: "trash" }), data: { "data-trash": "1" }, count: counts.trash }),
      h("div", { class: "kpRailHead", text: "Pages" }),
      ...store.pages().map((p) => {
        const n = [...store.entries.values()].filter((e) => !e.card.archived && !e.card.trashed && store.pageOfCard(e) === p.id).length;
        return h("button", { class: "kpRailItem", type: "button", "aria-current": pageId === p.id ? "true" : "false", "data-page": p.id, onClick: () => setPage(p.id) }, h("span", { class: "kpPageDot", "data-c": p.color || "" }), h("span", { class: "t", text: p.name }), n ? h("span", { class: "n", text: String(n) }) : null);
      }),
      pageBox(),
      h("p", { class: "kpHint", text: "Drag a card onto a label or a page to file it there, or onto Archive or Trash. Nothing is deleted until you choose Delete forever in Trash." }),
    );
    if (namingPage) railEl.querySelector(".kpPageIn")?.focus();
  }

  function pageBox() {
    if (!namingPage) {
      return h("button", { class: "kpRailItem kpNewPage", type: "button", onClick: () => { namingPage = true; renderRail(); } }, h("span", { class: "kpPlus", "aria-hidden": "true", text: "+" }), h("span", { class: "t", text: "New page" }));
    }
    const input = h("input", { class: "kpPageIn", placeholder: "Page name", "aria-label": "Name of the new page", maxlength: "60" });
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && input.value.trim()) {
        ev.preventDefault();
        makePage(input.value);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        namingPage = false;
        renderRail();
      }
    });
    input.addEventListener("blur", () => {
      if (namingPage && !input.value.trim()) {
        namingPage = false;
        renderRail();
      }
    });
    return h("div", { class: "kpPageNew" }, input);
  }

  function setRail(r) {
    rail = r;
    scroll.scrollTop = 0;
    refresh({ rail: true });
  }

  // ---- layout and drawing ----
  const heightOf = (e) => heights.get(e.id) ?? estimateHeight(e, lay.colWidth || minCol);

  function measureWidth() {
    const cs = getComputedStyle(scroll);
    const w = scroll.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0");
    const gapPx = parseFloat(getComputedStyle(layer).getPropertyValue("--gap-card")) || 12;
    return { width: Math.max(0, w), gapPx };
  }

  function computeLayout(list = shown, opts = {}) {
    const { width, gapPx } = measureWidth();
    columns = columnCount(width, minCol, gapPx);
    const hs = list.map((e) => (opts.slotAt !== undefined && e === opts.slotEntry ? opts.slotHeight : heightOf(e)));
    return masonry(hs, { columns, width, gap: gapPx });
  }

  function relayout() {
    lay = computeLayout();
    space.style.height = `${lay.height}px`;
    syncVisible();
  }

  function queueRelayout() {
    if (relayoutQueued) return;
    relayoutQueued = true;
    requestAnimationFrame(() => {
      relayoutQueued = false;
      relayout();
    });
  }

  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(() => {
      syncQueued = false;
      syncVisible();
    });
  }

  function place(slot, pos) {
    slot.style.width = `${pos.w}px`;
    slot.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
  }

  /** Adds the cards that scrolled into view, removes the ones that left, moves the rest into place. */
  function syncVisible() {
    const view = scroll.clientHeight || 800;
    // while a card is being dragged, everyone else follows the layout that has a gap for it
    const list = drag?.moved ? dragList() : shown;
    const L = drag?.moved ? drag.layout : lay;
    const idx = visibleRange(L.items, scroll.scrollTop, view, view);
    const want = new Set();
    for (const i of idx) {
      const e = list[i];
      want.add(e.id);
      let slot = els.get(e.id);
      if (!slot) {
        slot = makeSlot(e);
        els.set(e.id, slot);
        space.append(slot);
        if (!(drag?.moved && drag.id === e.id)) place(slot, L.items[i]);
        measure(e, slot);
        loadPreview(e, slot);
      } else if (!(drag?.moved && drag.id === e.id)) place(slot, L.items[i]);
    }
    for (const [id, slot] of els) {
      if (!want.has(id) && !(drag?.moved && drag.id === id) && !(opened && opened.id === id)) {
        slot.remove();
        els.delete(id);
      }
    }
  }

  function dragList() {
    const l = [...drag.others];
    l.splice(drag.index, 0, drag.entry);
    return l;
  }

  function measure(e, slot) {
    const hgt = Math.ceil(slot.firstElementChild.getBoundingClientRect().height);
    if (hgt && Math.abs((heights.get(e.id) ?? 0) - hgt) > 1) {
      heights.set(e.id, hgt);
      queueRelayout();
    }
  }

  function makeSlot(e) {
    const slot = h("div", { class: "kpSlot", "data-id": e.id, role: "group", tabindex: e.id === selected ? "0" : "-1", "aria-label": `${e.card.title || "Card"}, ${e.card.kind}` });
    slot.append(cardFace(e));
    return slot;
  }

  function cardFace(e) {
    const c = e.card;
    const face = h("div", { class: "kpCard k-lift", "data-color": c.color, });
    if (c.pinned) face.append(h("div", { class: "kpPin", text: "Pinned" }));
    if (c.title) face.append(h("div", { class: "kpTitle", text: c.title }));
    const lines = faceLines(c.body, { max: FACE_LINES });
    const open = lines.filter((l) => !(l.check && l.done)).slice(0, FACE_LINES);
    for (const l of open) {
      if (l.check) {
        face.append(h("div", { class: "kpItem" }, h("button", { class: "kpBox", type: "button", "aria-label": `Tick ${l.text}`, "data-line": "x" }), h("span", { class: "t", text: l.text })));
      } else face.append(h("div", { class: "kpLine", text: l.text }));
    }
    const hiddenOpen = lines.filter((l) => !(l.check && l.done)).length - open.length;
    if (hiddenOpen > 0) face.append(h("div", { class: "kpMore", text: `+ ${hiddenOpen} more` }));
    if (c.labels.length) face.append(h("div", { class: "kpMeta" }, c.labels.slice(0, 4).map((l) => h("span", { class: "kpChip", text: l }))));
    if (c.kind === "link" || c.kind === "file" || c.kind === "voice" || c.kind === "photo" || c.props.image) {
      const strip = h("div", { class: "kpStrip", "data-strip": "1", "data-kind": c.kind });
      if (c.kind === "link") strip.append(h("div", { class: "s" }, h("b", { text: String(c.props.title || c.props.site || hostOf(c.props.url) || "Link") }), hostOf(c.props.url)));
      else if (c.kind === "file") strip.append(h("div", { class: "s" }, h("b", { text: nameOf(c.props.file) || "File" }), String(c.props.mime || extOf(c.props.file))));
      else if (c.kind === "voice") strip.append(h("div", { class: "s" }, h("b", { text: nameOf(c.props.audio) || "Voice note" }), c.props.duration ? String(c.props.duration) : ""));
      face.append(strip);
    }
    return face;
  }

  const hostOf = (u) => {
    try {
      return new URL(String(u)).host.replace(/^www\./, "");
    } catch {
      return "";
    }
  };
  const nameOf = (p) => String(p || "").split(/[\\/]/).pop();
  const extOf = (p) => (/\.([A-Za-z0-9]+)$/.exec(String(p || "")) || [, ""])[1].toUpperCase();

  // previews: made once by the host into .kula/thumbs, asked for only when a card is on screen
  const previews = new Map(); // id -> { mtime, url }
  let previewActive = 0;
  const previewQueue = [];
  function loadPreview(e, slot) {
    const image = e.card.props.image;
    if (!image || e.card.kind === "list") return;
    const have = previews.get(e.id);
    if (have && have.mtime === e.mtimeMs) return attachPreview(slot, have.url);
    previewQueue.push({ e, slot });
    pumpPreviews();
  }
  function pumpPreviews() {
    while (previewActive < 3 && previewQueue.length) {
      const { e, slot } = previewQueue.shift();
      if (!els.has(e.id)) continue;
      previewActive++;
      Promise.resolve(bridge.thumb({ root, path: e.path, image: e.card.props.image }))
        .then((r) => {
          if (r?.ok && r.url) {
            previews.set(e.id, { mtime: e.mtimeMs, url: r.url });
            if (els.get(e.id) === slot) attachPreview(slot, r.url);
          }
        })
        .catch(() => {})
        .finally(() => {
          previewActive--;
          pumpPreviews();
        });
    }
  }
  function attachPreview(slot, url) {
    const face = slot.firstElementChild;
    let strip = face.querySelector("[data-strip]");
    if (!strip) {
      strip = h("div", { class: "kpStrip", "data-strip": "1", "data-kind": "photo" });
      face.append(strip);
    }
    if (strip.querySelector("img")) return;
    const img = h("img", { src: url, alt: "", loading: "lazy" });
    img.addEventListener("load", () => measureById(slot.dataset.id));
    strip.prepend(img);
    measureById(slot.dataset.id);
  }
  function measureById(id) {
    const e = store.get(id);
    const slot = els.get(id);
    if (e && slot) measure(e, slot);
  }

  // ---- refresh ----
  function refresh({ rail: railToo = true } = {}) {
    shown = wallOrder(pool(), { rail, query });
    for (const [id, slot] of els) {
      slot.remove();
      els.delete(id);
    }
    if (railToo) renderRail();
    space.querySelectorAll(".kpEmpty,.kpNote").forEach((n) => n.remove());
    if (loadState.phase === "loading" || loadState.phase === "error" || !shown.length) {
      lay = { items: [], height: 0, colWidth: 0 };
      space.style.height = "auto";
      space.append(emptyState());
      return;
    }
    space.style.height = "";
    if (selected && !shown.some((e) => e.id === selected)) selected = "";
    if (!selected) selected = shown[0].id;
    relayout();
  }

  function emptyState() {
    if (loadState.phase === "loading") {
      return h("div", { class: "kpEmpty", role: "status" }, h("b", { text: "Reading your Keep cards…" }), "One moment.");
    }
    if (loadState.phase === "error") {
      const retry = h("button", { type: "button", class: "kpBtn", text: "Try again" });
      retry.addEventListener("click", () => loadState.onRetry?.());
      return h(
        "div",
        { class: "kpEmpty", role: "alert" },
        h("b", { text: "Couldn't open the wall" }),
        loadState.message || "Something went wrong reading Keep.",
        h("div", { style: "margin-top:12px" }, retry),
      );
    }
    if (query) return h("div", { class: "kpEmpty" }, h("b", { text: "Nothing matches" }), `No card has "${query}" in its words, labels or file name.`);
    if (rail.kind === "trash") return h("div", { class: "kpEmpty" }, h("b", { text: "Trash is empty" }), "Cards you move to Trash wait here until you restore them or delete them for good.");
    if (rail.kind === "archive") return h("div", { class: "kpEmpty" }, h("b", { text: "Nothing archived" }), "Cards you archive wait here. Nothing is ever deleted.");
    if (rail.kind === "label") return h("div", { class: "kpEmpty" }, h("b", { text: `No cards labelled ${rail.label}` }), "Drag a card onto a label in the list on the left to file it there.");
    return h("div", { class: "kpEmpty" }, h("b", { text: "Your wall is empty" }), "Type a note above, or import your Google Keep notes from Settings.");
  }

  /** After a change in the data: redraw what changed, letting neighbours slide to their new places. */
  function onStoreChange(why) {
    if (!layer.isConnected) return;
    if (pageId && !store.pages().some((p) => p.id === pageId)) {
      // the page was deleted (here, on another device or by Claude): back to the first page
      pageId = "";
      rail = { kind: "all" };
      setStyleOpen(false);
      applyStyle();
      return refresh({ rail: true });
    }
    applyStyle();
    if (!stylePanel.hidden) drawStylePanel();
    if (why === "style" || why === "pages") return !namingPage && renderRail();
    if (drag) return;
    const before = shown.map((e) => e.id).join("|");
    const next = wallOrder(pool(), { rail, query });
    const after = next.map((e) => e.id).join("|");
    renderRail();
    const wasEmpty = !shown.length;
    // the open card or a changed card: rebuild its face in place
    for (const [id, slot] of els) {
      const e = store.get(id);
      if (!e) continue;
      const face = slot.firstElementChild;
      const fresh = cardFace(e);
      if (face.outerHTML !== fresh.outerHTML) {
        slot.replaceChild(fresh, face);
        measure(e, slot);
        loadPreview(e, slot);
      }
    }
    if (before === after && !wasEmpty && next.length === shown.length) {
      shown = next;
      return;
    }
    const hadEmpty = space.querySelector(".kpEmpty");
    if (hadEmpty || !next.length || wasEmpty) return refresh({ rail: false });
    flip(
      () => [...els.values()].map((s) => s.firstElementChild),
      () => {
        shown = next;
        heights.forEach((_v, id) => {
          if (!store.get(id)) heights.delete(id);
        });
        relayout();
      },
    );
  }

  // ---- search, add ----
  let searchTimer = 0;
  search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      query = search.value.trim();
      scroll.scrollTop = 0;
      refresh({ rail: false });
    }, 120);
  });
  const isBareUrl = (t) => /^https?:\/\/[^\s]+$/i.test(String(t || "").trim());

  /** Fill link preview fields on an existing card (title/site/description). */
  async function fillLinkPreview(cardId, url) {
    try {
      const got = await fetchPreview(url);
      if (!got.ok || !store.get(cardId)) return;
      const p = got.preview;
      const host = hostOf(url) || url;
      const title = (p.title || host).replace(/\s+/g, " ").trim();
      const e = store.get(cardId);
      if (!String(e?.card?.body || "").trim()) {
        await store.setText(cardId, p.description ? `${title}\n\n${p.description}\n` : `${title}\n`);
      }
      await store.patch(cardId, { title, site: p.site || host, ...(p.description ? { description: p.description } : {}) });
    } catch {
      /* card keeps the plain link */
    }
  }

  /** Attachments / link / sketch / voice for the open note (not the compose box). */
  const insertFor = (cardId) => ({
    async link() {
      let clip = "";
      try {
        clip = (await navigator.clipboard?.readText?.()) || "";
      } catch {
        /* clipboard blocked */
      }
      const url = isBareUrl(clip) ? clip.trim() : "";
      if (!url) {
        say("Copy a web address, then choose Link again.");
        return { ok: false };
      }
      const host = hostOf(url) || url;
      const res = await store.patch(cardId, { kind: "link", url, site: host });
      if (!res.ok) return say(res.error || "Could not add that link."), { ok: false };
      say("Link added.");
      fillLinkPreview(cardId, url);
      return { ok: true };
    },
    async photo() {
      if (!bridge.attach) return say("Photos work in the desktop app."), { ok: false };
      const res = await bridge.attach({ root, kind: "photo" });
      if (res?.canceled) return { ok: false };
      if (!res?.ok || !res.files?.length) return say(res?.error || "Could not add a photo."), { ok: false };
      const f = res.files[0];
      const r = await store.patch(cardId, { kind: "photo", image: f.rel, file: undefined, mime: undefined, sketch: undefined });
      if (!r.ok) return say(r.error || "Could not add the photo."), { ok: false };
      say(res.files.length > 1 ? "Added the first photo." : "Photo added.");
      return { ok: true };
    },
    async file() {
      if (!bridge.attach) return say("Files work in the desktop app."), { ok: false };
      const res = await bridge.attach({ root, kind: "file" });
      if (res?.canceled) return { ok: false };
      if (!res?.ok || !res.files?.length) return say(res?.error || "Could not add a file."), { ok: false };
      const f = res.files[0];
      const r = await store.patch(cardId, { kind: "file", file: f.rel, ...(f.mime ? { mime: f.mime } : {}), image: undefined, sketch: undefined });
      if (!r.ok) return say(r.error || "Could not add the file."), { ok: false };
      say("File added.");
      return { ok: true };
    },
    async sketch() {
      if (!bridge.saveImage) return say("Sketches work in the desktop app."), { ok: false };
      return new Promise((resolve) => {
        openSketch({
          layer,
          say,
          onClose: () => resolve({ ok: false }),
          onKeep: async (bytes) => {
            const saved = await bridge.saveImage({ root, bytes });
            if (!saved?.ok) return { ok: false, error: saved?.error || "Could not save the sketch." };
            const r = await store.patch(cardId, { kind: "photo", image: saved.rel, sketch: true, file: undefined, mime: undefined });
            if (!r.ok) return { ok: false, error: r.error || "Could not add the sketch." };
            say("Sketch added.");
            resolve({ ok: true });
            return { ok: true };
          },
        });
      });
    },
    voiceSupported: voiceSupported(),
    async voice() {
      if (!voiceSupported()) return say("Voice notes need the microphone in the desktop app."), { ok: false };
      say("Listening… speak, then this will stop after a pause.");
      try {
        const session = await startVoice();
        const text = await session.stop();
        if (!text) {
          say("Didn't catch anything.");
          return { ok: false };
        }
        return { ok: true, text };
      } catch (e) {
        say(String(e?.message || e));
        return { ok: false };
      }
    },
  });

  /** Wait until the new card has a slot on the wall, then open it. */
  function openWhenReady(id) {
    let tries = 0;
    const go = () => {
      if (els.has(id)) return open(id);
      if (++tries > 40) return;
      requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  }

  async function addCard() {
    const text = addBox.value.replace(/\s+$/, "");
    const labels = rail.kind === "label" ? [rail.label] : [];
    if (text.trim() && isBareUrl(text)) {
      const clean = text.trim();
      const host = hostOf(clean) || clean;
      const res = await store.create({ page: pageId, kind: "link", body: host, labels, extra: { url: clean, site: host } });
      if (!res.ok) return say(res.error || "Could not keep that link. Try again.");
      addBox.value = "";
      addBox.style.height = "";
      say("Kept the link.");
      fillLinkPreview(res.id, clean);
      if (res.id) openWhenReady(res.id);
      return;
    }
    const res = await store.create({ page: pageId, kind: "note", body: text, labels });
    if (!res.ok) return say(res.error || "Could not keep that. Try again.");
    addBox.value = "";
    addBox.style.height = "";
    say("Kept it.");
    if (res.id) openWhenReady(res.id);
  }
  addBox.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      addCard();
    }
  });
  addBox.addEventListener("input", () => {
    addBox.style.height = "auto";
    addBox.style.height = `${Math.min(addBox.scrollHeight, 200)}px`;
  });

  // ---- view: background always visible; zoom changes card size (saved on the page note) ----
  const SIZE_LABEL = { compact: "Small cards", comfortable: "Medium cards", large: "Large cards" };
  const BG_ICON = { plain: "bgPlain", dots: "bgDots", grid: "bgGrid" };
  const BG_LABEL = { plain: "Plain background", dots: "Dotted background", grid: "Grid background" };

  function applyStyle() {
    const st = store.getStyle(pageId);
    layer.dataset.bg = st.background;
    layer.dataset.size = st.size;
    const next = MIN_COL_BY_SIZE[st.size] || MIN_COL;
    if (next !== minCol) {
      minCol = next;
      if (els.size || shown.length) queueRelayout();
    }
    drawViewBar();
    pageBtn.hidden = !pageId;
    if (!pageId) setStyleOpen(false);
  }

  async function setBackground(background) {
    const r = await store.setStyle({ background }, pageId);
    if (!r.ok) say(r.error || "Could not save the background.");
  }

  async function setSize(size, { quiet = false } = {}) {
    if (!SIZES.includes(size)) return;
    const cur = store.getStyle(pageId).size;
    if (cur === size) return;
    const r = await store.setStyle({ size }, pageId);
    if (!r.ok) return say(r.error || "Could not save the card size.");
    if (!quiet) say(SIZE_LABEL[size] || size);
  }

  let sizeBusy = false;
  async function nudgeSize(dir) {
    if (sizeBusy) return;
    const i = SIZES.indexOf(store.getStyle(pageId).size);
    const at = i < 0 ? 1 : i;
    const next = SIZES[Math.max(0, Math.min(SIZES.length - 1, at + dir))];
    if (next === store.getStyle(pageId).size) return;
    sizeBusy = true;
    try {
      await setSize(next);
    } finally {
      sizeBusy = false;
    }
  }

  function drawViewBar() {
    const st = store.getStyle(pageId);
    const bgGroup = h("div", { class: "kpBgSeg", role: "group", "aria-label": "Background" });
    for (const b of BACKGROUNDS) {
      const btn = h("button", {
        class: "kpIconBtn",
        type: "button",
        "aria-label": BG_LABEL[b],
        title: BG_LABEL[b],
        "aria-pressed": st.background === b ? "true" : "false",
      }, icon(BG_ICON[b]));
      btn.addEventListener("click", () => setBackground(b));
      bgGroup.append(btn);
    }
    const zoomOut = h("button", { class: "kpIconBtn", type: "button", "aria-label": "Smaller cards", title: "Smaller cards (Ctrl+-)" }, icon("zoomOut"));
    const zoomIn = h("button", { class: "kpIconBtn", type: "button", "aria-label": "Larger cards", title: "Larger cards (Ctrl+=)" }, icon("zoomIn"));
    zoomOut.disabled = st.size === "compact";
    zoomIn.disabled = st.size === "large";
    zoomOut.addEventListener("click", () => nudgeSize(-1));
    zoomIn.addEventListener("click", () => nudgeSize(1));
    const sizeHint = h("span", { class: "kpZoomLabel", text: SIZE_LABEL[st.size] || st.size, title: "Ctrl+scroll or Ctrl± to change card size" });
    viewBar.replaceChildren(bgGroup, h("span", { class: "kpViewSep", "aria-hidden": "true" }), zoomOut, sizeHint, zoomIn);
  }

  let confirmPageDelete = false;
  function drawStylePanel() {
    if (!pageId) {
      stylePanel.replaceChildren();
      return;
    }
    const page = store.getPage(pageId);
    const name = h("input", { class: "kpLabelIn kpPageName", value: page.name, "aria-label": "Page name", maxlength: "60" });
    const save = async () => {
      if (name.value.trim() === page.name) return;
      const r = await store.renamePage(pageId, name.value);
      if (!r.ok) {
        name.value = page.name;
        say(r.error || "Could not rename it.");
      }
    };
    name.addEventListener("keydown", (ev) => ev.key === "Enter" && (ev.preventDefault(), name.blur()));
    name.addEventListener("change", save);
    const dots = h("div", { class: "kpSwatches", role: "group", "aria-label": "Page colour" }, PAGE_COLORS.map((c) => {
      const b = h("button", { class: "kpSwatch", type: "button", "data-c": c, "aria-label": c, "aria-pressed": page.color === c ? "true" : "false", title: c });
      b.addEventListener("click", () => store.setPageColor(pageId, c));
      return b;
    }));
    const del = h("button", { class: "kpBtn kpDanger", type: "button", text: confirmPageDelete ? "Really delete? Its cards move to the first page" : "Delete this page" });
    del.addEventListener("click", async () => {
      if (!confirmPageDelete) {
        confirmPageDelete = true;
        return drawStylePanel();
      }
      confirmPageDelete = false;
      const r = await store.deletePage(pageId);
      say(r.ok ? "Page deleted. Its note is kept in _Quarantine for 30 days." : r.error || "Could not delete it.");
    });
    stylePanel.replaceChildren(
      h("div", { class: "kpStyleHead", text: "This page" }),
      h("div", { class: "kpSegGroup" }, h("div", { class: "kpSegLabel", text: "Name" }), name),
      h("div", { class: "kpSegGroup" }, h("div", { class: "kpSegLabel", text: "Colour" }), dots),
      h("p", { class: "kpStyleNote", text: `Background and card size are in the toolbar. Saved in ${pageRel(pageId)}.` }),
      del,
    );
  }
  function setStyleOpen(on) {
    stylePanel.hidden = !on;
    if (!on) confirmPageDelete = false;
    pageBtn.setAttribute("aria-expanded", on ? "true" : "false");
    if (on) drawStylePanel();
  }
  pageBtn.addEventListener("click", () => setStyleOpen(stylePanel.hidden));
  layer.addEventListener("pointerdown", (ev) => {
    if (!stylePanel.hidden && !ev.target.closest?.(".kpStylePanel, .kpStyleBtn")) setStyleOpen(false);
  });
  scroll.addEventListener(
    "wheel",
    (ev) => {
      if (!(ev.ctrlKey || ev.metaKey)) return;
      ev.preventDefault();
      nudgeSize(ev.deltaY < 0 ? 1 : -1);
    },
    { passive: false },
  );

  // ---- open a card ----
  function open(id) {
    const e = store.get(id);
    const slot = els.get(id);
    if (!e || !slot || opened) return;
    opened = { id };
    selected = id;
    openCard({
      layer,
      store,
      id,
      fromRect: slot.firstElementChild.getBoundingClientRect(),
      hideSource: (hide) => (slot.firstElementChild.style.visibility = hide ? "hidden" : ""),
      onOpenNote,
      say,
      insert: insertFor(id),
      previewUrl: () => previews.get(id)?.url,
      onClose: () => {
        opened = null;
        const s = els.get(id);
        if (s) s.focus({ preventScroll: true });
      },
    });
  }

  // ---- clicks on a card ----
  scroll.addEventListener("click", (ev) => {
    if (suppressClick) return;
    const slot = ev.target.closest?.(".kpSlot");
    if (!slot) return;
    const id = slot.dataset.id;
    const box = ev.target.closest?.(".kpBox");
    if (box) {
      ev.stopPropagation();
      tickFromFace(id, box);
      return;
    }
    open(id);
  });

  async function tickFromFace(id, box) {
    const e = store.get(id);
    if (!e) return;
    const items = [...box.closest(".kpCard").querySelectorAll(".kpBox")];
    const at = items.indexOf(box);
    // the face lists open items only; map the visible one back to its line in the body
    const openLines = e.card.body
      .split(/\r?\n/)
      .map((raw, line) => ({ raw, line }))
      .filter((r) => /^\s*- \[ \] /.test(r.raw));
    const target = openLines[at];
    if (!target) return;
    const res = await store.tick(id, target.line, true);
    if (!res.ok) say(res.error || "Could not tick that.");
  }

  // ---- selection and keyboard ----
  function select(id, { scrollTo = true, focus = true } = {}) {
    if (!id) return;
    const prev = els.get(selected);
    if (prev) {
      prev.tabIndex = -1;
    }
    selected = id;
    const i = shown.findIndex((e) => e.id === id);
    if (i < 0) return;
    if (scrollTo) {
      const p = lay.items[i];
      const view = scroll.clientHeight;
      if (p.y < scroll.scrollTop) scroll.scrollTop = p.y - 8;
      else if (p.y + p.h > scroll.scrollTop + view) scroll.scrollTop = p.y + p.h - view + 8;
      syncVisible();
    }
    const slot = els.get(id);
    if (slot) {
      slot.tabIndex = 0;
      if (focus) slot.focus({ preventScroll: true });
    }
  }

  scroll.addEventListener("scroll", queueSync, { passive: true });
  scroll.addEventListener("focusin", (ev) => {
    const slot = ev.target.closest?.(".kpSlot");
    if (slot && slot.dataset.id !== selected && ev.target === slot) select(slot.dataset.id, { scrollTo: false, focus: false });
  });

  layer.addEventListener("keydown", async (ev) => {
    if (opened) return;
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === "=" || ev.key === "+" || ev.key === "-" || ev.key === "_" || ev.key === "0")) {
      if (ev.target === addBox || ev.target === search || ev.target.closest?.("input, textarea")) return;
      ev.preventDefault();
      if (ev.key === "0") await setSize("comfortable");
      else await nudgeSize(ev.key === "-" || ev.key === "_" ? -1 : 1);
      return;
    }
    if (ev.key === "Escape") {
      if (!stylePanel.hidden) {
        setStyleOpen(false);
        pageBtn.focus();
        ev.stopPropagation();
        return;
      }
      if (ev.target === addBox) {
        addBox.blur();
        ev.stopPropagation();
        return;
      }
      if (query) {
        search.value = "";
        query = "";
        refresh({ rail: false });
      } else api.close();
      ev.stopPropagation();
      return;
    }
    const slot = ev.target.closest?.(".kpSlot");
    if (!slot || ev.target !== slot) return;
    const id = slot.dataset.id;
    const index = shown.findIndex((e) => e.id === id);
    const dir = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[ev.key];
    if (dir) {
      ev.preventDefault();
      if (ev.altKey) return moveByKey(id, index, dir);
      const next = neighbour(lay.items, index, dir);
      if (next >= 0) select(shown[next].id);
      return;
    }
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      open(id);
    } else if (ev.key === "Home") {
      ev.preventDefault();
      select(shown[0].id);
    } else if (ev.key === "End") {
      ev.preventDefault();
      select(shown.at(-1).id);
    }
  });

  async function moveByKey(id, index, dir) {
    const to = keyboardTarget(lay.items, index, dir);
    if (to < 0) return say("It can't go further that way.");
    const plan = planMove(shown, id, to);
    if (!plan.writes.length) return;
    const res = await commitMove(plan, id);
    if (res.ok) say(`Moved to place ${plan.index + 1} of ${shown.length}.`);
  }

  /** Writes a move and redraws with the neighbours sliding. */
  async function commitMove(plan, id) {
    const optimistic = plan.order;
    flip(
      () => [...els.values()].map((s) => s.firstElementChild),
      () => {
        const byId = new Map(shown.map((e) => [e.id, e]));
        shown = optimistic.map((x) => byId.get(x));
        lay = computeLayout();
        space.style.height = `${lay.height}px`;
        syncVisible();
      },
    );
    const res = await store.applyMoves(plan.writes);
    if (!res.ok) {
      say(res.error || "Could not save the new order.");
      refresh({ rail: false });
    } else if (res.pending) say("The move is waiting for your approval.");
    select(id, { scrollTo: true });
    return res;
  }

  // ---- drag ----
  // Mouse: pull the card out after a few pixels. Touch / pen: press and hold, the card lifts out (a dashed
  // gap stays where it was), then move it anywhere; a quick swipe scrolls as normal.
  scroll.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || opened) return;
    const slot = ev.target.closest?.(".kpSlot");
    if (!slot || ev.target.closest(".kpBox")) return;
    cancelPending();
    drag = { id: slot.dataset.id, slot, startX: ev.clientX, startY: ev.clientY, moved: false, pointer: ev.pointerId, last: ev, want: -1 };
    if (ev.pointerType !== "mouse") {
      drag.hold = setTimeout(() => {
        if (!drag || drag.moved) return;
        pickUp(drag.last);
      }, HOLD_MS);
    }
  });

  // The browser must not scroll or start its own drag once a card is in the hand.
  scroll.addEventListener("touchmove", (ev) => ev.cancelable && drag?.moved && ev.preventDefault(), { passive: false });
  scroll.addEventListener("dragstart", (ev) => ev.preventDefault());
  scroll.addEventListener("contextmenu", (ev) => {
    if (drag) ev.preventDefault();
  });

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);

  function cancelPending() {
    if (!drag) return;
    clearTimeout(drag.hold);
    clearTimeout(drag.dwell);
    if (!drag.moved) drag = null;
  }

  function onCancel(ev) {
    if (drag && ev.pointerId === drag.pointer) cancelDrag();
  }

  function spacePoint(ev) {
    const r = space.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  function follow(ev) {
    const p = spacePoint(ev);
    p.y += drag.lead;
    drag.slot.style.transform = `translate(${p.x - drag.offX}px, ${p.y - drag.offY}px)`;
    return p;
  }

  /** Pulls the card out of the wall: it rises under the pointer, a dashed gap holds its place. */
  function pickUp(ev) {
    if (!drag || drag.moved) return;
    clearTimeout(drag.hold);
    beginDrag(ev);
    navigator.vibrate?.(10);
  }

  function beginDrag(ev) {
    const e = store.get(drag.id);
    const slot = drag.slot;
    const inner = slot.firstElementChild;
    const rect = inner.getBoundingClientRect();
    const sp = space.getBoundingClientRect();
    drag.moved = true;
    drag.lead = ev.pointerType === "mouse" ? 0 : -FINGER_LEAD;
    drag.entry = e;
    drag.offX = ev.clientX - rect.left;
    drag.offY = ev.clientY - rect.top;
    drag.h = rect.height;
    drag.w = rect.width;
    drag.others = shown.filter((x) => x.id !== drag.id);
    drag.index = shown.findIndex((x) => x.id === drag.id);
    drag.base = computeLayout(drag.others).items; // where cards sit with no gap; stable, so the drop target does not flicker
    slot.dataset.dragging = "1";
    layer.classList.add("isDragging");
    try {
      scroll.setPointerCapture?.(drag.pointer);
    } catch {
      /* the pointer is already gone */
    }
    gap.hidden = false;
    gap.style.height = `${drag.h}px`;
    gap.style.width = `${drag.w}px`;
    placeGap();
    slot.style.transform = `translate(${rect.left - sp.left}px, ${rect.top - sp.top}px)`;
    if (drag.lead) {
      const to = `translate(${rect.left - sp.left}px, ${rect.top - sp.top + drag.lead}px)`;
      slot.animate([{ transform: slot.style.transform }, { transform: to }], { duration: 160, easing: "cubic-bezier(.2,.9,.3,1)" });
      slot.style.transform = to;
    }
    // grow from the point being held so the card stays under the finger / cursor
    inner.style.transformOrigin = `${drag.offX}px ${drag.offY}px`;
    inner.dataset.lifted = "1";
    inner.style.transform = "translateY(-3px) scale(1.04)";
    inner.animate([{ transform: "none" }, { transform: "translateY(-3px) scale(1.04)" }], { duration: 160, easing: "cubic-bezier(.2,.9,.3,1.3)" });
    layer.querySelector(".kpLive").textContent = "";
    autoscroll();
  }

  /** Positions of everyone else with a slot the size of the dragged card at drag.index. */
  function slotLayout() {
    return computeLayout(dragList(), { slotAt: drag.index, slotEntry: drag.entry, slotHeight: drag.h });
  }

  function placeGap() {
    const l = slotLayout();
    const p = l.items[drag.index];
    gap.style.transform = `translate(${p.x}px, ${p.y}px)`;
    gap.style.width = `${p.w}px`;
    gap.style.height = `${drag.h}px`;
    drag.layout = l;
    return l;
  }

  function slideOthers() {
    flip(
      () => [...[...els.entries()].filter(([id]) => id !== drag.id).map(([, s]) => s.firstElementChild), gap],
      () => {
        const l = placeGap();
        space.style.height = `${l.height}px`;
        syncVisible();
      },
    );
  }

  function onMove(ev) {
    if (!drag || ev.pointerId !== drag.pointer) return;
    drag.last = ev;
    if (!drag.moved) {
      const dist = Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY);
      if (ev.pointerType === "mouse") {
        if (dist < DRAG_START) return;
        pickUp(ev);
      } else {
        if (dist > HOLD_SLOP) cancelPending(); // a swipe: let the wall scroll
        return;
      }
    }
    const p = follow(ev);
    // over a label or the archive in the rail?
    const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.(".kpRailItem");
    const target = under && (under.dataset.label || under.dataset.archive || under.dataset.trash || under.hasAttribute("data-page")) ? under : null;
    railEl.querySelectorAll("[data-drop]").forEach((n) => n !== target && n.removeAttribute("data-drop"));
    if (target) target.dataset.drop = "1";
    drag.rail = target;
    if (target) return chooseIndex(drag.index);
    chooseIndex(dropIndex(drag.base, p));
  }

  /** A new spot has to be held for a moment before the others slide for it; going back cancels it. */
  function chooseIndex(index) {
    if (index === drag.index) {
      clearTimeout(drag.dwell);
      drag.want = -1;
      return;
    }
    if (drag.want === index) return;
    clearTimeout(drag.dwell);
    drag.want = index;
    drag.dwell = setTimeout(() => {
      if (!drag?.moved || drag.want !== index) return;
      drag.want = -1;
      drag.index = index;
      slideOthers();
    }, DWELL_MS);
  }

  let scrollRaf = 0;
  function autoscroll() {
    cancelAnimationFrame(scrollRaf);
    const step = () => {
      if (!drag?.moved) return;
      const ev = drag.last;
      if (ev) {
        const r = scroll.getBoundingClientRect();
        const edge = 56;
        let dy = 0;
        if (ev.clientY < r.top + edge) dy = -Math.ceil((r.top + edge - ev.clientY) / 4);
        else if (ev.clientY > r.bottom - edge) dy = Math.ceil((ev.clientY - (r.bottom - edge)) / 4);
        if (dy) {
          scroll.scrollTop += dy;
          if (!drag.rail) chooseIndex(dropIndex(drag.base, follow(ev)));
          syncVisible();
        }
      }
      scrollRaf = requestAnimationFrame(step);
    };
    scrollRaf = requestAnimationFrame(step);
  }

  /** Puts the dragged card down at `pos` (a layout item): it slides and settles from where the pointer left it. */
  function endVisual(d, pos) {
    cancelAnimationFrame(scrollRaf);
    const slot = d.slot;
    const inner = slot.firstElementChild;
    layer.classList.remove("isDragging");
    slot.dataset.settling = "1";
    const anims = flip([inner], () => {
      delete inner.dataset.lifted;
      inner.style.transform = "";
      inner.style.transformOrigin = "";
      delete slot.dataset.dragging;
      if (pos) place(slot, pos);
    });
    const done = () => delete slot.dataset.settling;
    if (anims.length) Promise.allSettled(anims.map((a) => a.finished)).then(done);
    else done();
    gap.hidden = true;
    railEl.querySelectorAll("[data-drop]").forEach((n) => n.removeAttribute("data-drop"));
  }

  async function onUp(ev) {
    if (!drag || ev.pointerId !== drag.pointer) return;
    clearTimeout(drag.hold);
    clearTimeout(drag.dwell);
    if (drag.moved && !drag.rail && drag.want >= 0) {
      drag.index = drag.want; // dropped before the dwell finished: honour where the card is now
      drag.want = -1;
      placeGap();
    }
    const d = drag;
    drag = null;
    if (!d.moved) return;
    suppressClick = true; // the click that follows a drag must not open the card
    setTimeout(() => (suppressClick = false), 0);
    if (d.rail) {
      // dropped on a label or the archive: the card goes back to its place while it is filed
      endVisual(d, lay.items[shown.findIndex((x) => x.id === d.id)]);
      relayoutAfterDrag();
      if (d.rail.hasAttribute("data-page")) {
        const to = d.rail.dataset.page;
        if (to === store.pageOfCard(d.entry)) return say("It is already on that page.");
        const r = await store.setCardPage(d.id, to);
        say(r.ok ? `Moved to ${store.getPage(to).name}.` : r.error || "Could not move it.");
      } else if (d.rail.dataset.trash) {
        const r = await store.trash(d.id, true);
        say(r.ok ? "Moved to Trash." : r.error || "Could not move it to Trash.");
      } else if (d.rail.dataset.archive) {
        const r = await store.archive(d.id, true);
        say(r.ok ? "Archived." : r.error || "Could not archive.");
      } else {
        const label = d.rail.dataset.label;
        const labels = d.entry.card.labels.includes(label) ? d.entry.card.labels : [...d.entry.card.labels, label];
        const r = await store.patch(d.id, { labels });
        say(r.ok ? `Filed under ${label}.` : r.error || "Could not file it.");
      }
      return;
    }
    const plan = planMove(shown, d.id, d.index);
    if (!plan.writes.length) {
      endVisual(d, lay.items[shown.findIndex((x) => x.id === d.id)]);
      relayoutAfterDrag();
      return;
    }
    // settle into the slot now; write the new rank (only the moved card's file) right after
    const byId = new Map(shown.map((e) => [e.id, e]));
    const slotPos = d.layout.items[d.index];
    endVisual(d, slotPos);
    shown = plan.order.map((x) => byId.get(x));
    lay = d.layout;
    space.style.height = `${lay.height}px`;
    const res = await store.applyMoves(plan.writes);
    if (!res.ok) {
      say(res.error || "Could not save the new order.");
      refresh({ rail: false });
    } else {
      say(`Moved to place ${plan.index + 1} of ${shown.length}.`);
      onStoreChange("moved");
    }
    select(d.id, { scrollTo: false });
  }

  function relayoutAfterDrag() {
    flip(
      () => [...els.values()].map((s) => s.firstElementChild),
      () => relayout(),
    );
  }

  function cancelDrag() {
    if (!drag) return;
    clearTimeout(drag.hold);
    clearTimeout(drag.dwell);
    const d = drag;
    drag = null;
    if (d.moved) {
      endVisual(d, lay.items[shown.findIndex((x) => x.id === d.id)]);
      relayoutAfterDrag();
    }
  }

  // ---- lifecycle ----
  let resizeObs = null;
  const api = {
    el: layer,
    mount(parent = document.body) {
      parent.append(layer);
      applyStyle();
      refresh();
      resizeObs = new ResizeObserver(() => {
        if (!drag) relayoutSoon();
      });
      resizeObs.observe(scroll);
      return api;
    },
    focusSearch: () => search.focus(),
    refresh: () => refresh(),
    /** In-wall loading / error pane (honest states). Cards stay hidden until ready. */
    setLoadState(next = {}) {
      loadState = {
        phase: next.phase || "ready",
        message: next.message || "",
        onRetry: typeof next.onRetry === "function" ? next.onRetry : undefined,
      };
      refresh({ rail: false });
    },
    close() {
      cancelDrag();
      resizeObs?.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      unsub();
      layer.remove();
      deps.onClose?.();
    },
    get layer() {
      return layer;
    },
    get shown() {
      return shown;
    },
    get layout() {
      return lay;
    },
    get renderedCount() {
      return els.size;
    },
    /** Test and measurement hooks. */
    _drag: { begin: beginDrag },
  };
  let resizeTimer = 0;
  function relayoutSoon() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      for (const [id, slot] of els) slot.firstElementChild && measure(store.get(id), slot);
      relayout();
    }, 60);
  }
  closeBtn.addEventListener("click", () => api.close());
  const unsub = store.subscribe(onStoreChange);
  return api;
}
