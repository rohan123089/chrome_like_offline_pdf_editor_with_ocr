/**
 * In-app "Add" panel → vault `Inbox/*.md` (journaled via writeNewRootFile).
 * One box takes a link, text, or a file (attach, paste or drop). Files: a PDF is kept
 * beside its note (same name), a small text file is written into the note.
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
import {
  addNoteParts,
  captureNoteText,
  captureRelPath,
  fileAddMode,
  fileStem,
  guessKind,
  parseHints,
  pickCaptureRoot,
} from "./captureFormat.js";
import { fillPreview } from "./linkPreview.js";
import { createVaultOps } from "../inbox/vaultOps.js";

const HOTKEY_STORE = "chromeLikePdf.hotkeys.v1";

let layer = null;
let textarea = null;
let hintEl = null;
let busy = false;
let pendingFile = null; // { name, size, mode, file }
let fileChip = null;
let fileInput = null;
let whyInput = null;
let labelsInput = null;
let guessEl = null;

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
  hintEl = h("div", { class: "qcHint", text: HINT });
  fileChip = h("div", { class: "qcChip", hidden: "" });
  fileInput = h("input", { type: "file", hidden: "", accept: ".pdf,.txt,.md,.markdown,.csv,.log" });
  fileInput.addEventListener("change", () => {
    const f = fileInput.files?.[0];
    fileInput.value = "";
    if (f) attachFile(f, status);
  });
  guessEl = h("div", { class: "qcGuess", role: "status", "aria-live": "polite" });
  whyInput = h("input", { type: "text", class: "qcLine", placeholder: "Why keep this? (optional)", "aria-label": "Why keep this" });
  labelsInput = h("input", { type: "text", class: "qcLine", placeholder: "Labels (optional): Ideas, School", "aria-label": "Labels" });
  for (const input of [whyInput, labelsInput]) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Enter") {
        e.preventDefault();
        void save(status);
      }
    });
  }
  textarea = h("textarea", {
    class: "qcInput",
    rows: "4",
    placeholder: "Paste a link, type a thought, or drop a file…",
    "aria-label": "Add to Inbox",
  });
  layer = h(
    "div",
    {
      class: "qcLayer",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Add to Inbox",
      hidden: "",
    },
    h(
      "div",
      { class: "qcCard" },
      h("div", { class: "qcTitle", text: "Add to Inbox" }),
      textarea,
      guessEl,
      whyInput,
      labelsInput,
      fileChip,
      fileInput,
      hintEl,
      h(
        "div",
        { class: "qcRow" },
        h("button", { type: "button", class: "qcSecondary", onclick: () => fileInput.click() }, "Attach file…"),
        h("button", { type: "button", class: "qcSecondary", onclick: () => close() }, "Close"),
        h("button", { type: "button", class: "qcPrimary", onclick: () => void save(status) }, "Add"),
      ),
    ),
  );
  layer.addEventListener("mousedown", (e) => {
    if (e.target === layer) close();
  });
  const takeFile = (e, files) => {
    const f = files?.[0];
    if (!f) return false;
    e.preventDefault();
    attachFile(f, status);
    return true;
  };
  textarea.addEventListener("input", renderGuess);
  textarea.addEventListener("paste", (e) => void takeFile(e, e.clipboardData?.files));
  layer.addEventListener("dragover", (e) => {
    if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
  });
  layer.addEventListener("drop", (e) => void takeFile(e, e.dataTransfer?.files));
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
.qcLayer{position:fixed;inset:0;z-index:10050;display:flex;align-items:flex-end;justify-content:center;padding:24px;background:color-mix(in srgb,var(--ink) 28%,transparent)}
.qcLayer[hidden]{display:none!important}
.qcCard{width:min(480px,96vw);background:var(--surface);color:var(--ink);border-radius:var(--radius-card);padding:16px 16px 12px;box-shadow:var(--shadow-md);display:grid;gap:10px;border:1px solid var(--line);font-family:var(--font-ui)}
.qcCard :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.qcTitle{font-weight:600;font-size:var(--fs-title)}
.qcInput{width:100%;min-height:96px;resize:vertical;font:inherit;line-height:var(--lh-body);padding:10px 12px;border-radius:var(--radius-card);border:1px solid var(--line);background:transparent;color:inherit;box-sizing:border-box}
.qcLine{width:100%;font:inherit;padding:8px 12px;border-radius:var(--radius-card);border:1px solid var(--line);background:transparent;color:inherit;box-sizing:border-box}
.qcGuess{display:flex;flex-wrap:wrap;gap:6px;min-height:1.5em;font-size:var(--fs-label);letter-spacing:var(--ls-label);text-transform:uppercase;color:var(--muted)}
.qcTag{padding:2px 8px;border-radius:50vmax;border:1px solid var(--line);color:var(--ink)}
.qcHint{font-size:var(--fs-label);color:var(--muted)}
.qcChip{display:flex;align-items:center;gap:8px;font-size:var(--fs-ui);padding:6px 10px;border-radius:var(--radius-card);border:1px solid var(--line)}
.qcChip[hidden]{display:none!important}
.qcChip button{margin-left:auto;font:inherit;border:0;background:transparent;color:inherit;cursor:pointer;opacity:.7}
.qcRow{display:flex;gap:8px;justify-content:flex-end}
.qcPrimary,.qcSecondary{font:inherit;padding:8px 14px;border-radius:var(--radius-card);border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer}
.qcPrimary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
`,
    ),
  );
  document.body.append(layer);
}

const HINT = "Enter to add · Shift+Enter for a new line · Esc to close";

const KIND_NAME = { link: "Link", list: "List", note: "Note" };

/** Shows what the box has understood so far: kind, a day word, #labels. A hint only. */
function renderGuess() {
  if (!guessEl || !textarea) return;
  guessEl.replaceChildren();
  const text = textarea.value;
  if (!text.trim()) return;
  const kind = guessKind(text);
  const hints = parseHints(text);
  guessEl.append(h("span", { class: "qcTag", text: KIND_NAME[kind] }));
  if (hints.day) guessEl.append(h("span", { class: "qcTag", text: `${hints.dayText} → ${hints.day}` }));
  for (const l of hints.labels) guessEl.append(h("span", { class: "qcTag", text: `#${l}` }));
}

/** Labels from the labels box (commas or #) plus any #name typed in the text. */
function labelsFrom(text, raw) {
  const out = [];
  for (const part of String(raw || "").split(/[,\s]+/)) {
    const l = part.replace(/^#/, "").trim();
    if (l && !out.includes(l)) out.push(l);
  }
  for (const l of parseHints(text).labels) if (!out.includes(l)) out.push(l);
  return out;
}

function attachFile(file, status) {
  const mode = fileAddMode(file.name, file.size);
  if (!mode) {
    status?.("Only PDFs and small text files (.txt, .md, .csv) can be added for now.");
    if (hintEl) hintEl.textContent = "Only PDFs and small text files can be added for now.";
    return;
  }
  pendingFile = { name: file.name, size: file.size, mode, file };
  renderChip();
}

function renderChip() {
  if (!fileChip) return;
  fileChip.replaceChildren();
  if (!pendingFile) {
    fileChip.hidden = true;
    return;
  }
  fileChip.hidden = false;
  fileChip.append(
    h("span", { text: `📎 ${pendingFile.name}` }),
    h("button", { type: "button", "aria-label": "Remove file", onclick: () => { pendingFile = null; renderChip(); } }, "✕"),
  );
}

/** Write note (and its PDF) under a free name; a taken name becomes "-2", "-3"… */
async function writeCapture(root, { text, file, why = "", labels = [] }) {
  const baseRel = captureRelPath(file ? fileStem(file.name) : text);
  const bytes = file?.mode === "pdf" ? new Uint8Array(await file.file.arrayBuffer()) : null;
  const fileText = file?.mode === "text" ? await file.file.text() : "";
  for (let n = 1; n < 50; n += 1) {
    const noteRel = n === 1 ? baseRel : baseRel.replace(/\.md$/i, `-${n}.md`);
    const stem = noteRel.replace(/^Inbox\//, "").replace(/\.md$/i, "");
    const parts = addNoteParts({ text, why, fileName: file?.name, fileText, hasPdf: Boolean(bytes) }, stem);
    const kind = parts.kind === "note" ? guessKind(text) : parts.kind;
    const noteText = captureNoteText(parts.body, { source: "add-panel", kind, url: parts.url, file: parts.file, why, labels });
    try {
      if (bytes) await writeNewRootFile(root, noteRel.replace(/\.md$/i, ".pdf"), bytes);
      await writeNewRootFile(root, noteRel, new TextEncoder().encode(noteText));
      return noteRel;
    } catch (error) {
      if (error instanceof FileExistsError || error?.name === "FileExistsError") continue;
      throw error;
    }
  }
  throw new Error("Couldn't find a free capture filename.");
}

async function save(status) {
  if (busy || !textarea) return;
  const body = textarea.value;
  if (!String(body || "").trim() && !pendingFile) {
    status?.("Add a link, some text, or a file first.");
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
    const made = await writeCapture(root, { text: body, file: pendingFile, why: whyInput.value, labels: labelsFrom(body, labelsInput.value) });
    const wasLink = guessKind(body) === "link" && !pendingFile;
    textarea.value = "";
    whyInput.value = "";
    labelsInput.value = "";
    renderGuess();
    pendingFile = null;
    renderChip();
    hintEl.textContent = `Added → ${made}  ·  Enter for another · Esc to close`;
    status?.(`Added to ${made}`);
    document.dispatchEvent(new CustomEvent("kula:inbox-changed", { detail: { rel: made } }));
    textarea.focus();
    if (wasLink) void addPreview(root, made, status);
  } catch (error) {
    hintEl.textContent = error?.message || "Couldn't add.";
    status?.(error?.message || "Couldn't add.");
  } finally {
    busy = false;
  }
}

/** After a link is saved: fetch its preview once, in the background. A failure leaves the plain link card. */
async function addPreview(root, rel, status) {
  if (root.kind !== "electron" || !globalThis.window?.electronAPI?.readTextFile) return;
  try {
    const result = await fillPreview(createVaultOps(root), rel);
    if (result.status === "filled") {
      status?.("Link preview added.");
      document.dispatchEvent(new CustomEvent("kula:inbox-changed", { detail: { rel } }));
    }
  } catch {
    /* the link is saved either way */
  }
}

export function openQuickCapture({ status } = {}) {
  ensureUi(status);
  layer.hidden = false;
  hintEl.textContent = HINT;
  textarea.focus();
}

export function closeQuickCapture() {
  close();
}

function close() {
  if (!layer) return;
  layer.hidden = true;
  if (textarea) textarea.value = "";
  if (whyInput) whyInput.value = "";
  if (labelsInput) labelsInput.value = "";
  renderGuess();
  pendingFile = null;
  renderChip();
}

export function isQuickCaptureOpen() {
  return Boolean(layer && !layer.hidden);
}
