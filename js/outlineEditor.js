/**
 * Outline sidebar with editing: add, rename, delete, reorder (drag or Alt+arrows), nest
 * (drag onto a bookmark or Alt+Left/Right) and re-point bookmarks at the current page.
 * The app owns the tree (core/outlineTree.js); this module renders it and reports edits.
 */
import {
  findBookmark,
  flattenBookmarks,
  indentBookmark,
  insertBookmark,
  moveBookmark,
  newBookmarkId,
  outdentBookmark,
  removeBookmark,
  shiftBookmark,
  updateBookmark,
} from "./core/outlineTree.js";

const DRAG_TYPE = "application/x-ope-bookmark";

/**
 * @param {{
 *   container: HTMLElement,
 *   getItems: () => object[]|null,       // null: nothing to show (no document)
 *   canEdit: () => boolean,
 *   commit: (items: object[], undoLabel?: string) => void,  // an edit (marks the file changed)
 *   setView: (items: object[]) => void,  // expand/collapse only
 *   navigate: (node: object) => void,
 *   currentPage: () => number,
 *   defaultTitle: (page: number) => string,
 *   pageOf: (node: object) => Promise<number|null>,
 *   status?: (msg: string) => void,
 * }} deps
 */
export function createOutlineEditor(deps) {
  const { container } = deps;
  let selectedId = null;
  let renamingId = null;
  let menu = null;
  let dragId = null;

  const items = () => deps.getItems() || [];

  function render() {
    const list = deps.getItems();
    const editable = Boolean(list) && deps.canEdit();
    const scroll = container.scrollTop;
    const focusedId = container.contains(document.activeElement)
      ? document.activeElement.closest?.(".outlineRow")?.dataset.id
      : null;
    container.replaceChildren();
    if (editable) {
      const bar = document.createElement("div");
      bar.className = "outlineBar";
      const add = document.createElement("button");
      add.type = "button";
      add.id = "outlineAddBtn";
      add.className = "outlineAdd";
      add.title = "Bookmark the page you're on (Ctrl+B)";
      add.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg> Add bookmark';
      add.onclick = () => void addBookmark();
      bar.append(add);
      container.append(bar);
    }
    if (!list?.length) {
      const empty = document.createElement("div");
      empty.className = "mini outlineEmpty";
      empty.textContent = editable
        ? "No bookmarks yet. Add one for the page you're on."
        : "No document outline/table of contents found.";
      container.append(empty);
      return;
    }
    if (selectedId && !findBookmark(list, selectedId)) selectedId = null;
    const tree = document.createElement("div");
    tree.className = "outlineTree";
    tree.setAttribute("role", "tree");
    for (const { node, depth } of flattenBookmarks(list)) tree.append(rowFor(node, depth, editable));
    container.append(tree);
    container.scrollTop = scroll;
    const again = focusedId && tree.querySelector(`.outlineRow[data-id="${CSS.escape(focusedId)}"] .outlineItem`);
    if (again) again.focus({ preventScroll: true });
    if (renamingId) startRename(renamingId);
  }

  function rowFor(node, depth, editable) {
    const row = document.createElement("div");
    row.className = "outlineRow";
    row.dataset.id = node.id;
    row.dataset.depth = String(depth);
    row.style.paddingLeft = `${depth * 12}px`;
    row.setAttribute("role", "treeitem");
    row.setAttribute("aria-level", String(depth + 1));
    if (node.id === selectedId) row.classList.add("is-selected");
    if (editable) row.draggable = true;

    const twist = document.createElement("button");
    twist.type = "button";
    twist.className = "outlineTwist";
    twist.tabIndex = -1;
    if (node.items.length) {
      row.setAttribute("aria-expanded", node.open ? "true" : "false");
      twist.setAttribute("aria-label", node.open ? "Collapse" : "Expand");
      twist.textContent = node.open ? "▾" : "▸";
    } else {
      twist.classList.add("is-leaf");
      twist.disabled = true;
      twist.setAttribute("aria-hidden", "true");
    }

    const label = document.createElement("button");
    label.type = "button";
    label.className = "outlineItem";
    label.textContent = node.title;
    if (node.bold) label.style.fontWeight = "700";
    if (node.italic) label.style.fontStyle = "italic";
    if (node.color) label.style.color = `rgb(${node.color.map((v) => Math.round(v * 255)).join(",")})`;
    row.append(twist, label);

    if (editable) {
      const more = document.createElement("button");
      more.type = "button";
      more.className = "outlineMore";
      more.title = "Bookmark actions";
      more.setAttribute("aria-label", `Actions for ${node.title}`);
      more.setAttribute("aria-haspopup", "menu");
      more.textContent = "⋯";
      row.append(more);
    }
    return row;
  }

  function select(id) {
    selectedId = id;
    for (const r of container.querySelectorAll(".outlineRow")) r.classList.toggle("is-selected", r.dataset.id === id);
  }

  function commit(next, label) {
    if (next === items()) return;
    deps.commit(next, label);
  }

  /* ---------- actions ---------- */

  async function topLevelIndexFor(page) {
    const list = items();
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i].page || (await deps.pageOf(list[i]));
      if (p && p > page) return i;
    }
    return list.length;
  }

  async function addBookmark({ inside = null } = {}) {
    if (!deps.getItems() || !deps.canEdit()) return false;
    const page = Math.max(1, Number(deps.currentPage()) || 1);
    const node = { id: newBookmarkId(), title: deps.defaultTitle(page) || `Page ${page}`, page };
    let at;
    if (inside) at = { inside };
    else if (selectedId && findBookmark(items(), selectedId)) at = { after: selectedId };
    else at = { index: await topLevelIndexFor(page) };
    selectedId = node.id;
    renamingId = node.id;
    commit(insertBookmark(items(), node, at), "Bookmark added");
    return true;
  }

  function removeById(id) {
    const hit = findBookmark(items(), id);
    if (!hit) return;
    const n = hit.node.items.length;
    const flat = flattenBookmarks(items());
    const at = flat.findIndex((f) => f.node.id === id);
    const neighbor = flat[at + 1 + (hit.node.open ? countOpen(hit.node) : 0)]?.node || flat[at - 1]?.node;
    selectedId = neighbor?.id || null;
    commit(removeBookmark(items(), id), n ? `Bookmark and ${n} nested deleted` : "Bookmark deleted");
    focusRow(selectedId);
  }

  function countOpen(node) {
    return flattenBookmarks(node.items).length;
  }

  function pointHere(id) {
    const page = Math.max(1, Number(deps.currentPage()) || 1);
    commit(updateBookmark(items(), id, { page }), `Bookmark now goes to page ${page}`);
  }

  function structural(fn, id, label) {
    const next = fn(items(), id);
    if (next === items()) return false;
    commit(next, label);
    focusRow(id);
    return true;
  }

  function focusRow(id) {
    if (!id) return;
    container.querySelector(`.outlineRow[data-id="${CSS.escape(id)}"] .outlineItem`)?.focus({ preventScroll: false });
  }

  function toggle(id) {
    const hit = findBookmark(items(), id);
    if (!hit?.node.items.length) return;
    deps.setView(updateBookmark(items(), id, { open: !hit.node.open }));
  }

  /* ---------- rename ---------- */

  function startRename(id) {
    renamingId = null;
    const row = container.querySelector(`.outlineRow[data-id="${CSS.escape(id)}"]`);
    const label = row?.querySelector(".outlineItem");
    const hit = findBookmark(items(), id);
    if (!label || !hit || !deps.canEdit()) return;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "outlineRename";
    input.value = hit.node.title;
    input.setAttribute("aria-label", "Bookmark name");
    label.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const title = input.value.trim();
      if (save && title && title !== hit.node.title) commit(updateBookmark(items(), id, { title }));
      else render();
      focusRow(id);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        finish(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      }
    });
    input.addEventListener("blur", () => finish(true));
  }

  /* ---------- menu ---------- */

  function closeMenu() {
    if (!menu) return;
    menu.remove();
    menu = null;
    document.removeEventListener("pointerdown", onOutside, true);
  }

  function onOutside(e) {
    if (menu && !menu.contains(e.target) && !e.target.closest?.(".outlineMore")) closeMenu();
  }

  function openMenu(id, anchor) {
    closeMenu();
    const hit = findBookmark(items(), id);
    if (!hit) return;
    select(id);
    const page = Math.max(1, Number(deps.currentPage()) || 1);
    const entries = [
      ["rename", "Rename", true],
      ["child", "Add bookmark inside", true],
      ["here", `Go to page ${page} instead`, true],
      null,
      ["up", "Move up", hit.index > 0],
      ["down", "Move down", hit.index < hit.list.length - 1],
      ["indent", "Nest under the one above", hit.index > 0],
      ["outdent", "Move out a level", Boolean(hit.parent)],
      null,
      ["delete", hit.node.items.length ? "Delete with nested bookmarks" : "Delete", true],
    ];
    menu = document.createElement("div");
    menu.className = "outlineMenu";
    menu.setAttribute("role", "menu");
    for (const e of entries) {
      if (!e) {
        const sep = document.createElement("div");
        sep.className = "menuSep";
        sep.setAttribute("role", "separator");
        menu.append(sep);
        continue;
      }
      const [action, text, enabled] = e;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "menu-row";
      b.setAttribute("role", "menuitem");
      b.dataset.action = action;
      b.textContent = text;
      b.disabled = !enabled;
      if (action === "delete") b.classList.add("danger");
      menu.append(b);
    }
    menu.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-action]");
      if (!b || b.disabled) return;
      closeMenu();
      runAction(b.dataset.action, id);
    });
    menu.addEventListener("keydown", (e) => {
      e.stopPropagation();
      const buttons = [...menu.querySelectorAll("button:not(:disabled)")];
      const i = buttons.indexOf(document.activeElement);
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu();
        focusRow(id);
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const j = (i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
        buttons[j]?.focus();
      }
    });
    document.body.append(menu);
    const r = anchor.getBoundingClientRect();
    const mh = menu.offsetHeight;
    const mw = menu.offsetWidth;
    const top = r.bottom + 4 + mh > window.innerHeight ? Math.max(8, r.top - mh - 4) : r.bottom + 4;
    menu.style.top = `${top}px`;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - mw - 8, r.right - mw))}px`;
    menu.querySelector("button:not(:disabled)")?.focus();
    document.addEventListener("pointerdown", onOutside, true);
  }

  function runAction(action, id) {
    switch (action) {
      case "rename":
        startRename(id);
        break;
      case "child":
        void addBookmark({ inside: id });
        break;
      case "here":
        pointHere(id);
        break;
      case "up":
        structural((t, i) => shiftBookmark(t, i, -1), id, "Bookmark moved");
        break;
      case "down":
        structural((t, i) => shiftBookmark(t, i, 1), id, "Bookmark moved");
        break;
      case "indent":
        structural(indentBookmark, id, "Bookmark nested");
        break;
      case "outdent":
        structural(outdentBookmark, id, "Bookmark moved out");
        break;
      case "delete":
        removeById(id);
        break;
      default:
        break;
    }
  }

  /* ---------- events ---------- */

  container.addEventListener("click", (e) => {
    const row = e.target.closest(".outlineRow");
    if (!row || !container.contains(row)) return;
    const id = row.dataset.id;
    if (e.target.closest(".outlineTwist")) {
      e.preventDefault();
      toggle(id);
    } else if (e.target.closest(".outlineMore")) {
      e.preventDefault();
      if (menu) closeMenu();
      else openMenu(id, e.target.closest(".outlineMore"));
    } else if (e.target.closest(".outlineItem")) {
      select(id);
      const hit = findBookmark(items(), id);
      if (hit) deps.navigate(hit.node);
    }
  });

  container.addEventListener("dblclick", (e) => {
    const row = e.target.closest(".outlineRow");
    if (!row || !e.target.closest(".outlineItem") || !deps.canEdit()) return;
    e.preventDefault();
    startRename(row.dataset.id);
  });

  container.addEventListener("keydown", (e) => {
    const label = e.target.closest?.(".outlineItem");
    const row = label?.closest(".outlineRow");
    if (!row) return;
    const id = row.dataset.id;
    const editable = deps.canEdit();
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.altKey && editable && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
      handled();
      if (e.key === "ArrowUp") structural((t, i) => shiftBookmark(t, i, -1), id, "Bookmark moved");
      else if (e.key === "ArrowDown") structural((t, i) => shiftBookmark(t, i, 1), id, "Bookmark moved");
      else if (e.key === "ArrowRight") structural(indentBookmark, id, "Bookmark nested");
      else structural(outdentBookmark, id, "Bookmark moved out");
      return;
    }
    if (e.key === "F2" && editable) {
      handled();
      startRename(id);
    } else if ((e.key === "Delete" || e.key === "Backspace") && editable) {
      handled();
      removeById(id);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      handled();
      const rows = [...container.querySelectorAll(".outlineRow")];
      const next = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
      next?.querySelector(".outlineItem")?.focus();
      if (next) select(next.dataset.id);
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const hit = findBookmark(items(), id);
      if (!hit?.node.items.length) return;
      if (hit.node.open !== (e.key === "ArrowRight")) {
        handled();
        toggle(id);
      }
    } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      if (!editable) return;
      handled();
      openMenu(id, row.querySelector(".outlineMore") || label);
    }
  });

  container.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".outlineRow");
    if (!row || !deps.canEdit()) return;
    e.preventDefault();
    openMenu(row.dataset.id, row.querySelector(".outlineMore") || row);
  });

  function clearDropMarks() {
    for (const r of container.querySelectorAll(".drop-before,.drop-after,.drop-inside")) {
      r.classList.remove("drop-before", "drop-after", "drop-inside");
    }
  }

  function dropPosition(row, clientY) {
    const r = row.getBoundingClientRect();
    const f = (clientY - r.top) / Math.max(1, r.height);
    return f < 0.28 ? "before" : f > 0.72 ? "after" : "inside";
  }

  container.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.(".outlineRow");
    if (!row || !deps.canEdit()) return;
    dragId = row.dataset.id;
    e.dataTransfer.setData(DRAG_TYPE, dragId);
    e.dataTransfer.setData("text/plain", row.querySelector(".outlineItem")?.textContent || "");
    e.dataTransfer.effectAllowed = "move";
    row.classList.add("dragging");
  });

  container.addEventListener("dragover", (e) => {
    if (!dragId) return;
    const row = e.target.closest?.(".outlineRow");
    if (!row || row.dataset.id === dragId) {
      clearDropMarks();
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const pos = dropPosition(row, e.clientY);
    if (!row.classList.contains(`drop-${pos}`)) {
      clearDropMarks();
      row.classList.add(`drop-${pos}`);
    }
  });

  container.addEventListener("dragleave", (e) => {
    if (!container.contains(e.relatedTarget)) clearDropMarks();
  });

  container.addEventListener("drop", (e) => {
    if (!dragId) return;
    const row = e.target.closest?.(".outlineRow");
    clearDropMarks();
    if (!row || row.dataset.id === dragId) return;
    e.preventDefault();
    const id = dragId;
    dragId = null;
    const pos = dropPosition(row, e.clientY);
    const next = moveBookmark(items(), id, row.dataset.id, pos);
    if (next === items()) {
      deps.status?.("A bookmark can't go inside itself.");
      return;
    }
    selectedId = id;
    commit(next, pos === "inside" ? "Bookmark nested" : "Bookmark moved");
  });

  container.addEventListener("dragend", () => {
    dragId = null;
    clearDropMarks();
    container.querySelector(".outlineRow.dragging")?.classList.remove("dragging");
  });

  return {
    render,
    addBookmark,
    closeMenu,
    /** Forget selection/rename state (new document). */
    reset() {
      selectedId = null;
      renamingId = null;
      closeMenu();
    },
  };
}
