/**
 * note.html: one note in its own window (opened with the `open-note-window` IPC), editable like
 * the note in the main window: Ctrl+E edit/preview (.md), .txt straight into the editor, autosave,
 * Ctrl+S, Ctrl+F. Closing the window saves first (close handshake with the main process).
 */

import { createNoteView, showSaveState } from "./noteView.js";
import { createFindBar } from "./find/findBar.js";
import { setBuiltinProvider } from "./core/ai.js";
import { builtinProvider, builtinSupported } from "./core/aiEngines/builtin.js";

setBuiltinProvider(builtinSupported() ? builtinProvider : null);

const api = window.electronAPI || {};
const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

let statusTimer = 0;
function status(message) {
  const box = $("noteStatus");
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => box.classList.remove("show"), 3200);
}

const findBar = createFindBar({
  root: $("findBar"),
  input: $("findInput"),
  count: $("findCount"),
  prevBtn: $("findPrevBtn"),
  nextBtn: $("findNextBtn"),
  closeBtn: $("findCloseBtn"),
});

const view = createNoteView({
  host: $("noteHost"),
  api,
  editable: true,
  onTitle: (title) => {
    document.title = title;
    $("noteTitle").textContent = title;
    $("noteBackBtn").disabled = !view?.canGoBack;
    $("noteObsidianBtn").hidden = !api.openInObsidian || !/\.(md|markdown)$/i.test(view?.path || "");
  },
  onState: (s) => showSaveState({ pill: $("noteSaveState"), editBtn: $("noteEditBtn"), tidyBtn: $("noteTidyBtn"), aiBtn: $("noteAiParaBtn") }, s),
  onContentChange: () => {
    if (findBar.isOpen()) findBar.swap(view.findProvider());
  },
  onOpenPdf: (pdfPath, page) => {
    api.openPdfInMain?.(pdfPath, page);
    status(page ? `Opening page ${page} in the main window…` : "Opening in the main window…");
  },
  openExternal: (url) => api.openExternalUrl?.(url),
  status,
});

function findSeed(text) {
  const t = String(text || "").trim();
  return t && t.length <= 200 && !/\n/.test(t) ? t : null;
}

$("noteBackBtn").addEventListener("click", () => view.back());
$("noteEditBtn").addEventListener("click", () => view.toggleMode());
$("noteTidyBtn").addEventListener("click", () => view.tidy());
$("noteAiParaBtn").addEventListener("click", () => view.aiParagraphs());
$("noteObsidianBtn").addEventListener("click", () => {
  if (view.path) api.openInObsidian?.(view.path).catch(() => status("Couldn't open Obsidian."));
});
$("noteObsidianBtn").hidden = !api.openInObsidian;

document.addEventListener("keydown", (event) => {
  const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
  const key = event.key.toLowerCase();
  if (mod && key === "f" && !event.shiftKey) {
    event.preventDefault();
    findBar.open(view.findProvider(), { owner: "note", anchor: $("noteHost"), query: findSeed(view.selectedText()) });
    return;
  }
  if (findBar.isOpen() && (event.key === "F3" || (mod && key === "g"))) {
    event.preventDefault();
    findBar.step(event.shiftKey ? -1 : 1);
    return;
  }
  if (mod && key === "s") {
    event.preventDefault();
    if (event.repeat) return;
    void view.save({ manual: true }).then((res) => {
      if (!res.ok) status(`Couldn't save: ${res.message || "unknown error"}.`);
    });
    return;
  }
  if (mod && key === "e" && !event.shiftKey) {
    event.preventDefault();
    view.toggleMode();
    return;
  }
  // Esc leaves the text box, so a stray Esc never loses the caret position mid-edit.
  if (event.key === "Escape" && !event.defaultPrevented && view.editorFocused) {
    event.preventDefault();
    document.activeElement.blur();
  }
});

api.onNoteWindowCloseRequest?.(async () => {
  if (view.dirty) {
    api.answerNoteWindowClose("saving");
    const res = await view.save();
    if (!res.ok) {
      api.answerNoteWindowClose("asking");
      const lose = window.confirm(`Your changes to “${view.title}” couldn't be saved (${res.message || "unknown error"}).\n\nOK = close and lose them · Cancel = keep editing`);
      api.answerNoteWindowClose(lose);
      return;
    }
  }
  api.answerNoteWindowClose(true);
});

const notePath = params.get("path") || "";
view
  .open(notePath, params.get("sub") || "")
  .then(() => view.focus())
  .catch((error) => {
    const box = document.createElement("p");
    box.id = "noteError";
    box.textContent = `Couldn't open this note. ${error?.message || ""}`.trim();
    $("noteHost").replaceChildren(box);
  });

window.__noteWindow = { view, findBar };
