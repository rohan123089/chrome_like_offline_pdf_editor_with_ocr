/**
 * Open documents as tabs. Only the active tab is loaded in the viewer; the others remember
 * where their file is (path, or browser file handle: the live one this session, its stored key
 * across restarts) and the page and zoom to come back to.
 * A document with no file (cache, conversion, URL) keeps its bytes, annotations included.
 * Switching saves the current file first (openPdfFromArrayBuffer flushes), then opens the other.
 * Markdown / text notes get tabs too (`kind: "note"`). A note shows over the loaded PDF without
 * unloading it, so "loaded PDF" (activeId) and "shown note" (noteId) are tracked separately.
 *
 * When the strip is full, unpinned inactive tabs collapse under a More menu (pinned never
 * collapse). A stable Recents control lists Home Recents even when nothing overflows. Closed
 * tabs notify `onClosed` so the host can land them in the shared Recents list.
 *
 * Pass `ui: "sheet"` to keep all tab state (open/switch/close/pin/restore/snapshots) but
 * skip painting chips into `#tabBar` — the bottom doc-chrome sheet shows them instead.
 */

const STORE_KEY = "pdfEditor.tabs";
/** Approximate tab chip width for overflow planning (typical short name; CSS max is 220). */
const TAB_SLOT_PX = 132;
/** Width reserved for the More / Recents strip controls. */
const STRIP_BTN_PX = 72;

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

/**
 * Which tabs stay on the strip vs collapse into Recent. Overflow only when count exceeds
 * maxSlots; pinned and the shown tab never collapse.
 * @param {Array<{ id: string, pinned?: boolean }>} tabs
 * @param {{ shownId?: string|null, maxSlots?: number }} opts
 */
export function planStripTabs(tabs, { shownId = null, maxSlots = Infinity } = {}) {
  const list = Array.isArray(tabs) ? tabs : [];
  if (!list.length) return { visible: [], overflow: [] };
  const slots = Number.isFinite(maxSlots) ? Math.max(1, Math.floor(maxSlots)) : list.length;
  if (list.length <= slots) return { visible: list.slice(), overflow: [] };

  const must = new Set();
  for (const t of list) {
    if (t?.pinned) must.add(t.id);
  }
  if (shownId) must.add(shownId);

  const mustTabs = list.filter((t) => must.has(t.id));
  const optional = list.filter((t) => !must.has(t.id));
  const room = Math.max(0, slots - mustTabs.length);
  const keptOptional = optional.slice(0, room);
  const overflow = optional.slice(room);
  const visIds = new Set([...mustTabs, ...keptOptional].map((t) => t.id));
  return {
    visible: list.filter((t) => visIds.has(t.id)),
    overflow,
  };
}

/**
 * How many tab chips fit in the bar.
 * Always reserves room for the stable Recents control; when tabs would still overflow,
 * also reserves room for the More control. Overflow only when count exceeds that capacity.
 */
export function maxSlotsForWidth(
  widthPx,
  tabCount,
  { tabPx = TAB_SLOT_PX, recentPx = STRIP_BTN_PX, morePx = STRIP_BTN_PX } = {},
) {
  const w = Math.max(0, Number(widthPx) || 0);
  if (tabCount <= 0) return 0;
  const withRecents = Math.floor(Math.max(0, w - recentPx) / tabPx);
  if (tabCount <= withRecents) return tabCount;
  return Math.max(1, Math.floor(Math.max(0, w - recentPx - morePx) / tabPx));
}

/**
 * Available width for tab chips. `#tabBar` is often content-sized (`flex: 0 1 auto`), so
 * `clientWidth` underestimates how many tabs can fit — prefer the parent's share (max-width).
 * @param {HTMLElement} bar
 */
export function availableStripWidth(bar) {
  if (!bar) return 0;
  const self = bar.clientWidth || 0;
  const parent = bar.parentElement;
  if (!parent) return self;
  const parentW = parent.clientWidth || 0;
  if (!parentW) return self;
  let cap = parentW;
  try {
    const cs = globalThis.getComputedStyle?.(bar);
    const maxW = cs?.maxWidth;
    if (maxW && maxW !== "none") {
      if (String(maxW).endsWith("%")) cap = parentW * (parseFloat(maxW) / 100);
      else {
        const px = parseFloat(maxW);
        if (Number.isFinite(px)) cap = px;
      }
    }
  } catch {
    /* jsdom / no computed style */
  }
  return Math.max(self, Math.floor(cap)) || self;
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
    pinned: Boolean(info.pinned),
    dirty: Boolean(info.dirty),
    lastActiveAt: Number(info.lastActiveAt) || 0,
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
 *   onClosed?: (tab: object) => void,
 *   onBytesChanged?: (id: string) => void,
 *   listHomeRecent?: () => Array<{ fingerprint?: string, docId?: string, sourcePath?: string, fileHandleKey?: string, pdfName?: string }>,
 *   openHomeRecent?: (item: object) => void,
 *   ui?: "strip"|"sheet",
 * }} deps
 */
export function createDocTabs(deps) {
  const sheetUi = deps.ui === "sheet";
  const { bar, current, snapshotBytes, openTab, showActive, closeDocument, flush, status } = deps;
  const confirmFn = deps.confirm || ((m) => window.confirm(m));
  const storage = deps.storage || globalThis.localStorage;
  const onChange = deps.onChange || (() => {});
  const captureView = deps.captureView || (() => null);
  const capturePreview = deps.capturePreview || (() => null);
  const onClosed = deps.onClosed || (() => {});
  const onBytesChanged = deps.onBytesChanged || (() => {});
  const listHomeRecent = deps.listHomeRecent || (() => []);
  const openHomeRecent = deps.openHomeRecent || (() => {});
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
  let menuEl = null;
  let resizeObserver = null;

  const byId = (id) => tabs.find((t) => t.id === id) || null;
  const byKey = (key) => (key ? tabs.find((t) => t.key === key) || null : null);
  const active = () => byId(activeId);
  /** The tab whose document is on screen. */
  const shownId = () => (noteOpen ? noteId : current() ? activeId : null);
  const shown = () => byId(shownId());

  function persist() {
    try {
      const saved = tabs
        .filter((t) => t.sourcePath || t.fileHandleKey)
        .map(({ kind, key, name, sourcePath, fileHandleKey, pinned }) => ({
          kind,
          key,
          name,
          sourcePath,
          fileHandleKey,
          pinned: Boolean(pinned),
        }));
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

  function hideRecentMenu() {
    menuEl?.remove();
    menuEl = null;
  }

  function tabIsDirty(tab, cur, onScreen) {
    if (tab.id === onScreen) return Boolean(cur?.dirty);
    return Boolean(tab.dirty);
  }

  function buildTabEl(tab, { isActive, dirty, loading }) {
    const el = document.createElement("div");
    el.className = `docTab${isActive ? " active" : ""}${tab.pinned ? " pinned" : ""}${loading ? " loading" : ""}`;
    el.dataset.tabId = tab.id;
    el.setAttribute("role", "tab");
    el.setAttribute("aria-selected", isActive ? "true" : "false");
    el.tabIndex = isActive ? 0 : -1;
    el.title = loading
      ? `Opening ${tab.name}…`
      : tab.sourcePath || (tab.fileHandleKey ? tab.name : `${tab.name} (not linked to a file)`);
    if (loading) el.setAttribute("aria-busy", "true");
    const name = document.createElement("span");
    name.className = "docTabName";
    name.textContent = tab.name;
    const dot = document.createElement("span");
    dot.className = "docTabDot";
    dot.title = "Unsaved changes";
    dot.hidden = !dirty || loading;
    const spinner = document.createElement("span");
    spinner.className = "docTabSpinner";
    spinner.setAttribute("aria-hidden", "true");
    spinner.hidden = !loading;
    const close = document.createElement("span");
    close.className = "docTabClose";
    close.dataset.tabClose = tab.id;
    close.setAttribute("role", "button");
    close.setAttribute("aria-label", `Close ${tab.name}`);
    close.title = "Close tab (Ctrl+W)";
    close.innerHTML =
      '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';
    el.append(name, spinner, dot, close);
    return el;
  }

  function openRecentMenu(anchor, overflowTabs) {
    hideRecentMenu();
    const menu = document.createElement("div");
    menu.className = "tabRecentMenu";
    menu.setAttribute("role", "menu");
    menuEl = menu;

    const addHead = (text) => {
      const h = document.createElement("div");
      h.className = "tabRecentHead";
      h.textContent = text;
      menu.append(h);
    };
    const addRow = (label, { title = "", onClick, danger = false } = {}) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `tabRecentItem${danger ? " danger" : ""}`;
      btn.setAttribute("role", "menuitem");
      btn.textContent = label;
      if (title) btn.title = title;
      btn.addEventListener("click", () => {
        hideRecentMenu();
        onClick?.();
      });
      menu.append(btn);
    };

    if (overflowTabs.length) {
      addHead("Open (more)");
      for (const tab of overflowTabs) {
        addRow(tab.name, {
          title: tab.sourcePath || tab.name,
          onClick: () => activate(tab.id),
        });
      }
    }

    const openKeys = new Set(tabs.map((t) => t.key).filter(Boolean));
    const openPaths = new Set(tabs.map((t) => String(t.sourcePath || "").replace(/\//g, "\\").toLowerCase()).filter(Boolean));
    const home = (listHomeRecent() || []).filter((item) => {
      if (!item) return false;
      const key = tabKey({
        sourcePath: item.sourcePath || "",
        fileHandleKey: item.fileHandleKey || "",
        docId: item.docId || item.fingerprint || "",
      });
      if (key && openKeys.has(key)) return false;
      const p = String(item.sourcePath || "").replace(/\//g, "\\").toLowerCase();
      if (p && openPaths.has(p)) return false;
      return Boolean(item.pdfName || item.sourcePath);
    }).slice(0, 12);

    if (home.length) {
      addHead("Recents");
      for (const item of home) {
        addRow(item.pdfName || item.sourcePath || "File", {
          title: item.sourcePath || item.pdfName || "",
          onClick: () => openHomeRecent(item),
        });
      }
    }

    if (!overflowTabs.length && !home.length) {
      addHead("Nothing in Recents yet");
    }

    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const mw = Math.min(320, Math.max(200, menu.offsetWidth || 220));
    let left = r.left;
    let top = r.bottom + 4;
    if (left + mw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mw - 8);
    if (top + menu.offsetHeight > window.innerHeight - 8) top = Math.max(8, r.top - menu.offsetHeight - 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function render() {
    // Sheet UI: keep every tab open in memory; the bottom chrome paints them.
    if (sheetUi) {
      hideRecentMenu();
      if (bar) {
        bar.hidden = true;
        bar.replaceChildren();
      }
      onChange();
      return;
    }

    const cur = current();
    const onScreen = deps.isCovered?.() ? null : shownId();
    const showBar = tabs.length >= 2 || (tabs.length === 1 && !onScreen);
    bar.hidden = !showBar;
    if (!showBar) {
      hideRecentMenu();
      bar.replaceChildren();
      onChange();
      return;
    }

    const width = availableStripWidth(bar) || tabs.length * TAB_SLOT_PX;
    const slots = maxSlotsForWidth(width, tabs.length);
    const { visible, overflow } = planStripTabs(tabs, { shownId: onScreen, maxSlots: slots });

    const loadingId = busy ? pendingId || pendingNoteId : null;
    const frag = document.createDocumentFragment();
    for (const tab of visible) {
      frag.append(
        buildTabEl(tab, {
          isActive: tab.id === onScreen,
          dirty: tabIsDirty(tab, cur, onScreen),
          loading: loadingId === tab.id,
        }),
      );
    }

    const openMenu = (anchor) => {
      if (menuEl) hideRecentMenu();
      else openRecentMenu(anchor, overflow);
    };

    // Overflow only when count exceeds slots — labeled More, not Recents.
    if (overflow.length) {
      const moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "tabRecentBtn";
      moreBtn.id = "tabMoreBtn";
      moreBtn.setAttribute("aria-haspopup", "menu");
      moreBtn.setAttribute("aria-expanded", menuEl ? "true" : "false");
      moreBtn.title = `${overflow.length} more open tab${overflow.length === 1 ? "" : "s"}`;
      moreBtn.textContent = `More (${overflow.length})`;
      moreBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        openMenu(moreBtn);
      });
      frag.append(moreBtn);
    }

    // Stable Recents entry — always present while the strip is shown.
    const recentsBtn = document.createElement("button");
    recentsBtn.type = "button";
    recentsBtn.className = "tabRecentBtn";
    recentsBtn.id = "tabRecentsBtn";
    recentsBtn.setAttribute("aria-haspopup", "menu");
    recentsBtn.setAttribute("aria-expanded", menuEl ? "true" : "false");
    recentsBtn.title = "Recents — closed notes and PDFs";
    recentsBtn.textContent = "Recents";
    recentsBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      openMenu(recentsBtn);
    });
    frag.append(recentsBtn);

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
    tab.dirty = Boolean(cur.dirty);
    tab.lastActiveAt = Date.now();
    try {
      tab.snapshot = captureView() || null;
    } catch {
      tab.snapshot = null;
    }
    // A small picture of the page you left on, kept even after the full snapshot is let go.
    try {
      const first = tab.snapshot?.pages ? [...tab.snapshot.pages.entries()].sort((a, b) => a[0] - b[0])[0]?.[1] : null;
      if (first?.width) {
        const k = Math.min(1, 240 / first.width);
        const small = document.createElement("canvas");
        small.width = Math.max(1, Math.round(first.width * k));
        small.height = Math.max(1, Math.round(first.height * k));
        small.getContext("2d").drawImage(first, 0, 0, small.width, small.height);
        tab.preview = small;
      }
      // No usable snapshot (page not painted yet): use the sidebar thumbnail of the page in view.
      if (!tab.preview) tab.preview = capturePreview() || tab.preview || null;
    } catch {
      /* the tile falls back to the folder thumbnail */
    }
    if (tab.snapshot) {
      tab.snapshot.seq = ++snapshotSeq;
      const kept = tabs.filter((t) => t.snapshot).sort((a, b) => b.snapshot.seq - a.snapshot.seq);
      for (const old of kept.slice(SNAPSHOT_TABS)) old.snapshot = null;
    }
    if (!cur.hasFile) {
      try {
        tab.bytes = await snapshotBytes();
        onBytesChanged(tab.id);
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
      dirty: Boolean(info.dirty ?? current()?.dirty),
      lastActiveAt: Date.now(),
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
      lastActiveAt: Date.now(),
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
    if (dismissed && tab) remove(tab, { notify: true });
    render();
  }

  async function activateNote(tab) {
    if (noteOpen && tab.id === noteId) return true;
    if (busy || !deps.openNote) return false;
    busy = true;
    pendingNoteId = tab.id;
    status(`Opening ${tab.name}…`);
    render();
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
    status(`Opening ${tab.name}…`);
    render();
    try {
      const res = await openTab(tab);
      if (res?.opened) return true;
      if (res?.missing) {
        if (confirmFn(`${tab.name} isn't at ${tab.sourcePath} anymore. Remove its tab?`)) remove(tab, { notify: true });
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

  function remove(tab, { notify = false } = {}) {
    tabs = tabs.filter((t) => t !== tab);
    if (activeId === tab.id) activeId = null;
    if (noteId === tab.id) noteId = null;
    persist();
    if (notify) {
      try {
        onClosed(tab);
      } catch (error) {
        console.warn("Tabs: onClosed failed", error);
      }
    }
  }

  async function close(id = shownId()) {
    const tab = byId(id);
    if (!tab || busy) return false;
    if (tab.kind === "note") {
      const isShown = noteOpen && tab.id === noteId;
      const index = tabs.indexOf(tab);
      const next = isShown ? neighbourAfterClose(tabs, index) : null;
      if (isShown && !(await deps.closeNote?.())) return false;
      remove(tab, { notify: true });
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
    remove(tab, { notify: true });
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
    const tab = activeId && current() ? byId(activeId) : null;
    if (tab) tab.dirty = Boolean(dirty);
    const dot = tab ? bar.querySelector(`.docTab[data-tab-id="${activeId}"] .docTabDot`) : null;
    if (dot) dot.hidden = !dirty;
  }

  /** After a flush on leave: clear dirty on that tab when the save landed. */
  function setTabDirty(key, dirty) {
    const tab = byKey(key);
    if (!tab) return;
    tab.dirty = Boolean(dirty);
    const dot = bar.querySelector(`.docTab[data-tab-id="${tab.id}"] .docTabDot`);
    if (dot) dot.hidden = !tab.dirty;
  }

  function setPinned(id, pinned) {
    const tab = byId(id);
    if (!tab) return;
    tab.pinned = Boolean(pinned);
    persist();
    render();
  }

  function togglePinned(id) {
    const tab = byId(id);
    if (!tab) return;
    setPinned(id, !tab.pinned);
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
    const removed = hits.map(([t]) => t);
    tabs = tabs.filter((t) => !removed.includes(t));
    for (const tab of removed) {
      try {
        onClosed(tab);
      } catch {
        /* ignore */
      }
    }
    persist();
    render();
  }

  /** Tabs from the last run that are still on disk come back as inactive tabs. */
  function restore() {
    const saved = readSaved().map((s) => makeTab({ ...s, key: tabKey(s), pinned: Boolean(s.pinned) }));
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
  bar.addEventListener("contextmenu", (event) => {
    const el = event.target.closest(".docTab");
    if (!el) return;
    event.preventDefault();
    const tab = byId(el.dataset.tabId);
    if (!tab) return;
    hideRecentMenu();
    const menu = document.createElement("div");
    menu.className = "tabRecentMenu";
    menu.setAttribute("role", "menu");
    menuEl = menu;
    const pin = document.createElement("button");
    pin.type = "button";
    pin.className = "tabRecentItem";
    pin.setAttribute("role", "menuitem");
    pin.textContent = tab.pinned ? "Unpin tab" : "Pin tab";
    pin.addEventListener("click", () => {
      hideRecentMenu();
      togglePinned(tab.id);
    });
    const closeItem = document.createElement("button");
    closeItem.type = "button";
    closeItem.className = "tabRecentItem";
    closeItem.setAttribute("role", "menuitem");
    closeItem.textContent = "Close tab";
    closeItem.addEventListener("click", () => {
      hideRecentMenu();
      close(tab.id);
    });
    menu.append(pin, closeItem);
    document.body.append(menu);
    menu.style.left = `${Math.min(event.clientX, window.innerWidth - 180)}px`;
    menu.style.top = `${Math.min(event.clientY, window.innerHeight - 80)}px`;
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

  document.addEventListener("pointerdown", (event) => {
    if (!menuEl) return;
    if (
      menuEl.contains(event.target) ||
      event.target.closest?.("#tabMoreBtn") ||
      event.target.closest?.("#tabRecentsBtn") ||
      event.target.closest?.("#tabRecentBtn") ||
      event.target.closest?.(".docTab")
    ) {
      return;
    }
    hideRecentMenu();
  });
  window.addEventListener("blur", hideRecentMenu);
  window.addEventListener("resize", () => {
    hideRecentMenu();
    if (!sheetUi && !bar.hidden) render();
  });

  if (!sheetUi && typeof ResizeObserver !== "undefined" && bar) {
    resizeObserver = new ResizeObserver(() => {
      if (!bar.hidden) render();
    });
    resizeObserver.observe(bar);
  }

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
    setTabDirty,
    setPinned,
    togglePinned,
    retarget,
    pathsMoved,
    pathsDeleted,
    refresh: render,
    findByKey: byKey,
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
    /** True while activate/openNote is in flight (blocks a second activate). */
    get busy() {
      return busy;
    },
    /** Tab id currently being opened via activate (null when idle). */
    get openingId() {
      return pendingId || pendingNoteId;
    },
  };
}
