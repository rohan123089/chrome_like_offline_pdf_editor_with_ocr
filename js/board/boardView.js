/**
 * Board DOM: infinite paper world, free PDF objects, freeform layer.
 */

import { strokeWidthForPressure, mapInkPoint } from "../core/stylus.js";
import { annotationToLayout } from "../core/documentSpace.js";
import { cameraTransformStyle } from "./boardCamera.js";
import { textPadFor, normalizeAlign, makePlainTextEditable, readEditableText } from "../core/textLayout.js";
import { DEFAULT_MARKUP_COLOR, isLineMarkup, markupKind, markupSvg } from "../core/textMarkup.js";

/**
 * @param {HTMLElement} root
 * @param {object} board
 * @param {object} handlers
 */
export function renderBoardChrome(root, board, handlers = {}) {
  root.innerHTML = "";
  root.classList.add("boardRoot");

  const world = document.createElement("div");
  world.className = "boardWorld";
  world.id = "boardWorld";

  const paper = document.createElement("div");
  paper.className = "boardPaper";
  paper.id = "boardPaper";

  const objects = document.createElement("div");
  objects.className = "boardObjects";
  objects.id = "boardObjects";

  const freeform = document.createElement("div");
  freeform.className = "boardFreeform";
  freeform.id = "boardFreeform";

  const empty = document.createElement("div");
  empty.className = "boardEmptyHint";
  empty.id = "boardEmptyHint";
  empty.innerHTML = `
    <h2>Board</h2>
    <p>Drop PDFs onto the paper · Draw or paste anywhere · Scroll to move · Ctrl+scroll or +/− to zoom</p>
    <div class="boardEmptyActions">
      <button type="button" class="primary" id="boardAddPdfBtn">Add PDF</button>
      <button type="button" id="boardFitAllBtn">Fit all</button>
    </div>
  `;

  const toolbar = document.createElement("div");
  toolbar.className = "boardCamToolbar";
  toolbar.id = "boardCamToolbar";
  toolbar.innerHTML = `
    <button type="button" class="icon-btn" id="boardHandBtn" title="Hand (H) — pan">✋</button>
    <button type="button" class="icon-btn" id="boardZoomOutToolBtn" title="Zoom out (− or Ctrl+scroll)">−</button>
    <button type="button" class="icon-btn" id="boardZoomInToolBtn" title="Zoom in (+ or Ctrl+scroll)">+</button>
    <button type="button" class="icon-btn" id="boardFitAllToolBtn" title="Fit all (0)">⊡</button>
    <button type="button" id="boardAddPdfToolBtn" title="Add PDF">Add PDF</button>
  `;

  world.append(paper, objects, freeform);
  root.append(empty, world, toolbar);

  empty.querySelector("#boardAddPdfBtn")?.addEventListener("click", () => handlers.onAddPdf?.());
  empty.querySelector("#boardFitAllBtn")?.addEventListener("click", () => handlers.onFitAll?.());
  toolbar.querySelector("#boardHandBtn")?.addEventListener("click", () => handlers.onToggleHand?.());
  toolbar.querySelector("#boardZoomOutToolBtn")?.addEventListener("click", () => handlers.onZoomCamera?.(-1));
  toolbar.querySelector("#boardZoomInToolBtn")?.addEventListener("click", () => handlers.onZoomCamera?.(1));
  toolbar.querySelector("#boardFitAllToolBtn")?.addEventListener("click", () => handlers.onFitAll?.());
  toolbar.querySelector("#boardAddPdfToolBtn")?.addEventListener("click", () => handlers.onAddPdf?.());

  applyCameraDom(root, board);
  applyWorldSize(root, board);
  syncBoardEmpty(root, board);
  syncHandButton(root, board);
  rebuildColumns(root, board, handlers);
  renderFreeformItems(root, board, handlers);
}

export function applyCameraDom(root, board) {
  const world = root.querySelector("#boardWorld");
  if (!world || !board?.camera) return;
  world.style.transform = cameraTransformStyle(board.camera, window.devicePixelRatio || 1);
  world.style.transformOrigin = "0 0";
  // Dot grid lives on the viewport so the paper is infinite in every direction.
  const s = board.camera.scale || 1;
  const cell = 24 * s;
  root.style.backgroundSize = `${cell}px ${cell}px`;
  root.style.backgroundPosition = `${board.camera.x || 0}px ${board.camera.y || 0}px`;
}

export function applyWorldSize(root, board) {
  const paper = root.querySelector("#boardPaper");
  const world = root.querySelector("#boardWorld");
  if (!paper || !board?.world) return;
  const w = Math.max(2400, board.world.width || 2400);
  const h = Math.max(1800, board.world.height || 1800);
  paper.style.width = `${w}px`;
  paper.style.height = `${h}px`;
  if (world) {
    world.style.width = `${w}px`;
    world.style.height = `${h}px`;
  }
}

export function syncHandButton(root, board) {
  const btn = root.querySelector("#boardHandBtn");
  if (!btn) return;
  btn.classList.toggle("active", board.interactionMode === "hand");
}

export function syncBoardEmpty(root, board) {
  const empty = root.querySelector("#boardEmptyHint");
  if (!empty) return;
  empty.classList.toggle("hidden", board.columns.length > 0 || board.items.length > 0);
}

/**
 * Rebuild free PDF object shells (no gutters, no inner overflow scroll).
 */
export function rebuildColumns(root, board, handlers = {}) {
  const objects = root.querySelector("#boardObjects");
  if (!objects) return;
  objects.innerHTML = "";
  board.columns.forEach((col) => appendColumnEl(root, board, col, handlers));
}

/** Build one PDF object's frame (chrome + empty pages host) without touching the others. */
export function appendColumnEl(root, board, col, handlers = {}) {
  const objects = root.querySelector("#boardObjects");
  if (!objects) return;
  {
    const colEl = document.createElement("section");
    colEl.className = `boardColumn${col.id === board.activeColumnId ? " active" : ""}`;
    colEl.dataset.columnId = col.id;
    colEl.style.left = `${col.x || 0}px`;
    colEl.style.top = `${col.y || 0}px`;
    colEl.style.width = `${col.width || 520}px`;

    const chrome = document.createElement("div");
    chrome.className = "boardColumnChrome";
    chrome.innerHTML = `
      <span class="boardColumnName" title="${escapeAttr(col.pdfName)}">${escapeHtml(col.pdfName)}</span>
      <div class="boardColumnActions">
        <button type="button" class="icon-btn boardColZoomOut" title="Page zoom out">−</button>
        <button type="button" class="icon-btn boardColZoomIn" title="Page zoom in">+</button>
        <button type="button" class="icon-btn danger boardColClose" title="Remove">×</button>
      </div>
      <div class="boardColResize" title="Resize"></div>
    `;

    const pagesHost = document.createElement("div");
    pagesHost.className = "boardColumnScroll";
    const pages = document.createElement("div");
    pages.className = "boardColumnPages";
    pagesHost.append(pages);

    colEl.append(chrome, pagesHost);
    objects.append(colEl);

    chrome.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button") || e.target.closest(".boardColResize")) return;
      handlers.onActivateColumn?.(col.id);
      handlers.onDragObjectStart?.(e, col.id);
    });
    pagesHost.addEventListener("pointerdown", () => handlers.onActivateColumn?.(col.id));
    chrome.querySelector(".boardColClose")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onCloseColumn?.(col.id);
    });
    chrome.querySelector(".boardColZoomIn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onZoomColumn?.(col.id, 1);
    });
    chrome.querySelector(".boardColZoomOut")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onZoomColumn?.(col.id, -1);
    });
    chrome.querySelector(".boardColResize")?.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      handlers.onResizeObjectStart?.(e, col.id);
    });
  }
}

/** @deprecated */
export function applyColumnWidths(root, board) {
  root.querySelectorAll(".boardColumn").forEach((el) => {
    const col = board.columns.find((c) => c.id === el.dataset.columnId);
    if (!col) return;
    el.style.left = `${col.x || 0}px`;
    el.style.top = `${col.y || 0}px`;
    el.style.width = `${col.width || 520}px`;
    el.classList.toggle("active", col.id === board.activeColumnId);
  });
}

export function getColumnElements(root, columnId) {
  const colEl = root.querySelector(`.boardColumn[data-column-id="${CSS.escape(columnId)}"]`);
  if (!colEl) return null;
  return {
    colEl,
    scrollEl: colEl.querySelector(".boardColumnScroll"),
    pagesEl: colEl.querySelector(".boardColumnPages"),
  };
}

export function renderFreeformItems(root, board, handlers = {}) {
  const layer = root.querySelector("#boardFreeform");
  if (!layer) return;
  layer.innerHTML = "";
  for (const item of board.items) {
    const el = document.createElement("div");
    el.className = `ann boardItem ${item.type}${item.id === board.selectedId && board.selectedKind === "item" ? " selected" : ""}`;
    el.dataset.id = item.id;
    Object.assign(el.style, {
      left: `${item.x}px`,
      top: `${item.y}px`,
      width: `${item.w}px`,
      height: `${item.h}px`,
      position: "absolute",
    });
    paintAnnotationContent(el, item, {
      selected: item.id === board.selectedId && board.selectedKind === "item",
      tool: handlers.getTool?.() || "select",
      onChange: (patch) => handlers.onItemChange?.(item.id, patch),
    });
    el.addEventListener("pointerdown", (e) => {
      if (isPanPointer(e, handlers)) return;
      e.stopPropagation();
      handlers.onSelectItem?.(item.id);
      if ((handlers.getTool?.() || "select") === "select") {
        beginDrag(e, el, item, {
          onMove: (x, y, patch) => handlers.onItemChange?.(item.id, patch || { x, y }),
          onDragStart: () => handlers.onDragStart?.(),
          onToggle: (patch) => handlers.onItemChange?.(item.id, patch),
          getScale: () => handlers.getCameraScale?.() || 1,
        });
      }
    });
    layer.append(el);
  }
}

export function renderColumnOverlays(root, board, columnId, handlers = {}) {
  const col = board.columns.find((c) => c.id === columnId);
  if (!col) return;
  const byPage = new Map();
  for (const a of col.annotations) {
    if (!byPage.has(a.page)) byPage.set(a.page, []);
    byPage.get(a.page).push(a);
  }
  const overlays = root.querySelectorAll(`.overlay[data-column="${CSS.escape(columnId)}"]`);
  overlays.forEach((overlay) => {
    const page = Number(overlay.dataset.page);
    const pageAnns = byPage.get(page) || [];
    // Big PDFs: most pages have no annotations — don't churn their DOM on every refresh.
    if (!pageAnns.length && !overlay.firstChild) return;
    overlay.innerHTML = "";
    for (const annotation of pageAnns) {
      const layout = annotationToLayout(annotation, col.zoom || 1);
      const el = document.createElement("div");
      el.className = `ann ${layout.type}${annotation.id === board.selectedId && board.selectedKind === "annotation" ? " selected" : ""}`;
      el.dataset.id = annotation.id;
      Object.assign(el.style, {
        left: `${layout.x}px`,
        top: `${layout.y}px`,
        width: `${layout.w}px`,
        height: `${layout.h}px`,
      });
      paintAnnotationContent(el, layout, {
        selected: annotation.id === board.selectedId && board.selectedKind === "annotation",
        tool: handlers.getTool?.() || "select",
        onChange: (patch) => handlers.onAnnotationChange?.(columnId, annotation.id, patch),
      });
      el.addEventListener("pointerdown", (e) => {
        if (isPanPointer(e, handlers)) return;
        e.stopPropagation();
        const tool = handlers.getTool?.() || "select";
        const textEditTools = new Set(["select", "text", "note", "changetext", "formtext"]);
        const editable =
          annotation.type === "text" ||
          annotation.type === "note" ||
          annotation.type === "changetext" ||
          annotation.type === "formtext";
        if (editable && textEditTools.has(tool) && e.target !== el.querySelector(".resize")) {
          handlers.onSelectAnnotation?.(columnId, annotation.id);
          const body = el.querySelector(".annBody");
          if (body?.isContentEditable || el.isContentEditable) return;
          requestAnimationFrame(() => {
            const node = overlay.querySelector(`.ann[data-id="${CSS.escape(annotation.id)}"]`);
            const focusEl = node?.querySelector?.(".annBody") || node;
            if (focusEl?.isContentEditable) focusEl.focus({ preventScroll: true });
          });
          return;
        }
        handlers.onSelectAnnotation?.(columnId, annotation.id);
        if ((el.querySelector(".annBody")?.isContentEditable || el.isContentEditable) && e.target !== el.querySelector(".resize")) {
          return;
        }
        if (tool === "select") {
          // Drag in layout space; persist as page points.
          beginDrag(e, el, layout, {
            onMove: (x, y, patch) => {
              const pagePatch = {};
              if (patch) {
                if ("x" in patch) pagePatch.x = patch.x / (col.zoom || 1);
                if ("y" in patch) pagePatch.y = patch.y / (col.zoom || 1);
                if (Array.isArray(patch.points)) {
                  const z = col.zoom || 1;
                  pagePatch.points = patch.points.map((p) => ({
                    ...p,
                    x: p.x / z,
                    y: p.y / z,
                  }));
                }
              } else {
                pagePatch.x = x / (col.zoom || 1);
                pagePatch.y = y / (col.zoom || 1);
              }
              handlers.onAnnotationChange?.(columnId, annotation.id, pagePatch);
            },
            onDragStart: () => handlers.onDragStart?.(),
            onToggle: (patch) => handlers.onAnnotationChange?.(columnId, annotation.id, patch),
            getScale: () => handlers.getCameraScale?.() || 1,
          });
        }
      });
      el.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (
          annotation.type === "text" ||
          annotation.type === "note" ||
          annotation.type === "changetext" ||
          annotation.type === "formtext"
        ) {
          handlers.onSelectAnnotation?.(columnId, annotation.id);
          requestAnimationFrame(() => {
            const node = overlay.querySelector(`.ann[data-id="${CSS.escape(annotation.id)}"]`);
            const focusEl = node?.querySelector?.(".annBody") || node;
            if (focusEl?.isContentEditable) focusEl.focus({ preventScroll: true });
          });
        }
      });
      overlay.append(el);
    }
  });
}

/** Hand mode, held Space, or middle button: let the event bubble to the board so it pans. */
function isPanPointer(event, handlers) {
  return event.button === 1 || (handlers.getInteractionMode?.() || "select") === "hand";
}

function paintAnnotationContent(el, annotation, { selected, tool, onChange }) {
  if (annotation.type === "text" || annotation.type === "note" || annotation.type === "changetext") {
    el.style.color = annotation.color || "#111827";
    el.style.fontSize = `${annotation.fontSize || 16}px`;
    el.style.fontWeight = annotation.bold ? "700" : "";
    el.style.fontStyle = annotation.italic ? "italic" : "";
    el.style.textAlign = normalizeAlign(annotation.align);
    el.style.padding = `${textPadFor(annotation.type)}px`;
    if (annotation.type === "changetext") el.style.background = annotation.coverColor || "#ffffff";
    if (annotation.type === "note") el.style.background = "rgba(255, 248, 180, 0.95)";
    const body = document.createElement("div");
    body.className = "annBody";
    body.textContent = annotation.text || "";
    body.spellcheck = false;
    if (selected && (tool === "select" || tool === "text" || tool === "note" || tool === "changetext")) {
      makePlainTextEditable(body);
    }
    body.oninput = () => onChange?.({ text: readEditableText(body) });
    el.append(body);
  } else if (isLineMarkup(annotation)) {
    el.classList.add("markup");
    el.style.background = "transparent";
    el.style.opacity = String(annotation.opacity ?? 1);
    el.insertAdjacentHTML("afterbegin", markupSvg(markupKind(annotation), annotation.w, annotation.h, annotation.color || DEFAULT_MARKUP_COLOR));
  } else if (annotation.type === "highlight") {
    el.style.background = annotation.color || "#fff200";
    el.style.opacity = String(annotation.opacity ?? 0.38);
  } else if (annotation.type === "redact") {
    el.style.background = annotation.color || "#111827";
  } else if (annotation.type === "sticker") {
    const covered = annotation.covered !== false;
    el.classList.add(covered ? "covered" : "uncovered");
    el.title = covered ? "Click to reveal" : "Click to cover again";
    if (covered) el.textContent = annotation.label || "Tap to reveal";
  } else if (annotation.type === "formtext") {
    const body = document.createElement("div");
    body.className = "annBody";
    body.textContent = annotation.text || "";
    body.spellcheck = false;
    if (selected) makePlainTextEditable(body);
    body.oninput = () => onChange?.({ text: readEditableText(body) });
    el.append(body);
  } else if (annotation.type === "formcheck") {
    el.textContent = annotation.checked ? "✓" : "";
  } else if (annotation.type === "sigfield") {
    el.textContent = annotation.label || "Sign here";
  } else if (annotation.type === "watermark") {
    el.textContent = annotation.text || "WATERMARK";
  } else if (annotation.type === "signature" || annotation.type === "image") {
    if (annotation.imageDataUrl) {
      const image = document.createElement("img");
      image.src = annotation.imageDataUrl;
      image.draggable = false;
      el.append(image);
    }
  } else if (annotation.type === "drawing" && annotation.points?.length) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "100%");
    svg.style.overflow = "visible";
    const ox = annotation.x;
    const oy = annotation.y;
    const base = annotation.stroke || 3;
    const pts = annotation.points;
    const color = annotation.color || "#111827";
    if (annotation.highlighter) {
      svg.style.opacity = String(annotation.opacity ?? 0.38);
      el.style.mixBlendMode = "multiply";
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x - ox},${p.y - oy}`).join(" ");
      path.setAttribute("d", pts.length === 1 ? `${d} l0.01,0` : d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", color);
      path.setAttribute("stroke-width", String(base));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      svg.append(path);
    } else if (pts.length === 1) {
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      const w = strokeWidthForPressure(base, pts[0].p ?? 0.5);
      circle.setAttribute("cx", String(pts[0].x - ox));
      circle.setAttribute("cy", String(pts[0].y - oy));
      circle.setAttribute("r", String(Math.max(0.5, w / 2)));
      circle.setAttribute("fill", color);
      svg.append(circle);
    } else {
      for (let i = 1; i < pts.length; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", `M${a.x - ox},${a.y - oy} L${b.x - ox},${b.y - oy}`);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", color);
        path.setAttribute("stroke-width", String(strokeWidthForPressure(base, b.p ?? a.p ?? 0.5)));
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.append(path);
      }
    }
    el.append(svg);
  }
}

function beginDrag(event, el, model, { onMove, onDragStart, onToggle, getScale } = {}) {
  if (event.button != null && event.button !== 0) return;
  const startX = event.clientX;
  const startY = event.clientY;
  const origX = model.x;
  const origY = model.y;
  const origPoints = Array.isArray(model.points) ? model.points.map((p) => ({ ...p })) : null;
  const pid = event.pointerId;
  let moved = false;
  let historyPushed = false;
  try {
    el.setPointerCapture(pid);
  } catch {
    /* ignore */
  }
  const move = (e) => {
    if (e.pointerId !== pid) return;
    const s = Math.max(getScale?.() || 1, 0.001);
    const dx = (e.clientX - startX) / s;
    const dy = (e.clientY - startY) / s;
    if (Math.abs(dx) > 3 / s || Math.abs(dy) > 3 / s) moved = true;
    if (!moved) return;
    if (!historyPushed) {
      onDragStart?.();
      historyPushed = true;
    }
    const x = origX + dx;
    const y = origY + dy;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const patch = { x, y };
    if (model.type === "drawing" && origPoints) {
      patch.points = origPoints.map((p) => mapInkPoint(p, (pt) => ({ x: pt.x + dx, y: pt.y + dy })));
      model.points = patch.points;
      el.querySelectorAll("svg").forEach((n) => n.remove());
      paintAnnotationContent(el, { ...model, x, y, points: patch.points }, {
        selected: true,
        tool: "select",
      });
    }
    onMove?.(x, y, patch);
  };
  const up = (e) => {
    if (e && e.pointerId !== pid) return;
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
    if (!moved) {
      if (model.type === "sticker") {
        if (!historyPushed) onDragStart?.();
        onToggle?.({ covered: !(model.covered !== false) });
      } else if (model.type === "formcheck") {
        if (!historyPushed) onDragStart?.();
        onToggle?.({ checked: !model.checked });
      }
    }
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, "&quot;");
}
