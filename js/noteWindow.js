/**
 * note.html: one note in its own window (opened with the `open-note-window` IPC), editable like
 * the note in the main window: Reading / Live / Word / Source (.md, Ctrl+E toggles reading and
 * editing), .txt straight into the editor, autosave,
 * Ctrl+S, Ctrl+F. Closing the window saves first (close handshake with the main process).
 */

import { createNoteView, showSaveState, wireNoteHeader } from "./noteView.js";
import { createFindBar } from "./find/findBar.js";
import { setBuiltinProvider } from "./core/ai.js";
import { builtinProvider, builtinSupported } from "./core/aiEngines/builtin.js";
import { STORAGE_KEY, applyComfortCssVars, getComfort } from "./core/writingComfort.js";

setBuiltinProvider(builtinSupported() ? builtinProvider : null);

/** Apply note-surface Comfort prefs when the main window already saved them. */
try {
  if (globalThis.localStorage?.getItem(STORAGE_KEY)) {
    applyComfortCssVars(document.documentElement, getComfort("note"));
  }
} catch {
  /* private mode */
}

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
    if (view) renderRecorder();
  },
  onState: (s) =>
    showSaveState(
      {
        pill: $("noteSaveState"),
        modeSwitch: $("noteModeSwitch"),
        fontBtn: $("noteFontBtn"),
        tidyBtn: $("noteTidyBtn"),
        aiBtn: $("noteAiParaBtn"),
        onGoLive: () => void view?.goLive?.(),
      },
      s,
    ),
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
wireNoteHeader({ modeSwitch: $("noteModeSwitch"), fontBtn: $("noteFontBtn") }, () => view);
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

// ---------- recorder (it runs in the main window; main relays requests and its state) ----------

const REC_ACTIVE = new Set(["starting", "recording", "paused", "finishing", "refining", "tidying"]);
const REC_LABELS = { finishing: "Finishing…", refining: "Re-transcribing…", tidying: "Writing notes…" };
let recState = { phase: "idle" };

function isThisNote(p) {
  const norm = (x) => String(x || "").replace(/\\/g, "/").toLowerCase();
  return Boolean(p && view.path) && norm(p) === norm(view.path);
}

function formatElapsed(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

function renderRecorder() {
  const btn = $("noteRecBtn");
  const box = $("noteRecState");
  if (!btn || !api.recorderRequest) return;
  const canRecord = /\.(md|markdown)$/i.test(view.path || "");
  const active = REC_ACTIVE.has(recState.phase);
  const mine = active && isThisNote(recState.anchorPath);
  btn.hidden = !canRecord;
  box.hidden = !mine;
  box.dataset.phase = recState.phase;
  $("noteRecTime").textContent = REC_LABELS[recState.phase] || formatElapsed(recState.elapsed);
  const canStop = mine && (recState.phase === "recording" || recState.phase === "paused");
  btn.toggleAttribute("data-active", canStop);
  $("noteRecLabel").textContent = canStop ? " Stop" : "";
  btn.disabled = active && !canStop;
  btn.title = canStop ? "Stop recording" : active ? "A recording is running in the main window" : "Record & transcribe, linked to this note (Ctrl+Shift+R)";
}

function recorderToggle() {
  if (!api.recorderRequest || !/\.(md|markdown)$/i.test(view.path || "")) return;
  const active = REC_ACTIVE.has(recState.phase);
  if (active && isThisNote(recState.anchorPath)) {
    api.recorderRequest({ stop: true });
    status("Stopping the recording…");
  } else if (active) status("A recording is already running in the main window.");
  else {
    api.recorderRequest({ notePath: view.path }).then((res) => {
      if (res && !res.ok) status(res.error || "Couldn't start recording.");
    });
    status("Starting the recorder in the main window…");
  }
}

$("noteRecBtn")?.addEventListener("click", recorderToggle);
api.onRecorderHotkey?.(recorderToggle);
api.onRecorderState?.((state) => {
  recState = state;
  renderRecorder();
  if (state.message && (isThisNote(state.anchorPath) || !state.anchorPath)) status(state.message);
});
api.recorderStateGet?.().then((state) => {
  if (state) recState = state;
  renderRecorder();
});
api.onRecorderNoteCommand?.(async (msg) => {
  if (!isThisNote(msg.notePath)) return undefined;
  if (msg.kind === "snapshot") return { ok: true, text: view.liveText() };
  if (msg.kind === "insert-link") return view.insertLineAfterHeading(msg.text);
  return undefined;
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
