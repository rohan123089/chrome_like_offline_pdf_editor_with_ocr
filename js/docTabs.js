/**
 * Open documents as tabs. Only the active tab is loaded in the viewer; the others remember
 * where their file is (path, or browser file handle: the live one this session, its stored key
 * across restarts) and the page and zoom to come back to.
 * A document with no file (cache, conversion, URL) keeps its bytes, annotations included.
 * Switching saves the current file first (openPdfFromArrayBuffer flushes), then opens the other.
 * Markdown / text notes get tabs too (`kind: "note"`). A note shows over the loaded PDF without
 * unloading it, so "loaded PDF" (activeId) and "shown note" (noteId) are tracked separately.
 */

const STORE_KEY = "pdfEditor.tabs";

export function tabKey({ sourcePath = "", fileHandleKey = "", docId = "" } = {}) {
  if (sourcePath) return `path:${String(sourcePath).replace(/\//g, "\\").toLowerCase()}`;
  if (fileHandleKey) return `handle:${fileHandleKey}`;
  return docId ? `doc:${docId}` : "";
}

/** Saved tabs merged with the ones already open; open tabs keep their place among saved ones. */
export function mergeTabs(open, saved) {
  const byKey = new Map(open.map((t) => [t.key, t]));
  const out = [];
  for (const s of saved) {
    if (!s?.key || out.some((t) => t.key === s.key)) continue;
    out.push(byKey.get(s.key) || s);
  }
  for (const t of open) if (!out.includes(t)) out.push(t);
  return out;
}

/** The tab to show after closing the one at index: the next one, else the previous. */
export function neighbourAfterClose(tabs, index) {
  return tabs[index + 1] || tabs[index - 1] || null;
}

let nextId = 1;

function makeTab(info) {
  return {
    id: `t${nextId++}`,
    kind: info.kind === "note" ? "note" : "pdf",
    key: info.key || tabKey(info),
    name: info.name || "Document",
    sourcePath: info.sourcePath || "",
    fileHandleKey: info.fileHandleKey || "",
    docId: info.docId || "",
    handle: null,
    bytes: null,
    view: null,
    /** The pages in view when it was left (`captureView`), shown at once when it comes back. */
    snapshot: null,
  };
}

/** Snapshots are a few MB each; only the most recently left tabs keep theirs. */
const SNAPSHOT_TABS = 3;

/**
 * @param {{
 *   bar: HTMLElement,
 *   current: () => null | { name, sourcePath, fileHandleKey, docId, hasFile, dirty, page, zoom, fitMode },
 *   snapshotBytes: () => Promise<Uint8Array>,
 *   openTab: (tab) => Promise<{ opened: boolean, missing?: boolean }>,
 *   showActive: () => void,
 *   closeDocument: () => Promise<void>,
 *   flush: () => Promise<{ ok?: boolean }>,
 *   status: (message: string) => void,
 *   onChange?: () => void,
 *   confirm?: (message: string) => boolean,
 *   storage?: Storage,
 *   captureView?: () => object | null,
 *   prefetch?: (tab) => void,
 *   openNote?: (tab) => Promise<{ opened: boolean }>,
 *   closeNote?: () => Promise<boolean>,
 *   isCovered?: () => boolean,
 * }} deps
 */
export function createDocTabs(deps) {
  const { bar, current, snapshotBytes, openTab, showActive, closeDocument, flush, status } = deps;
  const confirmFn = deps.confirm || ((m) => window.confirm(m));
  const storage = deps.storage || globalThis.localStorage;
  const onChange = deps.onChange || (() => {});
  const captureView = deps.captureView || (() => null);
  let tabs = [];
  let activeId = null;
  /** A note is on screen (over the loaded PDF, or Home); noteId is its tab, null if it has none. */
  let noteOpen = false;
  let noteId = null;
  let pendingId = null;
  let pendingNoteId = null;
  let busy = false;
  let snapshotSeq = 0;
  let hoverTimer = 0;

  const byId = (id) => tabs.find((t) => t.id === id) || null;
  const active = () => byId(activeId);
  /** The tab whose document is on screen. */
  const shownId = () => (noteOpen ? noteId : current() ? activeId : null);
  const shown = () => byId(shownId());

  function persist() {
    try {
      const saved = tabs
        .filter((t) => t.sourcePath || t.fileHandleKey)
        .map(({ kind, key, name, sourcePath, fileHandleKey }) => ({ kind, key, name, sourcePath, fileHandleKey }));
      storage?.setItem(STORE_KEY, JSON.stringify({ tabs: saved, activeKey: shown()?.key || "" }));
    } catch {
      /* private mode / quota */
    }
  }

  function readSaved() {
    try {
      const raw = JSON.parse(storage?.getItem(STORE_KEY) || "null");
      return Array.isArray(raw?.tabs) ? raw.tabs.filter((t) => t && (t.sourcePath || t.fileHandleKey)) : [];
    } catch {
      return [];
    }
  }

  function render() {
    const cur = current();
    const onScreen = deps.isCovered?.() ? null : shownId();
    const showBar = tabs.length >= 2 || (tabs.length === 1 && !onScreen);
    bar.hidden = !showBar;
    if (!showBar) {
      bar.replaceChildren();
      onChange();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const tab of tabs) {
      const isActive = tab.id === onScreen;
      const el = document.createElement("div");
      el.className = `docTab${isActive ? " active" : ""}`;
      el.dataset.tabId = tab.id;
      el.setAttribute("role", "tab");
      el.setAttribute("aria-selected", isActive ? "true" : "false");
      el.tabIndex = isActive ? 0 : -1;
      el.title = tab.sourcePath || (tab.fileHandleKey ? tab.name : `${tab.name} (not linked to a file)`);
      const name = document.createElement("span");
      name.className = "docTabName";
      name.textContent = tab.name;
      const dot = document.createElement("span");
      dot.className = "docTabDot";
      dot.title = "Unsaved changes";
      dot.hidden = !(tab.id === activeId && cur?.dirty);
      const close = document.createElement("span");
      close.className = "docTabClose";
      close.dataset.tabClose = tab.id;
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", `Close ${tab.name}`);
      close.title = "Close tab (Ctrl+W)";
      close.innerHTML =
        '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
      el.append(name, dot, close);
      frag.append(el);
    }
    bar.replaceChildren(frag);
    bar.querySelector(".docTab.active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    onChange();
  }

  /** Before another document replaces the current one: remember where we were. */
  async function noteLeaving() {
    const cur = current();
    if (!cur) return;
    const key = tabKey(cur);
    const tab = active()?.key === key ? active() : tabs.find((t) => t.key === key);
    if (!tab) return;
    tab.view = { page: cur.page, zoom: cur.zoom, fitMode: cur.fitMode };
    try {
      tab.snapshot = captureView() || null;
    } catch {
      tab.snapshot = null;
    }
    if (tab.snapshot) {
      tab.snapshot.seq = ++snapshotSeq;
      const kept = tabs.filter((t) => t.snapshot).sort((a, b) => b.snapshot.seq - a.snapshot.seq);
      for (const old of kept.slice(SNAPSHOT_TABS)) old.snapshot = null;
    }
    if (!cur.hasFile) {
      try {
        tab.bytes = await snapshotBytes();
      } catch (error) {
        console.warn("Tabs: couldn't keep this document's edits in memory", error);
      }
    }
  }

  /** A document finished opening: focus its tab, or add one after the active tab. */
  function noteOpened(info) {
    const key = tabKey(info);
    if (!key) return;
    let tab = pendingId ? byId(pendingId) : null;
    if (tab && tab.key !== key && tabs.some((t) => t !== tab && t.key === key)) tab = null;
    tab ||= tabs.find((t) => t.key === key) || null;
    if (!tab) {
      tab = makeTab({ ...info, key });
      const at = tabs.indexOf(active());
      tabs.splice(at >= 0 ? at + 1 : tabs.length, 0, tab);
    }
    Object.assign(tab, {
      key,
      name: info.name || tab.name,
      sourcePath: info.sourcePath || "",
      fileHandleKey: info.fileHandleKey || "",
      docId: info.docId || tab.docId,
      handle: info.handle || null,
    });
    if (info.sourcePath || info.fileHandleKey) tab.bytes = null;
    activeId = tab.id;
    persist();
    render();
  }

  /**
   * A note came on screen: focus its tab, or add one after the shown tab. `navigated`: a link or
   * Back inside the shown note, so its tab follows instead of a new tab opening.
   */
  function noteShown(info, { navigated = false } = {}) {
    const key = tabKey(info);
    noteOpen = true;
    if (!key) {
      noteId = null;
      render();
      return;
    }
    let tab = pendingNoteId ? byId(pendingNoteId) : null;
    if (tab && tab.key !== key) tab = null;
    tab ||= tabs.find((t) => t.key === key) || null;
    if (!tab && navigated && byId(noteId)?.kind === "note") tab = byId(noteId);
    if (!tab) {
      tab = makeTab({ ...info, kind: "note", key });
      const at = tabs.indexOf(shown() || active());
      tabs.splice(at >= 0 ? at + 1 : tabs.length, 0, tab);
    }
    Object.assign(tab, {
      key,
      name: info.name || tab.name,
      sourcePath: info.sourcePath || "",
      docId: info.docId || "",
      handle: info.handle || null,
    });
    noteId = tab.id;
    persist();
    render();
  }

  /** The note went off screen. `dismissed`: the user closed it (its X / Esc), so its tab goes too. */
  function noteHidden({ dismissed = false } = {}) {
    const tab = byId(noteId);
    noteOpen = false;
    noteId = null;
    if (dismissed && tab) remove(tab);
    render();
  }

  async function activateNote(tab) {
    if (noteOpen && tab.id === noteId) return true;
    if (busy || !deps.openNote) return false;
    busy = true;
    pendingNoteId = tab.id;
    try {
      const res = await deps.openNote(tab);
      if (res?.opened) return true;
      status(`Couldn't open ${tab.name}.`);
      return false;
    } catch (error) {
      status(`Couldn't open ${tab.name}: ${error?.message || error}`);
      return false;
    } finally {
      pendingNoteId = null;
      busy = false;
      render();
    }
  }

  async function activate(id) {
    const tab = byId(id);
    if (!tab) return false;
    if (tab.kind === "note") return activateNote(tab);
    if (tab.id === activeId && current()) {
      showActive();
      return true;
    }
    if (busy) return false;
    busy = true;
    pendingId = tab.id;
    try {
      const res = await openTab(tab);
      if (res?.opened) return true;
      if (res?.missing) {
        if (confirmFn(`${tab.name} isn't at ${tab.sourcePath} anymore. Remove its tab?`)) remove(tab);
      } else {
        status(`Couldn't open ${tab.name}.`);
      }
      return false;
    } catch (error) {
      status(`Couldn't open ${tab.name}: ${error?.message || error}`);
      return false;
    } finally {
      pendingId = null;
      busy = false;
      render();
    }
  }

  function remove(tab) {
    tabs = tabs.filter((t) => t !== tab);
    if (activeId === tab.id) activeId = null;
    if (noteId === tab.id) noteId = null;
    persist();
  }

  async function close(id = shownId()) {
    const tab = byId(id);
    if (!tab || busy) return false;
    if (tab.kind === "note") {
      const isShown = noteOpen && tab.id === noteId;
      const index = tabs.indexOf(tab);
      const next = isShown ? neighbourAfterClose(tabs, index) : null;
      if (isShown && !(await deps.closeNote?.())) return false;
      remove(tab);
      if (isShown && next) await activate(next.id);
      render();
      return true;
    }
    const isActive = tab.id === activeId && Boolean(current());
    if (isActive) {
      const cur = current();
      if (!cur.hasFile) {
        if (!confirmFn(`${tab.name} isn't saved to a file. Close it and lose your edits? (Use Save As to keep them.)`)) return false;
      } else {
        const res = await flush();
        if (res && res.ok === false && cur.dirty && !confirmFn(`${tab.name} couldn't be saved. Close it anyway?`)) return false;
      }
    } else if (!tab.sourcePath && !tab.fileHandleKey && tab.bytes) {
      if (!confirmFn(`${tab.name} isn't saved to a file. Close it and lose your edits?`)) return false;
    }
    const index = tabs.indexOf(tab);
    const next = isActive ? neighbourAfterClose(tabs, index) : null;
    remove(tab);
    if (isActive) {
      // The note on screen stays; only the PDF under it goes.
      if (noteOpen) {
        await closeDocument();
      } else if (next?.kind === "note") {
        await closeDocument();
        await activate(next.id);
      } else if (next) {
        const ok = await activate(next.id);
        if (!ok && current()) await closeDocument();
      } else {
        await closeDocument();
      }
    }
    render();
    return true;
  }

  function cycle(step) {
    if (tabs.length < 2) return;
    const at = Math.max(0, tabs.indexOf(shown() || active()));
    const next = tabs[(at + step + tabs.length) % tabs.length];
    if (next) activate(next.id);
  }

  /** The loaded PDF's unsaved state changed: only its dot is touched, no redraw. */
  function setDirty(dirty) {
    const dot = activeId && current() ? bar.querySelector(`.docTab[data-tab-id="${activeId}"] .docTabDot`) : null;
    if (dot) dot.hidden = !dirty;
  }

  /** The active document now lives in another file (Save As): its tab follows it. */
  function retarget(info) {
    const tab = active();
    const key = tabKey(info || {});
    if (!tab || !key) return;
    tabs = tabs.filter((t) => t === tab || t.key !== key);
    Object.assign(tab, {
      key,
      name: info.name || tab.name,
      sourcePath: info.sourcePath || "",
      fileHandleKey: info.fileHandleKey || "",
      docId: info.docId || tab.docId,
      handle: info.handle || null,
      bytes: null,
    });
    persist();
    render();
  }

  /** Inactive tabs whose file is `from` or inside it: `mapPath(sourcePath)` gives the new path or null. */
  function inactiveUnder(mapPath) {
    const loaded = current() ? activeId : null;
    return tabs.filter((t) => t.id !== loaded && t.sourcePath).map((t) => [t, mapPath(t.sourcePath)]).filter(([, p]) => p != null);
  }

  /** Files moved on disk (Home): inactive tabs follow them. `mapPath` → new path, or null if unaffected. */
  function pathsMoved(mapPath) {
    const hits = inactiveUnder(mapPath);
    for (const [tab, next] of hits) {
      Object.assign(tab, { sourcePath: next, key: tabKey({ sourcePath: next }), name: next.split(/[\\/]/).pop() || tab.name });
    }
    if (!hits.length) return;
    persist();
    render();
  }

  /** Files deleted on disk (Home): inactive tabs for them close (they hold no unsaved edits). */
  function pathsDeleted(isGone) {
    const hits = inactiveUnder((p) => (isGone(p) ? p : null));
    if (!hits.length) return;
    tabs = tabs.filter((t) => !hits.some(([hit]) => hit === t));
    persist();
    render();
  }

  /** Tabs from the last run that are still on disk come back as inactive tabs. */
  function restore() {
    const saved = readSaved().map((s) => makeTab({ ...s, key: tabKey(s) }));
    if (!saved.length) return;
    tabs = mergeTabs(tabs, saved);
    persist();
    render();
  }

  bar.addEventListener("click", (event) => {
    const closeEl = event.target.closest("[data-tab-close]");
    if (closeEl) {
      event.stopPropagation();
      close(closeEl.dataset.tabClose);
      return;
    }
    const el = event.target.closest(".docTab");
    if (el) activate(el.dataset.tabId);
  });
  // A pointer resting on another tab: start reading its file, so the click opens it sooner.
  bar.addEventListener("pointerover", (event) => {
    const el = event.target.closest?.(".docTab");
    const tab = el && byId(el.dataset.tabId);
    clearTimeout(hoverTimer);
    if (!tab || tab.kind === "note" || !deps.prefetch || (tab.id === activeId && current())) return;
    hoverTimer = setTimeout(() => deps.prefetch(tab), 120);
  });
  bar.addEventListener("pointerleave", () => clearTimeout(hoverTimer));
  bar.addEventListener("auxclick", (event) => {
    const el = event.target.closest(".docTab");
    if (event.button === 1 && el) {
      event.preventDefault();
      close(el.dataset.tabId);
    }
  });
  bar.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      cycle(event.key === "ArrowRight" ? 1 : -1);
    } else if (event.key === "Delete") {
      const el = event.target.closest(".docTab");
      if (el) close(el.dataset.tabId);
    }
  });

  return {
    noteLeaving,
    noteOpened,
    noteShown,
    noteHidden,
    activate,
    close,
    cycle,
    restore,
    setDirty,
    retarget,
    pathsMoved,
    pathsDeleted,
    refresh: render,
    list: () => tabs.map((t) => ({ ...t, active: t.id === shownId() })),
    get(id) {
      return byId(id);
    },
    get count() {
      return tabs.length;
    },
    /** The loaded PDF's tab (it may be under a note). */
    get activeId() {
      return current() ? activeId : null;
    },
    /** The tab on screen: the shown note's, else the loaded PDF's. */
    get shownId() {
      return shownId();
    },
  };
}
