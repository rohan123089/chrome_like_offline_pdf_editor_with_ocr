/**
 * Split view: a second document beside the one being edited. It can show another open tab, a
 * file picked just for comparing, or the current PDF itself (as saved, with its annotations).
 * PDFs render lazily as they scroll into view. Markdown and text notes open in an editor in
 * this pane, so any two open types can sit side by side.
 */

import { wireSidePaneResizer } from "./noteSurfaces.js";
import { isNoteSplitSource, shouldPauseSplitSync, splitSourceNeedsReload } from "./splitSources.js";

const WIDTH_KEY = "pdfEditor.splitPaneWidth";
const SYNC_KEY = "pdfEditor.splitSync";
const PICK_VALUE = "__file__";
const PICKED_VALUE = "__picked__";
const ECHO_MS = 140;

/** {page, fy} at scrollTop for pages laid out top to bottom (offsetTop/offsetHeight). */
export function anchorAt(pages, scrollTop) {
  if (!pages.length) return null;
  let lo = 0;
  let hi = pages.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid].top + pages[mid].height <= scrollTop) lo = mid + 1;
    else hi = mid;
  }
  const p = pages[lo];
  const fy = p.height ? (scrollTop - p.top) / p.height : 0;
  return { page: lo + 1, fy: Math.max(0, Math.min(1, fy)) };
}

/** scrollTop that puts {page, fy} at the top; pages past the end clamp to the last one. */
export function scrollTopFor(pages, { page, fy }) {
  if (!pages.length) return 0;
  const p = pages[Math.max(0, Math.min(pages.length, page) - 1)];
  const f = page > pages.length ? 1 : fy;
  return Math.max(0, p.top + Math.max(0, Math.min(1, f)) * p.height);
}

/**
 * @param {{
 *   $: (id: string) => HTMLElement,
 *   pdfjs: any,
 *   listSources: () => Array<{ id: string, name: string, active: boolean, note?: boolean }>,
 *   loadSource: (id: string) => Promise<{ name: string, kind?: string, path?: string, text?: string, handle?: object, bytes?: ArrayBuffer|Uint8Array }>,
 *   pickFile: () => Promise<null | { name: string, kind?: string, path?: string, text?: string, handle?: object, bytes?: ArrayBuffer|Uint8Array }>,
 *   getMainAnchor: () => null | { page: number, fy: number },
 *   getMainPageCount: () => number,
 *   scrollMainTo: (anchor: { page: number, fy: number }) => void,
 *   renderMainPage: (page: number, widthPx: number) => Promise<HTMLCanvasElement>,
 *   openNote?: (src: object) => Promise<boolean>,
 *   closeNote?: () => Promise<boolean>,
 *   noteEditorFocused?: () => boolean,
 *   onOpen?: () => Promise<boolean>|boolean|void,
 *   status: (message: string) => void,
 * }} deps
 */
export function createSplitView(deps) {
  const { $, pdfjs, listSources, loadSource, pickFile, getMainAnchor, getMainPageCount, scrollMainTo, renderMainPage, status } = deps;
  const onOpen = deps.onOpen || (() => {});
  const onSwap = deps.onSwap || null;
  const onBeforeSelectSource = deps.onBeforeSelectSource || null;
  const openNote = deps.openNote || (async () => false);
  const closeNote = deps.closeNote || (async () => true);
  const noteEditorFocused = deps.noteEditorFocused || (() => false);
  const pane = $("splitPane");
  const body = $("splitBody");
  const noteHost = $("splitNoteHost");
  const select = $("splitSource");
  const syncBox = $("splitSync");
  const diffPanel = $("splitDiff");

  let doc = null;
  let kind = "pdf";
  let sourceId = "";
  let picked = null;
  let currentSrc = null;
  let pages = [];
  let layoutWidth = 0;
  let loadGen = 0;
  let ignoreSplitUntil = 0;
  let ignoreMainUntil = 0;
  let mainRaf = 0;
  let splitRaf = 0;
  let resizeRaf = 0;

  const io = new IntersectionObserver(onIntersect, { root: body, rootMargin: "800px 0px" });
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(relayout);
  });

  const isOpen = () => !pane.hidden;
  const syncOn = () => syncBox.checked;
  const syncReady = () => syncOn() && !shouldPauseSplitSync(getMainPageCount?.(), doc?.numPages);

  try {
    const savedSync = localStorage.getItem(SYNC_KEY);
    if (savedSync !== null) syncBox.checked = savedSync === "1";
  } catch {
    /* private mode / unavailable storage: keep the HTML default */
  }

  function showMessage(text) {
    const el = document.createElement("p");
    el.className = "splitEmpty";
    el.textContent = text;
    body.replaceChildren(el);
  }

  function fillSelect(selected) {
    const opts = listSources().map((s) => new Option(s.active ? `${s.name} (this document)` : s.name, s.id));
    if (picked) opts.push(new Option(picked.name, PICKED_VALUE));
    opts.push(new Option("Open a file…", PICK_VALUE));
    select.replaceChildren(...opts);
    select.value = selected || "";
  }

  function defaultSource() {
    const sources = listSources();
    return (sources.find((s) => !s.active) || sources.find((s) => s.active) || {}).id || "";
  }

  function setKind(next) {
    kind = next === "note" ? "note" : "pdf";
    pane.classList.toggle("splitKindNote", kind === "note");
    body.hidden = kind === "note";
    if (noteHost) noteHost.hidden = kind !== "note";
    const pdfOnly = kind !== "pdf";
    if (syncBox?.closest) {
      const wrap = syncBox.closest(".splitSync") || syncBox.parentElement;
      if (wrap) wrap.hidden = pdfOnly;
    }
    const diffBtn = $("splitDiffBtn");
    if (diffBtn) diffBtn.hidden = pdfOnly;
    const saveEl = $("splitNoteSaveState");
    if (saveEl) saveEl.hidden = kind !== "note";
    for (const id of ["splitNoteModeSwitch", "splitNoteFontBtn", "splitNoteTidyBtn", "splitNoteAiParaBtn", "splitNotePopBtn", "splitNoteTitle"]) {
      const el = $(id);
      if (el && kind !== "note") el.hidden = true;
    }
  }

  function teardownDoc() {
    io.disconnect();
    for (const p of pages) p.task?.cancel?.();
    pages = [];
    const old = doc;
    doc = null;
    old?.destroy?.().catch?.(() => {});
  }

  function availableWidth() {
    return Math.max(120, body.clientWidth - 24);
  }

  function placePage(p) {
    p.el.style.width = `${layoutWidth}px`;
    p.el.style.height = `${Math.round(layoutWidth * p.ratio)}px`;
  }

  /** Positions for anchorAt / scrollTopFor, read from layout. */
  function geometry() {
    return pages.map((p) => ({ top: p.el.offsetTop - 12, height: p.el.offsetHeight }));
  }

  async function load(id) {
    const gen = ++loadGen;
    let src = null;
    try {
      if (id === PICK_VALUE) {
        const file = await pickFile();
        if (gen !== loadGen) return;
        if (!file) {
          fillSelect(sourceId);
          return;
        }
        picked = file;
        id = PICKED_VALUE;
      }
      const keep = kind === "pdf" && id === sourceId ? anchorAt(geometry(), body.scrollTop) : null;
      src = id === PICKED_VALUE ? picked : await loadSource(id);
      if (gen !== loadGen) return;
      if (isNoteSplitSource(src)) {
        teardownDoc();
        closeDiff();
        setKind("note");
        sourceId = id;
        currentSrc = {
          kind: "note",
          name: src.name || "Note.md",
          path: src.path || "",
          handle: src.handle || null,
          text: src.text,
          tabId: id && id !== PICKED_VALUE ? id : src.tabId || "",
        };
        fillSelect(id);
        if (!(await openNote(src))) throw new Error("the note couldn't be opened");
        return;
      }
      if (!(await closeNote())) {
        fillSelect(sourceId);
        return;
      }
      // Drop the old pages before "Loading…" replaces them: the scroll that causes would
      // otherwise sync the main viewer to a detached, zero-height layout.
      teardownDoc();
      setKind("pdf");
      showMessage("Loading…");
      if (!src?.bytes) throw new Error("No document to show.");
      const data = src.bytes instanceof ArrayBuffer ? new Uint8Array(src.bytes.slice(0)) : new Uint8Array(src.bytes);
      const next = await pdfjs.getDocument({ data }).promise;
      if (gen !== loadGen || !isOpen()) {
        next.destroy?.().catch?.(() => {});
        return;
      }
      doc = next;
      sourceId = id;
      currentSrc = {
        kind: "pdf",
        name: src.name || "Document.pdf",
        path: src.path || "",
        fileHandleKey: src.fileHandleKey || "",
        handle: src.handle || null,
        tabId: id && id !== PICKED_VALUE ? id : src.tabId || "",
      };
      fillSelect(id);
      await buildPages();
      if (gen !== loadGen) return;
      const target = keep || (syncReady() ? getMainAnchor() : null);
      if (target) setSplitScroll(target);
    } catch (error) {
      if (gen !== loadGen) return;
      setKind("pdf");
      showMessage(`Couldn't show ${src?.name || "this document"}: ${error?.message || error}`);
      fillSelect(sourceId);
    }
  }

  async function buildPages() {
    const first = await doc.getPage(1);
    const vp = first.getViewport({ scale: 1 });
    const ratio = vp.height / vp.width;
    layoutWidth = availableWidth();
    const frag = document.createDocumentFragment();
    pages = [];
    for (let i = 0; i < doc.numPages; i += 1) {
      const el = document.createElement("div");
      el.className = "splitPage";
      el.dataset.page = String(i + 1);
      const no = document.createElement("span");
      no.className = "splitPageNo";
      no.textContent = String(i + 1);
      el.append(no);
      const p = { el, ratio, canvas: null, renderedAt: 0, task: null, sized: i === 0 };
      placePage(p);
      pages.push(p);
      frag.append(el);
    }
    body.replaceChildren(frag);
    for (const p of pages) io.observe(p.el);
    sizeRemainingPages(doc);
  }

  /** Placeholders start at page 1's shape; fix the others in the background. */
  async function sizeRemainingPages(forDoc) {
    for (let i = 1; i < pages.length; i += 1) {
      if (doc !== forDoc) return;
      const p = pages[i];
      if (p.sized) continue;
      try {
        const page = await forDoc.getPage(i + 1);
        if (doc !== forDoc) return;
        const vp = page.getViewport({ scale: 1 });
        const ratio = vp.height / vp.width;
        p.sized = true;
        if (Math.abs(ratio - p.ratio) > 0.001) {
          const before = anchorAt(geometry(), body.scrollTop);
          p.ratio = ratio;
          placePage(p);
          if (before && i + 1 < before.page) setSplitScroll(before);
        }
      } catch {
        return;
      }
    }
  }

  function onIntersect(entries) {
    for (const entry of entries) {
      const p = pages[Number(entry.target.dataset.page) - 1];
      if (!p) continue;
      if (entry.isIntersecting) renderPage(p);
      else unloadPage(p);
    }
  }

  async function renderPage(p) {
    if (!doc || p.task || p.renderedAt === layoutWidth) return;
    const forDoc = doc;
    const width = layoutWidth;
    try {
      const page = await forDoc.getPage(Number(p.el.dataset.page));
      if (doc !== forDoc) return;
      const vp1 = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (width / vp1.width) * dpr });
      const canvas = p.canvas || document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      if (!p.canvas) {
        p.canvas = canvas;
        p.el.prepend(canvas);
      }
      p.task = page.render({ canvasContext: canvas.getContext("2d"), viewport });
      await p.task.promise;
      p.renderedAt = width;
    } catch (error) {
      if (error?.name !== "RenderingCancelledException") console.warn("Split view: page render failed", error);
    } finally {
      p.task = null;
    }
  }

  function unloadPage(p) {
    p.task?.cancel?.();
    p.task = null;
    if (p.canvas) {
      p.canvas.width = 0;
      p.canvas.height = 0;
      p.canvas.remove();
      p.canvas = null;
    }
    p.renderedAt = 0;
  }

  function relayout() {
    if (!isOpen() || !pages.length) return;
    const width = availableWidth();
    if (Math.abs(width - layoutWidth) < 2) return;
    const before = anchorAt(geometry(), body.scrollTop);
    layoutWidth = width;
    for (const p of pages) placePage(p);
    if (before) setSplitScroll(before);
    for (const p of pages) {
      if (p.canvas) {
        p.renderedAt = 0;
        renderPage(p);
      }
    }
  }

  function setSplitScroll(anchor) {
    ignoreSplitUntil = performance.now() + ECHO_MS;
    body.scrollTop = scrollTopFor(geometry(), anchor);
  }

  /** The main viewer scrolled: follow it. */
  function onMainScroll() {
    if (!isOpen() || kind !== "pdf" || !syncReady() || performance.now() < ignoreMainUntil || mainRaf) return;
    mainRaf = requestAnimationFrame(() => {
      mainRaf = 0;
      const a = getMainAnchor();
      if (a) setSplitScroll(a);
    });
  }

  body.addEventListener(
    "scroll",
    () => {
      if (kind !== "pdf" || !syncReady() || performance.now() < ignoreSplitUntil || splitRaf) return;
      splitRaf = requestAnimationFrame(() => {
        splitRaf = 0;
        const a = anchorAt(geometry(), body.scrollTop);
        if (!a) return;
        ignoreMainUntil = performance.now() + ECHO_MS;
        scrollMainTo(a);
      });
    },
    { passive: true },
  );

  async function diffVisiblePages() {
    if (kind !== "pdf" || !doc) return status("Choose a PDF for the split view first.");
    const mainAnchor = getMainAnchor();
    const splitAnchor = anchorAt(geometry(), body.scrollTop);
    if (!mainAnchor) return status("Show a PDF on the left to compare its pages.");
    if (!splitAnchor) return;
    const mainPage = mainAnchor.page;
    const otherPage = Math.min(doc.numPages, splitAnchor.page);
    status(`Comparing page ${mainPage} with page ${otherPage}…`);
    try {
      const { diffCanvases } = await import("./core/compare.js");
      const a = await renderMainPage(mainPage, 1000);
      const page = await doc.getPage(otherPage);
      const vp1 = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: a.width / vp1.width });
      const b = document.createElement("canvas");
      b.width = Math.max(1, Math.round(viewport.width));
      b.height = Math.max(1, Math.round(viewport.height));
      const ctx = b.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, b.width, b.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const { diffCanvas, changedPct, sizeMismatch } = diffCanvases(a, b);
      $("splitDiffTitle").textContent =
        `Page ${mainPage} vs page ${otherPage}: ${changedPct}% differs${sizeMismatch ? " (page sizes differ)" : ""}. Red marks the differences.`;
      $("splitDiffBody").replaceChildren(diffCanvas);
      body.hidden = true;
      diffPanel.hidden = false;
      status(changedPct ? `${changedPct}% of the page differs.` : "No visible differences on this page.");
    } catch (error) {
      status(`Couldn't compare the pages: ${error?.message || error}`);
    }
  }

  function closeDiff() {
    diffPanel.hidden = true;
    $("splitDiffBody").replaceChildren();
    body.hidden = false;
  }

  async function open(id = "") {
    const wasOpen = isOpen();
    if ((await onOpen()) === false) return false;
    pane.hidden = false;
    document.body.classList.add("side-open");
    if (!wasOpen) ro.observe(body);
    const want = id || (wasOpen && sourceId) || defaultSource();
    fillSelect(want);
    if (!want) {
      setKind("pdf");
      showMessage("Open another document to show beside this one, or choose “Open a file…” above.");
      return true;
    }
    if (want !== sourceId || !(doc || kind === "note") || id) await load(want);
    return true;
  }

  async function openDirect(src, { tabId = "" } = {}) {
    if (!src) return false;
    const wasOpen = isOpen();
    if ((await onOpen()) === false) return false;
    pane.hidden = false;
    document.body.classList.add("side-open");
    if (!wasOpen) ro.observe(body);
    if (tabId) {
      fillSelect(tabId);
      await load(tabId);
      return true;
    }
    picked = src;
    fillSelect(PICKED_VALUE);
    await load(PICKED_VALUE);
    return true;
  }

  async function close() {
    if (!isOpen()) return true;
    if (!(await closeNote())) return false;
    loadGen += 1;
    closeDiff();
    ro.disconnect();
    teardownDoc();
    sourceId = "";
    currentSrc = null;
    kind = "pdf";
    pane.classList.remove("splitKindNote");
    body.hidden = false;
    if (noteHost) noteHost.hidden = true;
    body.replaceChildren();
    pane.hidden = true;
    document.body.classList.remove("split-flipped");
    if ($("sidePane")?.hidden !== false) document.body.classList.remove("side-open");
    return true;
  }

  function toggle() {
    if (isOpen()) return close();
    return open();
  }

  /** Tabs changed: keep the list current; the shown document stays until another is chosen. */
  function sourcesChanged() {
    if (isOpen()) fillSelect(sourceId);
  }

  async function reloadIfSource(id) {
    if (!splitSourceNeedsReload({ paneOpen: isOpen(), kind, sourceId, changedSourceId: id })) return false;
    closeDiff();
    await load(sourceId);
    return true;
  }

  select.addEventListener("change", async () => {
    closeDiff();
    const chosen = select.value;
    if (onBeforeSelectSource && (await onBeforeSelectSource(chosen)) === true) return;
    load(chosen);
  });
  $("splitReloadBtn").addEventListener("click", () => {
    closeDiff();
    if (sourceId) load(sourceId);
  });
  $("splitSwapBtn")?.addEventListener("click", () => {
    void onSwap?.();
  });
  $("splitDiffBtn").addEventListener("click", diffVisiblePages);
  $("splitDiffCloseBtn").addEventListener("click", closeDiff);
  $("splitCloseBtn").addEventListener("click", () => {
    void close();
  });
  syncBox.addEventListener("change", () => {
    try {
      localStorage.setItem(SYNC_KEY, syncOn() ? "1" : "0");
    } catch {
      /* private mode / unavailable storage */
    }
    if (kind === "pdf" && syncReady()) {
      const a = getMainAnchor();
      if (a) setSplitScroll(a);
    }
  });
  pane.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented && event.target.id !== "splitPaneResizer" && event.target !== select) {
      event.preventDefault();
      if (!diffPanel.hidden) closeDiff();
      else if (kind === "note" && noteEditorFocused()) pane.focus({ preventScroll: true });
      else void close();
    }
  });
  wireSidePaneResizer(pane, $("splitPaneResizer"), WIDTH_KEY, {
    isFlipped: () => document.body.classList.contains("split-flipped"),
  });

  return {
    open,
    openDirect,
    close,
    toggle,
    isOpen,
    onMainScroll,
    sourcesChanged,
    reloadIfSource,
    currentSource: () => (currentSrc ? { ...currentSrc } : null),
    get sourceId() {
      return sourceId;
    },
    get kind() {
      return kind;
    },
    get pageCount() {
      return doc?.numPages || 0;
    },
    get renderedPages() {
      return pages.filter((p) => p.renderedAt).length;
    },
  };
}
