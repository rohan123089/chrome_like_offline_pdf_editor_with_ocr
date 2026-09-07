/**
 * Board DOM: columns strip, gutters, freeform layer, empty state.
 */

import { strokeWidthForPressure, mapInkPoint } from "../core/stylus.js";

/**
 * @param {HTMLElement} root
 * @param {object} board
 * @param {object} handlers
 */
export function renderBoardChrome(root, board, handlers = {}) {
  root.innerHTML = "";
  root.classList.add("boardRoot");

  const strip = document.createElement("div");
  strip.className = "boardColumnsStrip";
  strip.id = "boardColumnsStrip";

  const freeform = document.createElement("div");
  freeform.className = "boardFreeform";
  freeform.id = "boardFreeform";

  const empty = document.createElement("div");
  empty.className = "boardEmptyHint";
  empty.id = "boardEmptyHint";
  empty.innerHTML = `
    <h2>Board</h2>
    <p>Drop PDFs into columns · Paste screenshots anywhere · Edits on a PDF stick to that page</p>
    <div class="boardEmptyActions">
      <button type="button" class="primary" id="boardAddPdfBtn">Add PDF column</button>
    </div>
  `;

  root.append(empty, strip, freeform);

  empty.querySelector("#boardAddPdfBtn")?.addEventListener("click", () => handlers.onAddPdf?.());

  syncBoardEmpty(root, board);
  rebuildColumns(root, board, handlers);
  renderFreeformItems(root, board, handlers);
}

export function syncBoardEmpty(root, board) {
  const empty = root.querySelector("#boardEmptyHint");
  if (!empty) return;
  empty.classList.toggle("hidden", board.columns.length > 0 || board.items.length > 0);
}

/**
 * Rebuild column shells (keeps structure; callers remount pdf pages).
 */
export function rebuildColumns(root, board, handlers = {}) {
  const strip = root.querySelector("#boardColumnsStrip");
  if (!strip) return;
  strip.innerHTML = "";

  board.columns.forEach((col, index) => {
    const colEl = document.createElement("section");
    colEl.className = `boardColumn${col.id === board.activeColumnId ? " active" : ""}`;
    colEl.dataset.columnId = col.id;
    colEl.style.flex = `${col.widthFrac || 1 / Math.max(1, board.columns.length)} 1 0`;
    colEl.style.minWidth = "180px";

    const chrome = document.createElement("div");
    chrome.className = "boardColumnChrome";
    chrome.innerHTML = `
      <span class="boardColumnName" title="${escapeAttr(col.pdfName)}">${escapeHtml(col.pdfName)}</span>
      <div class="boardColumnActions">
        <button type="button" class="icon-btn boardColZoomOut" title="Zoom out">−</button>
        <button type="button" class="icon-btn boardColZoomIn" title="Zoom in">+</button>
        <button type="button" class="icon-btn boardColAdd" title="Add PDF column">+</button>
        <button type="button" class="icon-btn danger boardColClose" title="Close column">×</button>
      </div>
    `;

    const scroll = document.createElement("div");
    scroll.className = "boardColumnScroll";
    const pages = document.createElement("div");
    pages.className = "boardColumnPages";
    scroll.append(pages);

    colEl.append(chrome, scroll);
    strip.append(colEl);

    chrome.addEventListener("pointerdown", () => handlers.onActivateColumn?.(col.id));
    scroll.addEventListener("pointerdown", () => handlers.onActivateColumn?.(col.id));
    chrome.querySelector(".boardColClose")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onCloseColumn?.(col.id);
    });
    chrome.querySelector(".boardColAdd")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onAddPdf?.();
    });
    chrome.querySelector(".boardColZoomIn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onZoomColumn?.(col.id, 1);
    });
    chrome.querySelector(".boardColZoomOut")?.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onZoomColumn?.(col.id, -1);
    });

    if (index < board.columns.length - 1) {
      const gutter = document.createElement("div");
      gutter.className = "boardGutter";
      gutter.dataset.afterIndex = String(index);
      strip.append(gutter);
      wireGutter(gutter, board, index, handlers);
    }
  });

  // Trailing add affordance when columns exist
  if (board.columns.length) {
    const addCol = document.createElement("button");
    addCol.type = "button";
    addCol.className = "boardAddColumnRail";
    addCol.title = "Add PDF column";
    addCol.textContent = "+";
    addCol.addEventListener("click", () => handlers.onAddPdf?.());
    strip.append(addCol);
  }
}

function wireGutter(gutter, board, leftIndex, handlers) {
  let startX = 0;
  let leftFrac = 0;
  let rightFrac = 0;

  gutter.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    const left = board.columns[leftIndex];
    const right = board.columns[leftIndex + 1];
    if (!left || !right) return;
    startX = event.clientX;
    leftFrac = left.widthFrac;
    rightFrac = right.widthFrac;
    gutter.setPointerCapture(event.pointerId);

    const onMove = (e) => {
      const strip = gutter.parentElement;
      const width = strip?.getBoundingClientRect().width || 1;
      const dx = e.clientX - startX;
      const delta = dx / width;
      const min = 0.12;
      let nextLeft = leftFrac + delta;
      let nextRight = rightFrac - delta;
      if (nextLeft < min) {
        nextRight -= min - nextLeft;
        nextLeft = min;
      }
      if (nextRight < min) {
        nextLeft -= min - nextRight;
        nextRight = min;
      }
      left.widthFrac = nextLeft;
      right.widthFrac = nextRight;
      handlers.onResizeColumns?.();
    };
    const onUp = () => {
      gutter.releasePointerCapture(event.pointerId);
      gutter.removeEventListener("pointermove", onMove);
      gutter.removeEventListener("pointerup", onUp);
      handlers.onResizeEnd?.();
    };
    gutter.addEventListener("pointermove", onMove);
    gutter.addEventListener("pointerup", onUp);
  });
}

export function applyColumnWidths(root, board) {
  root.querySelectorAll(".boardColumn").forEach((el) => {
    const col = board.columns.find((c) => c.id === el.dataset.columnId);
    if (!col) return;
    el.style.flex = `${col.widthFrac || 0.2} 1 0`;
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

/**
 * Render freeform board items into #boardFreeform.
 */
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
      e.stopPropagation();
      handlers.onSelectItem?.(item.id);
      if ((handlers.getTool?.() || "select") === "select") {
        beginDrag(e, el, item, {
          onMove: (x, y, patch) => handlers.onItemChange?.(item.id, patch || { x, y }),
          onDragStart: () => handlers.onDragStart?.(),
          onToggle: (patch) => handlers.onItemChange?.(item.id, patch),
        });
      }
    });
    layer.append(el);
  }
}

export function renderColumnOverlays(root, board, columnId, handlers = {}) {
  const col = board.columns.find((c) => c.id === columnId);
  if (!col) return;
  const overlays = root.querySelectorAll(`.overlay[data-column="${CSS.escape(columnId)}"]`);
  overlays.forEach((overlay) => {
    overlay.innerHTML = "";
    const page = Number(overlay.dataset.page);
    for (const annotation of col.annotations.filter((a) => a.page === page)) {
      const el = document.createElement("div");
      el.className = `ann ${annotation.type}${annotation.id === board.selectedId && board.selectedKind === "annotation" ? " selected" : ""}`;
      el.dataset.id = annotation.id;
      Object.assign(el.style, {
        left: `${annotation.x}px`,
        top: `${annotation.y}px`,
        width: `${annotation.w}px`,
        height: `${annotation.h}px`,
      });
      paintAnnotationContent(el, annotation, {
        selected: annotation.id === board.selectedId && board.selectedKind === "annotation",
        tool: handlers.getTool?.() || "select",
        onChange: (patch) => handlers.onAnnotationChange?.(columnId, annotation.id, patch),
      });
      el.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        handlers.onSelectAnnotation?.(columnId, annotation.id);
        if ((handlers.getTool?.() || "select") === "select") {
          beginDrag(e, el, annotation, {
            onMove: (x, y, patch) =>
              handlers.onAnnotationChange?.(columnId, annotation.id, patch || { x, y }),
            onDragStart: () => handlers.onDragStart?.(),
            onToggle: (patch) => handlers.onAnnotationChange?.(columnId, annotation.id, patch),
          });
        }
      });
      overlay.append(el);
    }
  });
}

function paintAnnotationContent(el, annotation, { selected, tool, onChange }) {
  if (annotation.type === "text" || annotation.type === "note" || annotation.type === "changetext") {
    el.textContent = annotation.text || "";
    el.style.color = annotation.color || "#111827";
    el.style.fontSize = `${annotation.fontSize || 16}px`;
    if (annotation.type === "changetext") el.style.background = annotation.coverColor || "#ffffff";
    if (annotation.type === "note") el.style.background = "rgba(255, 248, 180, 0.95)";
    if (selected && (tool === "select" || tool === "text" || tool === "note" || tool === "changetext")) {
      el.contentEditable = "true";
    }
    el.oninput = () => onChange?.({ text: el.textContent || "" });
  } else if (annotation.type === "highlight") {
    el.style.background = annotation.color || "#fff200";
    el.style.opacity = String(annotation.opacity ?? 0.38);
  } else if (annotation.type === "redact") {
    el.style.background = annotation.color || "#111827";
  } else if (annotation.type === "sticker") {
    const covered = annotation.covered !== false;
    el.classList.add(covered ? "covered" : "uncovered");
    el.title = covered ? "Click to reveal" : "Click to cover again";
    // Cue text only while covered; uncovered is a blank light face (match viewer).
    if (covered) {
      el.textContent = annotation.label || "Tap to reveal";
    }
  } else if (annotation.type === "formtext") {
    el.textContent = annotation.text || "";
    if (selected) el.contentEditable = "true";
    el.oninput = () => onChange?.({ text: el.textContent || "" });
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
    if (pts.length === 1) {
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
        path.setAttribute(
          "stroke-width",
          String(strokeWidthForPressure(base, b.p ?? a.p ?? 0.5)),
        );
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.append(path);
      }
    }
    el.append(svg);
  }
}

function beginDrag(event, el, model, { onMove, onDragStart, onToggle } = {}) {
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
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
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
      // Refresh ink relative to new origin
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
