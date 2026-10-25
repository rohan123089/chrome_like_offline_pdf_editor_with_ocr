/**
 * The references column beside a quiz question: tabs for the notes that explain the current
 * question, each rendered like a note (callouts, math, images, links you can click). Clicking a
 * [[link]] inside a note opens that note as another tab; a link to a PDF page jumps there.
 */

import { enhanceObsidian, renderObsidianHtml, scrollToSubpath } from "./core/obsidianMarkdown.js";
import { splitFrontmatter } from "./home/homeModel.js";
import { entryKey } from "./core/quizSources.js";

/**
 * @param {{
 *   tabsEl: HTMLElement, bodyEl: HTMLElement, titleEl?: HTMLElement|null, subEl?: HTMLElement|null,
 *   obsidianBtn?: HTMLElement|null, sideBtn?: HTMLElement|null,
 *   env: {
 *     readNote: (entry: object) => Promise<{ text: string, name?: string, entry?: object }>,
 *     findNote: (title: string, from?: object) => Promise<object|null>,
 *     loadImage?: ((entry: object, src: string) => Promise<Blob|null>)|null,
 *     openPdf?: ((target: string, page: number, from?: object) => any)|null,
 *     openExternal?: ((url: string) => any)|null,
 *     openInObsidian?: ((entry: object) => any)|null,
 *     openSide?: ((entry: object) => any)|null,
 *     status?: (msg: string) => void,
 *   },
 * }} deps
 */
export function createReferenceViewer({ tabsEl, bodyEl, titleEl = null, subEl = null, obsidianBtn = null, sideBtn = null, env }) {
  let tabs = [];
  let activeId = "";
  let urls = [];
  let locked = false;
  let lockedMessage = "";
  let token = 0;
  let hot = null;

  const status = (m) => env.status?.(m);

  function revokeUrls() {
    for (const u of urls) URL.revokeObjectURL(u);
    urls = [];
  }

  function tabOf(ref, index) {
    const label = String(ref.label || ref.target || ref.subpath || "Note").replace(/\.md$/i, "");
    return {
      id: `t${index}-${ref.entry ? entryKey(ref.entry) : ref.kind}-${String(ref.target).toLowerCase()}-${ref.subpath || ""}`,
      label: label.length > 60 ? `${label.slice(0, 57)}…` : label,
      full: label,
      ref,
      entry: ref.entry || null,
      subpath: ref.subpath || "",
      missing: Boolean(ref.missing),
    };
  }

  /**
   * @param {object[]} refs references of the current question (from the parser)
   * @param {{ source?: { entry?: object, name?: string, text?: string, anchor?: string } }} [extra] the quiz note itself, as the last tab
   */
  function setRefs(refs, extra = {}) {
    token += 1;
    revokeUrls();
    tabs = (refs || []).filter((r) => r.kind !== "url" || /^https?:/i.test(r.target)).map(tabOf);
    if (extra.source) {
      tabs.push({
        id: "source",
        label: "This note",
        full: extra.source.name || "This note",
        ref: { kind: "source" },
        entry: extra.source.entry || null,
        subpath: "",
        missing: false,
        source: extra.source,
      });
    }
    activeId = "";
    hot = null;
    renderTabs();
    if (!locked) paintEmpty();
    else lock(lockedMessage);
  }

  function renderTabs() {
    const hadFocus = tabsEl.contains(document.activeElement) ? document.activeElement.dataset.id : "";
    tabsEl.replaceChildren();
    for (const tab of tabs) {
      const b = document.createElement("button");
      b.type = "button";
      b.role = "tab";
      b.className = `quizTab${tab.id === activeId ? " active" : ""}${tab.missing ? " missing" : ""}${tab.id === hot ? " hot" : ""}`;
      b.dataset.id = tab.id;
      b.textContent = tab.label;
      b.title = tab.missing ? `Couldn't find “${tab.full}” in your pinned folders` : tab.full;
      b.setAttribute("aria-selected", tab.id === activeId ? "true" : "false");
      tabsEl.append(b);
    }
    // Note titles can give the answer away, so the tabs wait until the question is answered.
    tabsEl.hidden = !tabs.length || locked;
    if (hadFocus) [...tabsEl.children].find((b) => b.dataset.id === hadFocus)?.focus({ preventScroll: true });
  }

  function paintEmpty(text = "") {
    revokeUrls();
    bodyEl.replaceChildren(Object.assign(document.createElement("p"), { className: "quizRefsNote", textContent: text || (tabs.length ? "Pick a note above to read it here." : "No notes are linked to this question.") }));
    if (titleEl) titleEl.textContent = "References";
    if (subEl) subEl.textContent = "";
    if (obsidianBtn) obsidianBtn.hidden = true;
    if (sideBtn) sideBtn.hidden = true;
  }

  /** Hides the notes until the question is answered, so reading them can't give the answer away. */
  function lock(message) {
    locked = true;
    lockedMessage = message || "The notes for this question open after you answer it.";
    renderTabs();
    paintEmpty(lockedMessage);
  }

  function unlock() {
    if (!locked) return;
    locked = false;
    renderTabs();
    paintEmpty();
  }

  /** Marks the tab to look at first (after a miss) without opening it. */
  function highlight(id) {
    hot = id;
    renderTabs();
  }

  async function open(id) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab || locked) return false;
    const my = (token += 1);
    activeId = tab.id;
    hot = hot === tab.id ? null : hot;
    renderTabs();
    if (titleEl) titleEl.textContent = tab.full;
    if (subEl) subEl.textContent = tab.ref.kind === "wiki" && tab.subpath ? `› ${tab.subpath}` : "";
    const canObs = Boolean(tab.entry && env.openInObsidian);
    if (obsidianBtn) obsidianBtn.hidden = !canObs;
    if (sideBtn) sideBtn.hidden = !(tab.entry && env.openSide);

    if (tab.ref.kind === "url") {
      env.openExternal?.(tab.ref.target);
      paintEmpty(`Opened ${tab.ref.target} in your browser.`);
      return true;
    }
    if (tab.ref.kind !== "source" && /\.pdf$/i.test(tab.ref.target || "")) {
      const page = tab.ref.page || Number(/page=(\d+)/.exec(tab.subpath)?.[1]) || 0;
      if (env.openPdf) {
        env.openPdf(tab.ref.target, page, tab.from || null);
        paintEmpty(`Opened ${tab.full}${page ? ` at page ${page}` : ""}.`);
      } else paintEmpty(`${tab.full} is a PDF. Open it from Home.`);
      return true;
    }
    let entry = tab.entry;
    let text = null;
    if (tab.source) {
      text = tab.source.text ?? null;
      entry = tab.source.entry || null;
    }
    if (text == null && !entry && tab.ref.kind !== "source") {
      entry = await env.findNote(tab.ref.target, tab.from || null).catch(() => null);
      if (entry) tab.entry = entry;
    }
    if (my !== token) return false;
    if (text == null && !entry) {
      tab.missing = true;
      renderTabs();
      paintEmpty(`Couldn't find a note called “${tab.full}” in your pinned folders. Pin the folder that has it on Home, or open it in Obsidian.`);
      return false;
    }
    if (text == null) {
      try {
        text = (await env.readNote(entry)).text;
      } catch (error) {
        if (my !== token) return false;
        paintEmpty(`Couldn't read ${tab.full}: ${error?.message || error}`);
        return false;
      }
    }
    if (my !== token) return false;
    await paint(tab, entry, text, my);
    return true;
  }

  async function paint(tab, entry, text, my) {
    const { body } = splitFrontmatter(text);
    const { html } = await renderObsidianHtml(body);
    if (my !== token) return;
    revokeUrls();
    bodyEl.innerHTML = html;
    await enhanceObsidian(bodyEl, {
      loadImage: env.loadImage && entry
        ? async (src) => {
            const blob = await env.loadImage(entry, src).catch(() => null);
            if (!blob || my !== token) return null;
            const url = URL.createObjectURL(blob);
            urls.push(url);
            return url;
          }
        : null,
      loadNote: async (target) => {
        const found = await env.findNote(target, entry).catch(() => null);
        const read = found ? await env.readNote(found).catch(() => null) : null;
        return read ? { text: read.text } : null;
      },
    });
    if (my !== token) return;
    bodyEl.scrollTop = 0;
    if (tab.source?.anchor) scrollToAnchor(bodyEl, tab.source.anchor);
    else if (tab.subpath && !/^page=/i.test(tab.subpath)) scrollToSubpath(bodyEl, tab.subpath);
    bodyEl.dataset.from = entry ? entryKey(entry) : "";
    bodyEl._entry = entry;
  }

  function scrollToAnchor(container, anchor) {
    const needle = String(anchor || "").toLowerCase().replace(/\s+/g, " ").slice(0, 60);
    if (!needle) return;
    for (const node of container.querySelectorAll("p, li, h1, h2, h3, h4, blockquote")) {
      if (node.textContent.toLowerCase().replace(/\s+/g, " ").includes(needle)) {
        node.scrollIntoView({ block: "start", behavior: "auto" });
        node.classList.add("obsFlash");
        setTimeout(() => node.classList.remove("obsFlash"), 1600);
        return;
      }
    }
  }

  /** Opens a note found by a link inside the shown note as a new tab. */
  function follow(a) {
    return openLink(a.dataset.wikilink || "", a.dataset.subpath || "", bodyEl._entry || null, true);
  }

  /** Opens `target` (a note name, or a PDF with #page=N) as a tab; `from` is the note the link was written in. */
  async function openLink(target, sub = "", from = null, inBody = false) {
    if (!target) {
      if (inBody) scrollToSubpath(bodyEl, sub);
      return;
    }
    const page = Number(/page=(\d+)/.exec(sub)?.[1]) || 0;
    if (/\.pdf$/i.test(target)) {
      if (env.openPdf) env.openPdf(target, page, from);
      else status("That link points to a PDF. Open it from Home.");
      return;
    }
    const existing = tabs.find((t) => t.full.toLowerCase() === target.replace(/\.md$/i, "").toLowerCase() && (t.subpath || "") === sub);
    if (existing) {
      await open(existing.id);
      return;
    }
    const entry = await env.findNote(target, from).catch(() => null);
    const tab = tabOf({ kind: "wiki", target, subpath: sub, label: target.replace(/^.*\//, ""), entry: entry || null, missing: !entry }, tabs.length);
    tab.from = from;
    const sourceAt = tabs.findIndex((t) => t.id === "source");
    if (sourceAt >= 0) tabs.splice(sourceAt, 0, tab);
    else tabs.push(tab);
    await open(tab.id);
  }

  tabsEl.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-id]");
    if (b) open(b.dataset.id).catch((err) => status(err?.message || String(err)));
  });
  bodyEl.addEventListener("click", (e) => {
    const a = e.target.closest?.("a");
    if (!a) return;
    e.preventDefault();
    if (a.classList.contains("qlWikilink")) follow(a).catch((err) => status(err?.message || String(err)));
    else if (/^https?:/i.test(a.getAttribute("href") || "")) env.openExternal?.(a.getAttribute("href"));
    else if (a.dataset.footnote) bodyEl.querySelector(`[data-footnote-def="${a.dataset.footnote}"]`)?.scrollIntoView({ block: "center" });
  });
  obsidianBtn?.addEventListener("click", () => {
    const tab = tabs.find((t) => t.id === activeId);
    if (tab?.entry) env.openInObsidian?.(tab.entry);
  });
  sideBtn?.addEventListener("click", () => {
    const tab = tabs.find((t) => t.id === activeId);
    if (tab?.entry) env.openSide?.(tab.entry);
  });

  return {
    setRefs,
    open,
    lock,
    unlock,
    highlight,
    clear() {
      setRefs([]);
      locked = false;
      paintEmpty("");
    },
    openLink: (target, sub = "", from = null) => openLink(target, sub, from),
    get locked() {
      return locked;
    },
    get firstId() {
      return tabs.find((t) => !t.missing && t.id !== "source")?.id || tabs[0]?.id || "";
    },
    get tabCount() {
      return tabs.length;
    },
    get activeId() {
      return activeId;
    },
  };
}
