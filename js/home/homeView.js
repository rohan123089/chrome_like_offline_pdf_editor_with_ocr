/**
 * DOM building blocks for the Home browser: element helper, icons, a floating
 * menu, file cards / rows and folder tiles. State lives in homeController.js.
 */

import { folderHue, mapHue, displayName, formatFileSize, formatWhen, countLabel, isNoteName, isPdfName, isHtmlName, extLabel, readingProgress, rankFuzzy } from "./homeModel.js";

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "html") node.innerHTML = v;
    else if (k === "style" && typeof v === "object") {
      for (const [prop, val] of Object.entries(v)) node.style.setProperty(prop.startsWith("--") ? prop : prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), val);
    }
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const SVG_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

export const icons = {
  folder: `<svg ${SVG_ATTRS}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`,
  doc: `<svg ${SVG_ATTRS}><path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4"/></svg>`,
  clock: `<svg ${SVG_ATTRS}><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`,
  cloud: `<svg ${SVG_ATTRS}><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z"/></svg>`,
  terminal: `<svg ${SVG_ATTRS}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3"/><path d="M12 15h5"/></svg>`,
  cloudOff: `<svg ${SVG_ATTRS}><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z"/><path d="M4 4l16 16"/></svg>`,
  board: `<svg ${SVG_ATTRS}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15M3.5 10h5.5"/></svg>`,
  play: `<svg ${SVG_ATTRS}><path d="M8 5.5v13l10.5-6.5z"/></svg>`,
  plus: `<svg ${SVG_ATTRS}><path d="M12 5v14M5 12h14"/></svg>`,
  sparkle: `<svg ${SVG_ATTRS}><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></svg>`,
  up: `<svg ${SVG_ATTRS}><path d="M15 18l-6-6 6-6"/></svg>`,
  chevDown: `<svg ${SVG_ATTRS}><path d="M7 10l5 5 5-5"/></svg>`,
  more: `<svg ${SVG_ATTRS}><circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/></svg>`,
  grid: `<svg ${SVG_ATTRS}><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>`,
  list: `<svg ${SVG_ATTRS}><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>`,
  map: `<svg ${SVG_ATTRS}><rect x="3.5" y="3.5" width="10" height="10" rx="1.5"/><rect x="15" y="3.5" width="5.5" height="5" rx="1"/><rect x="15" y="10" width="5.5" height="10.5" rx="1"/><rect x="3.5" y="15" width="10" height="5.5" rx="1"/></svg>`,
  layers: `<svg ${SVG_ATTRS}><path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/><path d="M3.5 16.5L12 21l8.5-4.5"/></svg>`,
  menu: `<svg ${SVG_ATTRS}><path d="M4 7h16M4 12h16M4 17h10"/></svg>`,
  search: `<svg ${SVG_ATTRS}><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>`,
  note: `<svg ${SVG_ATTRS}><path d="M6 3.5h12v17H6z"/><path d="M9 8h6M9 12h6M9 16h3.5"/></svg>`,
  inbox: `<svg ${SVG_ATTRS}><path d="M4 8l8-4 8 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M4 10h16"/><path d="M9 14h6"/></svg>`,
  eye: `<svg ${SVG_ATTRS}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>`,
  boardAdd: `<svg ${SVG_ATTRS}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M12 9v6M9 12h6"/></svg>`,
  external: `<svg ${SVG_ATTRS}><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`,
  close: `<svg ${SVG_ATTRS}><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  cloudDown: `<svg ${SVG_ATTRS}><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.4 4.3 4.3 0 0 0 7 18z"/><path d="M12 10.5v5.5M9.8 13.8L12 16l2.2-2.2"/></svg>`,
  pin: `<svg ${SVG_ATTRS}><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/></svg>`,
  palette: `<svg ${SVG_ATTRS}><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1.1-1.6-1.1-2.7 0-.9.7-1.6 1.6-1.6h2.1a4.1 4.1 0 0 0 4.1-4.1C20.5 6.8 16.7 3.5 12 3.5z"/><circle cx="7.8" cy="11" r="1"/><circle cx="10.5" cy="7.4" r="1"/><circle cx="15" cy="7.6" r="1"/></svg>`,
  link: `<svg ${SVG_ATTRS}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>`,
  trash: `<svg ${SVG_ATTRS}><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/></svg>`,
  keyboard: `<svg ${SVG_ATTRS}><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7.5 14h9"/></svg>`,
  bundle: `<svg ${SVG_ATTRS}><path d="M3.5 7.5L12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5L12 12l8.5-4.5M12 12v9"/></svg>`,
  scan: `<svg ${SVG_ATTRS}><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 10h8M8 14h5"/></svg>`,
};

export function iconSpan(name, cls = "homeIco") {
  return el("span", { class: cls, html: icons[name] || "" });
}

/**
 * CSS variables for a folder's tint: a chosen hue when the user picked one,
 * otherwise a hue derived from the name.
 * @param {{ hue?: number|null }} [style]
 */
export function tintStyle(name, style = null) {
  const hue = Number.isFinite(style?.hue) ? style.hue : folderHue(name);
  return { "--tint-h": String(hue) };
}

/** The folder's chosen emoji, or its icon. */
function folderGlyph(style, cls) {
  return style?.emoji ? el("span", { class: `${cls} homeEmoji`, text: style.emoji }) : iconSpan("folder", cls);
}

export const TINT_SWATCHES = [8, 28, 45, 90, 140, 172, 200, 222, 258, 290, 325, 350];
export const EMOJI_CHOICES = ["📚", "🫀", "🧠", "🫁", "🩺", "💊", "🧬", "🔬", "📝", "⭐", "🔥", "📌"];

/**
 * Color / emoji picker for a folder. `onPick({ hue, emoji })` receives the new
 * style; `hue: null` returns to the automatic color, `emoji: ""` removes it.
 */
export function showStylePicker(anchor, { name, style, onPick }) {
  const menu = showMenu(anchor, [{ heading: true, label: `Color for ${name}` }]);
  const current = style || {};
  const swatches = el(
    "div",
    { class: "homePickerRow" },
    el("button", {
      type: "button",
      class: `homeSwatch auto${Number.isFinite(current.hue) ? "" : " current"}`,
      title: "Automatic color",
      style: tintStyle(name),
      text: "A",
      onclick: () => {
        closeMenu();
        onPick({ ...current, hue: null });
      },
    }),
    TINT_SWATCHES.map((hue) =>
      el("button", {
        type: "button",
        class: `homeSwatch${current.hue === hue ? " current" : ""}`,
        title: "Use this color",
        style: { "--tint-h": String(hue) },
        onclick: () => {
          closeMenu();
          onPick({ ...current, hue });
        },
      }),
    ),
  );
  const emojiInput = el("input", {
    type: "text",
    class: "homeEmojiInput",
    maxlength: "4",
    placeholder: "Any",
    "aria-label": "Custom emoji",
    value: current.emoji && !EMOJI_CHOICES.includes(current.emoji) ? current.emoji : "",
    onkeydown: (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      const value = [...event.currentTarget.value.trim()].slice(0, 2).join("");
      closeMenu();
      onPick({ ...current, emoji: value });
    },
  });
  const emojis = el(
    "div",
    { class: "homePickerRow emoji" },
    el("button", {
      type: "button",
      class: `homeEmojiChoice${current.emoji ? "" : " current"}`,
      title: "No emoji",
      html: icons.folder,
      onclick: () => {
        closeMenu();
        onPick({ ...current, emoji: "" });
      },
    }),
    EMOJI_CHOICES.map((emoji) =>
      el("button", {
        type: "button",
        class: `homeEmojiChoice${current.emoji === emoji ? " current" : ""}`,
        text: emoji,
        onclick: () => {
          closeMenu();
          onPick({ ...current, emoji });
        },
      }),
    ),
    emojiInput,
  );
  menu.append(swatches, el("div", { class: "homeMenuHeading", text: "Emoji" }), emojis);
  menu.classList.add("homePicker");
  const rect = menu.getBoundingClientRect();
  if (rect.right > window.innerWidth - 8) menu.style.left = `${Math.max(8, window.innerWidth - rect.width - 8)}px`;
  if (rect.bottom > window.innerHeight - 8) menu.style.top = `${Math.max(8, window.innerHeight - rect.height - 8)}px`;
  menu.querySelector(".homeSwatch")?.focus({ preventScroll: true });
  return menu;
}

/* ---------- floating menu ---------- */

let openMenu = null;

export function closeMenu() {
  if (!openMenu) return;
  openMenu.remove();
  openMenu = null;
}

/** True while a floating homeMenu (right-click / overflow) is on screen. */
export function isMenuOpen() {
  return Boolean(openMenu?.isConnected);
}

document.addEventListener("pointerdown", (event) => {
  if (openMenu && !openMenu.contains(event.target)) closeMenu();
}, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && openMenu) {
    event.preventDefault();
    closeMenu();
  }
});
window.addEventListener("resize", closeMenu);

/**
 * @param {HTMLElement|{x:number,y:number}} anchor element or viewport point
 * @param {{ label?: string, hint?: string, tint?: string, icon?: string, onClick?: Function, heading?: boolean, divider?: boolean, active?: boolean, disabled?: boolean, title?: string, danger?: boolean }[]} items
 */
export function showMenu(anchor, items) {
  closeMenu();
  const menu = el("div", { class: "homeMenu", role: "menu" });
  for (const item of items || []) {
    if (item == null || item === false) continue;
    if (item.divider) {
      menu.append(el("div", { class: "homeMenuDivider" }));
      continue;
    }
    if (item.heading) {
      menu.append(el("div", { class: "homeMenuHeading", text: item.label }));
      continue;
    }
    const row = el(
      "button",
      {
        type: "button",
        role: "menuitem",
        class: `homeMenuItem${item.active ? " current" : ""}${item.danger ? " danger" : ""}`,
        style: item.tint ? tintStyle(item.tint, item.tintStyle) : null,
        "aria-disabled": item.disabled ? "true" : null,
        title: item.title || null,
        onclick: () => {
          if (item.disabled) return;
          closeMenu();
          item.onClick?.();
        },
      },
      item.tintStyle?.emoji
        ? el("span", { class: "homeTintEmoji", text: item.tintStyle.emoji })
        : item.tint
          ? el("span", { class: "homeTintDot" })
          : item.icon
            ? iconSpan(item.icon)
            : null,
      el("span", { class: "homeMenuLabel", text: item.label }),
      item.hint ? el("span", { class: "homeMenuHint", text: item.hint }) : null,
    );
    menu.append(row);
  }
  document.body.append(menu);
  const rect = anchor instanceof Element
    ? anchor.getBoundingClientRect()
    : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = rect.left;
  let top = rect.bottom + 6;
  if (left + mw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mw - 8);
  if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  openMenu = menu;
  menu.querySelector(".homeMenuItem")?.focus({ preventScroll: true });
  return menu;
}

/**
 * Arrange sheet: layout miniatures, kind filter, sort, and scope in one quiet panel.
 * Stays open across tweaks; `refreshArrangeSheet()` repaints after state changes.
 * @param {HTMLElement} anchor
 * @param {{
 *   mode: () => "grid"|"list"|"map",
 *   kind: () => string,
 *   sort: () => string,
 *   deep: () => boolean,
 *   mapMetric: () => string,
 *   showKinds: () => boolean,
 *   showOther: () => boolean,
 *   onMode: (mode: string) => void,
 *   onKind: (kind: string) => void,
 *   onSort: (sort: string) => void,
 *   onDeep: () => void,
 *   onMapMetric: (metric: string) => void,
 * }} opts
 */
export function showArrangeSheet(anchor, opts) {
  closeMenu();
  const menu = el("div", { class: "homeMenu homeArrange", role: "dialog", "aria-label": "Arrange" });
  const paint = () => {
    const mode = opts.mode();
    const kind = opts.kind();
    const sort = opts.sort();
    const deep = opts.deep();
    const mapMetric = opts.mapMetric();
    const kids = [];

    kids.push(el("div", { class: "homeMenuHeading", text: "Layout" }));
    kids.push(
      el(
        "div",
        { class: "homeArrangeViews", role: "group", "aria-label": "Layout" },
        arrangeViewBtn({ mode: "grid", label: "Grid", current: mode, preview: "grid", onClick: () => opts.onMode("grid") }),
        arrangeViewBtn({ mode: "list", label: "List", current: mode, preview: "list", onClick: () => opts.onMode("list") }),
        arrangeViewBtn({ mode: "map", label: "Map", current: mode, preview: "map", onClick: () => opts.onMode("map") }),
        arrangeViewBtn({ mode: "atlas", label: "Atlas", current: mode, preview: "atlas", onClick: () => opts.onMode("atlas") }),
      ),
    );

    if (mode === "map") {
      kids.push(
        el(
          "div",
          { class: "homeArrangeRow", role: "group", "aria-label": "Map sizing" },
          arrangeChip({ label: "By recent", active: mapMetric === "recency", onClick: () => opts.onMapMetric("recency") }),
          arrangeChip({ label: "By size", active: mapMetric === "size", onClick: () => opts.onMapMetric("size") }),
        ),
      );
    }

    if (opts.showKinds()) {
      kids.push(el("div", { class: "homeMenuHeading", text: "Show" }));
      kids.push(
        el(
          "div",
          { class: "homeArrangeRow", role: "group", "aria-label": "Show" },
          arrangeChip({ label: "All", active: kind === "all", onClick: () => opts.onKind("all") }),
          arrangeChip({ label: "PDFs", active: kind === "pdf", onClick: () => opts.onKind("pdf") }),
          arrangeChip({ label: "Notes", active: kind === "md", onClick: () => opts.onKind("md") }),
          opts.showOther() || kind === "other"
            ? arrangeChip({ label: "Other", active: kind === "other", onClick: () => opts.onKind("other") })
            : null,
        ),
      );
    }

    kids.push(el("div", { class: "homeMenuHeading", text: "Sort" }));
    kids.push(
      el(
        "div",
        { class: "homeArrangeRow", role: "group", "aria-label": "Sort" },
        arrangeChip({ label: "Recent", active: sort !== "az", onClick: () => opts.onSort("time") }),
        arrangeChip({ label: "A–Z", active: sort === "az", onClick: () => opts.onSort("az") }),
      ),
    );

    kids.push(el("div", { class: "homeMenuDivider" }));
    kids.push(
      el(
        "button",
        {
          type: "button",
          class: `homeArrangeScope${deep ? " on" : ""}`,
          "aria-pressed": deep ? "true" : "false",
          onclick: () => opts.onDeep(),
        },
        iconSpan("layers"),
        el("span", { class: "homeArrangeScopeText" }, el("span", { text: "Everything below" }), el("span", { class: "homeArrangeScopeHint", text: deep ? "On" : "This folder only" })),
      ),
    );

    menu.replaceChildren(...kids.filter(Boolean));
  };
  menu._arrangePaint = paint;
  paint();
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = rect.right - mw;
  let top = rect.bottom + 6;
  if (left < 8) left = 8;
  if (left + mw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mw - 8);
  if (top + mh > window.innerHeight - 8) top = Math.max(8, rect.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  openMenu = menu;
  menu.querySelector(".homeArrangeView, .homeArrangeChip")?.focus({ preventScroll: true });
  return menu;
}

/** Repaint the open Arrange sheet after Home state changes (keeps it open). */
export function refreshArrangeSheet() {
  if (openMenu?.classList.contains("homeArrange") && typeof openMenu._arrangePaint === "function") {
    openMenu._arrangePaint();
  }
}

function arrangeViewBtn({ mode, label, current, preview, onClick }) {
  const cells =
    preview === "list"
      ? [el("i"), el("i"), el("i")]
      : preview === "map"
        ? [el("i", { class: "a" }), el("i", { class: "b" }), el("i", { class: "c" }), el("i", { class: "d" })]
        : preview === "atlas"
          ? [el("i", { class: "a" }), el("i", { class: "b" }), el("i"), el("i")]
          : [el("i"), el("i"), el("i"), el("i")];
  return el(
    "button",
    {
      type: "button",
      class: `homeArrangeView${current === mode ? " on" : ""}`,
      "aria-pressed": current === mode ? "true" : "false",
      title: label,
      onclick: onClick,
    },
    el("span", { class: `homeArrangePreview ${preview}`, "aria-hidden": "true" }, ...cells),
    el("span", { class: "homeArrangeViewLabel", text: label }),
  );
}

function arrangeChip({ label, active, onClick }) {
  return el("button", {
    type: "button",
    class: `homeArrangeChip${active ? " on" : ""}`,
    "aria-pressed": active ? "true" : "false",
    text: label,
    onclick: onClick,
  });
}

/**
 * "Move to…" folder picker. Resolves with { rootId, rel } or null when cancelled.
 * @param {{ title: string, groups: { rootId: string, name: string, dirs: { rel: string, name: string, depth: number }[] }[],
 *   whyNot: (rootId: string, rel: string) => string, start?: { rootId: string, rel: string } }} opts
 *   `whyNot` returns a reason when a folder can't be picked ("" when it can).
 */
export function showFolderPicker({ title, groups, whyNot, start = null, actionLabel = "Move here" }) {
  return new Promise((resolve) => {
    const returnFocus = document.activeElement;
    const rows = [];
    let active = -1;
    const input = el("input", { type: "search", class: "homeQOInput", placeholder: "Filter folders", "aria-label": "Filter folders", autocomplete: "off", spellcheck: "false" });
    const list = el("div", { class: "homeQOList homeMoveList", role: "listbox", "aria-label": "Folders" });
    const moveBtn = el("button", { type: "button", class: "homeMoveGo", text: actionLabel });
    const cancelBtn = el("button", { type: "button", class: "homeMoveCancel", text: "Cancel" });
    const panel = el(
      "div",
      { class: "homeQOPanel homeMovePanel", role: "dialog", "aria-modal": "true", "aria-label": title },
      el("div", { class: "homeMoveTitle", text: title }),
      el("div", { class: "homeQOInputWrap" }, iconSpan("search", "homeQOSearchIco"), input),
      list,
      el("div", { class: "homeMoveFoot" }, el("span", { class: "homeQOHint", text: `↑/↓ pick · Enter ${actionLabel === "Move here" ? "move" : "choose"} · Esc cancel` }), cancelBtn, moveBtn),
    );
    const overlay = el("div", { class: "homeQO" }, panel);

    for (const group of groups) {
      const entries = [{ rel: "", name: group.name, depth: 0, top: true }, ...group.dirs.map((d) => ({ ...d, depth: d.depth + 1 }))];
      for (const entry of entries) {
        const reason = whyNot(group.rootId, entry.rel);
        const btn = el(
          "button",
          {
            type: "button",
            role: "option",
            tabindex: "-1",
            class: `homeQORow homeMoveRow${entry.top ? " top" : ""}${reason ? " off" : ""}`,
            "aria-disabled": reason ? "true" : null,
            title: reason || (entry.rel ? `${group.name} / ${entry.rel.split("/").join(" / ")}` : group.name),
            style: { "--depth": String(entry.depth) },
            dataset: { index: String(rows.length) },
          },
          iconSpan(entry.top ? "layers" : "folder", "homeIco"),
          el("span", { class: "homeMoveName", text: entry.name }),
          reason ? el("span", { class: "homeMoveWhy", text: reason }) : null,
        );
        rows.push({ btn, rootId: group.rootId, rel: entry.rel, off: Boolean(reason), hay: `${group.name}/${entry.rel}`.toLowerCase() });
      }
    }
    list.replaceChildren(...rows.map((r) => r.btn));

    const visible = () => rows.filter((r) => !r.btn.hidden && !r.off);
    function setActive(row) {
      active = rows.indexOf(row);
      for (const r of rows) {
        const on = r === row;
        r.btn.classList.toggle("active", on);
        r.btn.setAttribute("aria-selected", on ? "true" : "false");
        if (on) r.btn.scrollIntoView({ block: "nearest" });
      }
      moveBtn.disabled = !row;
    }
    function step(delta) {
      const vis = visible();
      if (!vis.length) return;
      const at = vis.indexOf(rows[active]);
      setActive(vis[Math.max(0, Math.min(vis.length - 1, at < 0 ? 0 : at + delta))]);
    }
    function finish(pick) {
      overlay.remove();
      if (returnFocus?.isConnected) returnFocus.focus?.({ preventScroll: true });
      resolve(pick ? { rootId: pick.rootId, rel: pick.rel } : null);
    }
    // Keys stop here so Home's own shortcuts (Delete, arrows, Backspace) don't act behind the picker.
    function onKey(event) {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        finish(null);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        step(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter" && event.target !== cancelBtn && rows[active] && !rows[active].off) {
        event.preventDefault();
        finish(rows[active]);
      }
    }
    input.addEventListener("input", () => {
      const parts = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      for (const r of rows) r.btn.hidden = parts.length > 0 && !parts.every((p) => r.hay.includes(p));
      if (!visible().includes(rows[active])) setActive(visible()[0] || null);
    });
    list.addEventListener("click", (event) => {
      const row = rows[Number(event.target.closest?.(".homeMoveRow")?.dataset.index)];
      if (row && !row.off) setActive(row);
    });
    list.addEventListener("dblclick", (event) => {
      const row = rows[Number(event.target.closest?.(".homeMoveRow")?.dataset.index)];
      if (row && !row.off) finish(row);
    });
    moveBtn.addEventListener("click", () => rows[active] && !rows[active].off && finish(rows[active]));
    cancelBtn.addEventListener("click", () => finish(null));
    overlay.addEventListener("pointerdown", (event) => {
      if (event.target === overlay) finish(null);
    });
    overlay.addEventListener("keydown", onKey);
    document.body.append(overlay);
    const first = rows.find((r) => !r.off && start && r.rootId === start.rootId && r.rel === start.rel) || null;
    setActive(first);
    input.focus();
  });
}

/**
 * Typeahead file picker (fuzzy name/path). Resolves with the chosen item or null.
 * @param {{
 *   title: string,
 *   files: { rel: string, name: string, path?: string, sub?: string }[],
 *   placeholder?: string,
 *   actionLabel?: string,
 *   startRel?: string,
 * }} opts
 */
export function showFilePicker({ title, files, placeholder = "Type a file name…", actionLabel = "Choose", startRel = "" }) {
  return new Promise((resolve) => {
    const returnFocus = document.activeElement;
    const items = (files || []).map((f) => ({
      ...f,
      path: f.path || f.rel || "",
      boost: isHtmlName(f.name) ? 8 : isNoteName(f.name) ? 2 : 0,
    }));
    let results = [];
    let active = 0;
    const input = el("input", {
      type: "search",
      class: "homeQOInput",
      placeholder,
      "aria-label": placeholder,
      autocomplete: "off",
      spellcheck: "false",
    });
    const list = el("div", { class: "homeQOList homeMoveList", role: "listbox", "aria-label": "Files" });
    const goBtn = el("button", { type: "button", class: "homeMoveGo", text: actionLabel });
    const cancelBtn = el("button", { type: "button", class: "homeMoveCancel", text: "Cancel" });
    const panel = el(
      "div",
      { class: "homeQOPanel homeMovePanel", role: "dialog", "aria-modal": "true", "aria-label": title },
      el("div", { class: "homeMoveTitle", text: title }),
      el("div", { class: "homeQOInputWrap" }, iconSpan("search", "homeQOSearchIco"), input),
      list,
      el("div", { class: "homeMoveFoot" }, el("span", { class: "homeQOHint", text: "↑/↓ pick · Enter choose · Esc cancel" }), cancelBtn, goBtn),
    );
    const overlay = el("div", { class: "homeQO" }, panel);

    function finish(pick) {
      overlay.remove();
      if (returnFocus?.isConnected) returnFocus.focus?.({ preventScroll: true });
      resolve(pick || null);
    }

    function paint() {
      const q = input.value.trim();
      results = q ? rankFuzzy(items, q, 80) : [...items].sort((a, b) => (b.boost || 0) - (a.boost || 0) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })).slice(0, 80);
      if (startRel && !q) {
        const i = results.findIndex((r) => r.rel === startRel);
        if (i > 0) {
          const [hit] = results.splice(i, 1);
          results.unshift(hit);
        }
      }
      active = Math.min(active, Math.max(0, results.length - 1));
      list.replaceChildren(
        ...results.map((item, i) =>
          el(
            "button",
            {
              type: "button",
              role: "option",
              tabindex: "-1",
              class: `homeQORow homeMoveRow${i === active ? " active" : ""}`,
              "aria-selected": i === active ? "true" : "false",
              dataset: { index: String(i) },
              title: item.path || item.rel,
            },
            iconSpan(isHtmlName(item.name) ? "doc" : isNoteName(item.name) ? "note" : isPdfName(item.name) ? "doc" : "doc", "homeIco"),
            el(
              "span",
              { class: "homeQOText" },
              el("span", { class: "homeQOName", text: item.name }),
              el("span", { class: "homeQOSub", text: item.sub || item.path || "" }),
            ),
          ),
        ),
      );
      goBtn.disabled = !results.length;
      list.querySelector(".homeQORow.active")?.scrollIntoView({ block: "nearest" });
    }

    function step(delta) {
      if (!results.length) return;
      active = (active + delta + results.length) % results.length;
      paint();
    }

    function onKey(event) {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        finish(null);
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        step(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter" && event.target !== cancelBtn && results[active]) {
        event.preventDefault();
        finish(results[active]);
      }
    }

    input.addEventListener("input", () => {
      active = 0;
      paint();
    });
    list.addEventListener("click", (event) => {
      const i = Number(event.target.closest?.(".homeQORow")?.dataset.index);
      if (!Number.isFinite(i) || !results[i]) return;
      active = i;
      paint();
    });
    list.addEventListener("dblclick", (event) => {
      const i = Number(event.target.closest?.(".homeQORow")?.dataset.index);
      if (Number.isFinite(i) && results[i]) finish(results[i]);
    });
    goBtn.addEventListener("click", () => results[active] && finish(results[active]));
    cancelBtn.addEventListener("click", () => finish(null));
    overlay.addEventListener("pointerdown", (event) => {
      if (event.target === overlay) finish(null);
    });
    overlay.addEventListener("keydown", onKey);
    document.body.append(overlay);
    paint();
    input.focus();
  });
}

/* ---------- cards ---------- */

function fileMeta(file, { pages = 0, showFolder = false, now = Date.now() } = {}) {
  const bits = [];
  if (showFolder && file.dirRel) bits.push(file.dirRel.split("/").join(" / "));
  if (file.cloud) bits.push("On Drive only");
  if (pages) bits.push(`${pages} page${pages === 1 ? "" : "s"}`);
  bits.push(formatWhen(file.mtime, now));
  bits.push(formatFileSize(file.size));
  return bits.filter(Boolean).join(" · ");
}

/** Small status dots: annotated, unsaved changes, OCR done, on Drive. */
export function statusDots(file, stats, cls = "homeDots") {
  const dots = [];
  const n = Number(stats?.annotationCount) || 0;
  if (n) dots.push(["annot", `${n} annotation${n === 1 ? "" : "s"}`]);
  if (stats?.unsaved) dots.push(["unsaved", "Unsaved changes"]);
  if (Number(stats?.ocrPages) > 0) dots.push(["ocr", "OCR done"]);
  if (!file.cloud && (file.drive || stats?.driveId)) dots.push(["drive", "On Drive"]);
  if (!dots.length) return null;
  return el(
    "span",
    { class: cls, title: dots.map(([, t]) => t).join(" · ") },
    dots.map(([kind, title]) => el("span", { class: `homeDot ${kind}`, "aria-label": title })),
  );
}

function progressBar(stats) {
  const p = readingProgress(stats);
  if (p == null) return null;
  const pct = Math.round(p * 100);
  return el(
    "span",
    { class: "homeProgress", title: `Read to page ${stats.lastPage} of ${stats.pageCount}` },
    el("span", { class: "homeProgressFill", style: { width: `${Math.max(4, pct)}%` } }),
  );
}

/** Thumbnail for a Drive-only file: Drive's own preview when it loads, else a cloud icon. */
function cloudThumb(file, thumbKey) {
  const link = file.cloud?.thumbnailLink;
  const box = el("span", { class: `homeThumb homeCloudThumb ${link ? "loaded" : "noimg"}`, dataset: { key: thumbKey } });
  const fallback = () => {
    box.classList.remove("loaded");
    box.classList.add("noimg");
    box.replaceChildren(iconSpan("cloudDown", "homeThumbIco"));
  };
  if (link) {
    box.append(el("img", { referrerpolicy: "no-referrer", src: link, alt: "", draggable: "false", onerror: fallback }));
  } else {
    fallback();
  }
  return box;
}

/** The "paper" face of a note card: title, two lines of text, tag chips. */
export function notePaperContent(meta) {
  if (!meta) return [iconSpan("note", "homeThumbIco")];
  return [
    el("span", { class: "homeNoteTitle", text: meta.title }),
    ...meta.excerpt.map((line) => el("span", { class: "homeNoteLine", text: line })),
    meta.tags.length
      ? el("span", { class: "homeNoteTags" }, meta.tags.slice(0, 4).map((t) => el("span", { class: "homeNoteTag", text: `#${t}` })))
      : null,
  ];
}

function noteCardMeta(file, showFolder) {
  const bits = [];
  if (showFolder && file.dirRel) bits.push(file.dirRel.split("/").join(" / "));
  bits.push("Note", formatWhen(file.mtime));
  return bits.filter(Boolean).join(" · ");
}

/**
 * Grid card for a file in a pinned folder. Thumbnail (or note preview) is
 * filled in later; `stats` adds the reading-progress bar and status dots.
 */
export function fileCard(file, { thumbKey, thumb, noteMeta, selected, showFolder, tintName, stats = null }) {
  const isNote = isNoteName(file.name);
  const isOther = !isNote && !isPdfName(file.name);
  let thumbBox;
  if (isOther) {
    thumbBox = el("span", { class: "homeThumb homeOtherThumb noimg", dataset: { key: thumbKey } }, iconSpan("doc", "homeThumbIco"), el("span", { class: "homeExt", text: extLabel(file.name) }));
  } else if (isNote) {
    thumbBox = el("span", { class: `homeThumb homeNotePaper${noteMeta ? " loaded" : ""}`, dataset: { key: thumbKey } }, notePaperContent(noteMeta));
  } else if (file.cloud) {
    thumbBox = cloudThumb(file, thumbKey);
  } else {
    thumbBox = el(
      "span",
      { class: `homeThumb${thumb?.url ? " loaded" : thumb ? " noimg" : ""}`, dataset: { key: thumbKey } },
      thumb?.url ? el("img", { src: thumb.url, alt: "", draggable: "false" }) : iconSpan("doc", "homeThumbIco"),
    );
  }
  return el(
    "button",
    {
      type: "button",
      class: `homeCard${isNote ? " homeNoteCard" : ""}${isOther ? " homeOtherCard" : ""}${file.cloud ? " homeCloudCard" : ""}${selected ? " selected" : ""}`,
      dataset: { rel: file.rel },
      title: file.cloud ? `${file.name} — on Drive, not on this device yet` : file.name,
      draggable: isNote && file.cloud ? null : "true",
      style: tintName ? tintStyle(tintName) : null,
    },
    el(
      "span",
      { class: "homeThumbWrap" },
      thumbBox,
      file.cloud ? el("span", { class: "homeCloudBadge", title: "On Drive — opening downloads it into this folder", html: icons.cloudDown }) : null,
      isNote || isOther ? null : statusDots(file, stats),
      isNote || isOther ? null : progressBar(stats),
    ),
    el("span", { class: "homeCardName", text: noteMeta?.title || displayName(file.name) }),
    el("span", { class: "homeCardMeta", text: isNote ? noteCardMeta(file, showFolder) : isOther ? `${extLabel(file.name)} · ${formatFileSize(file.size)}` : fileMeta(file, { pages: thumb?.pages || stats?.pageCount, showFolder }) }),
  );
}

/** List row for a file (dense view). */
export function fileRow(file, { thumbKey, thumb, noteMeta, selected, showFolder, stats = null }) {
  const isNote = isNoteName(file.name);
  const isOther = !isNote && !isPdfName(file.name);
  let thumbBox;
  if (isOther) thumbBox = el("span", { class: "homeRowThumb homeThumb noimg homeOtherThumb" }, iconSpan("doc", "homeThumbIco"));
  else if (isNote) thumbBox = el("span", { class: "homeRowThumb homeThumb noimg homeNoteIco" }, iconSpan("note", "homeThumbIco"));
  else if (file.cloud) thumbBox = el("span", { class: "homeRowThumb homeThumb noimg homeCloudThumb" }, iconSpan("cloudDown", "homeThumbIco"));
  else {
    thumbBox = el(
      "span",
      { class: `homeRowThumb homeThumb${thumb?.url ? " loaded" : ""}`, dataset: { key: thumbKey } },
      thumb?.url ? el("img", { src: thumb.url, alt: "", draggable: "false" }) : iconSpan("doc", "homeThumbIco"),
    );
  }
  const progress = isNote || isOther ? null : readingProgress(stats);
  return el(
    "button",
    {
      type: "button",
      class: `homeRow${isNote ? " homeNoteRow" : ""}${isOther ? " homeOtherRow" : ""}${file.cloud ? " homeCloudRow" : ""}${selected ? " selected" : ""}`,
      dataset: { rel: file.rel },
      title: file.cloud ? `${file.name} — on Drive, not on this device yet` : file.name,
      draggable: isNote && file.cloud ? null : "true",
    },
    thumbBox,
    el(
      "span",
      { class: "homeRowMain" },
      el(
        "span",
        { class: "homeRowNameLine" },
        el("span", { class: "homeRowName", text: noteMeta?.title || displayName(file.name) }),
        isNote || isOther ? null : statusDots(file, stats, "homeDots inline"),
      ),
      showFolder && file.dirRel ? el("span", { class: "homeRowFolder", text: file.dirRel.split("/").join(" / ") }) : null,
    ),
    el(
      "span",
      { class: "homeRowPages", title: progress != null ? `Read to page ${stats.lastPage} of ${stats.pageCount}` : null },
      isNote ? "note" : isOther ? extLabel(file.name).toLowerCase() : file.cloud ? "Drive" : progress != null ? `p. ${stats.lastPage}/${stats.pageCount}` : thumb?.pages ? `${thumb.pages} p` : "",
    ),
    el("span", { class: "homeRowWhen", text: formatWhen(file.mtime) }),
    el("span", { class: "homeRowSize", text: formatFileSize(file.size) }),
  );
}

/** Folder tile; `label` may be a compacted chain like "Year 2 / Block 3". `style` is the chosen color / emoji. */
export function folderTile(dir, { label, dense, pdfCount = dir.pdfCount, mdCount = dir.mdCount || 0, style = null, sub = "" }) {
  return el(
    "button",
    { type: "button", class: `homeFolder${dense ? " dense" : ""}`, dataset: { rel: dir.rel }, style: tintStyle(dir.name, style), title: label, draggable: "true" },
    el("span", { class: "homeFolderTab" }),
    folderGlyph(style, "homeFolderIco"),
    el("span", { class: "homeFolderName", text: label }),
    el("span", { class: "homeFolderCount", text: sub || countLabel(pdfCount, mdCount) }),
  );
}

/**
 * One Map folder cell (`.homeMapFolder`). Every box is a real folder you can open.
 * `rect` is in the same units as `boxW`/`boxH` (laid out as percentages).
 */
export function mapCell(item, { rect, boxW, boxH, brightness = 0.7, style = null, sub = "" }) {
  const label = item.name;
  const title = [label, sub].filter(Boolean).join(" — ");
  const hue = Number.isFinite(style?.hue) ? style.hue : Number.isFinite(item.colorIndex) ? mapHue(item.colorIndex) : folderHue(item.name);
  const pct = (n, den) => `${(100 * Math.max(0, n)) / den}%`;
  const roomy = rect.w / boxW > 0.1 && rect.h / boxH > 0.1;
  return el(
    "button",
    {
      type: "button",
      class: "homeMapCell homeMapFolder",
      dataset: { rel: item.rel },
      title,
      draggable: "true",
      style: {
        left: pct(rect.x, boxW),
        top: pct(rect.y, boxH),
        width: pct(rect.w, boxW),
        height: pct(rect.h, boxH),
        "--map-b": String(brightness),
        "--tint-h": String(hue),
      },
    },
    el(
      "span",
      { class: "homeMapInner" },
      folderGlyph(style, "homeMapIco"),
      el("span", { class: "homeMapName", text: label }),
      sub && roomy ? el("span", { class: "homeMapSub", text: sub }) : null,
    ),
  );
}

/** Equal colored square for a file under the Map folder mosaic. */
export function mapFileTile(item, { brightness = 0.7, selected = false, sub = "" } = {}) {
  const label = displayName(item.name);
  const title = [label, sub].filter(Boolean).join(" — ");
  const hue = Number.isFinite(item.colorIndex) ? mapHue(item.colorIndex) : folderHue(item.name);
  const ico = isPdfName(item.name) ? "doc" : isNoteName(item.name) ? "note" : "doc";
  return el(
    "button",
    {
      type: "button",
      class: `homeMapFile${selected ? " selected" : ""}`,
      dataset: { rel: item.rel },
      title,
      draggable: "true",
      style: { "--map-b": String(brightness), "--tint-h": String(hue) },
    },
    iconSpan(ico, "homeMapIco"),
    el("span", { class: "homeMapName", text: label }),
    sub ? el("span", { class: "homeMapSub", text: sub }) : null,
  );
}

/** Compact "Jump back in" chip for a busy folder or a frequently opened file. */
export function jumpChip({ label, sub, icon = "doc", thumbUrl = "", style = null, tintName = "", dataset = {}, progress = null, className = "" }) {
  return el(
    "button",
    { type: "button", class: `homeJump ${className}`.trim(), dataset, style: tintName ? tintStyle(tintName, style) : null, title: sub ? `${label} — ${sub}` : label },
    thumbUrl
      ? el("span", { class: "homeJumpThumb" }, el("img", { src: thumbUrl, alt: "", draggable: "false" }))
      : style?.emoji
        ? el("span", { class: "homeJumpIco homeEmoji", text: style.emoji })
        : iconSpan(icon, "homeJumpIco"),
    el("span", { class: "homeJumpText" }, el("span", { class: "homeJumpLabel", text: label }), sub ? el("span", { class: "homeJumpSub", text: sub }) : null),
    progress != null ? el("span", { class: "homeJumpProgress" }, el("span", { style: { width: `${Math.max(4, Math.round(progress * 100))}%` } })) : null,
  );
}

/** Keep only the chips that fit on the row's first line; the rest get `hidden` so keyboard nav skips them. */
export function fitSingleRow(row) {
  const items = [...row.children];
  for (const item of items) item.hidden = false;
  const top = items[0]?.offsetTop;
  if (top == null) return;
  for (const item of items) item.hidden = item.offsetTop > top;
}

/** Text snippet with the query words marked. `segments`: [{ text, hit }] */
export function snippetEl(segments, cls = "homeSnippet") {
  return el("span", { class: cls }, (segments || []).map((s) => (s.hit ? el("mark", { text: s.text }) : s.text)));
}

export function hitPlace(kind, page) {
  return kind === "md" ? `line ${page}` : `page ${page}`;
}

/**
 * One file found by its text: a row that opens at the best page, plus chips
 * for its other matching pages.
 */
export function textHitRow({ rel, name, label, where, kind, hits, pageCount, thumbUrl = "", cloud = false }) {
  const best = hits[0];
  const icon = kind === "md" ? "note" : cloud ? "cloudDown" : "doc";
  const more = Math.max(0, pageCount - hits.length);
  return el(
    "div",
    { class: "homeHitRow" },
    el(
      "button",
      { type: "button", class: "homeHit", dataset: { rel, page: String(best.page) }, title: `${name} — ${hitPlace(kind, best.page)}` },
      thumbUrl ? el("span", { class: "homeHitThumb" }, el("img", { src: thumbUrl, alt: "", draggable: "false" })) : iconSpan(icon, "homeHitIco"),
      el(
        "span",
        { class: "homeHitText" },
        el("span", { class: "homeHitName", text: label }),
        snippetEl(best.segments, "homeHitSnippet"),
        el("span", { class: "homeHitWhere", text: [where, hitPlace(kind, best.page), best.ocr ? "OCR" : ""].filter(Boolean).join(" · ") }),
      ),
    ),
    hits.length > 1 || more
      ? el(
          "span",
          { class: "homeHitPages" },
          hits.slice(1).map((h) => el("button", { type: "button", class: "homeHitPage", dataset: { rel, page: String(h.page) }, text: kind === "md" ? `L${h.page}` : `p. ${h.page}`, title: h.segments.map((s) => s.text).join("") })),
          more ? el("span", { class: "homeHitMore", text: `+${more} more` }) : null,
        )
      : null,
  );
}

/** Generic card for Recent / Drive / Boards items. Pass thumbUrl when a first-page preview is known. */
export function itemCard({ title, meta, badges = [], icon = "doc", thumbUrl = "", onClick, className = "", tintName }) {
  const thumb = thumbUrl
    ? el("span", { class: "homeThumb loaded" }, el("img", { src: thumbUrl, alt: "", draggable: "false" }))
    : el("span", { class: "homeThumb noimg" }, iconSpan(icon, "homeThumbIco"));
  return el(
    "button",
    { type: "button", class: `homeCard homeItemCard ${className}`.trim(), title, onclick: onClick, style: tintName ? tintStyle(tintName) : null },
    thumb,
    el("span", { class: "homeCardName", text: title }),
    el(
      "span",
      { class: "homeCardMeta" },
      meta || "",
      ...badges.map((b) => el("span", { class: "homeBadge", text: b })),
    ),
  );
}

export function skeletonCards(n = 8) {
  return el(
    "div",
    { class: "homeGrid" },
    Array.from({ length: n }, () =>
      el("div", { class: "homeCard skeleton", "aria-hidden": "true" }, el("span", { class: "homeThumb" }), el("span", { class: "homeCardName" }), el("span", { class: "homeCardMeta" })),
    ),
  );
}
