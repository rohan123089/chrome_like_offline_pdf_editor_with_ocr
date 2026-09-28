/**
 * Quick-open palette (Ctrl+P / Ctrl+K on Home): fuzzy search over every
 * pinned folder and Recent, matching pieces of the path ("cardio b3 ecg").
 */

import { el, iconSpan, tintStyle, snippetEl, hitPlace } from "./homeView.js";
import { rankFuzzy } from "./homeModel.js";

const RESULT_LIMIT = 60;
const THUMB_ROWS = 14;
const TEXT_SEARCH_MIN = 3;
const TEXT_SEARCH_DELAY_MS = 180;

/**
 * Item shape: { id, type: "file"|"folder"|"recent"|"hit", name, label, path, sub, boost?, isPdf?, isNote?, tint? }
 * "hit" items (found inside a file's text) also carry { page, segments, more, kind }.
 * @param {{
 *   getItems: () => object[],
 *   recentItems: () => object[],
 *   choose: (item: object, opts: { toBoard: boolean }) => void,
 *   thumbFor: (item: object) => Promise<{ url: string|null }|null>|null,
 *   peekThumb: (item: object) => ({ url: string|null }|null),
 *   searchText?: (query: string) => Promise<object[]>,
 * }} opts
 */
export function createQuickOpen(opts) {
  let items = [];
  let results = [];
  let nameResults = [];
  let active = 0;
  let open = false;
  let timer = 0;
  let textTimer = 0;
  let textToken = 0;
  let textPending = false;
  let returnFocus = null;

  const input = el("input", {
    type: "search",
    class: "homeQOInput",
    placeholder: "Jump to a file, a folder, or words inside — try “cardio b3 ecg”",
    "aria-label": "Jump to a file, a folder, or words inside files",
    autocomplete: "off",
    spellcheck: "false",
  });
  const list = el("div", { class: "homeQOList", role: "listbox" });
  const panel = el(
    "div",
    { class: "homeQOPanel", role: "dialog", "aria-modal": "true", "aria-label": "Quick open" },
    el("div", { class: "homeQOInputWrap" }, iconSpan("search", "homeQOSearchIco"), input),
    list,
    el("div", { class: "homeQOHint", text: "↑/↓ move · Enter open (at the page, for text hits) · Ctrl+Enter add to board · Esc close" }),
  );
  const overlay = el("div", { class: "homeQO hidden" }, panel);
  document.body.append(overlay);

  function isOpen() {
    return open;
  }

  function rowIcon(item) {
    if (item.type === "folder") {
      return el(
        "span",
        { class: "homeQOThumb folder", style: tintStyle(item.tint || item.name, item.tintStyle) },
        item.tintStyle?.emoji ? el("span", { class: "homeQOIco homeEmoji", text: item.tintStyle.emoji }) : iconSpan("folder", "homeQOIco"),
      );
    }
    if (item.isNote) return el("span", { class: "homeQOThumb note" }, iconSpan("note", "homeQOIco"));
    if (item.cloud) return el("span", { class: "homeQOThumb cloud" }, iconSpan("cloudDown", "homeQOIco"));
    const thumb = item.isPdf ? opts.peekThumb(item) : null;
    if (thumb?.url) return el("span", { class: "homeQOThumb loaded" }, el("img", { src: thumb.url, alt: "", draggable: "false" }));
    return el("span", { class: "homeQOThumb", dataset: { id: item.id } }, iconSpan(item.type === "recent" ? "clock" : "doc", "homeQOIco"));
  }

  function kindLabel(item) {
    if (item.type === "hit") return hitPlace(item.kind, item.page);
    return item.type === "folder" ? "Folder" : item.type === "recent" ? "Recent" : item.isNote ? "Note" : item.cloud ? "Drive" : "PDF";
  }

  function rowText(item) {
    if (item.type !== "hit") {
      return el(
        "span",
        { class: "homeQOText" },
        el("span", { class: "homeQOName", text: item.label || item.name }),
        el("span", { class: "homeQOSub", text: [item.sub || "", item.copies > 1 ? `${item.copies} copies` : ""].filter(Boolean).join(" · ") }),
      );
    }
    return el(
      "span",
      { class: "homeQOText" },
      el("span", { class: "homeQOName" }, item.label || item.name, el("span", { class: "homeQOWhere", text: ` — ${item.sub}` })),
      snippetEl(item.segments, "homeQOSnippet"),
    );
  }

  function renderResults() {
    const rows = [];
    results.forEach((item, i) => {
      if (item.type === "hit" && results[i - 1]?.type !== "hit") rows.push(el("div", { class: "homeQOHeading", text: "Inside files" }));
      rows.push(
        el(
          "button",
          {
            type: "button",
            class: `homeQORow${item.type === "hit" ? " hit" : ""}${i === active ? " active" : ""}`,
            role: "option",
            "aria-selected": i === active ? "true" : "false",
            dataset: { index: String(i) },
            tabindex: "-1",
          },
          rowIcon(item),
          rowText(item),
          el("span", { class: "homeQOKind", text: kindLabel(item) }, item.more > 0 ? el("span", { class: "homeQOMore", text: `+${item.more} more` }) : null),
        ),
      );
    });
    list.replaceChildren(...rows);
    if (textPending && !results.some((r) => r.type === "hit")) list.append(el("div", { class: "homeQOHeading pending", text: "Searching inside files…" }));
    if (!results.length && !textPending) {
      list.append(el("div", { class: "homeQOEmpty", text: input.value.trim() ? "No matches in your folders, their text, or Recent." : "Type to search every folder on Home — names and the text inside files." }));
    }
    results.slice(0, THUMB_ROWS).forEach((item) => {
      if (!item.isPdf || opts.peekThumb(item)?.url) return;
      opts.thumbFor(item)?.then((thumb) => {
        if (!open || !thumb?.url) return;
        const box = list.querySelector(`.homeQOThumb[data-id="${CSS.escape(item.id)}"]`);
        if (box) {
          box.replaceChildren(el("img", { src: thumb.url, alt: "", draggable: "false" }));
          box.classList.add("loaded");
        }
      });
    });
  }

  function setActive(i) {
    if (!results.length) return;
    active = Math.max(0, Math.min(results.length - 1, i));
    for (const row of list.querySelectorAll(".homeQORow")) {
      const on = Number(row.dataset.index) === active;
      row.classList.toggle("active", on);
      row.setAttribute("aria-selected", on ? "true" : "false");
      if (on) row.scrollIntoView({ block: "nearest" });
    }
  }

  function search() {
    const q = input.value.trim();
    nameResults = q ? rankFuzzy(items, q, RESULT_LIMIT) : opts.recentItems().slice(0, RESULT_LIMIT);
    results = nameResults;
    active = 0;
    queueTextSearch(q);
    renderResults();
  }

  /** Text hits arrive later; they go under the name matches without moving the selection. */
  function queueTextSearch(q) {
    clearTimeout(textTimer);
    const my = ++textToken;
    textPending = Boolean(opts.searchText) && q.length >= TEXT_SEARCH_MIN;
    if (!textPending) return;
    textTimer = setTimeout(() => {
      opts
        .searchText(q)
        .catch(() => [])
        .then((hits) => {
          if (my !== textToken || !open) return;
          textPending = false;
          const activeItem = results[active];
          results = [...nameResults, ...(hits || [])];
          active = Math.max(0, results.indexOf(activeItem));
          renderResults();
        });
    }, TEXT_SEARCH_DELAY_MS);
  }

  function show() {
    if (open) {
      input.select();
      return;
    }
    returnFocus = document.activeElement;
    items = opts.getItems();
    open = true;
    overlay.classList.remove("hidden");
    input.value = "";
    search();
    input.focus();
    if (overlay.animate && !(typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
      panel.animate([{ opacity: 0, transform: "translateY(-6px) scale(0.99)" }, { opacity: 1, transform: "none" }], { duration: 140, easing: "ease-out" });
    }
  }

  function hide({ restoreFocus = true } = {}) {
    if (!open) return;
    open = false;
    clearTimeout(timer);
    clearTimeout(textTimer);
    textToken += 1;
    textPending = false;
    overlay.classList.add("hidden");
    list.replaceChildren();
    items = [];
    results = [];
    nameResults = [];
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus?.({ preventScroll: true });
    returnFocus = null;
  }

  function choose(i, toBoard) {
    const item = results[i];
    if (!item) return;
    if (toBoard && !item.isPdf) return;
    hide({ restoreFocus: false });
    opts.choose(item, { toBoard });
  }

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      search();
    }, 50);
  });
  input.addEventListener("keydown", (event) => {
    const k = event.key;
    if (k === "ArrowDown" || k === "ArrowUp") {
      event.preventDefault();
      setActive(active + (k === "ArrowDown" ? 1 : -1));
    } else if (k === "PageDown" || k === "PageUp") {
      event.preventDefault();
      setActive(active + (k === "PageDown" ? 8 : -8));
    } else if (k === "Enter") {
      event.preventDefault();
      if (timer) {
        clearTimeout(timer);
        timer = 0;
        search();
      }
      choose(active, event.ctrlKey || event.metaKey);
    } else if (k === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide();
    }
  });
  list.addEventListener("pointermove", (event) => {
    const row = event.target.closest?.(".homeQORow");
    if (row && Number(row.dataset.index) !== active) setActive(Number(row.dataset.index));
  });
  list.addEventListener("click", (event) => {
    const row = event.target.closest?.(".homeQORow");
    if (row) choose(Number(row.dataset.index), event.ctrlKey || event.metaKey);
  });
  overlay.addEventListener("pointerdown", (event) => {
    if (event.target === overlay) hide();
  });
  document.addEventListener(
    "keydown",
    (event) => {
      if (!open) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && (event.key.toLowerCase() === "p" || event.key.toLowerCase() === "k")) {
        event.preventDefault();
        event.stopPropagation();
        input.select();
      }
    },
    true,
  );

  return { show, hide, isOpen };
}
