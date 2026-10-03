/**
 * Open documents as tabs. Only the active tab is loaded in the viewer; the others remember
 * where their file is (path, or browser file handle: the live one this session, its stored key
 * across restarts) and the page and zoom to come back to.
 * A document with no file (cache, conversion, URL) keeps its bytes, annotations included.
 * Switching saves the current file first (openPdfFromArrayBuffer flushes), then opens the other.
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
    key: info.key || tabKey(info),
    name: info.name || "Document",
    sourcePath: info.sourcePath || "",
    fileHandleKey: info.fileHandleKey || "",
    docId: info.docId || "",
    handle: null,
    bytes: null,
    view: null,
  };
}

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
 * }} deps
 */
export function createDocTabs(deps) {
  const { bar, current, snapshotBytes, openTab, showActive, closeDocument, flush, status } = deps;
  const confirmFn = deps.confirm || ((m) => window.confirm(m));
  const storage = deps.storage || globalThis.localStorage;
  const onChange = deps.onChange || (() => {});
  let tabs = [];
  let activeId = null;
  let pendingId = null;
  let busy = false;

  const byId = (id) => tabs.find((t) => t.id === id) || null;
  const active = () => byId(activeId);

  function persist() {
    try {
      const saved = tabs
        .filter((t) => t.sourcePath || t.fileHandleKey)
        .map(({ key, name, sourcePath, fileHandleKey }) => ({ key, name, sourcePath, fileHandleKey }));
      storage?.setItem(STORE_KEY, JSON.stringify({ tabs: saved, activeKey: active()?.key || "" }));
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
    const showBar = tabs.length >= 2 || (tabs.length === 1 && !cur);
    bar.hidden = !showBar;
    if (!showBar) {
      bar.replaceChildren();
      onChange();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const tab of tabs) {
      const isActive = tab.id === activeId && Boolean(cur);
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
      dot.hidden = !(isActive && cur?.dirty);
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

  async function activate(id) {
    const tab = byId(id);
    if (!tab) return false;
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
    persist();
  }

  async function close(id = activeId) {
    const tab = byId(id);
    if (!tab || busy) return false;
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
      if (next) {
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
    const at = Math.max(0, tabs.indexOf(active()));
    const next = tabs[(at + step + tabs.length) % tabs.length];
    if (next) activate(next.id);
  }

  /** The active document's unsaved state changed: only its dot is touched, no redraw. */
  function setDirty(dirty) {
    const dot = bar.querySelector(".docTab.active .docTabDot");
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
    activate,
    close,
    cycle,
    restore,
    setDirty,
    retarget,
    pathsMoved,
    pathsDeleted,
    refresh: render,
    list: () => tabs.map((t) => ({ ...t, active: t.id === activeId && Boolean(current()) })),
    get(id) {
      return byId(id);
    },
    get count() {
      return tabs.length;
    },
    get activeId() {
      return current() ? activeId : null;
    },
  };
}
