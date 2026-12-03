/**
 * In-app Quick capture panel → vault `Inbox/*.md` (journaled via writeNewRootFile).
 * Enter saves and stays open; Shift+Enter newline; Esc closes.
 */
import { listFolderRoots, writeNewRootFile, FileExistsError } from "../home/folderSources.js";
import {
  builtInOwner,
  comboForAction,
  normalizeCombo,
  parseBindings,
  withBinding,
} from "../hotkeys.js";
import { captureNoteText, captureRelPath, pickCaptureRoot } from "./captureFormat.js";

const HOTKEY_STORE = "chromeLikePdf.hotkeys.v1";

let layer = null;
let textarea = null;
let hintEl = null;
let busy = false;

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "text") el.textContent = v;
    else if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function readHotkeyBindings() {
  try {
    return parseBindings(globalThis.localStorage?.getItem(HOTKEY_STORE));
  } catch {
    return {};
  }
}

function writeHotkeyBindings(bindings) {
  try {
    globalThis.localStorage?.setItem(HOTKEY_STORE, JSON.stringify({ bindings }));
  } catch {
    /* ignore */
  }
}

/** Seed Ctrl+Shift+C → Quick capture when the combo and action are free. */
export function seedQuickCaptureHotkey() {
  const action = "cmd:quick-capture";
  const combo = normalizeCombo("Ctrl+Shift+C");
  const bindings = readHotkeyBindings();
  if (comboForAction(bindings, action)) return;
  if (builtInOwner(combo) || bindings[combo]) return;
  const next = withBinding(bindings, combo, action, "Quick capture");
  writeHotkeyBindings(next.bindings);
}

function ensureUi(status) {
  if (layer) return;
  hintEl = h("div", { class: "qcHint", text: "Enter to capture · Shift+Enter for a new line · Esc to close" });
  textarea = h("textarea", {
    class: "qcInput",
    rows: "4",
    placeholder: "Dump a thought…",
    "aria-label": "Quick capture",
  });
  layer = h(
    "div",
    {
      class: "qcLayer",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Quick capture",
      hidden: "",
    },
    h(
      "div",
      { class: "qcCard" },
      h("div", { class: "qcTitle", text: "Quick capture" }),
      textarea,
      hintEl,
      h(
        "div",
        { class: "qcRow" },
        h("button", { type: "button", class: "qcSecondary", onclick: () => close() }, "Close"),
        h("button", { type: "button", class: "qcPrimary", onclick: () => void save(status) }, "Capture"),
      ),
    ),
  );
  layer.addEventListener("mousedown", (e) => {
    if (e.target === layer) close();
  });
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void save(status);
    }
  });
  document.head.append(
    h(
      "style",
      {},
      `
.qcLayer{position:fixed;inset:0;z-index:10050;display:flex;align-items:flex-end;justify-content:center;padding:24px;background:rgba(0,0,0,.25)}
.qcLayer[hidden]{display:none!important}
.qcCard{width:min(480px,96vw);background:var(--color-surface,#fff);color:inherit;border-radius:14px;padding:16px 16px 12px;box-shadow:0 12px 40px rgba(0,0,0,.28);display:grid;gap:10px;border:1px solid var(--color-divider,#ddd)}
.qcTitle{font-weight:650;font-size:15px}
.qcInput{width:100%;min-height:96px;resize:vertical;font:inherit;line-height:1.4;padding:10px 12px;border-radius:10px;border:1px solid var(--color-divider,#ccc);background:transparent;color:inherit;box-sizing:border-box}
.qcHint{font-size:12px;opacity:.7}
.qcRow{display:flex;gap:8px;justify-content:flex-end}
.qcPrimary,.qcSecondary{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid var(--color-divider,#ccc);background:transparent;color:inherit;cursor:pointer}
.qcPrimary{background:var(--color-accent-2-600,#2563eb);border-color:transparent;color:#fff}
`,
    ),
  );
  document.body.append(layer);
}

async function save(status) {
  if (busy || !textarea) return;
  const body = textarea.value;
  if (!String(body || "").trim()) {
    status?.("Type something first.");
    return;
  }
  const root = pickCaptureRoot(listFolderRoots());
  if (!root) {
    status?.("Pin your vault folder in Home first (the one that should hold Inbox/).");
    return;
  }
  busy = true;
  hintEl.textContent = "Saving…";
  try {
    const text = captureNoteText(body, { source: "quick-panel" });
    const baseRel = captureRelPath(body);
    let made = null;
    for (let n = 1; n < 50; n += 1) {
      const tryRel = n === 1 ? baseRel : baseRel.replace(/\.md$/i, `-${n}.md`);
      try {
        await writeNewRootFile(root, tryRel, new TextEncoder().encode(text));
        made = tryRel;
        break;
      } catch (error) {
        if (error instanceof FileExistsError || error?.name === "FileExistsError") continue;
        throw error;
      }
    }
    if (!made) throw new Error("Couldn't find a free capture filename.");
    textarea.value = "";
    hintEl.textContent = `Captured → ${made}  ·  Enter for another · Esc to close`;
    status?.(`Captured to ${made}`);
    textarea.focus();
  } catch (error) {
    hintEl.textContent = error?.message || "Couldn't capture.";
    status?.(error?.message || "Couldn't capture.");
  } finally {
    busy = false;
  }
}

export function openQuickCapture({ status } = {}) {
  ensureUi(status);
  layer.hidden = false;
  hintEl.textContent = "Enter to capture · Shift+Enter for a new line · Esc to close";
  textarea.focus();
}

export function closeQuickCapture() {
  close();
}

function close() {
  if (!layer) return;
  layer.hidden = true;
  if (textarea) textarea.value = "";
}

export function isQuickCaptureOpen() {
  return Boolean(layer && !layer.hidden);
}
