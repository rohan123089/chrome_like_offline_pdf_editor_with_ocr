/**
 * Bottom doc-chrome sheet: open tabs (with previews), Recents, chapters.
 * Tab open/switch/close/pin stay in docTabs — this is only the UI home for them.
 */

import { buildDocChromeNavModel } from "./core/docChromeNavModel.js";
import { outlineParentFocusId } from "./core/docChromeNavChapters.js";
import {
  DOC_CHROME_DRAG_MIME,
  readDocChromeDrag,
  writeDocChromeDrag,
} from "./core/docChromeNavDrag.js";

const LEAVE_MS = 280;
const DRAG_LEAVE_GRACE_MS = 1200;

/**
 * @param {{
 *   mount: HTMLElement,
 *   trigger: HTMLElement,
 *   getSnapshot: () => object,
 *   onAction: (action: object) => void | Promise<void>,
 *   paintTabPreview?: (el: HTMLElement, tab: object) => void,
 *   dropRoot?: HTMLElement|null,
 * }} deps
 */
export function createDocChromeNavPanel(deps) {
  const { mount, trigger, getSnapshot, onAction, paintTabPreview, dropRoot } = deps;
  let open = false;
  let leaveTimer = 0;
  let dragging = false;
  let outlineFocusId = null;
  let dropHighlight = false;

  const sheet = el("div", {
    class: "docChromeNavSheet",
    id: "docChromeNavSheet",
    role: "dialog",
    "aria-label": "Open documents, Recents, and chapters",
    hidden: true,
  });
  const head = el("div", { class: "docChromeNavHead" },
    el("span", { class: "docChromeNavTitle", text: "Documents" }),
    el("button", {
      type: "button",
      class: "docChromeNavClose icon-btn",
      title: "Close (Esc)",
      "aria-label": "Close",
      text: "×",
    }),
  );
  const openRail = el("div", { class: "docChromeNavOpen", role: "list", "aria-label": "Open tabs" });
  const recentRail = el("div", { class: "docChromeNavRecents", role: "list", "aria-label": "Recents" });
  const chapterPane = el("div", { class: "docChromeNavChapters", "aria-label": "Chapters" });
  const body = el("div", { class: "docChromeNavBody" },
    section("Open", openRail),
    section("Recents", recentRail),
    section("Chapters", chapterPane),
  );
  sheet.append(head, body);
  mount.append(sheet);

  function section(title, content) {
    return el("section", { class: "docChromeNavSection" },
      el("h3", { class: "docChromeNavSectionTitle", text: title }),
      content,
    );
  }

  function clearLeave() {
    if (leaveTimer) {
      clearTimeout(leaveTimer);
      leaveTimer = 0;
    }
  }

  function scheduleClose(ms = LEAVE_MS) {
    clearLeave();
    leaveTimer = setTimeout(() => {
      leaveTimer = 0;
      if (!dragging) setOpen(false);
    }, ms);
  }

  function setOpen(next) {
    open = Boolean(next);
    sheet.hidden = !open;
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    if (mount) mount.setAttribute("aria-hidden", open ? "false" : "true");
    document.body.classList.toggle("docChromeNavOpen", open);
    if (open) refresh();
    else {
      clearLeave();
      setDropHighlight(false);
    }
  }

  function setDropHighlight(on) {
    dropHighlight = Boolean(on);
    document.body.classList.toggle("docChromeNavDropTarget", dropHighlight);
  }

  function refresh() {
    if (!open && !dragging) return;
    const snap = getSnapshot() || {};
    if (snap.surface !== "pdf") outlineFocusId = null;
    const model = buildDocChromeNavModel({
      ...snap,
      outlineFocusId: snap.surface === "pdf" ? outlineFocusId : null,
    });
    renderOpen(model.openTabs);
    renderRecents(model.recents, model.continueRow);
    renderChapters(model.chapter, model, snap);
  }

  function renderOpen(tabs) {
    openRail.replaceChildren();
    if (!tabs.length) {
      openRail.append(el("p", { class: "docChromeNavEmpty", text: "No open documents" }));
      return;
    }
    for (const tab of tabs) {
      const card = el("div", {
        class: `docChromeNavCard${tab.active ? " is-active" : ""}${tab.pinned ? " is-pinned" : ""}`,
        role: "listitem",
        draggable: "true",
        "data-tab-id": tab.id,
      });
      const preview = el("div", { class: "docChromeNavPreview", "data-preview-for": tab.id });
      const name = el("div", { class: "docChromeNavCardName", text: tab.name || "Document" });
      const meta = el("div", { class: "docChromeNavCardMeta" });
      if (tab.dirty) meta.append(el("span", { class: "docChromeNavDot", title: "Unsaved" }));
      if (tab.pinned) meta.append(el("span", { class: "docChromeNavPinMark", text: "◆", title: "Pinned" }));
      const closeBtn = el("button", {
        type: "button",
        class: "docChromeNavCardClose",
        title: "Close",
        "aria-label": `Close ${tab.name || "tab"}`,
        text: "×",
      });
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void onAction({ type: "closeTab", tabId: tab.id });
      });
      card.append(preview, name, meta, closeBtn);
      card.addEventListener("click", (e) => {
        if (e.target.closest(".docChromeNavCardClose")) return;
        void onAction({ type: "activateTab", tabId: tab.id });
      });
      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        void onAction({ type: "togglePin", tabId: tab.id });
      });
      card.addEventListener("dragstart", (e) => {
        dragging = true;
        clearLeave();
        writeDocChromeDrag(e.dataTransfer, {
          kind: "tab",
          tabId: tab.id,
          key: tab.key || "",
          sourcePath: tab.sourcePath || "",
          name: tab.name || "",
        }, tab.name);
        void onAction({ type: "dragStart" });
      });
      card.addEventListener("dragend", () => {
        dragging = false;
        setDropHighlight(false);
        scheduleClose(LEAVE_MS);
      });
      openRail.append(card);
      try {
        paintTabPreview?.(preview, tab);
      } catch {
        /* host paint is best-effort */
      }
    }
  }

  function renderRecents(recents, continueRow) {
    recentRail.replaceChildren();
    if (continueRow?.title) {
      const cont = el("button", {
        type: "button",
        class: "docChromeNavContinue",
        title: `Continue ${continueRow.title}`,
      });
      cont.append(
        el("span", { class: "docChromeNavContinueLabel", text: "Continue" }),
        el("span", { class: "docChromeNavContinueTitle", text: continueRow.title }),
      );
      cont.addEventListener("click", () => void onAction({ type: "continue" }));
      recentRail.append(cont);
    }
    if (!recents.length) {
      if (!continueRow?.title) {
        recentRail.append(el("p", { class: "docChromeNavEmpty", text: "Nothing in Recents yet" }));
      }
      return;
    }
    for (const item of recents) {
      const label = item.pdfName || item.sourcePath || "File";
      const row = el("button", {
        type: "button",
        class: "docChromeNavRecentRow",
        role: "listitem",
        draggable: "true",
        title: item.sourcePath || label,
        text: label,
      });
      row.addEventListener("click", () => void onAction({ type: "openRecent", item }));
      row.addEventListener("dragstart", (e) => {
        dragging = true;
        clearLeave();
        writeDocChromeDrag(e.dataTransfer, {
          kind: "recent",
          sourcePath: item.sourcePath || "",
          fileHandleKey: item.fileHandleKey || "",
          docId: item.docId || "",
          fingerprint: item.fingerprint || "",
          name: label,
        }, label);
        void onAction({ type: "dragStart" });
      });
      row.addEventListener("dragend", () => {
        dragging = false;
        setDropHighlight(false);
        scheduleClose(LEAVE_MS);
      });
      recentRail.append(row);
    }
  }

  function renderChapters(chapter, model, snap) {
    chapterPane.replaceChildren();
    const crumb = el("div", { class: "docChromeNavCrumb" });
    if (chapter.mode === "pdf-outline" && (chapter.breadcrumb.length || outlineFocusId)) {
      const topBtn = el("button", { type: "button", class: "docChromeNavCrumbBtn", text: "Top" });
      topBtn.addEventListener("click", () => {
        outlineFocusId = null;
        refresh();
      });
      crumb.append(topBtn);
      if (outlineFocusId) {
        const up = el("button", { type: "button", class: "docChromeNavCrumbBtn", text: "Up" });
        up.addEventListener("click", () => {
          outlineFocusId = outlineParentFocusId(snap.outlineItems || [], outlineFocusId);
          refresh();
        });
        crumb.append(up);
      }
      for (const c of chapter.breadcrumb) {
        crumb.append(el("span", { class: "docChromeNavCrumbSep", text: "/" }));
        crumb.append(el("span", { class: "docChromeNavCrumbLabel", text: c.title }));
      }
      chapterPane.append(crumb);
    } else if ((chapter.mode === "note-links" || chapter.mode === "binder") && chapter.breadcrumb.length) {
      for (const c of chapter.breadcrumb) {
        const btn = el("button", {
          type: "button",
          class: "docChromeNavCrumbBtn",
          text: c.title,
        });
        const path = String(c.id || "").replace(/^note:/, "");
        if (path) btn.addEventListener("click", () => void onAction({ type: "goNote", path, role: "parent" }));
        crumb.append(btn);
      }
      chapterPane.append(crumb);
    }

    if (!chapter.children.length) {
      chapterPane.append(el("p", { class: "docChromeNavEmpty", text: emptyChapterCopy(chapter.mode) }));
      return;
    }

    const activeTab = (model.openTabs || []).find((t) => t.active) || null;
    const list = el("div", { class: "docChromeNavChapterList" });
    for (const child of chapter.children) {
      const row = el("button", {
        type: "button",
        class: `docChromeNavChapterRow${child.id === chapter.currentId ? " is-current" : ""}`,
        draggable: "true",
      });
      row.append(el("span", { class: "docChromeNavChapterTitle", text: child.title }));
      if (child.hasChildren) row.append(el("span", { class: "docChromeNavChapterMore", text: "›" }));
      if (child.page) row.append(el("span", { class: "docChromeNavChapterPage", text: String(child.page) }));

      row.addEventListener("click", () => {
        if (child.kind === "bookmark" && child.hasChildren) {
          outlineFocusId = child.id;
          refresh();
          if (child.page) void onAction({ type: "goPage", page: child.page, bookmarkId: child.id });
          return;
        }
        if (child.kind === "bookmark" || child.kind === "page") {
          void onAction({ type: "goPage", page: child.page, bookmarkId: child.kind === "bookmark" ? child.id : "" });
          return;
        }
        if (child.kind === "parent" || child.kind === "note") {
          void onAction({ type: "goNote", path: child.path, role: child.kind });
        }
      });

      row.addEventListener("dragstart", (e) => {
        dragging = true;
        clearLeave();
        if (child.kind === "note" || child.kind === "parent") {
          writeDocChromeDrag(e.dataTransfer, {
            kind: "chapter-file",
            sourcePath: child.path || "",
            name: child.title,
          }, child.title);
        } else {
          writeDocChromeDrag(e.dataTransfer, {
            kind: "chapter-page",
            page: child.page,
            bookmarkId: child.kind === "bookmark" ? child.id : "",
            name: child.title,
            sourcePath: activeTab?.sourcePath || "",
            tabId: activeTab?.id || "",
          }, child.title);
        }
        void onAction({ type: "dragStart" });
      });
      row.addEventListener("dragend", () => {
        dragging = false;
        setDropHighlight(false);
        scheduleClose(LEAVE_MS);
      });
      list.append(row);
    }
    chapterPane.append(list);
  }

  function emptyChapterCopy(mode) {
    if (mode === "note-links") return "No parent or linked notes";
    if (mode === "binder") return "No binder chapters";
    if (mode === "pages") return "No pages";
    return "Open a PDF or note to see chapters";
  }

  head.querySelector(".docChromeNavClose")?.addEventListener("click", () => setOpen(false));

  trigger.addEventListener("pointerenter", () => {
    clearLeave();
    setOpen(true);
  });
  trigger.addEventListener("pointerleave", () => scheduleClose());
  trigger.addEventListener("click", (e) => {
    e.preventDefault();
    setOpen(!open);
  });
  sheet.addEventListener("pointerenter", () => clearLeave());
  sheet.addEventListener("pointerleave", () => scheduleClose(dragging ? DRAG_LEAVE_GRACE_MS : LEAVE_MS));

  document.addEventListener("keydown", (e) => {
    // Ctrl/Cmd+Shift+O — not Ctrl+=/+ (browser/PDF zoom) or Ctrl+\ (split).
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && (e.key === "O" || e.key === "o")) {
      e.preventDefault();
      setOpen(!open);
      return;
    }
    if (e.key === "Escape" && open && !e.defaultPrevented) {
      e.preventDefault();
      setOpen(false);
    }
  });

  const dropEl = dropRoot || document.getElementById("viewer") || document.body;
  dropEl.addEventListener("dragover", (e) => {
    if (![...e.dataTransfer.types].includes(DOC_CHROME_DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropHighlight(true);
  });
  dropEl.addEventListener("dragleave", (e) => {
    if (e.target === dropEl) setDropHighlight(false);
  });
  dropEl.addEventListener("drop", (e) => {
    const payload = readDocChromeDrag(e.dataTransfer);
    if (!payload) return;
    e.preventDefault();
    setDropHighlight(false);
    dragging = false;
    void onAction({ type: "dropSplit", payload });
  });

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    toggle: () => setOpen(!open),
    refresh,
    isOpen: () => open,
    get outlineFocusId() {
      return outlineFocusId;
    },
  };
}

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (k === "class") node.className = v;
    else if (v === false || v == null) continue;
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, String(v));
  }
  for (const kid of kids) {
    if (kid == null || kid === false) continue;
    node.append(kid);
  }
  return node;
}
