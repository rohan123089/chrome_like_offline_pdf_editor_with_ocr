/**
 * Notes inside the main window:
 * - the note document (#noteDoc): a .md or .txt opened like a file, covering the viewer, and
 *   editable there; closing it shows whatever was underneath (a PDF or Home) exactly as it was.
 * - the side pane (#sidePane): a note next to the PDF, resizable, editable the same way.
 * - split view (#splitNoteHost): a note (or a PDF) on the right, so any two open types sit
 *   side by side. The split pane itself is owned by splitView.js.
 * Both save before they close; if that fails, closing needs a yes.
 */

import { createNoteView, showSaveState, wireNoteHeader } from "./noteView.js";
import { canUseBundles, exportNoteBundle } from "./home/bundleActions.js";
import { splitOpenState } from "./core/splitOpenState.js";

const SIDE_WIDTH_KEY = "pdfEditor.sidePaneWidth";
const SIDE_MIN = 300;

/**
 * Drag / arrow-key resizing for a pane on the right of the viewer. The width lives in the
 * pane's --side-w and is remembered under storageKey.
 */
export function wireSidePaneResizer(pane, handle, storageKey, { isFlipped = () => false } = {}) {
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
    drag = { x: event.clientX, w: pane.getBoundingClientRect().width, flipped: Boolean(isFlipped()) };
    pane.classList.add("resizing");
  });
  handle.addEventListener("pointermove", (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    setWidth(drag.flipped ? drag.w + dx : drag.w - dx);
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
    const grow = isFlipped() ? event.key === "ArrowRight" : event.key === "ArrowLeft";
    setWidth(grow ? w + step : w - step, true);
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
 *   onDocShown?: (info: { path: string, name: string, handle: object|null, navigated: boolean }) => void,
 *   onDocClosed?: (info: { dismissed: boolean }) => void,   // dismissed: its X / Esc, not another document replacing it
 *   onDocNavigate?: (info: { fromPath: string, toPath: string }) => void,  // in-doc wikilink → another note
 *   onNoteModeChange?: (mode: string) => void,
 *   onSideContentChange?: () => void,
 *   onSideClosed?: () => void,
 *   onSplitContentChange?: () => void,  // the note in split view changed
 *   onRetidy?: (view: object) => void,   // Re-tidy on a recorder transcript note
 *   listNoteNames?: () => string[] | Promise<string[]>,
 *   listTags?: () => ({ tag: string, count: number }[] | Promise<{ tag: string, count: number }[]>),
 *   listTypes?: () => ({ type: string, count: number }[] | Promise<{ type: string, count: number }[]>),
 *   onCreateWikilinkNote?: (info: { view: object, name: string }) => void | Promise<void>,
 *   onSplitHeading?: (info: { view: object, headingOffset: number }) => void | Promise<void>,
 *   onDocTitle?: (info: { path: string, title: string }) => void,
 * }} deps
 */
export function createNoteSurfaces({
  $,
  api = {},
  status,
  onOpenPdf,
  onOpenPath,
  onStudyNotes,
  onSideOpen = () => {},
  onDocContentChange = () => {},
  onDocShown = () => {},
  onDocClosed = () => {},
  onDocNavigate = () => {},
  onNoteModeChange = () => {},
  onSideContentChange = () => {},
  onSideClosed = () => {},
  onSplitContentChange = () => {},
  onRetidy = null,
  listNoteNames = () => [],
  listTags = () => [],
  listTypes = () => [],
  onCreateWikilinkNote = null,
  onSplitHeading = null,
  onDocTitle = null,
}) {
  const canPop = Boolean(api.openNoteWindow);
  const canObsidian = Boolean(api.openInObsidian);
  let docView = null;
  let sideView = null;
  let splitNoteView = null;
  let viewerScroll = { top: 0, left: 0 };

  const openExternal = (url) => (api.openExternalUrl ? api.openExternalUrl(url) : window.open(url, "_blank", "noopener"));
  const isMdPath = (p) => /\.(md|markdown)$/i.test(String(p || ""));
  const isNotePath = (p) => /\.(md|markdown|txt)$/i.test(String(p || ""));
  const isTranscript = (view) => isMdPath(view?.path) && /^---\n[\s\S]{0,400}?^type:\s*transcript\s*$/m.test(String(view.liveText?.() || "").slice(0, 600));

  function syncRetidy(view, ids) {
    const btn = $(ids.retidy);
    if (btn) btn.hidden = !onRetidy || !view?.canWrite || !isTranscript(view);
  }

  function makeView(host, ids, outline, onContentChange, onPath = () => {}) {
    let view = null;
    view = createNoteView({
      host,
      api,
      outline,
      editable: true,
      inkBar: false,
      onState: (s) => {
        showSaveState(
          {
            pill: $(ids.state),
            modeSwitch: $(ids.modes),
            fontBtn: $(ids.font),
            tidyBtn: $(ids.tidy),
            aiBtn: $(ids.ai),
            onGoLive: () => void view?.goLive?.(),
          },
          s,
        );
        $(ids.region).setAttribute("aria-label", `${s.kind === "txt" ? "Text file" : "Markdown note"}${ids.labelSuffix || ""}`);
        syncRetidy(view, ids);
      },
      onContentChange,
      onTitle: (title) => {
        $(ids.title).textContent = title;
        if (ids.back) $(ids.back).disabled = !view?.canGoBack;
        $(ids.pop).hidden = !canPop || !isNotePath(view?.path);
        syncRetidy(view, ids);
        syncObsidianMenu();
        onPath(view);
        if (ids.title === "noteDocTitle") onDocTitle?.({ path: view?.path || "", title });
      },
      onOpenPdf,
      onOpenPath: typeof onOpenPath === "function" ? onOpenPath : undefined,
      onStudyNotes: typeof onStudyNotes === "function" ? onStudyNotes : undefined,
      onOpenInNewWindow: canPop ? (notePath, subpath) => api.openNoteWindow(notePath, subpath) : null,
      onNavigateToNote: (info) => onDocNavigate(info),
      onModeChange: (mode) => {
        syncHtmlAppOpen();
        onNoteModeChange(mode);
      },
      openExternal,
      status,
      listNoteNames,
      listTags,
      listTypes,
      onCreateWikilinkNote,
      onSplitHeading,
    });
    return view;
  }

  function popOut(view) {
    if (view?.path && canPop) api.openNoteWindow(view.path, "");
  }

  /** File › Open note in Obsidian: the note document if one is open, else the side note. */
  function obsidianTarget() {
    if (docView && isDocOpen() && isMdPath(docView.path)) return docView;
    if (sideView && isSideOpen() && isMdPath(sideView.path)) return sideView;
    if (splitNoteView && isSplitNoteOpen() && isMdPath(splitNoteView.path)) return splitNoteView;
    return null;
  }

  function syncObsidianMenu() {
    const row = $("noteObsidianMenuBtn");
    if (!row) return;
    const target = canObsidian ? obsidianTarget() : null;
    row.hidden = !target;
    row.title = target ? `Open “${target.title}” in Obsidian` : "";
    const bundleRow = $("noteBundleMenuBtn");
    if (!bundleRow) return;
    const note = canUseBundles() ? obsidianTarget() : null;
    bundleRow.hidden = !note;
    bundleRow.title = note ? `A zip with “${note.title}”, the notes and PDFs it links, and a page that opens in any browser` : "";
  }

  async function exportWithLinks(view) {
    if (!view?.path || !(await flush(view))) return;
    try {
      await exportNoteBundle(view.path, { status });
    } catch (error) {
      status(`Couldn't export ${view.title}: ${error?.message || error}`);
    }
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
    state: "noteDocSaveState",
    modes: "noteDocModeSwitch",
    font: "noteDocFontBtn",
    tidy: "noteDocTidyBtn",
    ai: "noteDocAiParaBtn",
    retidy: "noteDocRetidyBtn",
    region: "noteDoc",
  };

  function isDocOpen() {
    return !$("noteDoc").hidden;
  }

  /** Main-window HTML file in Reading mode → full-window app chrome (body.html-app-open). */
  function isHtmlPreviewDoc() {
    return isDocOpen() && docView?.kind === "html" && docView?.mode === "preview";
  }

  function clearHostSelection() {
    if (!document.body.classList.contains("html-app-open")) return;
    const sel = window.getSelection?.();
    if (sel && sel.rangeCount) sel.removeAllRanges();
  }

  function syncHtmlAppOpen() {
    const on = isHtmlPreviewDoc();
    document.body.classList.toggle("html-app-open", on);
    // A host-page selection over the iframe paints a tint across the whole app; drop any that came in with it.
    if (on) clearHostSelection();
  }
  // Clicking into the iframe blurs this window; clear any host selection then so a stray tint can't stick.
  window.addEventListener("blur", clearHostSelection);
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection?.();
    if (sel && !sel.isCollapsed) clearHostSelection();
  });

  function showDoc() {
    if (!isDocOpen()) {
      const viewer = $("viewer");
      viewerScroll = { top: viewer.scrollTop, left: viewer.scrollLeft };
    }
    $("noteDoc").hidden = false;
    document.body.classList.add("note-doc-open");
    syncHtmlAppOpen();
    syncObsidianMenu();
  }

  /** What the note document last reported as shown; a different path after that is in-note navigation. */
  let docShownPath = null;
  let docHandle = null;
  let docOpening = false;

  function docShown(navigated) {
    if (!docView) return;
    docShownPath = docView.path;
    const name = docView.path ? String(docView.path).split(/[\\/]/).pop() : docView.title;
    onDocShown({ path: docView.path, name, handle: docHandle, navigated });
  }

  const docViewFor = () =>
    (docView ||= makeView($("noteDocBody"), DOC_IDS, true, () => onDocContentChange(), (view) => {
      if (view && view === docView && !docOpening && isDocOpen() && view.path !== docShownPath) docShown(true);
    }));

  /**
   * @param {string} notePath
   * @param {string} [subpath]
   * @param {{ navigated?: boolean }} [opts]  navigated: true keeps parent link-list nav
   *   (next/prev / Backspace-to-parent). false clears it unless a pending wikilink set a new parent.
   */
  async function openDoc(notePath, subpath = "", { navigated = false } = {}) {
    docOpening = true;
    try {
      if (!(await docViewFor().open(notePath, subpath, { push: false, resetTrail: !navigated }))) return;
    } finally {
      docOpening = false;
    }
    docHandle = null;
    showDoc();
    docShown(Boolean(navigated));
    docView.focus();
  }

  /** `handle`: a writable FileSystemFileHandle (browser), so edits save back to the file. */
  async function openDocText(text, name, { handle = null } = {}) {
    docOpening = true;
    try {
      if (!(await docViewFor().openText(text, name, { handle }))) return;
    } finally {
      docOpening = false;
    }
    docHandle = handle;
    showDoc();
    docShown(false);
    docView.focus();
  }

  /** Resolves false if it stayed open (unsaved edits the user chose to keep). `dismiss`: the user closed it. */
  async function closeDoc({ dismiss = false } = {}) {
    if (!isDocOpen()) return true;
    const view = docView;
    if (!(await flush(view))) return false;
    if (docView !== view || !isDocOpen()) return true;
    view?.destroy();
    docView = null;
    docShownPath = null;
    docHandle = null;
    $("noteDoc").hidden = true;
    document.body.classList.remove("note-doc-open");
    document.body.classList.remove("html-app-open");
    syncObsidianMenu();
    const viewer = $("viewer");
    requestAnimationFrame(() => {
      viewer.scrollTop = viewerScroll.top;
      viewer.scrollLeft = viewerScroll.left;
    });
    onDocClosed({ dismissed: dismiss });
    return true;
  }

  // ---------- side pane ----------

  const SIDE_IDS = {
    title: "sidePaneTitle",
    pop: "sidePanePopBtn",
    state: "sidePaneSaveState",
    modes: "sidePaneModeSwitch",
    font: "sidePaneFontBtn",
    tidy: "sidePaneTidyBtn",
    ai: "sidePaneAiParaBtn",
    retidy: "sidePaneRetidyBtn",
    region: "sidePane",
    labelSuffix: " beside the PDF",
  };

  function isSideOpen() {
    return !$("sidePane").hidden;
  }

  async function openSide(notePath, subpath = "") {
    if ((await onSideOpen()) === false) return;
    sideView ||= makeView($("sidePaneBody"), SIDE_IDS, false, () => onSideContentChange());
    if (!(await sideView.open(notePath, subpath)) && isSideOpen()) return;
    $("sidePane").hidden = false;
    document.body.classList.add("side-open");
    syncObsidianMenu();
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
    syncObsidianMenu();
    onSideClosed();
    return true;
  }

  // ---------- note in split view ----------

  const SPLIT_IDS = {
    title: "splitNoteTitle",
    pop: "splitNotePopBtn",
    state: "splitNoteSaveState",
    modes: "splitNoteModeSwitch",
    font: "splitNoteFontBtn",
    tidy: "splitNoteTidyBtn",
    ai: "splitNoteAiParaBtn",
    region: "splitPane",
    labelSuffix: " in split view",
  };

  function isSplitPaneOpen() {
    return splitOpenState($("splitPane"), $("splitNoteHost")).paneOpen;
  }

  function isSplitNoteOpen() {
    return splitOpenState($("splitPane"), $("splitNoteHost")).noteOpen;
  }

  /** Backward-compatible name for whether the split UI is visible, regardless of its content. */
  const isSplitOpen = isSplitPaneOpen;

  const splitHost = () => $("splitNoteHost");

  async function openSplit(notePath, subpath = "") {
    const host = splitHost();
    if (!host) return false;
    splitNoteView ||= makeView(host, SPLIT_IDS, true, () => onSplitContentChange());
    if (!(await splitNoteView.open(notePath, subpath))) return isSplitNoteOpen();
    host.hidden = false;
    syncObsidianMenu();
    return true;
  }

  async function openSplitText(text, name, { handle = null } = {}) {
    const host = splitHost();
    if (!host) return false;
    splitNoteView ||= makeView(host, SPLIT_IDS, true, () => onSplitContentChange());
    if (!(await splitNoteView.openText(text, name, { handle }))) return isSplitNoteOpen();
    host.hidden = false;
    syncObsidianMenu();
    return true;
  }

  /** Resolves false if it stayed open (unsaved edits the user chose to keep). */
  async function closeSplit() {
    if (!splitNoteView) {
      const host = splitHost();
      if (host) host.hidden = true;
      return true;
    }
    const view = splitNoteView;
    if (!(await flush(view))) return false;
    if (splitNoteView !== view) return true;
    view?.destroy();
    splitNoteView = null;
    const host = splitHost();
    if (host) host.hidden = true;
    syncObsidianMenu();
    return true;
  }

  // ---------- whichever note has focus (Ctrl+S, Ctrl+E, Ctrl+F) ----------

  const viewOf = (which) => (which === "side" ? sideView : which === "split" ? splitNoteView : which === "doc" ? docView : null);

  /** "side" / "doc" / "split" when keyboard focus is inside that note, else null. */
  function focusedNote() {
    const active = document.activeElement;
    if (isSideOpen() && sideView && $("sidePane").contains(active)) return "side";
    if (isSplitNoteOpen() && splitNoteView && $("splitPane").contains(active)) return "split";
    if (isDocOpen() && docView && $("noteDoc").contains(active)) return "doc";
    return null;
  }

  /** Every open note with unsaved edits saved; the first failure comes back with its title. */
  async function saveAll() {
    for (const view of [docView, sideView, splitNoteView]) {
      if (!view?.dirty) continue;
      const res = await view.save();
      if (!res.ok) return { ...res, title: view.title };
    }
    return { ok: true };
  }

  // ---------- wiring ----------

  $("noteDocBackBtn").addEventListener("click", () => docView?.back());
  $("noteDocCloseBtn").addEventListener("click", () => closeDoc({ dismiss: true }));
  wireNoteHeader({ modeSwitch: $("noteDocModeSwitch"), fontBtn: $("noteDocFontBtn") }, () => docView);
  $("noteDocTidyBtn").addEventListener("click", () => docView?.tidy());
  $("noteDocAiParaBtn").addEventListener("click", () => docView?.aiParagraphs());
  $("noteDocPopBtn").addEventListener("click", () => popOut(docView));
  $("noteDocRetidyBtn")?.addEventListener("click", () => docView && onRetidy?.(docView));
  $("sidePaneRetidyBtn")?.addEventListener("click", () => sideView && onRetidy?.(sideView));
  $("noteObsidianMenuBtn")?.addEventListener("click", () => openInObsidian(obsidianTarget()));
  $("noteBundleMenuBtn")?.addEventListener("click", () => exportWithLinks(obsidianTarget()));
  $("noteDoc").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      // First Esc leaves the text box (so a stray Esc doesn't close the file mid-edit).
      if (docView?.editorFocused) $("noteDoc").focus({ preventScroll: true });
      else closeDoc({ dismiss: true });
    }
  });
  $("sidePaneCloseBtn").addEventListener("click", () => closeSide());
  wireNoteHeader({ modeSwitch: $("sidePaneModeSwitch"), fontBtn: $("sidePaneFontBtn") }, () => sideView);
  $("sidePaneTidyBtn").addEventListener("click", () => sideView?.tidy());
  $("sidePaneAiParaBtn").addEventListener("click", () => sideView?.aiParagraphs());
  $("sidePanePopBtn").addEventListener("click", () => popOut(sideView));
  $("sidePane").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && event.target.id !== "sidePaneResizer") {
      event.preventDefault();
      if (sideView?.editorFocused) $("sidePane").focus({ preventScroll: true });
      else closeSide();
    }
  });
  wireSidePaneResizer($("sidePane"), $("sidePaneResizer"), SIDE_WIDTH_KEY);
  if ($("splitNoteModeSwitch")) wireNoteHeader({ modeSwitch: $("splitNoteModeSwitch"), fontBtn: $("splitNoteFontBtn") }, () => splitNoteView);
  $("splitNoteTidyBtn")?.addEventListener("click", () => splitNoteView?.tidy());
  $("splitNoteAiParaBtn")?.addEventListener("click", () => splitNoteView?.aiParagraphs());
  $("splitNotePopBtn")?.addEventListener("click", () => popOut(splitNoteView));

  return {
    openDoc,
    openDocText,
    closeDoc,
    isDocOpen,
    isHtmlPreviewDoc,
    syncHtmlAppOpen,
    openSide,
    closeSide,
    isSideOpen,
    openSplit,
    openSplitText,
    closeSplit,
    isSplitOpen,
    isSplitPaneOpen,
    isSplitNoteOpen,
    focusedNote,
    saveAll,
    /** The note view behind "doc", "side", or "split" (tests). */
    view: viewOf,
    /** Ctrl+S on a note ("doc", "side", or "split"). */
    save: (which) => viewOf(which)?.save({ manual: true }) || Promise.resolve({ ok: true }),
    toggleEdit: (which) => viewOf(which)?.toggleMode(),
    navigateHeading: (which, direction) => viewOf(which)?.navigateHeading(direction),
    findProvider: (which) => viewOf(which)?.findProvider() || null,
    selectedText: (which) => viewOf(which)?.selectedText() || "",
    get anyDirty() {
      return Boolean(docView?.dirty || sideView?.dirty || splitNoteView?.dirty);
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
    /** Home rescanned: drop `[[` name caches on every open note editor. */
    invalidateWikilinkNames() {
      docView?.invalidateWikilinkNames?.();
      sideView?.invalidateWikilinkNames?.();
      splitNoteView?.invalidateWikilinkNames?.();
    },
  };
}
