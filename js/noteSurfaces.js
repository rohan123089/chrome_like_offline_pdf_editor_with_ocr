/**
 * Notes inside the main window:
 * - the note document (#noteDoc): a .md or .txt opened like a file, covering the viewer, and
 *   editable there; closing it shows whatever was underneath (a PDF or Home) exactly as it was.
 * - the side pane (#sidePane): a note next to the PDF, resizable, editable the same way.
 * Both save before they close; if that fails, closing needs a yes.
 */

import { createNoteView, showSaveState } from "./noteView.js";

const SIDE_WIDTH_KEY = "pdfEditor.sidePaneWidth";
const SIDE_MIN = 300;

/**
 * Drag / arrow-key resizing for a pane on the right of the viewer. The width lives in the
 * pane's --side-w and is remembered under storageKey.
 */
export function wireSidePaneResizer(pane, handle, storageKey) {
  const max = () => Math.max(SIDE_MIN, Math.min(900, Math.round(window.innerWidth * 0.6)));
  const setWidth = (px, persist = false) => {
    const w = Math.round(Math.min(max(), Math.max(SIDE_MIN, px)));
    pane.style.setProperty("--side-w", `${w}px`);
    if (!persist) return;
    try {
      localStorage.setItem(storageKey, String(w));
    } catch {
      /* private mode */
    }
  };
  let drag = null;
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, w: pane.getBoundingClientRect().width };
    pane.classList.add("resizing");
  });
  handle.addEventListener("pointermove", (event) => {
    if (drag) setWidth(drag.w - (event.clientX - drag.x));
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    pane.classList.remove("resizing");
    setWidth(pane.getBoundingClientRect().width, true);
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("keydown", (event) => {
    const step = event.shiftKey ? 80 : 24;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const w = pane.getBoundingClientRect().width;
    setWidth(event.key === "ArrowLeft" ? w + step : w - step, true);
  });
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (saved) setWidth(saved);
  } catch {
    /* private mode */
  }
}

/**
 * @param {{
 *   $: (id: string) => HTMLElement,
 *   api?: object,
 *   status: (message: string) => void,
 *   onOpenPdf: (pdfPath: string, page: number) => void,
 *   onSideOpen?: () => void,
 *   onDocContentChange?: () => void,   // the note document's visible content or mode changed
 *   onDocClosed?: () => void,
 *   onSideContentChange?: () => void,
 *   onSideClosed?: () => void,
 * }} deps
 */
export function createNoteSurfaces({
  $,
  api = {},
  status,
  onOpenPdf,
  onSideOpen = () => {},
  onDocContentChange = () => {},
  onDocClosed = () => {},
  onSideContentChange = () => {},
  onSideClosed = () => {},
}) {
  const canPop = Boolean(api.openNoteWindow);
  const canObsidian = Boolean(api.openInObsidian);
  let docView = null;
  let sideView = null;
  let viewerScroll = { top: 0, left: 0 };

  const openExternal = (url) => (api.openExternalUrl ? api.openExternalUrl(url) : window.open(url, "_blank", "noopener"));
  const isMdPath = (p) => /\.(md|markdown)$/i.test(String(p || ""));
  const isNotePath = (p) => /\.(md|markdown|txt)$/i.test(String(p || ""));

  function makeView(host, ids, outline, onContentChange) {
    let view = null;
    view = createNoteView({
      host,
      api,
      outline,
      editable: true,
      onState: (s) => {
        showSaveState({ pill: $(ids.state), editBtn: $(ids.edit), tidyBtn: $(ids.tidy), aiBtn: $(ids.ai) }, s);
        $(ids.region).setAttribute("aria-label", `${s.kind === "txt" ? "Text file" : "Markdown note"}${ids.labelSuffix || ""}`);
      },
      onContentChange,
      onTitle: (title) => {
        $(ids.title).textContent = title;
        if (ids.back) $(ids.back).disabled = !view?.canGoBack;
        $(ids.pop).hidden = !canPop || !isNotePath(view?.path);
        $(ids.obsidian).hidden = !canObsidian || !isMdPath(view?.path);
      },
      onOpenPdf,
      onOpenInNewWindow: canPop ? (notePath, subpath) => api.openNoteWindow(notePath, subpath) : null,
      openExternal,
      status,
    });
    return view;
  }

  function popOut(view) {
    if (view?.path && canPop) api.openNoteWindow(view.path, "");
  }

  function openInObsidian(view) {
    if (view?.path && canObsidian) api.openInObsidian(view.path).catch(() => status("Couldn't open Obsidian."));
  }

  /** Save unsaved edits before the view goes away. False = the user chose to keep editing. */
  async function flush(view) {
    if (!view?.dirty) return true;
    const res = await view.save();
    if (res.ok) return true;
    return window.confirm(`Your changes to “${view.title}” couldn't be saved (${res.message || "unknown error"}).\n\nOK = close and lose them · Cancel = keep editing`);
  }

  // ---------- note document ----------

  const DOC_IDS = {
    title: "noteDocTitle",
    back: "noteDocBackBtn",
    pop: "noteDocPopBtn",
    obsidian: "noteDocObsidianBtn",
    state: "noteDocSaveState",
    edit: "noteDocEditBtn",
    tidy: "noteDocTidyBtn",
    ai: "noteDocAiParaBtn",
    region: "noteDoc",
  };

  function isDocOpen() {
    return !$("noteDoc").hidden;
  }

  function showDoc() {
    if (!isDocOpen()) {
      const viewer = $("viewer");
      viewerScroll = { top: viewer.scrollTop, left: viewer.scrollLeft };
    }
    $("noteDoc").hidden = false;
    document.body.classList.add("note-doc-open");
  }

  const docViewFor = () => (docView ||= makeView($("noteDocBody"), DOC_IDS, true, () => onDocContentChange()));

  async function openDoc(notePath, subpath = "") {
    if (!(await docViewFor().open(notePath, subpath))) return;
    showDoc();
    docView.focus();
  }

  /** `handle`: a writable FileSystemFileHandle (browser), so edits save back to the file. */
  async function openDocText(text, name, { handle = null } = {}) {
    if (!(await docViewFor().openText(text, name, { handle }))) return;
    showDoc();
    docView.focus();
  }

  /** Resolves false if it stayed open (unsaved edits the user chose to keep). */
  async function closeDoc() {
    if (!isDocOpen()) return true;
    const view = docView;
    if (!(await flush(view))) return false;
    if (docView !== view || !isDocOpen()) return true;
    view?.destroy();
    docView = null;
    $("noteDoc").hidden = true;
    document.body.classList.remove("note-doc-open");
    const viewer = $("viewer");
    requestAnimationFrame(() => {
      viewer.scrollTop = viewerScroll.top;
      viewer.scrollLeft = viewerScroll.left;
    });
    onDocClosed();
    return true;
  }

  // ---------- side pane ----------

  const SIDE_IDS = {
    title: "sidePaneTitle",
    pop: "sidePanePopBtn",
    obsidian: "sidePaneObsidianBtn",
    state: "sidePaneSaveState",
    edit: "sidePaneEditBtn",
    tidy: "sidePaneTidyBtn",
    ai: "sidePaneAiParaBtn",
    region: "sidePane",
    labelSuffix: " beside the PDF",
  };

  function isSideOpen() {
    return !$("sidePane").hidden;
  }

  async function openSide(notePath, subpath = "") {
    sideView ||= makeView($("sidePaneBody"), SIDE_IDS, false, () => onSideContentChange());
    if (!(await sideView.open(notePath, subpath)) && isSideOpen()) return;
    onSideOpen();
    $("sidePane").hidden = false;
    document.body.classList.add("side-open");
  }

  /** Resolves false if it stayed open (unsaved edits the user chose to keep). */
  async function closeSide() {
    if (!isSideOpen()) return true;
    const view = sideView;
    if (!(await flush(view))) return false;
    if (sideView !== view || !isSideOpen()) return true;
    view?.destroy();
    sideView = null;
    $("sidePane").hidden = true;
    if ($("splitPane")?.hidden !== false) document.body.classList.remove("side-open");
    onSideClosed();
    return true;
  }

  // ---------- whichever note has focus (Ctrl+S, Ctrl+E, Ctrl+F) ----------

  const viewOf = (which) => (which === "side" ? sideView : which === "doc" ? docView : null);

  /** "side" / "doc" when keyboard focus is inside that note, else null. */
  function focusedNote() {
    const active = document.activeElement;
    if (isSideOpen() && sideView && $("sidePane").contains(active)) return "side";
    if (isDocOpen() && docView && $("noteDoc").contains(active)) return "doc";
    return null;
  }

  /** Every open note with unsaved edits saved; the first failure comes back with its title. */
  async function saveAll() {
    for (const view of [docView, sideView]) {
      if (!view?.dirty) continue;
      const res = await view.save();
      if (!res.ok) return { ...res, title: view.title };
    }
    return { ok: true };
  }

  // ---------- wiring ----------

  $("noteDocBackBtn").addEventListener("click", () => docView?.back());
  $("noteDocCloseBtn").addEventListener("click", () => closeDoc());
  $("noteDocEditBtn").addEventListener("click", () => docView?.toggleMode());
  $("noteDocTidyBtn").addEventListener("click", () => docView?.tidy());
  $("noteDocAiParaBtn").addEventListener("click", () => docView?.aiParagraphs());
  $("noteDocPopBtn").addEventListener("click", () => popOut(docView));
  $("noteDocObsidianBtn").addEventListener("click", () => openInObsidian(docView));
  $("noteDoc").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      // First Esc leaves the text box (so a stray Esc doesn't close the file mid-edit).
      if (docView?.editorFocused) $("noteDoc").focus({ preventScroll: true });
      else closeDoc();
    }
  });
  $("sidePaneCloseBtn").addEventListener("click", () => closeSide());
  $("sidePaneEditBtn").addEventListener("click", () => sideView?.toggleMode());
  $("sidePaneTidyBtn").addEventListener("click", () => sideView?.tidy());
  $("sidePaneAiParaBtn").addEventListener("click", () => sideView?.aiParagraphs());
  $("sidePanePopBtn").addEventListener("click", () => popOut(sideView));
  $("sidePaneObsidianBtn").addEventListener("click", () => openInObsidian(sideView));
  $("sidePane").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && event.target.id !== "sidePaneResizer") {
      event.preventDefault();
      if (sideView?.editorFocused) $("sidePane").focus({ preventScroll: true });
      else closeSide();
    }
  });
  wireSidePaneResizer($("sidePane"), $("sidePaneResizer"), SIDE_WIDTH_KEY);

  return {
    openDoc,
    openDocText,
    closeDoc,
    isDocOpen,
    openSide,
    closeSide,
    isSideOpen,
    focusedNote,
    saveAll,
    /** Ctrl+S on a note ("doc" or "side"). */
    save: (which) => viewOf(which)?.save({ manual: true }) || Promise.resolve({ ok: true }),
    toggleEdit: (which) => viewOf(which)?.toggleMode(),
    findProvider: (which) => viewOf(which)?.findProvider() || null,
    selectedText: (which) => viewOf(which)?.selectedText() || "",
    get anyDirty() {
      return Boolean(docView?.dirty || sideView?.dirty);
    },
    /** Ctrl+S on the note document. */
    saveDoc: () => (docView ? docView.save({ manual: true }) : Promise.resolve({ ok: true })),
    toggleDocEdit: () => docView?.toggleMode(),
    docFindProvider: () => docView?.findProvider() || null,
    docSelectedText: () => docView?.selectedText() || "",
    get docDirty() {
      return Boolean(docView?.dirty);
    },
    get docTitle() {
      return docView?.title || "";
    },
    get docPath() {
      return docView?.path || "";
    },
    get sidePath() {
      return sideView?.path || "";
    },
  };
}
