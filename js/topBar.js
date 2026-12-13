/**
 * The single top bar: File / Edit / View / AI Tools / Tools menus, the floating status bubble,
 * and (desktop app) keeping the Windows caption buttons the same colors as the bar.
 */

const ROW = ".menu-row:not(.menu-field)";

let bubbleTimer = 0;

/** Show a status message briefly in the bottom-right bubble (the text itself lives in #status). */
export function flashStatus(text) {
  const bubble = document.getElementById("statusBubble");
  if (!bubble) return;
  clearTimeout(bubbleTimer);
  const msg = String(text ?? "").trim();
  bubble.classList.toggle("show", Boolean(msg));
  if (msg) bubbleTimer = setTimeout(() => bubble.classList.remove("show"), Math.min(10000, 3500 + msg.length * 45));
}

function toHex(cssColor) {
  const m = String(cssColor).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!m) return "";
  return `#${m.slice(1, 4).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Script-driven window drag for the top bar, tab row and Home header rows. CSS drag regions
 * alone weren't taking on some setups, so empty space in these rows also moves the window
 * through the main process. Double-click maximizes/restores.
 */
function initWindowDrag() {
  const api = window.electronAPI;
  if (!api?.windowDrag) return;
  const ROWS = "#toolbar, #app > #statusStrip, #homeHeader, #homePathRow";
  const INTERACTIVE = "button, input, select, textarea, a, label, summary, [role=tab], [role=menuitem], [contenteditable], [draggable=true], .docTab, .editBarGrip, #homePathBar, .homeSearchWrap";
  let start = null;
  const end = (event) => {
    if (!start) return;
    const snapTop = start.moved && event && event.type === "mouseup" && event.screenY <= 4;
    start = null;
    api.windowDrag({ type: "end" });
    // Dropped on the top screen edge: fill the screen, like Windows' snap-to-top.
    if (snapTop) api.windowDrag({ type: "toggleMaximize" });
    window.removeEventListener("mousemove", move, true);
    window.removeEventListener("mouseup", end, true);
  };
  const move = (event) => {
    if (!start) return;
    if (event.buttons !== 1) return end(null);
    const dx = event.screenX - start.x;
    const dy = event.screenY - start.y;
    if (!start.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    start.moved = true;
    api.windowDrag({ type: "move", dx, dy });
  };
  const rowOf = (event) => (event.target instanceof Element ? event.target.closest(ROWS) : null);
  document.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || !rowOf(event) || event.target.closest(INTERACTIVE)) return;
    event.preventDefault(); // no text selection or drag ghost while moving the window
    start = { x: event.screenX, y: event.screenY, moved: false };
    api.windowDrag({ type: "start" });
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", end, true);
  });
  document.addEventListener("dblclick", (event) => {
    if (event.button !== 0 || !rowOf(event) || event.target.closest(INTERACTIVE)) return;
    api.windowDrag({ type: "toggleMaximize" });
  });
}

function syncWindowControls(toolbar) {
  const api = window.electronAPI;
  // macOS hiddenInset: pad the toolbar for traffic lights (no WCO API).
  if (api?.platform === "darwin" || /Mac/i.test(navigator.platform || "")) {
    document.body.classList.add("macInset");
  }
  if (!api?.setTitleBarColors) return;
  if (navigator.windowControlsOverlay?.visible) document.body.classList.add("wco");
  let lastKey = "";
  const push = () => {
    const css = getComputedStyle(toolbar);
    const color = toHex(css.backgroundColor);
    const symbolColor = toHex(css.color);
    const key = `${color}|${symbolColor}`;
    if (!color || !symbolColor || key === lastKey) return;
    lastKey = key;
    api
      .setTitleBarColors({ color, symbolColor })
      .then((ok) => document.body.classList.toggle("wco", ok === true))
      .catch(() => {});
  };
  push();
  new MutationObserver(push).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  // The HTML-app view recolors the buttons itself; it asks for the toolbar colors back when it closes.
  window.addEventListener("chrome:resync-titlebar", () => {
    lastKey = "";
    push();
  });
}

/**
 * @param {{
 *   $: (id: string) => HTMLElement | null,
 *   actions?: { beforeOpen?: () => void, [name: string]: (() => void) | undefined },
 * }} deps
 */
export function initTopBar({ $, actions = {} }) {
  const toolbar = $("toolbar");
  const menubar = $("appMenubar");
  const menusRoot = $("appMenus");
  const allBtn = $("menuAllBtn");
  if (!toolbar || !menubar || !menusRoot) return { closeMenus() {} };
  syncWindowControls(toolbar);
  initWindowDrag();

  const triggers = [...menubar.querySelectorAll(".menubarBtn[data-menu]")];
  let openId = null;

  const panelFor = (id) => (id === "all" ? menusRoot : $(id));
  const triggerFor = (id) => (id === "all" ? allBtn : triggers.find((t) => t.dataset.menu === id));
  const visibleTriggers = () => triggers.filter((t) => t.offsetParent !== null);

  function rowsOf(id) {
    const root = panelFor(id);
    if (!root) return [];
    return [...root.querySelectorAll(ROW)].filter((r) => !r.disabled && r.getClientRects().length > 0);
  }

  function syncProxies(root) {
    for (const row of root.querySelectorAll("[data-proxy]")) {
      const target = $(row.dataset.proxy);
      row.hidden = !target;
      row.disabled = Boolean(target?.disabled);
      if (row.dataset.stateFrom && target) row.setAttribute("aria-checked", String(target.getAttribute(row.dataset.stateFrom) === "true"));
    }
    const body = document.body.classList;
    const noDoc = !body.contains("has-doc") || body.contains("libraryHome");
    for (const row of root.querySelectorAll("[data-needs-doc]")) {
      if (noDoc) row.disabled = true;
      else if (!row.dataset.proxy) row.disabled = false;
    }
  }

  function place(id) {
    const root = panelFor(id);
    const btn = triggerFor(id);
    const top = Math.round(toolbar.getBoundingClientRect().bottom + 4);
    root.style.top = `${top}px`;
    root.style.maxHeight = `${Math.max(160, window.innerHeight - top - 12)}px`;
    const left = btn.getBoundingClientRect().left;
    root.style.left = `${Math.round(Math.max(8, Math.min(left, window.innerWidth - root.offsetWidth - 8)))}px`;
  }

  function focusRow(id, which) {
    const list = rowsOf(id);
    (which === "last" ? list.at(-1) : list[0])?.focus();
  }

  function open(id, { focus = null } = {}) {
    if (openId !== id) {
      close();
      const root = panelFor(id);
      const btn = triggerFor(id);
      if (!root || !btn) return;
      actions.beforeOpen?.();
      openId = id;
      syncProxies(root);
      root.classList.add(id === "all" ? "all" : "open");
      btn.setAttribute("aria-expanded", "true");
      place(id);
    }
    if (focus) focusRow(id, focus);
  }

  function close({ restoreFocus = false } = {}) {
    if (!openId) return;
    const root = panelFor(openId);
    const btn = triggerFor(openId);
    root?.classList.remove("open", "all");
    root?.style.removeProperty("top");
    root?.style.removeProperty("left");
    root?.style.removeProperty("max-height");
    btn?.setAttribute("aria-expanded", "false");
    openId = null;
    if (restoreFocus) btn?.focus();
  }

  function step(fromId, dir, { focusRows = false } = {}) {
    const ids = visibleTriggers().map((t) => t.dataset.menu);
    if (!ids.length) return;
    const next = ids[(ids.indexOf(fromId) + dir + ids.length) % ids.length];
    if (openId) open(next);
    if (openId && focusRows) focusRow(next, "first");
    else triggerFor(next)?.focus();
  }

  for (const btn of [...triggers, allBtn].filter(Boolean)) {
    const id = btn === allBtn ? "all" : btn.dataset.menu;
    btn.addEventListener("click", (e) => {
      if (openId === id) close();
      else open(id, { focus: e.detail === 0 ? "first" : null });
    });
    btn.addEventListener("pointerenter", () => {
      if (openId && openId !== "all" && id !== "all" && openId !== id) open(id);
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        open(id, { focus: e.key === "ArrowDown" ? "first" : "last" });
      } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && id !== "all") {
        e.preventDefault();
        step(id, e.key === "ArrowRight" ? 1 : -1);
      }
    });
  }

  menusRoot.addEventListener("keydown", (e) => {
    if (!openId || e.target.closest?.(".menu-field")) return;
    const list = rowsOf(openId);
    const i = list.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      list[(i + d + list.length) % list.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      focusRow(openId, e.key === "End" ? "last" : "first");
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && openId !== "all") {
      e.preventDefault();
      step(openId, e.key === "ArrowRight" ? 1 : -1, { focusRows: true });
    } else if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("label.menu-row")) {
      e.preventDefault();
      e.target.click();
    } else if (e.key === "Tab") {
      close();
    }
  });

  menusRoot.addEventListener("click", (e) => {
    const row = e.target.closest?.(ROW);
    if (!row || row.disabled) return;
    // Deferred so a <label for> row still forwards its click to the file input.
    setTimeout(() => close(), 0);
    if (row.dataset.proxy) $(row.dataset.proxy)?.click();
    else if (row.dataset.action) actions[row.dataset.action]?.();
  });

  // Capture phase: Escape closes the menu before the app's own Escape handling (modals, sidebar) sees it.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || !openId) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close({ restoreFocus: Boolean(document.activeElement?.closest?.("#appMenus")) });
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (openId && !e.target.closest?.("#appMenus, #appMenubar")) close();
    },
    true,
  );
  window.addEventListener("resize", () => close());
  window.addEventListener("blur", () => close());

  return { closeMenus: () => close() };
}

/**
 * Edit button: shows/hides the editing tools (body.editToolsOn). Hidden by default so the bar
 * stays calm while reading; the choice is remembered. Hiding also drops back to the Select tool.
 */
function initEditToolsToggle() {
  const btn = document.getElementById("editToolsToggle");
  if (!btn || btn.dataset.wired) return;
  btn.dataset.wired = "1";
  const KEY = "kula.editToolsOn";
  const LAST_KEY = "kula.editLastTool";
  let lastTool = "";
  try { lastTool = localStorage.getItem(LAST_KEY) || ""; } catch {}
  const apply = (on, { persist = true } = {}) => {
    document.body.classList.toggle("editToolsOn", on);
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    if (persist) {
      try { localStorage.setItem(KEY, on ? "1" : "0"); } catch {}
    }
    if (!on) {
      // Remember the chosen tool, then drop to Select so a hidden bar never leaves a tool armed.
      const cur = document.querySelector("#toolStrip .tool.active")?.dataset.tool;
      if (cur && cur !== "select") {
        lastTool = cur;
        try { localStorage.setItem(LAST_KEY, cur); } catch {}
      }
      document.querySelector('#toolStrip [data-tool="select"]')?.click();
    } else if (lastTool) {
      document.querySelector(`#toolStrip [data-tool="${lastTool}"]`)?.click();
    }
  };
  let saved = false;
  try { saved = localStorage.getItem(KEY) === "1"; } catch {}
  document.body.classList.toggle("editToolsOn", saved);
  btn.classList.toggle("active", saved);
  btn.setAttribute("aria-pressed", saved ? "true" : "false");
  btn.addEventListener("click", () => apply(!document.body.classList.contains("editToolsOn")));
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initEditToolsToggle);
else initEditToolsToggle();
