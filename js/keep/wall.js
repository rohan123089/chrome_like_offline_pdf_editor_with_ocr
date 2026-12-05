/**
 * The Keep wall: masonry placed by transform, only the cards on screen are in the page, drag with the
 * shared motion signature, keyboard moves, a rail of labels. All logic that can be tested is in
 * wallModel.js, layout.js, rank.js and cardModel.js; this file is the screen.
 */
import { flip, lift } from "../ui/motion.js";
import { faceLines, checklistCounts } from "./cardModel.js";
import { columnCount, masonry, visibleRange, dropIndex } from "./layout.js";
import { wallOrder, railLabels, railCounts, planMove, keyboardTarget, neighbour } from "./wallModel.js";
import { openCard } from "./cardEditor.js";
import { ensureKeepCss } from "./keepCss.js";
import { h, icon } from "./dom.js";
import { listFromText } from "./cardModel.js";
import { fetchPreview, hostOf } from "../capture/linkPreview.js";
import { openSketch } from "./sketchPad.js";
import { voiceSupported, startVoice } from "../capture/voiceCapture.js";
import { BACKGROUNDS, SIZES, MIN_COL_BY_SIZE, PAGE_COLORS, pageRel } from "./wallStyle.js";

const MIN_COL = MIN_COL_BY_SIZE.comfortable; // narrowest a column gets before the wall drops a column (the Style panel changes it)
const DRAG_START = 5;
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

  // ---- DOM ----
  const live = h("div", { class: "kpLive", "aria-live": "polite", role: "status" });
  const search = h("input", { class: "kpSearch", type: "search", placeholder: "Search the wall", "aria-label": "Search the wall" });
  const railEl = h("nav", { class: "kpRail", "aria-label": "Keep" });
  const space = h("div", { class: "kpSpace" });
  const scroll = h("div", { class: "kpScroll", tabindex: "-1" }, space);
  const gap = h("div", { class: "kpGap", hidden: true });
  space.append(gap);
  const addBox = h("textarea", { placeholder: "Take a note…", "aria-label": "Take a note. Enter keeps it; Shift+Enter adds a line.", rows: "1" });
  const listBtn = h("button", { class: "kpIconBtn", type: "button", "aria-label": "Keep each line as a checklist item", title: "Keep each line as a checklist item" }, icon("check"));
  const tool = (label, ico) => h("button", { class: "kpIconBtn", type: "button", "aria-label": label, title: label }, icon(ico));
  const linkBtn = tool("Keep a link", "link");
  const photoBtn = tool("Keep photos", "photo");
  const fileBtn = tool("Keep files", "file");
  const sketchBtn = tool("Draw a sketch", "pen");
  const micBtn = voiceSupported() ? tool("Say a note", "mic") : null;
  const compose = h("div", { class: "kpCompose" }, addBox, listBtn, linkBtn, photoBtn, fileBtn, sketchBtn, micBtn);
  const searchBox = h("label", { class: "kpSearchBox" }, icon("search"), search);
  const closeBtn = h("button", { class: "kpBtn kpClose", type: "button", text: "Close" });
  const styleBtn = h("button", { class: "kpBtn kpStyleBtn", type: "button", "aria-haspopup": "dialog", "aria-expanded": "false" }, icon("style"), h("span", { text: "Style" }));
  const stylePanel = h("div", { class: "kpStylePanel", role: "dialog", "aria-label": "Style this page", hidden: true });
  const bar = h("header", { class: "kpToolbar" }, compose, searchBox, styleBtn, closeBtn, stylePanel);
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
    const counts = checklistCounts(c.body);
    const hiddenOpen = lines.filter((l) => !(l.check && l.done)).length - open.length;
    const more = [];
    if (hiddenOpen > 0) more.push(`+ ${hiddenOpen} more`);
    if (counts.done) more.push(`${hiddenOpen > 0 ? "" : "+ "}${counts.done} done · folded`);
    if (more.length) face.append(h("div", { class: "kpMore", text: more.join(" · ") }));
    if (e.linked) face.append(h("div", { class: "kpMore", text: e.rel || "Linked page" }));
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
    if (!shown.length) {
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

  /** A link card from a web address. The title and site are filled in a moment later when the page can be read. */
  async function addLink(url) {
    const clean = url.trim();
    const host = hostOf(clean) || clean;
    const res = await store.create({ page: pageId, kind: "link", body: host, labels: rail.kind === "label" ? [rail.label] : [], extra: { url: clean, site: host } });
    if (!res.ok) return say(res.error || "Could not keep that link. Try again.");
    addBox.value = "";
    addBox.style.height = "";
    say("Kept the link.");
    try {
      const got = await fetchPreview(clean);
      if (!got.ok || !store.get(res.id)) return;
      const p = got.preview;
      const title = (p.title || host).replace(/\s+/g, " ").trim();
      await store.setText(res.id, p.description ? `${title}\n\n${p.description}\n` : `${title}\n`);
      await store.patch(res.id, { title, site: p.site || host, ...(p.description ? { description: p.description } : {}) });
    } catch {
      /* the card stays as the plain link */
    }
  }

  async function onLinkButton() {
    if (isBareUrl(addBox.value)) return addLink(addBox.value);
    let clip = "";
    try {
      clip = (await navigator.clipboard?.readText?.()) || "";
    } catch {
      /* clipboard not allowed: fall through to the box */
    }
    if (isBareUrl(clip)) return addLink(clip);
    addBox.focus();
    say("Paste a web address in the box and press Enter.");
  }

  /** Photos or files: the person picks them, the host copies them into Keep/_attachments, one card each. */
  async function addAttachments(kind) {
    if (!bridge.attach) return say("Photos and files work in the desktop app.");
    const res = await bridge.attach({ root, kind });
    if (res?.canceled) return;
    if (!res?.ok) return say(res?.error || "Could not keep that.");
    const labels = rail.kind === "label" ? [rail.label] : [];
    let made = 0;
    for (const f of res.files) {
      const extra = kind === "photo" ? { image: f.rel } : { file: f.rel, ...(f.mime ? { mime: f.mime } : {}) };
      const r = await store.create({ page: pageId, kind, body: kind === "photo" ? "" : f.name, labels, extra });
      if (r.ok) made++;
    }
    const what = kind === "photo" ? (made === 1 ? "photo" : "photos") : made === 1 ? "file" : "files";
    say(made ? `Kept ${made} ${what}.${res.warnings?.length ? " " + res.warnings.join(" ") : ""}` : res.warnings?.join(" ") || "Nothing was kept.");
  }

  /** A sketch: drawn on the pad, saved as a PNG beside the cards, kept as a picture card. */
  let sketching = false;
  function addSketch() {
    if (sketching) return;
    if (!bridge.saveImage) return say("Sketches work in the desktop app.");
    sketching = true;
    openSketch({
      layer,
      say,
      onClose: () => {
        sketching = false;
        addBox.focus();
      },
      onKeep: async (bytes) => {
        const saved = await bridge.saveImage({ root, bytes });
        if (!saved?.ok) return { ok: false, error: saved?.error || "Could not save the sketch." };
        const r = await store.create({ page: pageId, kind: "photo", body: "Sketch", labels: rail.kind === "label" ? [rail.label] : [], extra: { image: saved.rel, sketch: true } });
        if (!r.ok) return { ok: false, error: r.error || "Could not keep the sketch." };
        say("Kept the sketch.");
        return { ok: true };
      },
    });
  }

  /** Say a note: the words are written into the box (nothing is kept until you press Enter). */
  let voice = null;
  async function toggleVoice() {
    if (voice) {
      const v = voice;
      voice = null;
      micBtn.setAttribute("aria-pressed", "false");
      say("Writing down what you said…");
      try {
        const text = await v.stop();
        if (text) {
          addBox.value = addBox.value ? `${addBox.value.replace(/\s+$/, "")} ${text}` : text;
          addBox.dispatchEvent(new Event("input"));
          say("Done. Press Enter to keep it.");
        } else say("Didn't catch anything.");
      } catch (e) {
        say(String(e?.message || e));
      }
      addBox.focus();
      return;
    }
    try {
      voice = await startVoice();
      micBtn.setAttribute("aria-pressed", "true");
      say("Listening. Press the microphone again when you are done.");
    } catch (e) {
      voice = null;
      say(String(e?.message || e));
    }
  }

  async function addCard(asList) {
    const text = addBox.value.replace(/\s+$/, "");
    if (!text.trim()) return;
    if (!asList && isBareUrl(text)) return addLink(text);
    let body = text;
    let kind = "note";
    if (asList) {
      const lines = text.split(/\r?\n/);
      const title = lines.length > 1 ? lines[0] : "";
      const items = listFromText(lines.length > 1 ? lines.slice(1).join("\n") : text);
      body = title ? `${title}\n\n${items}` : items;
      kind = "list";
    }
    const labels = rail.kind === "label" ? [rail.label] : [];
    const res = await store.create({ page: pageId, kind, body, labels });
    if (!res.ok) return say(res.error || "Could not keep that. Try again.");
    addBox.value = "";
    addBox.style.height = "";
    say("Kept it.");
  }
  addBox.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      addCard(false);
    }
  });
  addBox.addEventListener("input", () => {
    addBox.style.height = "auto";
    addBox.style.height = `${Math.min(addBox.scrollHeight, 200)}px`;
  });
  listBtn.addEventListener("click", () => addCard(true));
  linkBtn.addEventListener("click", onLinkButton);
  photoBtn.addEventListener("click", () => addAttachments("photo"));
  fileBtn.addEventListener("click", () => addAttachments("file"));
  sketchBtn.addEventListener("click", addSketch);
  micBtn?.addEventListener("click", toggleVoice);

  // ---- style: background and card size, saved in Keep/_wall.md ----
  function applyStyle() {
    const st = store.getStyle(pageId);
    layer.dataset.bg = st.background;
    layer.dataset.size = st.size;
    const next = MIN_COL_BY_SIZE[st.size] || MIN_COL;
    if (next !== minCol) {
      minCol = next;
      if (els.size || shown.length) queueRelayout();
    }
  }
  let confirmPageDelete = false;
  function drawStylePanel() {
    const st = store.getStyle(pageId);
    const seg = (label, key, options, names) =>
      h("div", { class: "kpSegGroup" }, h("div", { class: "kpSegLabel", text: label }), h("div", { class: "kpSeg", role: "group", "aria-label": label }, options.map((o) => {
        const b = h("button", { type: "button", "aria-pressed": st[key] === o ? "true" : "false", text: names[o] });
        b.addEventListener("click", async () => {
          const r = await store.setStyle({ [key]: o }, pageId);
          if (!r.ok) say(r.error || "Could not save the style.");
        });
        return b;
      })));
    const page = store.getPage(pageId);
    const parts = [h("div", { class: "kpStyleHead", text: pageId ? "This page" : "Style this page" })];
    if (pageId) {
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
      parts.push(h("div", { class: "kpSegGroup" }, h("div", { class: "kpSegLabel", text: "Name" }), name), h("div", { class: "kpSegGroup" }, h("div", { class: "kpSegLabel", text: "Colour" }), dots));
    }
    parts.push(
      seg("Background", "background", BACKGROUNDS, { plain: "Plain", dots: "Dots", grid: "Grid" }),
      seg("Card size", "size", SIZES, { compact: "Compact", comfortable: "Comfortable", large: "Large" }),
      h("p", { class: "kpStyleNote", text: `Light or dark and the accent colour follow the app's look in Settings. Saved in ${pageRel(pageId)}, so the phone and Claude see it too.` }),
    );
    if (pageId) {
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
      parts.push(del);
    }
    stylePanel.replaceChildren(...parts);
  }
  function setStyleOpen(on) {
    stylePanel.hidden = !on;
    if (!on) confirmPageDelete = false;
    styleBtn.setAttribute("aria-expanded", on ? "true" : "false");
    if (on) drawStylePanel();
  }
  styleBtn.addEventListener("click", () => setStyleOpen(stylePanel.hidden));
  layer.addEventListener("pointerdown", (ev) => {
    if (!stylePanel.hidden && !ev.target.closest?.(".kpStylePanel, .kpStyleBtn")) setStyleOpen(false);
  });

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
    if (opened || sketching) return;
    if (ev.key === "Escape") {
      if (!stylePanel.hidden) {
        setStyleOpen(false);
        styleBtn.focus();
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
  scroll.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || opened) return;
    const slot = ev.target.closest?.(".kpSlot");
    if (!slot || ev.target.closest(".kpBox")) return;
    drag = { id: slot.dataset.id, slot, startX: ev.clientX, startY: ev.clientY, moved: false, pointer: ev.pointerId };
  });

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", () => cancelDrag());

  function spacePoint(ev) {
    const r = space.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }

  function beginDrag(ev) {
    const e = store.get(drag.id);
    const slot = drag.slot;
    const rect = slot.firstElementChild.getBoundingClientRect();
    const sp = space.getBoundingClientRect();
    drag.moved = true;
    drag.entry = e;
    drag.offX = ev.clientX - rect.left;
    drag.offY = ev.clientY - rect.top;
    drag.h = rect.height;
    drag.w = rect.width;
    drag.others = shown.filter((x) => x.id !== drag.id);
    drag.index = shown.findIndex((x) => x.id === drag.id);
    drag.base = computeLayout(drag.others).items; // where cards sit with no gap; stable, so the drop target does not flicker
    slot.dataset.dragging = "1";
    try {
      slot.setPointerCapture?.(drag.pointer);
    } catch {
      /* the pointer is already gone */
    }
    gap.hidden = false;
    gap.style.height = `${drag.h}px`;
    gap.style.width = `${drag.w}px`;
    placeGap();
    slot.style.transform = `translate(${rect.left - sp.left}px, ${rect.top - sp.top}px)`;
    lift(slot.firstElementChild);
    slot.firstElementChild.dataset.lifted = "1";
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
      () => [...els.entries()].filter(([id]) => id !== drag.id).map(([, s]) => s.firstElementChild),
      () => {
        const l = placeGap();
        space.style.height = `${l.height}px`;
        syncVisible();
      },
    );
  }

  function onMove(ev) {
    if (!drag || ev.pointerId !== drag.pointer) return;
    if (!drag.moved) {
      if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < DRAG_START) return;
      beginDrag(ev);
    }
    drag.last = ev;
    const p = spacePoint(ev);
    drag.slot.style.transform = `translate(${p.x - drag.offX}px, ${p.y - drag.offY}px)`;
    // over a label or the archive in the rail?
    const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.(".kpRailItem");
    const target = under && (under.dataset.label || under.dataset.archive || under.dataset.trash || under.hasAttribute("data-page")) ? under : null;
    railEl.querySelectorAll("[data-drop]").forEach((n) => n !== target && n.removeAttribute("data-drop"));
    if (target) target.dataset.drop = "1";
    drag.rail = target;
    if (target) return;
    const index = dropIndex(drag.base, p);
    if (index !== drag.index) {
      drag.index = index;
      slideOthers();
    }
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
          const p = spacePoint(ev);
          drag.slot.style.transform = `translate(${p.x - drag.offX}px, ${p.y - drag.offY}px)`;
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
    flip([inner], () => {
      delete inner.dataset.lifted;
      inner.style.transform = "";
      delete slot.dataset.dragging;
      if (pos) place(slot, pos);
    });
    gap.hidden = true;
    railEl.querySelectorAll("[data-drop]").forEach((n) => n.removeAttribute("data-drop"));
  }

  async function onUp(ev) {
    if (!drag || ev.pointerId !== drag.pointer) return;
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
    close() {
      cancelDrag();
      voice?.cancel?.();
      resizeObs?.disconnect();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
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
