/**
 * Your own hotkeys: right-click any button → "Set hotkey…", or Settings → Keyboard shortcuts.
 *
 * - Actions have stable ids: `cmd:<palette command id>`, `btn:<element id>`, or, for a labeled
 *   button with no id, `lbl:<id of the nearest container with one>|<label>`.
 * - Bindings live in localStorage. A combo can't take a built-in shortcut (the owner is named),
 *   and taking one of your own hotkeys asks first.
 * - The dispatcher listens in the capture phase, so your hotkeys run before the app's handlers.
 */

const STORE_KEY = "chromeLikePdf.hotkeys.v1";

/* ---------- combos ---------- */

const CODE_NAMES = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  Space: "Space",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  NumpadAdd: "Num+",
  NumpadSubtract: "Num-",
  NumpadMultiply: "Num*",
  NumpadDivide: "Num/",
  NumpadEnter: "Enter",
  IntlBackslash: "\\",
};

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "OS", "CapsLock", "Fn"]);

/** The key part of a combo, from `event.code` (layout-stable) with `event.key` as fallback. */
function keyName(event) {
  const code = String(event.code || "");
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num${code.slice(6)}`;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (CODE_NAMES[code]) return CODE_NAMES[code];
  if (["Enter", "Tab", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown", "Escape"].includes(code)) return code;
  const key = String(event.key || "");
  if (!key || MODIFIER_KEYS.has(key) || key === "Dead" || key === "Unidentified") return "";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

/** "Ctrl+Alt+Shift+K" for a keydown, or "" while only modifiers are held. Meta counts as Ctrl. */
export function comboFromEvent(event) {
  const key = keyName(event);
  if (!key) return "";
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  parts.push(key);
  return parts.join("+");
}

/** Normalize a typed combo ("shift+ctrl+k" → "Ctrl+Shift+K") so stored and built-in lists compare. */
export function normalizeCombo(text) {
  const raw = String(text || "").split("+").map((p) => p.trim());
  // "Ctrl++" style: an empty last part means the key is "+".
  if (raw.length > 1 && raw[raw.length - 1] === "" && raw[raw.length - 2] === "") raw.splice(-2, 2, "+");
  const mods = new Set();
  let key = "";
  for (const p of raw.filter(Boolean)) {
    const l = p.toLowerCase();
    if (l === "ctrl" || l === "control" || l === "cmd" || l === "mod" || l === "meta") mods.add("Ctrl");
    else if (l === "alt" || l === "option") mods.add("Alt");
    else if (l === "shift") mods.add("Shift");
    else key = p.length === 1 ? p.toUpperCase() : /^f\d+$/i.test(p) ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1);
  }
  if (!key) return "";
  return [...["Ctrl", "Alt", "Shift"].filter((m) => mods.has(m)), key].join("+");
}

/** Why a combo can't be a hotkey ("" when it can). */
export function comboProblem(combo) {
  const c = normalizeCombo(combo);
  if (!c) return "Press a key together with Ctrl or Alt.";
  const parts = c.split("+");
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (key === "Escape") return "Esc closes things, so it can't be a hotkey.";
  const fKey = /^F([1-9]|1[0-9]|2[0-4])$/.test(key);
  if (!fKey && !mods.includes("Ctrl") && !mods.includes("Alt")) {
    return "Use Ctrl or Alt with it (or an F key), so it doesn't fire while you type.";
  }
  if (key === "Tab" && mods.includes("Alt")) return "Alt+Tab belongs to Windows.";
  return "";
}

/**
 * Shortcuts the app (or Windows / Electron) already uses. A hotkey can't take these.
 * Keep in step with the keydown handlers in app.js, homeController.js, noteEditor.js,
 * docChromeNavPanel.js and electron/main.cjs.
 */
export const BUILT_IN_SHORTCUTS = Object.freeze(
  [
    ["Ctrl+N", "New window"],
    ["Ctrl+T", "New tab (Home)"],
    ["Ctrl+W", "Close tab"],
    ["Ctrl+Tab", "Next tab"],
    ["Ctrl+Shift+Tab", "Previous tab"],
    ["Ctrl+PageDown", "Next tab"],
    ["Ctrl+PageUp", "Previous tab"],
    ["Ctrl+\\", "Split view"],
    ["Ctrl+Shift+P", "Command palette"],
    ["Ctrl+Shift+O", "Documents panel"],
    ["F8", "Focus mode"],
    ["F10", "Study full screen (questions left, document right)"],
    ["S", "Study full screen: jump to the question's source"],
    ["Ctrl+F", "Find"],
    ["F3", "Find next"],
    ["Shift+F3", "Find previous"],
    ["Ctrl+G", "Find next"],
    ["Ctrl+Shift+G", "Find previous"],
    ["Ctrl+S", "Save"],
    ["Ctrl+Shift+S", "Save as…"],
    ["Ctrl+P", "Print / Quick open on Home"],
    ["Ctrl+K", "Quick open on Home / Insert link in a note"],
    ["Ctrl+E", "Switch a note between reading and editing"],
    ["Ctrl+B", "Bold in a note / Bookmark in a PDF outline"],
    ["Ctrl+I", "Italic"],
    ["Ctrl+L", "Task checkbox"],
    ["Ctrl+Shift+H", "Highlight"],
    ["Ctrl+Z", "Undo"],
    ["Ctrl+Y", "Redo"],
    ["Ctrl+Shift+Z", "Redo"],
    ["Ctrl+A", "Select all"],
    ["Ctrl+C", "Copy"],
    ["Ctrl+X", "Cut"],
    ["Ctrl+V", "Paste"],
    ["Ctrl+Shift+V", "Paste as plain text"],
    ["Ctrl+Alt+Up", "Previous heading"],
    ["Ctrl+Alt+Down", "Next heading"],
    ["Alt+Up", "Move page up"],
    ["Alt+Down", "Move page down"],
    ["Alt+Left", "Back / up a folder"],
    ["Alt+Right", "Forward"],
    ["Ctrl+Alt+Left", "Back (works while typing)"],
    ["Ctrl+Alt+Right", "Forward (works while typing)"],
    ["Ctrl+=", "Zoom in"],
    ["Ctrl+Shift+=", "Zoom in"],
    ["Ctrl+-", "Zoom out"],
    ["Ctrl+Shift+-", "Zoom out"],
    ["Ctrl+0", "Actual size"],
    ["Ctrl+R", "Reload window"],
    ["Ctrl+Shift+R", "Reload window"],
    ["Ctrl+Shift+I", "Developer tools"],
    ["Ctrl+M", "Minimize window"],
    ["F11", "Full screen"],
    ["F2", "Rename (Home)"],
    ["Ctrl+,", "Settings"],
    ["Alt+F4", "Close window (Windows)"],
    ["Ctrl+Alt+Delete", "Windows"],
  ].map(([combo, label]) => Object.freeze({ combo: normalizeCombo(combo), label })),
);

/** What already owns this combo in the app, or "". */
export function builtInOwner(combo) {
  const c = normalizeCombo(combo);
  return BUILT_IN_SHORTCUTS.find((s) => s.combo === c)?.label || "";
}

/* ---------- store ---------- */

/** `{ [combo]: { action, label } }` from storage text; junk entries dropped. */
export function parseBindings(raw) {
  let obj = null;
  try {
    obj = JSON.parse(String(raw || "{}"));
  } catch {
    return {};
  }
  const out = {};
  for (const [combo, v] of Object.entries(obj?.bindings || {})) {
    const c = normalizeCombo(combo);
    if (!c || comboProblem(c) || !v || typeof v.action !== "string" || !v.action) continue;
    out[c] = { action: v.action, label: String(v.label || v.action).slice(0, 120) };
  }
  return out;
}

function loadBindings() {
  try {
    return parseBindings(globalThis.localStorage?.getItem(STORE_KEY));
  } catch {
    return {};
  }
}

function saveBindings(bindings) {
  try {
    globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify({ bindings }));
  } catch {
    /* storage blocked: the hotkey works until the window closes */
  }
}

/**
 * Bind `combo` to `action`. One combo per action and one action per combo.
 * @returns {{ bindings: object, replaced: { action: string, label: string } | null }}
 */
export function withBinding(bindings, combo, action, label) {
  const c = normalizeCombo(combo);
  const next = {};
  let replaced = null;
  for (const [k, v] of Object.entries(bindings || {})) {
    if (v.action === action) continue;
    if (k === c) {
      replaced = v;
      continue;
    }
    next[k] = v;
  }
  next[c] = { action, label: String(label || action) };
  return { bindings: next, replaced };
}

export function withoutAction(bindings, action) {
  return Object.fromEntries(Object.entries(bindings || {}).filter(([, v]) => v.action !== action));
}

export function comboForAction(bindings, action) {
  return Object.entries(bindings || {}).find(([, v]) => v.action === action)?.[0] || "";
}

/* ---------- actions from the page ---------- */

const CLICKABLE = 'button, [role="menuitem"], [role="button"], .menu-row';
/** Places whose buttons are temporary or are text editing, so a hotkey can't point at them. */
const NOT_BINDABLE = ".homeMenu, .proofMenu, .noteSlashPalette, .cmdPalette, .hkLayer, .cm-editor, .cm-content, input, textarea, select, [contenteditable='true']";
/** Hidden containers whose buttons still work when clicked (closed menus). */
const MENU_HOSTS = '#moreMenu, #toolsMenu, #zoomMenu, #shapeMenu, [role="menu"], .menu';

function clean(text, max = 80) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** What a button is called, as a person would say it. */
export function labelOf(el) {
  if (!el) return "";
  const aria = clean(el.getAttribute?.("aria-label"));
  if (aria) return aria;
  // Leave out printed shortcut hints ("Comfort… Ctrl+Shift+P") and badges.
  let text = "";
  if (el.querySelector?.("kbd, [class*='Hint'], [class*='hint'], .homeMenuHint")) {
    const copy = el.cloneNode(true);
    copy.querySelectorAll("kbd, [class*='Hint'], [class*='hint'], .homeMenuHint").forEach((n) => n.remove());
    text = clean(copy.textContent);
  } else text = clean(el.textContent);
  if (text && text.length <= 60) return text;
  const title = clean(String(el.getAttribute?.("title") || "").split(/\s[—–(]\s?|\s\(/)[0]);
  return title || text.slice(0, 60);
}

function humanizeId(id) {
  return clean(
    String(id || "")
      .replace(/(Btn|Button|Menu|Bar|Panel|Host|Modal)$/i, " $1")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[-_]+/g, " ")
      .toLowerCase(),
  );
}

/** Where a button lives, for the settings list ("more menu", "home toolbar"). */
function whereOf(el) {
  const host = el?.parentElement?.closest?.("[id]");
  return host ? humanizeId(host.id) : "";
}

/**
 * The bindable action for a clicked element, or null.
 * @returns {{ id: string, label: string, where: string } | null}
 */
export function actionForElement(target) {
  const el = target?.closest?.(CLICKABLE);
  if (!el || el.closest(NOT_BINDABLE)) return null;
  const label = labelOf(el);
  if (!label) return null;
  if (el.id) return { id: `btn:${el.id}`, label, where: whereOf(el) };
  const scope = el.parentElement?.closest("[id]");
  if (!scope) return null;
  const twins = [...scope.querySelectorAll(CLICKABLE)].filter((b) => labelOf(b) === label);
  if (twins.length !== 1) return null;
  return { id: `lbl:${scope.id}|${label}`, label, where: humanizeId(scope.id) };
}

function elementForAction(id) {
  if (id.startsWith("btn:")) return document.getElementById(id.slice(4));
  if (id.startsWith("lbl:")) {
    const bar = id.indexOf("|");
    const scope = document.getElementById(id.slice(4, bar));
    const label = id.slice(bar + 1);
    return scope ? [...scope.querySelectorAll(CLICKABLE)].find((b) => labelOf(b) === label) || null : null;
  }
  return null;
}

/* ---------- UI ---------- */

function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") node.textContent = v;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

function keyChip(combo) {
  return h("span", { class: "hkCombo" }, ...combo.split("+").map((k) => h("kbd", { text: k })));
}

/**
 * @param {{
 *   commands: () => { id: string, label: string, when?: () => boolean, run: () => void }[],
 *   status: (msg: string) => void,
 *   showMenu: (point: { x: number, y: number }, items: object[]) => void,
 * }} deps
 */
export function createHotkeys({ commands, status, showMenu }) {
  let bindings = loadBindings();
  let recorder = null;
  let settings = null;

  const say = (msg) => {
    try {
      status?.(msg);
    } catch {
      /* status bar not ready */
    }
  };

  function commandActions() {
    return (commands?.() || []).map((c) => ({ id: `cmd:${c.id}`, label: c.label, where: "command", run: c.run }));
  }

  function labelFor(action) {
    return (
      Object.values(bindings).find((v) => v.action === action)?.label ||
      commandActions().find((c) => c.id === action)?.label ||
      labelOf(elementForAction(action)) ||
      action
    );
  }

  function setBinding(combo, action, label) {
    const res = withBinding(bindings, combo, action, label);
    bindings = res.bindings;
    saveBindings(bindings);
    settings?.render();
    return res.replaced;
  }

  function clearAction(action) {
    bindings = withoutAction(bindings, action);
    saveBindings(bindings);
    settings?.render();
  }

  /** Run what a hotkey points at; says so when it can't be done right now. */
  function runAction(action, label) {
    if (action.startsWith("cmd:")) {
      const cmd = (commands?.() || []).find((c) => `cmd:${c.id}` === action);
      let ok = Boolean(cmd);
      try {
        if (ok && typeof cmd.when === "function") ok = Boolean(cmd.when());
      } catch {
        ok = true;
      }
      if (!ok) return say(`“${label}” isn't available here.`);
      return cmd.run();
    }
    const el = elementForAction(action);
    if (!el || !el.isConnected) return say(`“${label}” isn't on this screen right now.`);
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return say(`“${label}” isn't available right now.`);
    const hidden = el.closest("[hidden], .hidden") || (el.offsetParent === null && getComputedStyle(el).position !== "fixed");
    if (hidden && !el.closest(MENU_HOSTS)) return say(`“${label}” isn't on this screen right now.`);
    el.click();
  }

  function onKeyDown(event) {
    if (recorder) return recorder.onKey(event);
    if (event.repeat || event.isComposing) return;
    const combo = comboFromEvent(event);
    const hit = combo && bindings[combo];
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    runAction(hit.action, hit.label);
  }

  /* ----- recorder ----- */

  function openRecorder(action) {
    closeRecorder();
    const current = comboForAction(bindings, action.id);
    const shown = h("div", { class: "hkShown", "aria-live": "polite" }, h("span", { class: "hkHint", text: "Press the keys…" }));
    const msg = h("p", { class: "hkMsg", role: "status" });
    const actionsRow = h("div", { class: "hkRow" });
    const cancel = h("button", { type: "button", class: "hkBtn", text: "Cancel", onclick: () => closeRecorder() });
    const remove = current
      ? h("button", {
          type: "button",
          class: "hkBtn",
          text: `Remove ${current}`,
          onclick: () => {
            clearAction(action.id);
            say(`Removed the hotkey for “${action.label}”.`);
            closeRecorder();
          },
        })
      : null;
    actionsRow.append(...[remove, cancel].filter(Boolean));
    const box = h(
      "div",
      { class: "hkDialog", role: "dialog", "aria-modal": "true", "aria-label": `Hotkey for ${action.label}` },
      h("div", { class: "hkTitle", text: `Hotkey for “${action.label}”` }),
      h("p", { class: "hkSub", text: current ? `Now: ${current}. Press a new combination to change it.` : "Hold Ctrl or Alt (or use an F key) and press a key." }),
      shown,
      msg,
      actionsRow,
    );
    const layer = h("div", { class: "hkLayer", onmousedown: (e) => e.target === layer && closeRecorder() }, box);
    document.body.append(layer);
    box.tabIndex = -1;
    box.focus();

    const showCombo = (combo) => shown.replaceChildren(keyChip(combo));
    const setMsg = (text, kind = "") => {
      msg.textContent = text;
      msg.className = `hkMsg${kind ? ` ${kind}` : ""}`;
    };

    recorder = {
      layer,
      onKey(event) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.shiftKey) return closeRecorder();
        const combo = comboFromEvent(event);
        if (!combo) return;
        showCombo(combo);
        actionsRow.querySelector(".hkUse")?.remove();
        const problem = comboProblem(combo);
        if (problem) return setMsg(problem, "bad");
        const owner = builtInOwner(combo);
        if (owner) return setMsg(`${combo} is already ${owner} (built in). Try another.`, "bad");
        const mine = bindings[combo];
        if (mine && mine.action === action.id) return setMsg(`${combo} is already this button's hotkey.`, "");
        if (mine) {
          setMsg(`${combo} is already your hotkey for “${mine.label}”.`, "bad");
          actionsRow.prepend(
            h("button", {
              type: "button",
              class: "hkBtn hkUse primary",
              text: "Use it here instead",
              onclick: () => {
                setBinding(combo, action.id, action.label);
                say(`${combo} now runs “${action.label}” (taken from “${mine.label}”).`);
                closeRecorder();
              },
            }),
          );
          return;
        }
        setBinding(combo, action.id, action.label);
        setMsg(`Saved: ${combo}`, "good");
        say(`${combo} now runs “${action.label}”.`);
        setTimeout(closeRecorder, 650);
      },
    };
  }

  function closeRecorder() {
    recorder?.layer.remove();
    recorder = null;
  }

  /* ----- right-click any button ----- */

  function onContextMenu(event) {
    if (event.defaultPrevented || event.shiftKey) return;
    const action = actionForElement(event.target);
    if (!action) return;
    event.preventDefault();
    const combo = comboForAction(bindings, action.id);
    showMenu({ x: event.clientX, y: event.clientY }, [
      { heading: true, label: action.label },
      { label: combo ? "Change hotkey…" : "Set hotkey…", icon: "keyboard", hint: combo || "", onClick: () => openRecorder(action) },
      combo
        ? {
            label: "Remove hotkey",
            icon: "trash",
            onClick: () => {
              clearAction(action.id);
              say(`Removed ${combo} from “${action.label}”.`);
            },
          }
        : null,
      { divider: true },
      { label: "All keyboard shortcuts…", icon: "list", onClick: () => openSettings() },
    ].filter(Boolean));
  }

  /* ----- settings page ----- */

  function pageActions() {
    const seen = new Set();
    const out = [];
    for (const el of document.querySelectorAll(`${CLICKABLE.split(", ").map((s) => `${s}[id]`).join(", ")}`)) {
      const a = actionForElement(el);
      if (!a || seen.has(a.id)) continue;
      seen.add(a.id);
      out.push(a);
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }

  function openSettings() {
    if (settings) return settings.focus();
    const search = h("input", { type: "search", class: "hkSearch", placeholder: "Search actions or keys…", "aria-label": "Search shortcuts" });
    const list = h("div", { class: "hkList" });
    const close = () => {
      layer.remove();
      settings = null;
      document.removeEventListener("keydown", onEsc, true);
    };
    const panel = h(
      "div",
      { class: "hkDialog hkSettings", role: "dialog", "aria-modal": "true", "aria-label": "Keyboard shortcuts" },
      h(
        "div",
        { class: "hkHead" },
        h("div", { class: "hkTitle", text: "Keyboard shortcuts" }),
        h("button", { type: "button", class: "hkBtn", text: "Done", onclick: () => close() }),
      ),
      h("p", { class: "hkSub", text: "Tip: right-click any button to give it a hotkey. Built-in shortcuts are listed at the bottom and can't be taken." }),
      search,
      list,
    );
    const layer = h("div", { class: "hkLayer", onmousedown: (e) => e.target === layer && close() }, panel);
    const onEsc = (e) => {
      if (e.key === "Escape" && !recorder) {
        e.preventDefault();
        e.stopPropagation();
        if (search.value) {
          search.value = "";
          render();
        } else close();
      }
    };
    document.addEventListener("keydown", onEsc, true);

    function row(action, combo) {
      // A saved hotkey can collide with a built-in added after it was set.
      const owner = combo ? builtInOwner(combo) : "";
      return h(
        "div",
        { class: "hkItem" },
        h("div", { class: "hkName" }, h("span", { text: action.label }), action.where ? h("span", { class: "hkWhere", text: action.where }) : null),
        combo ? keyChip(combo) : h("span", { class: "hkNone", text: "—" }),
        h("button", { type: "button", class: "hkBtn", text: combo ? "Change" : "Set", onclick: () => openRecorder(action) }),
        combo
          ? h("button", { type: "button", class: "hkBtn", text: "Clear", title: "Remove this hotkey", onclick: () => clearAction(action.id) })
          : h("span", { class: "hkBtnSpace" }),
        owner ? h("div", { class: "hkWarn", text: `Conflicts with built-in “${owner}”. Pick another.` }) : null,
      );
    }

    function section(title, rows) {
      if (!rows.length) return [];
      return [h("div", { class: "hkSection", text: title }), ...rows];
    }

    function render() {
      const q = search.value.trim().toLowerCase();
      const match = (label, where, combo) => !q || `${label} ${where || ""} ${combo || ""}`.toLowerCase().includes(q);
      const cmds = commandActions();
      const page = pageActions();
      const known = new Map([...cmds, ...page].map((a) => [a.id, a]));
      const mine = Object.entries(bindings)
        .map(([combo, v]) => ({ combo, action: known.get(v.action) || { id: v.action, label: v.label, where: "not on this screen" } }))
        .filter(({ action, combo }) => match(action.label, action.where, combo))
        .sort((a, b) => a.action.label.localeCompare(b.action.label));
      const boundIds = new Set(Object.values(bindings).map((v) => v.action));
      list.replaceChildren(
        ...section("Your hotkeys", mine.map(({ action, combo }) => row(action, combo))),
        ...section("Commands", cmds.filter((a) => !boundIds.has(a.id) && match(a.label, a.where)).map((a) => row(a, ""))),
        ...section("Buttons", page.filter((a) => !boundIds.has(a.id) && match(a.label, a.where)).map((a) => row(a, ""))),
        ...section(
          "Built in (can't be changed here)",
          BUILT_IN_SHORTCUTS.filter((s) => match(s.label, "", s.combo)).map((s) =>
            h("div", { class: "hkItem hkBuiltIn" }, h("div", { class: "hkName" }, h("span", { text: s.label })), keyChip(s.combo)),
          ),
        ),
      );
      if (!list.childElementCount) list.append(h("p", { class: "hkSub", text: "Nothing matches." }));
    }

    search.addEventListener("input", render);
    document.body.append(layer);
    settings = { render, focus: () => search.focus() };
    render();
    search.focus();
  }

  function install() {
    window.addEventListener("keydown", (event) => {
      // Ctrl+B in a Word document is bold, whatever it is bound to in Kula.
      if (event.target?.closest?.(".officeEdit")) return;
      onKeyDown(event);
    }, true);
    document.addEventListener("contextmenu", onContextMenu);
  }

  return {
    install,
    openSettings,
    openRecorder,
    actionForElement,
    get bindings() {
      return { ...bindings };
    },
  };
}
