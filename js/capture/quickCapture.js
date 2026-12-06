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
import { addToNote, keepIt, makeTodos } from "../inbox/actions.js";
import { noteChoices } from "../inbox/inboxScreen.js";
import { vaultFiles } from "./vaultFiles.js";
import { canOpenRecorder, getVoiceLimitSec, openRecorderFromCapture, startVoice, voiceSupported } from "./voiceCapture.js";
import { parseListsNote, starterState } from "../todo/todoModel.js";

const HOTKEY_STORE = "chromeLikePdf.hotkeys.v1";
const DEST_STORE = "kula.capture.dest.v1";
const DESTS = [["inbox", "Inbox", "Keep it in the Inbox to sort later"], ["todo", "To-do", "Add it to your to-do list"], ["keep", "Keep", "Make it a Keep card"], ["note", "Note", "Add it to a note you already have"]];
// Where a capture goes: Inbox (sort later) or any of To-do and Keep together. Remembered between captures.
let dests = (() => {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(DEST_STORE) || "[]");
    const ok = (Array.isArray(v) ? v : []).filter((x) => x === "todo" || x === "keep" || x === "note");
    return new Set(ok);
  } catch { return new Set(); }
})();
let destTouched = false; // once the person picks, the box stops suggesting
let voice = null; // the recording in progress, if any
let voiceBtn = null;
let voiceTimer = 0;
let spoke = false; // this capture includes spoken words
let destEl = null;
let routeEl = null; // the pickers under the chips: which to-do list, which note
let todoLists = starterState();
let todoListId = "";
let noteTarget = "";
const ROUTES_STORE = "kula.capture.routes.v1"; // what each #label went to last time, so the next one is suggested the same way
const readRoutes = () => { try { return JSON.parse(globalThis.localStorage?.getItem(ROUTES_STORE) || "{}") || {}; } catch { return {}; } };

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
  // Starting keys for the new tools. Each is only set when the action has none yet and the keys are free,
  // and every one can be changed or removed in Settings → Keyboard like any other hotkey.
  const starters = [
    ["cmd:quick-capture", "Ctrl+Shift+C", "Capture"],
    ["cmd:capture-voice", "Ctrl+Shift+Space", "Capture by voice"],
    ["cmd:open-todo", "Ctrl+J", "To-do"],
  ];
  let bindings = readHotkeyBindings();
  let changed = false;
  let seeded = [];
  try { seeded = JSON.parse(globalThis.localStorage?.getItem("kula.hotkeys.seeded.v1") || "[]"); } catch { /* start fresh */ }
  for (const [action, keys, label] of starters) {
    if (seeded.includes(action)) continue; // given once; if the person removes it, it stays removed
    const combo = normalizeCombo(keys);
    if (comboForAction(bindings, action) || builtInOwner(combo) || bindings[combo]) { if (comboForAction(bindings, action)) seeded.push(action); continue; }
    bindings = withBinding(bindings, combo, action, label).bindings;
    seeded.push(action);
    changed = true;
  }
  if (changed) writeHotkeyBindings(bindings);
  try { globalThis.localStorage?.setItem("kula.hotkeys.seeded.v1", JSON.stringify(seeded)); } catch { /* private mode */ }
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
  destEl = h("div", { class: "qcDest", role: "group", "aria-label": "Send it to" });
  routeEl = h("div", { class: "qcRoute" });
  paintDest();
  textarea = h("textarea", {
    class: "qcInput",
    rows: "4",
    placeholder: "Paste a link, type a thought, or drop a file…",
    "aria-label": "Capture",
  });
  layer = h(
    "div",
    {
      class: "qcLayer",
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Capture",
      hidden: "",
    },
    h(
      "div",
      { class: "qcCard" },
      h("div", { class: "qcTitle", text: "Capture" }),
      textarea,
      guessEl,
      destEl,
      routeEl,
      whyInput,
      labelsInput,
      fileChip,
      fileInput,
      hintEl,
      h(
        "div",
        { class: "qcRow" },
        voiceBtn = voiceSupported() ? h("button", { type: "button", class: "qcSecondary", title: "Speak, then press again to stop. Words are written here by the speech engine on this computer.", onclick: () => void toggleVoice(status) }, "Speak") : null,
        canOpenRecorder() ? h("button", { type: "button", class: "qcSecondary", title: "For a lecture or a long recording: opens the Recorder", onclick: () => { close(); void openRecorderFromCapture(); } }, "Recorder") : null,
        h("button", { type: "button", class: "qcSecondary", onclick: () => fileInput.click() }, "Attach file…"),
        h("button", { type: "button", class: "qcSecondary", onclick: () => close() }, "Close"),
        h("button", { type: "button", class: "qcPrimary", onclick: () => void save(status) }, "Capture"),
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
  textarea.addEventListener("input", () => { renderGuess(); suggestDest(); });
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
.qcDest{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.qcRoute{display:grid;gap:8px}
.qcRoute:empty{display:none}
.qcPick{display:grid;gap:4px;font-size:var(--fs-label);color:var(--muted)}
.qcPick select{font:inherit;color:var(--ink);padding:8px 12px;border-radius:var(--radius-card);border:1px solid var(--line);background:transparent}
.qcDest button{font:inherit;padding:6px 12px;border-radius:var(--radius-card);border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer}
.qcDest button[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.qcPrimary,.qcSecondary{font:inherit;padding:8px 14px;border-radius:var(--radius-card);border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer}
.qcPrimary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
`,
    ),
  );
  document.body.append(layer);
}

const HINT = "Enter to capture · Shift+Enter for a new line · Esc to close";

const isInboxOnly = () => !dests.size;

function paintDest() {
  if (!destEl) return;
  destEl.replaceChildren(
    ...DESTS.map(([id, label, tip]) =>
      h(
        "button",
        {
          type: "button",
          title: tip,
          "aria-pressed": String(id === "inbox" ? isInboxOnly() : dests.has(id)),
          onclick: () => {
            destTouched = true;
            if (id === "inbox") dests.clear();
            else if (dests.has(id)) dests.delete(id);
            else dests.add(id);
            try { globalThis.localStorage?.setItem(DEST_STORE, JSON.stringify([...dests])); } catch { /* private mode */ }
            paintDest();
            if (!(id === "note" && dests.has("note"))) textarea?.focus();
          },
        },
        label,
      ),
    ),
  );
  paintRoute();
}

/** Speak: start listening; press again to stop, and the words are added to the box. Nothing leaves the computer. */
async function toggleVoice(status, { toRecorder = false } = {}) {
  if (!voiceBtn) return;
  if (voice) {
    const v = voice;
    voice = null;
    clearInterval(voiceTimer);
    voiceBtn.disabled = true;
    voiceBtn.textContent = "Writing it down…";
    hintEl.textContent = "Turning your voice into words…";
    try {
      const text = await v.stop();
      if (text) {
        const cur = textarea.value.trimEnd();
        textarea.value = cur ? `${cur}
${text}` : text;
        spoke = true;
        renderGuess();
        suggestDest();
        hintEl.textContent = HINT;
      } else if (!toRecorder) hintEl.textContent = "Didn't catch anything. Try again a bit closer to the microphone.";
      if (toRecorder) {
        // Past the limit: what was said so far is in the box; the Recorder carries on.
        layer.hidden = true;
        status?.("That's a long one, so Kula switched to the Recorder. What you said so far is waiting in Capture.");
        await openRecorderFromCapture();
      }
    } catch (error) {
      hintEl.textContent = String(error?.message || error);
      status?.(hintEl.textContent);
    } finally {
      voiceBtn.disabled = false;
      voiceBtn.textContent = "Speak";
      textarea.focus();
    }
    return;
  }
  voiceBtn.disabled = true;
  hintEl.textContent = "Starting the microphone…";
  try {
    voice = await startVoice();
    voiceBtn.textContent = "Stop";
    const limit = getVoiceLimitSec();
    const handoff = limit > 0 && canOpenRecorder();
    hintEl.textContent = handoff ? `Listening… press Stop when you're done. After ${Math.round(limit / 60 * 10) / 10} min it moves to the Recorder.` : "Listening… press Stop when you're done.";
    clearInterval(voiceTimer);
    if (handoff) voiceTimer = setInterval(() => { if (voice && voice.seconds >= limit) void toggleVoice(status, { toRecorder: true }); }, 500);
  } catch (error) {
    voice = null;
    hintEl.textContent = String(error?.message || error);
    status?.(hintEl.textContent);
  } finally {
    voiceBtn.disabled = false;
  }
}

/** The pickers under the chips: which to-do list, and which note. Built from what is in the vault right now. */
function paintRoute() {
  if (!routeEl) return;
  routeEl.replaceChildren();
  if (dests.has("todo")) {
    const pick = h("select", { "aria-label": "To-do list", onchange: (e) => { todoListId = e.target.value; destTouched = true; } },
      ...todoLists.lists.map((l) => h("option", { value: l.id, text: l.name, selected: l.id === todoListId })));
    routeEl.append(h("label", { class: "qcPick" }, h("span", { text: "To-do list" }), pick));
  }
  if (dests.has("note")) {
    const listId = "qcNotes";
    const notes = noteChoices(vaultFiles()).slice(0, 400);
    const input = h("input", { type: "text", class: "qcLine", list: listId, placeholder: notes.length ? "Pick a note, or type to search" : "Type the note's path, like School/GI.md", value: noteTarget, "aria-label": "Note to add it to" });
    input.addEventListener("input", () => { noteTarget = input.value.trim(); destTouched = true; });
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === "Enter") { e.stopPropagation(); } });
    routeEl.append(h("label", { class: "qcPick" }, h("span", { text: "Add to note" }), input), h("datalist", { id: listId }, ...notes.map((rel) => h("option", { value: rel }))));
  }
}

async function loadTodoLists() {
  try {
    const res = await globalThis.electronAPI?.todoListsLoad?.();
    if (res?.ok && res.exists) { const p = parseListsNote(res.text); if (p.lists.length) todoLists = { ...p, defaultList: p.defaultList || p.lists[0].id }; }
  } catch { /* the starter lists will do */ }
  if (!todoLists.lists.some((l) => l.id === todoListId)) todoListId = todoLists.defaultList;
  paintRoute();
}

/** Until the person picks a place, suggest one: where the same #label went last time, else a checklist, a day word, or a #list (via shared parseQuickAdd) means a to-do. */
function suggestDest() {
  if (destTouched || !textarea) return;
  const text = textarea.value;
  const hints = parseHints(text, new Date(), todoLists.lists);
  const seen = readRoutes();
  const known = hints.labels.map((l) => seen[l.toLowerCase()]).find(Boolean);
  if (known) {
    dests = new Set(known.dests || []);
    if (known.list && todoLists.lists.some((l) => l.id === known.list)) todoListId = known.list;
    if (known.note) noteTarget = known.note;
    suggested = true;
  } else {
    if (hints.listId && todoLists.lists.some((l) => l.id === hints.listId)) todoListId = hints.listId;
    const wants = guessKind(text) === "list" || Boolean(hints.day) || Boolean(hints.listId);
    const had = dests.has("todo");
    if (wants && !had) dests.add("todo");
    else if (!wants && had && suggested) dests.delete("todo");
    suggested = wants;
  }
  paintDest();
}

/** After a capture is sent, remember where each of its #labels went, so the next one is suggested the same way. */
function rememberRoute(labels) {
  if (!labels.length) return;
  const seen = readRoutes();
  for (const l of labels) seen[l.toLowerCase()] = { dests: [...dests], list: dests.has("todo") ? todoListId : "", note: dests.has("note") ? noteTarget : "" };
  try { globalThis.localStorage?.setItem(ROUTES_STORE, JSON.stringify(seen)); } catch { /* private mode */ }
}
let suggested = false;

/** The Keep cards already on the wall (for a rank at the end), read from the Keep bridge. */
async function keepFiles(root) {
  try {
    const res = await globalThis.electronAPI?.keep?.scan?.({ root: root.path, known: {} });
    return (res?.entries || [])
      .map((e) => String(e.path || "").split(String.fromCharCode(92)).join("/"))
      .filter((p) => /\/Keep\/[^/]+\.md$/i.test(p))
      .map((p) => ({ rel: `Keep/${p.split("/").pop()}` }));
  } catch { return []; }
}

async function defaultTodoList() {
  let lists = starterState();
  try {
    const res = await globalThis.electronAPI?.todoListsLoad?.();
    if (res?.ok && res.exists) { const p = parseListsNote(res.text); if (p.lists.length) lists = { ...p, defaultList: p.defaultList || p.lists[0].id }; }
  } catch { /* the starter lists will do */ }
  return lists.lists.find((l) => l.id === lists.defaultList) || lists.lists[0];
}

/**
 * Send a saved capture on. The capture file is always written to Inbox/ first; that file is the record and its
 * `routed:` trail says where it went. Then, in this order:
 *   1. a link's preview is filled in (so a Keep card has its title and picture),
 *   2. Keep: the file becomes a card and moves into Keep/,
 *   3. To-do: its checklist lines (or its first line) join the default list, linking to wherever the file is now.
 * Each step is journaled, so Undo and History work, and one failing step doesn't undo the others.
 * @returns {Promise<string[]>} what happened, in plain words
 */
async function sendOn(root, made, { wasLink }) {
  const said = [];
  let rel = made;
  const ops = createVaultOps(root, { getFiles: () => keepCache });
  if (dests.has("keep") && wasLink && root.kind === "electron") {
    try { await Promise.race([fillPreview(ops, rel), new Promise((resolve) => setTimeout(resolve, 4000))]); } catch { /* a plain link card is fine */ }
  }
  if (dests.has("keep")) {
    try {
      keepCache = await keepFiles(root);
      const r = await keepIt(ops, rel);
      rel = r.to || rel;
      said.push("Kept as a card");
    } catch (error) { said.push(`couldn't make a Keep card (${String(error?.message || error).slice(0, 70)})`); }
  }
  if (dests.has("todo")) {
    try {
      const list = todoLists.lists.find((l) => l.id === todoListId) || (await defaultTodoList());
      const r = await makeTodos(ops, rel, { noteRel: `Todo/${list.name}.md`, listId: list.id, listName: list.name });
      said.push(`${r.label || "Added to your to-dos"} in ${list.name}`);
      document.dispatchEvent(new CustomEvent("kula:todo-changed"));
    } catch (error) { said.push(`couldn't add to-dos (${String(error?.message || error).slice(0, 70)})`); }
  }
  if (dests.has("note")) {
    if (!/\.md$/i.test(noteTarget)) said.push("pick a note to add it to (it should end in .md)");
    else {
      try {
        await addToNote(ops, rel, noteTarget);
        said.push(`Added to ${noteTarget}`);
      } catch (error) { said.push(`couldn't add it to that note (${String(error?.message || error).slice(0, 70)})`); }
    }
  }
  return said;
}
let keepCache = [];

const KIND_NAME = { link: "Link", list: "List", note: "Note" };

/** Shows what the box has understood so far: kind, a day word, #labels / list (shared parseQuickAdd). A hint only. */
function renderGuess() {
  if (!guessEl || !textarea) return;
  guessEl.replaceChildren();
  const text = textarea.value;
  if (!text.trim()) return;
  const kind = guessKind(text);
  const hints = parseHints(text, new Date(), todoLists.lists);
  guessEl.append(h("span", { class: "qcTag", text: KIND_NAME[kind] }));
  if (hints.day) guessEl.append(h("span", { class: "qcTag", text: `${hints.dayText} → ${hints.day}` }));
  if (hints.listId) {
    const name = todoLists.lists.find((l) => l.id === hints.listId)?.name || hints.listId;
    guessEl.append(h("span", { class: "qcTag", text: `list → ${name}` }));
  }
  for (const l of hints.labels) guessEl.append(h("span", { class: "qcTag", text: `#${l}` }));
}

/** Labels from the labels box (commas or #) plus any #name typed in the text. */
function labelsFrom(text, raw) {
  const out = [];
  for (const part of String(raw || "").split(/[,\s]+/)) {
    const l = part.replace(/^#/, "").trim();
    if (l && !out.includes(l)) out.push(l);
  }
  for (const l of parseHints(text, new Date(), todoLists.lists).labels) if (!out.includes(l)) out.push(l);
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
async function writeCapture(root, { text, file, why = "", labels = [], voiced = false }) {
  const baseRel = captureRelPath(file ? fileStem(file.name) : text);
  const bytes = file?.mode === "pdf" ? new Uint8Array(await file.file.arrayBuffer()) : null;
  const fileText = file?.mode === "text" ? await file.file.text() : "";
  for (let n = 1; n < 50; n += 1) {
    const noteRel = n === 1 ? baseRel : baseRel.replace(/\.md$/i, `-${n}.md`);
    const stem = noteRel.replace(/^Inbox\//, "").replace(/\.md$/i, "");
    const parts = addNoteParts({ text, why, fileName: file?.name, fileText, hasPdf: Boolean(bytes) }, stem);
    const kind = parts.kind === "note" ? guessKind(text) : parts.kind;
    const noteText = captureNoteText(parts.body, { source: voiced ? "voice" : "add-panel", kind: voiced && kind === "note" ? "voice" : kind, url: parts.url, file: parts.file, why, labels });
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
    if (voice) { hintEl.textContent = "Press Stop first, then capture."; busy = false; return; }
    const made = await writeCapture(root, { text: body, file: pendingFile, why: whyInput.value, labels: labelsFrom(body, labelsInput.value), voiced: spoke });
    spoke = false;
    const wasLink = guessKind(body) === "link" && !pendingFile;
    let sent = "";
    if (dests.size) {
      const said = await sendOn(root, made, { wasLink });
      sent = said.join(" · ");
      rememberRoute(labelsFrom(body, labelsInput.value));
    }
    textarea.value = "";
    whyInput.value = "";
    labelsInput.value = "";
    renderGuess();
    pendingFile = null;
    renderChip();
    destTouched = false;
    hintEl.textContent = `${sent || `Captured → ${made}`}  ·  Enter for another · Esc to close`;
    status?.(sent || `Captured to ${made}`);
    document.dispatchEvent(new CustomEvent("kula:inbox-changed", { detail: { rel: made } }));
    textarea.focus();
    if (wasLink && !dests.has("keep")) void addPreview(root, made, status);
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

export function openQuickCapture({ status, speak = false } = {}) {
  ensureUi(status);
  if (speak && voiceBtn && !voice) setTimeout(() => void toggleVoice(status), 0);
  destTouched = false;
  layer.hidden = false;
  void loadTodoLists();
  paintDest();
  hintEl.textContent = HINT;
  textarea.focus();
}

export function closeQuickCapture() {
  close();
}

function close() {
  if (!layer) return;
  clearInterval(voiceTimer);
  if (voice) { void voice.cancel(); voice = null; if (voiceBtn) voiceBtn.textContent = "Speak"; }
  spoke = false;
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
