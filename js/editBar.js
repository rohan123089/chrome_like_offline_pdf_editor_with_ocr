/**
 * The edit bar (tools, saved pens, undo/redo/delete) and its pen palette. It lives in the top bar
 * by default; dragging its grip pulls it out as a floating black bar that docks to the bottom,
 * left or right edge of the viewer, floats where dropped, or goes back into the top bar.
 * The same element is moved between parents, so every button keeps its handlers.
 */

import {
  DEFAULT_POSITION,
  EDGE_MARGIN,
  edgePreviewRect,
  normalizePosition,
  placeBar,
  placePopover,
  popoverSide,
  pulledOut,
  resolveDrop,
} from "./core/editBarLayout.js";

const STORAGE_KEY = "pdfEditor.editBarPos";

let bar = null;
let slot = null;
let grip = null;
let palette = null;
let toolOptions = null;
let statusStrip = null;
let toolbar = null;
let viewer = null;
let edgeEl = null;
let pos = { ...DEFAULT_POSITION };
let dragging = false;

function loadPosition() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    // First run: a floating bar docked to the right edge, mid-height (the Edit button shows/hides it).
    if (!raw) return { dock: "right", y: Math.round(window.innerHeight / 2) };
    return normalizePosition(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_POSITION };
  }
}

function savePosition() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pos));
  } catch {
    /* ignore */
  }
}

/** Current dock: "topbar" | "bottom" | "left" | "right" | "float". */
export function editBarDock() {
  return bar?.dataset.dock || "topbar";
}

function viewerRect() {
  const r = viewer?.getBoundingClientRect();
  if (r && r.width > 40 && r.height > 40) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const top = toolbar?.getBoundingClientRect().bottom || 0;
  return { left: 0, top, right: window.innerWidth, bottom: window.innerHeight };
}

function rectOf(el) {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
}

function placePalette() {
  if (!palette || editBarDock() === "topbar") return;
  const dock = editBarDock();
  palette.classList.toggle("vertical", dock === "left" || dock === "right");
  if (!palette.offsetWidth) return;
  const b = rectOf(bar);
  const size = { width: palette.offsetWidth, height: palette.offsetHeight };
  const side = popoverSide(dock, b, window.innerHeight);
  const { left, top } = placePopover(side, b, size, { width: window.innerWidth, height: window.innerHeight }, { gap: 8 });
  palette.style.left = `${Math.round(left)}px`;
  palette.style.top = `${Math.round(top)}px`;
}

function layout() {
  if (!bar || editBarDock() === "topbar" || dragging) return;
  if (!bar.offsetWidth) return;
  const { left, top } = placeBar(pos, { width: bar.offsetWidth, height: bar.offsetHeight }, viewerRect(), EDGE_MARGIN);
  bar.style.left = `${Math.round(left)}px`;
  bar.style.top = `${Math.round(top)}px`;
  placePalette();
}

function apply(next, { persist = true } = {}) {
  pos = normalizePosition(next);
  if (pos.dock === "topbar") {
    bar.dataset.dock = "topbar";
    bar.style.removeProperty("left");
    bar.style.removeProperty("top");
    if (bar.parentElement !== slot) slot.append(bar);
    if (toolOptions && toolOptions.parentElement !== statusStrip) statusStrip.append(toolOptions);
  } else {
    bar.dataset.dock = pos.dock;
    if (bar.parentElement !== document.body) document.body.append(bar);
    if (toolOptions && toolOptions.parentElement !== palette) palette.append(toolOptions);
    layout();
  }
  if (persist) savePosition();
}

function showPreview(drop) {
  slot.classList.toggle("dropTarget", drop?.dock === "topbar");
  const rect = drop ? edgePreviewRect(drop.dock, viewerRect()) : null;
  edgeEl.hidden = !rect;
  if (!rect) return;
  Object.assign(edgeEl.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
}

function dropFor() {
  const topBarBottom = toolbar?.getBoundingClientRect().bottom || 0;
  return resolveDrop(rectOf(bar), viewerRect(), { topBarBottom });
}

function wireDrag() {
  let pointerId = null;
  let start = null;
  let offset = { x: 0, y: 0 };

  const gripOffset = () => {
    const g = grip.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    return { x: g.left + g.width / 2 - b.left, y: g.top + g.height / 2 - b.top };
  };

  const moveTo = (clientX, clientY) => {
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    const left = Math.max(4, Math.min(clientX - offset.x, window.innerWidth - w - 4));
    const top = Math.max(0, Math.min(clientY - offset.y, window.innerHeight - h - 4));
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
    placePalette();
  };

  grip.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    pointerId = event.pointerId;
    start = { x: event.clientX, y: event.clientY };
    dragging = false;
    grip.setPointerCapture?.(pointerId);
  });

  grip.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointerId || !start) return;
    if (!dragging) {
      if (!pulledOut(event.clientX - start.x, event.clientY - start.y)) return;
      // Horizontal floating bar while dragging, grip under the pointer.
      apply({ dock: "float", x: event.clientX, y: event.clientY }, { persist: false });
      dragging = true;
      bar.classList.add("dragging");
      offset = gripOffset();
    }
    moveTo(event.clientX, event.clientY);
    showPreview(dropFor());
  });

  const finish = (event) => {
    if (event.pointerId !== pointerId) return;
    grip.releasePointerCapture?.(pointerId);
    pointerId = null;
    start = null;
    if (!dragging) return;
    dragging = false;
    bar.classList.remove("dragging");
    const drop = dropFor();
    showPreview(null);
    apply(drop);
  };
  grip.addEventListener("pointerup", finish);
  grip.addEventListener("pointercancel", finish);

  grip.addEventListener("dblclick", () => apply({ dock: "topbar" }));
}

/**
 * Popover next to a control in the edit bar, its palette, or the top bar: opens toward the page.
 * Sets left/top/max-height on `pop` and shows it.
 */
export function placeNearBar(pop, anchor, { gap = 6, align = "start" } = {}) {
  pop.hidden = false;
  const inBar = Boolean(anchor?.closest?.("#editBar, #editBarPalette"));
  const dock = inBar ? editBarDock() : "topbar";
  const a = rectOf(anchor);
  const side = popoverSide(dock, a, window.innerHeight);
  pop.style.maxHeight = "";
  const size = { width: pop.offsetWidth, height: pop.offsetHeight };
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const { left, top, maxHeight } = placePopover(side, a, size, viewport, { gap, align });
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.maxHeight = `${Math.round(maxHeight)}px`;
}

export function initEditBar({ $ }) {
  bar = $("editBar");
  slot = $("editBarSlot");
  grip = $("editBarGrip");
  toolOptions = $("toolOptions");
  statusStrip = $("statusStrip");
  toolbar = $("toolbar");
  viewer = $("viewer");
  if (!bar || !slot || !grip) return;

  palette = document.createElement("div");
  palette.id = "editBarPalette";
  document.body.append(palette);
  edgeEl = document.createElement("div");
  edgeEl.className = "editBarDropEdge";
  edgeEl.hidden = true;
  document.body.append(edgeEl);

  wireDrag();
  apply(loadPosition(), { persist: false });

  window.addEventListener("resize", () => layout());
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(() => layout());
    ro.observe(bar);
    if (viewer) ro.observe(viewer);
    new ResizeObserver(() => placePalette()).observe(palette);
  }
}
