/**
 * The sketch pad: a plain drawing surface over the wall. Pen in a few colours and sizes, undo, clear, and "Keep sketch",
 * which hands the PNG to the caller (the wall saves it beside the cards and makes a card). Colours come from the
 * app's tokens, so the pad matches the look; the picture is saved on an opaque paper colour so it reads in any look.
 */
import { PEN_SIZES, newStroke, addPoint, strokePath, isBlank, undone } from "./sketchModel.js";
import { h } from "./dom.js";

const W = 900; // drawing width in pixels (the pad scales to fit)
const H = 560;

function paint(ctx, stroke) {
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = stroke.size;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const steps = strokePath(stroke);
  if (steps.length === 1 && steps[0].op === "dot") {
    ctx.beginPath();
    ctx.arc(steps[0].x, steps[0].y, stroke.size / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  for (const s of steps) {
    if (s.op === "move") ctx.moveTo(s.x, s.y);
    else if (s.op === "quad") ctx.quadraticCurveTo(s.cx, s.cy, s.x, s.y);
    else ctx.lineTo(s.x, s.y);
  }
  ctx.stroke();
}

/**
 * @param {{ layer: HTMLElement, say: (m: string) => void, onKeep: (bytes: Uint8Array) => Promise<{ ok: boolean, error?: string }>, onClose?: () => void }} deps
 */
export function openSketch({ layer, say, onKeep, onClose }) {
  const cs = getComputedStyle(layer);
  const tok = (name) => cs.getPropertyValue(name).trim();
  // Tokens only (check-tokens). Paper/ink/accent come from the live look; no hex fallbacks.
  const paper = tok("--surface") || tok("--color-surface");
  const colors = [tok("--ink") || tok("--color-text"), tok("--accent"), tok("--color-accent-2"), tok("--muted")].filter(Boolean);

  const strokes = [];
  let live = null;
  let color = colors[0];
  let size = PEN_SIZES[1];
  let busy = false;
  let closed = false;

  const canvas = h("canvas", { class: "kpSketchCanvas", width: String(W), height: String(H), "aria-label": "Drawing surface" });
  const ctx = canvas.getContext("2d");
  const base = document.createElement("canvas");
  base.width = W;
  base.height = H;
  const bctx = base.getContext("2d");

  function clearBase() {
    bctx.fillStyle = paper;
    bctx.fillRect(0, 0, W, H);
  }
  function redrawAll() {
    clearBase();
    for (const s of strokes) paint(bctx, s);
    show();
  }
  function show() {
    ctx.drawImage(base, 0, 0);
    if (live) paint(ctx, live);
  }
  clearBase();
  show();

  const point = (ev) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((ev.clientX - r.left) / r.width) * W, y: ((ev.clientY - r.top) / r.height) * H };
  };
  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || busy) return;
    const p = point(ev);
    live = newStroke(color, size, p.x, p.y);
    try {
      canvas.setPointerCapture?.(ev.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    show();
    sync();
  });
  canvas.addEventListener("pointermove", (ev) => {
    if (!live) return;
    // coalesced events keep fast strokes smooth
    const batch = ev.getCoalescedEvents?.();
    for (const e of batch?.length ? batch : [ev]) {
      const p = point(e);
      addPoint(live, p.x, p.y);
    }
    show();
  });
  const end = () => {
    if (!live) return;
    paint(bctx, live);
    strokes.push(live);
    live = null;
    show();
    sync();
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);

  // ---- toolbar ----
  const colorBtns = colors.map((c, i) => {
    const b = h("button", { class: "kpPen", type: "button", "aria-label": ["Ink", "Accent", "Green", "Grey"][i] + " pen", "aria-pressed": i === 0 ? "true" : "false", style: `--pen:${c}` });
    b.addEventListener("click", () => {
      color = c;
      colorBtns.forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false"));
    });
    return b;
  });
  const sizeBtns = PEN_SIZES.map((n, i) => {
    const b = h("button", { class: "kpPenSize", type: "button", "aria-label": ["Thin", "Medium", "Thick"][i] + " line", "aria-pressed": n === size ? "true" : "false" }, h("span", { style: `width:${n + 4}px;height:${n + 4}px` }));
    b.addEventListener("click", () => {
      size = n;
      sizeBtns.forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false"));
    });
    return b;
  });
  const undoBtn = h("button", { class: "kpBtn", type: "button", text: "Undo" });
  const clearBtn = h("button", { class: "kpBtn", type: "button", text: "Clear" });
  const cancelBtn = h("button", { class: "kpBtn", type: "button", text: "Cancel" });
  const keepBtn = h("button", { class: "kpBtn primary", type: "button", text: "Keep sketch" });
  const bar = h("div", { class: "kpSketchBar" }, h("div", { class: "kpPens", role: "group", "aria-label": "Pen colour" }, colorBtns), h("div", { class: "kpPens", role: "group", "aria-label": "Line width" }, sizeBtns), undoBtn, clearBtn, h("span", { style: "flex:1" }), cancelBtn, keepBtn);
  const panel = h("div", { class: "kpSketch", role: "dialog", "aria-label": "Sketch" }, h("div", { class: "kpSketchHead", text: "Sketch" }), h("div", { class: "kpSketchStage" }, canvas), bar);
  const scrim = h("div", { class: "kpScrim" });
  const wrap = h("div", { class: "kpOpenWrap" }, panel);
  layer.append(scrim, wrap);

  function sync() {
    undoBtn.disabled = !strokes.length;
    clearBtn.disabled = !strokes.length;
    keepBtn.disabled = busy || isBlank(strokes);
  }
  sync();

  undoBtn.addEventListener("click", () => {
    strokes.splice(0, strokes.length, ...undone(strokes));
    redrawAll();
    sync();
  });
  clearBtn.addEventListener("click", () => {
    strokes.length = 0;
    redrawAll();
    sync();
  });

  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    scrim.remove();
    wrap.remove();
    onClose?.();
  }
  cancelBtn.addEventListener("click", close);
  scrim.addEventListener("click", close);

  keepBtn.addEventListener("click", async () => {
    if (busy || isBlank(strokes)) return;
    busy = true;
    sync();
    const blob = await new Promise((r) => base.toBlob(r, "image/png"));
    if (!blob) {
      busy = false;
      sync();
      return say("Could not make the picture.");
    }
    const res = await onKeep(new Uint8Array(await blob.arrayBuffer()));
    busy = false;
    if (res?.ok) close();
    else {
      sync();
      say(res?.error || "Could not keep the sketch.");
    }
  });

  function onKey(ev) {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      ev.preventDefault();
      close();
    } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "z") {
      ev.preventDefault();
      if (!undoBtn.disabled) undoBtn.click();
    }
  }
  document.addEventListener("keydown", onKey, true);
  queueMicrotask(() => canvas.focus?.());
  return { close, get strokes() { return strokes; } };
}
