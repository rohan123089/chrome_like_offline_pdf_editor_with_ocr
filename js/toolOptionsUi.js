/**
 * Pen chrome: the tool settings line under the toolbar (palette, widths, Save pen, eraser),
 * saved pens in the toolbar, the add-color picker and the long-press "Remove" menu.
 * State lives in the app (toolPrefs); this module only draws it and reports taps.
 */

import { COLOR_GRID, PEN_WIDTHS, HIGHLIGHT_WIDTHS, ERASER_MIN, ERASER_MAX, roleForTool, normalizeHex, currentPen, hasFavorite } from "./toolPrefs.js";

const LONG_PRESS_MS = 550;

/**
 * Long-press (touch/pen/mouse held) or right-click calls onLong; the click that ends a long
 * press is swallowed so it doesn't also count as a tap.
 */
export function wireLongPress(el, onLong) {
  let timer = 0;
  let fired = false;
  const clear = () => {
    clearTimeout(timer);
    timer = 0;
  };
  el.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    fired = false;
    clear();
    timer = setTimeout(() => {
      fired = true;
      onLong(el);
    }, LONG_PRESS_MS);
  });
  for (const type of ["pointerup", "pointerleave", "pointercancel"]) el.addEventListener(type, clear);
  el.addEventListener(
    "click",
    (event) => {
      if (!fired) return;
      fired = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
  el.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    clear();
    onLong(el);
  });
}

/** A round color button. */
export function makeSwatch(color, { selected = false, title = color, onPick, onRemove = null, keepFocus = false } = {}) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `swatch${selected ? " on" : ""}`;
  b.style.setProperty("--swatch", color);
  b.title = onRemove ? `${title} (long-press or right-click to remove)` : title;
  b.setAttribute("aria-label", title);
  b.setAttribute("aria-pressed", selected ? "true" : "false");
  b.dataset.color = color;
  if (keepFocus) b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", () => onPick?.(color));
  if (onRemove) wireLongPress(b, () => onRemove(color, b));
  return b;
}

/**
 * @param {{
 *   $: (id: string) => HTMLElement,
 *   getPrefs: () => object,
 *   getTool: () => string,
 *   getColor: (role: string) => string,
 *   actions: {
 *     setColor(role: string, color: string): void,
 *     setSize(role: string, size: number): void,
 *     addColor(role: string, color: string): void,
 *     removeColor(role: string, color: string): void,
 *     saveFavorite(): void,
 *     applyFavorite(fav: object): void,
 *     removeFavorite(fav: object): void,
 *     setEraserMode(mode: string): void,
 *     setEraserSize(size: number): void,
 *   },
 * }} deps
 */
export function createToolOptionsUi({ $, getPrefs, getTool, getColor, actions }) {
  const strip = $("toolOptions");
  const favBox = $("favPens");
  const menu = $("swatchMenu");
  const picker = $("colorPickerPop");
  const hexInput = $("colorPickerHex");
  let menuAction = null;
  let pickerRole = "";
  let pickerValue = "";

  // ---------- remove menu ----------

  function placeNear(pop, anchor) {
    pop.hidden = false;
    const r = anchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    const below = r.bottom + 6;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function openMenu(anchor, label, run) {
    closePicker();
    menuAction = run;
    $("swatchMenuRemoveBtn").textContent = label;
    placeNear(menu, anchor);
    $("swatchMenuRemoveBtn").focus({ preventScroll: true });
  }

  function closeMenu() {
    menu.hidden = true;
    menuAction = null;
  }

  // ---------- color picker ----------

  function setPickerValue(hex) {
    pickerValue = hex;
    $("colorPickerPreview").style.background = hex || "transparent";
    $("colorPickerAddBtn").disabled = !hex;
    hexInput.classList.toggle("invalid", !hex);
    for (const b of $("colorPickerGrid").children) b.classList.toggle("on", b.dataset.color === hex);
    if (hex) $("colorPickerNative").value = hex;
  }

  function openPicker(role, anchor) {
    closeMenu();
    pickerRole = role;
    const names = { draw: "pen", highlight: "highlighter", text: "text" };
    $("colorPickerTitle").textContent = `Add a ${names[role] || ""} color`;
    const start = getColor(role);
    hexInput.value = start;
    setPickerValue(start);
    placeNear(picker, anchor);
    hexInput.focus({ preventScroll: true });
    hexInput.select();
  }

  function closePicker() {
    picker.hidden = true;
    pickerRole = "";
  }

  function confirmPicker() {
    if (!pickerRole || !pickerValue) return;
    actions.addColor(pickerRole, pickerValue);
    closePicker();
  }

  const grid = $("colorPickerGrid");
  for (const row of COLOR_GRID) {
    for (const c of row) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.style.setProperty("--swatch", c);
      b.dataset.color = c;
      b.title = c;
      b.setAttribute("aria-label", c);
      b.addEventListener("click", () => {
        hexInput.value = c;
        setPickerValue(c);
      });
      b.addEventListener("dblclick", () => {
        setPickerValue(c);
        confirmPicker();
      });
      grid.append(b);
    }
  }
  hexInput.addEventListener("input", () => setPickerValue(normalizeHex(hexInput.value)));
  hexInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      confirmPicker();
    } else if (event.key === "Escape") {
      event.preventDefault();
      closePicker();
    }
  });
  $("colorPickerNative").addEventListener("input", (event) => {
    hexInput.value = event.target.value;
    setPickerValue(normalizeHex(event.target.value));
  });
  $("colorPickerAddBtn").addEventListener("click", confirmPicker);
  $("colorPickerCancelBtn").addEventListener("click", closePicker);
  $("swatchMenuRemoveBtn").addEventListener("click", () => {
    const run = menuAction;
    closeMenu();
    run?.();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!menu.hidden && !menu.contains(event.target)) closeMenu();
      if (!picker.hidden && !picker.contains(event.target) && !event.target.closest?.("[data-add-color]")) closePicker();
    },
    true,
  );
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!menu.hidden) closeMenu();
    if (!picker.hidden) closePicker();
  });

  // ---------- settings line ----------

  function chip(label, on, onClick, title = label) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `optChip${on ? " on" : ""}`;
    b.textContent = label;
    b.title = title;
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.addEventListener("click", onClick);
    return b;
  }

  function sep() {
    const s = document.createElement("span");
    s.className = "optSep";
    return s;
  }

  function widthDot(role, w, maxW, on) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `widthDot${on ? " on" : ""}`;
    b.title = `${w}px`;
    b.setAttribute("aria-label", `Thickness ${w}`);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    const dot = document.createElement("span");
    const d = Math.round(4 + 14 * Math.min(1, w / maxW));
    dot.style.width = `${d}px`;
    dot.style.height = role === "highlight" ? `${Math.max(4, Math.round(d * 0.7))}px` : `${d}px`;
    if (role === "highlight") dot.style.borderRadius = "3px";
    b.append(dot);
    b.addEventListener("click", () => actions.setSize(role, w));
    return b;
  }

  function renderInk(role, tool, prefs) {
    const color = getColor(role);
    const palette = prefs.palettes[role];
    const label = document.createElement("span");
    label.className = "optLabel";
    label.textContent = role === "highlight" ? "Highlighter" : role === "text" ? "Text" : tool === "shape" ? "Shapes" : "Pen";
    strip.append(label);
    for (const c of palette) {
      strip.append(
        makeSwatch(c, {
          selected: c === String(color).toLowerCase(),
          onPick: (picked) => actions.setColor(role, picked),
          onRemove: palette.length > 1 ? (removed, el) => openMenu(el, "Remove color", () => actions.removeColor(role, removed)) : null,
          keepFocus: role === "text",
        }),
      );
    }
    const add = document.createElement("button");
    add.type = "button";
    add.className = "swatchAdd";
    add.dataset.addColor = "1";
    add.title = "Add a color";
    add.setAttribute("aria-label", "Add a color");
    add.textContent = "+";
    add.addEventListener("click", () => (picker.hidden ? openPicker(role, add) : closePicker()));
    strip.append(add);
    if (role === "draw" || role === "highlight") {
      strip.append(sep());
      const widths = role === "highlight" ? HIGHLIGHT_WIDTHS : PEN_WIDTHS;
      const maxW = widths[widths.length - 1];
      for (const w of widths) strip.append(widthDot(role, w, maxW, Number(prefs.sizes[role]) === w));
    }
    const pen = currentPen(prefs, tool);
    if (pen) {
      strip.append(sep());
      const saved = hasFavorite(prefs, pen);
      const save = document.createElement("button");
      save.type = "button";
      save.id = "savePenBtn";
      save.className = `optChip savePen${saved ? " on" : ""}`;
      save.disabled = saved;
      save.title = saved ? "This pen is in your saved pens" : "Add this tool, color and thickness to the toolbar";
      save.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="${saved ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg><span>${saved ? "Saved" : "Save pen"}</span>`;
      save.addEventListener("click", actions.saveFavorite);
      strip.append(save);
    }
  }

  function renderEraser(prefs) {
    const label = document.createElement("span");
    label.className = "optLabel";
    label.textContent = "Eraser";
    strip.append(label);
    strip.append(
      chip("Whole object", prefs.eraserMode !== "partial", () => actions.setEraserMode("stroke"), "Erase every mark the eraser touches"),
      chip("Partial", prefs.eraserMode === "partial", () => actions.setEraserMode("partial"), "Erase only the part of a pen stroke under the eraser"),
      sep(),
    );
    const sizeLabel = document.createElement("label");
    sizeLabel.className = "optLabel";
    sizeLabel.textContent = "Size";
    sizeLabel.htmlFor = "eraserSizeRange";
    const range = document.createElement("input");
    range.type = "range";
    range.id = "eraserSizeRange";
    range.min = String(ERASER_MIN);
    range.max = String(ERASER_MAX);
    range.value = String(prefs.eraserSize);
    range.setAttribute("aria-label", "Eraser size");
    const preview = document.createElement("span");
    preview.className = "eraserPreview";
    const showSize = (n) => {
      const d = Math.round(4 + 22 * (n / ERASER_MAX));
      preview.style.width = `${d}px`;
      preview.style.height = `${d}px`;
    };
    showSize(prefs.eraserSize);
    range.addEventListener("input", () => {
      showSize(Number(range.value));
      actions.setEraserSize(Number(range.value));
    });
    strip.append(sizeLabel, range, preview);
  }

  function render() {
    const tool = getTool();
    const prefs = getPrefs();
    const role = roleForTool(tool);
    const keepFocus = strip.contains(document.activeElement) ? document.activeElement.id : "";
    strip.replaceChildren();
    if (role) renderInk(role, tool, prefs);
    else if (tool === "erase") renderEraser(prefs);
    strip.hidden = !strip.childElementCount;
    if (keepFocus) document.getElementById(keepFocus)?.focus({ preventScroll: true });
    renderFavorites();
  }

  function renderFavorites() {
    const prefs = getPrefs();
    const tool = getTool();
    const now = currentPen(prefs, tool);
    favBox.replaceChildren();
    for (const fav of prefs.favorites) {
      const b = document.createElement("button");
      b.type = "button";
      const on = Boolean(now) && now.tool === fav.tool && now.color === fav.color && Number(now.size) === Number(fav.size);
      b.className = `favPen${on ? " on" : ""}${fav.tool === "highlight" ? " hl" : ""}`;
      const what = fav.tool === "highlight" ? "Highlighter" : "Pen";
      b.title = `${what} ${fav.color}, ${fav.size}px (long-press or right-click to remove)`;
      b.setAttribute("aria-label", `${what} ${fav.color} size ${fav.size}`);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      const mark = document.createElement("span");
      const maxW = fav.tool === "highlight" ? HIGHLIGHT_WIDTHS[HIGHLIGHT_WIDTHS.length - 1] : PEN_WIDTHS[PEN_WIDTHS.length - 1];
      const d = Math.round(6 + 12 * Math.min(1, fav.size / maxW));
      mark.style.background = fav.color;
      if (fav.tool === "highlight") {
        mark.style.width = "18px";
        mark.style.height = `${Math.max(5, Math.round(d * 0.75))}px`;
      } else {
        mark.style.width = `${d}px`;
        mark.style.height = `${d}px`;
      }
      b.append(mark);
      b.addEventListener("click", () => actions.applyFavorite(fav));
      wireLongPress(b, () => openMenu(b, "Remove saved pen", () => actions.removeFavorite(fav)));
      favBox.append(b);
    }
    favBox.hidden = !prefs.favorites.length;
  }

  return { render, renderFavorites, openPicker, closePicker, closeMenu };
}
