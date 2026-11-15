/**
 * Wikilink `[[note` autocomplete helpers (DOM-free filtering) and a caret palette
 * styled like the slash command list.
 */

const LIMIT = 12;

/** Basenames without `.md`; prefix matches first, then substring; case-insensitive; max 12. */
export function filterNoteSuggestions(query, names) {
  const q = String(query || "").trim().toLowerCase();
  const seen = new Set();
  const list = [];
  for (const raw of names || []) {
    const name = String(raw).replace(/\.md$/i, "");
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push(name);
  }
  if (!q) return list.slice(0, LIMIT);
  const prefix = [];
  const related = [];
  for (const name of list) {
    const lower = name.toLowerCase();
    if (lower.startsWith(q)) prefix.push(name);
    else if (lower.includes(q)) related.push(name);
  }
  return [...prefix, ...related].slice(0, LIMIT);
}

/**
 * When the caret is inside an unclosed `[[...`, return where the note name starts and its query.
 * Alias half (`[[note|alias`) is ignored for suggestions.
 */
export function wikilinkQueryAt(text, pos) {
  const source = String(text || "");
  if (!Number.isInteger(pos) || pos < 0 || pos > source.length) return null;
  const open = source.lastIndexOf("[[", pos);
  if (open < 0) return null;
  const close = source.indexOf("]]", open + 2);
  if (close >= 0 && close <= pos) return null;
  const inner = source.slice(open + 2, pos);
  if (inner.includes("|")) return null;
  return { from: open + 2, query: inner };
}

function makeElement(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "text") node.textContent = value;
    else if (value != null) node.setAttribute(key, value);
  }
  node.append(...children.filter(Boolean));
  return node;
}

/**
 * @param {{
 *   parent: HTMLElement,
 *   view: import("../../libs/codemirror/codemirror.mjs").EditorView,
 *   listNoteNames: () => string[] | Promise<string[]>,
 * }} opts
 */
export function createNoteWikilinkPalette({ parent, view, listNoteNames }) {
  const palette = makeElement("div", {
    class: "noteSlashPalette noteWikilinkPalette",
    role: "listbox",
    "aria-label": "Note links",
    hidden: "",
  });
  parent.append(palette);

  let token = null;
  let items = [];
  let index = 0;
  let dismissed = "";
  let positionFrame = 0;
  let namesCache = null;
  let namesPromise = null;

  const signature = (value) => (value ? `${value.from}:${value.to}:${value.query}` : "");

  function hide({ dismiss = false } = {}) {
    if (dismiss && token) dismissed = signature(token);
    token = null;
    items = [];
    index = 0;
    palette.hidden = true;
    palette.replaceChildren();
    cancelAnimationFrame(positionFrame);
    positionFrame = 0;
  }

  function position() {
    positionFrame = 0;
    if (palette.hidden || !token) return;
    const caret = view.coordsAtPos(token.to, -1);
    if (!caret) return hide();
    const hostRect = parent.getBoundingClientRect();
    const scrollRect = view.scrollDOM.getBoundingClientRect();
    const gap = 6;
    const pad = 6;
    const leftEdge = Math.max(hostRect.left, scrollRect.left) + pad;
    const rightEdge = Math.min(hostRect.right, scrollRect.right) - pad;
    const topEdge = Math.max(hostRect.top, scrollRect.top) + pad;
    const bottomEdge = Math.min(hostRect.bottom, scrollRect.bottom) - pad;
    const left = Math.max(leftEdge, Math.min(caret.left, rightEdge - palette.offsetWidth));
    const below = caret.bottom + gap;
    const top = below + palette.offsetHeight <= bottomEdge ? below : Math.max(topEdge, caret.top - palette.offsetHeight - gap);
    palette.style.left = `${Math.round(left - hostRect.left)}px`;
    palette.style.top = `${Math.round(top - hostRect.top)}px`;
  }

  function schedulePosition() {
    cancelAnimationFrame(positionFrame);
    positionFrame = requestAnimationFrame(position);
  }

  async function loadNames() {
    if (namesCache) return namesCache;
    if (!namesPromise) {
      namesPromise = Promise.resolve(listNoteNames?.() ?? []).then((value) => {
        namesCache = Array.isArray(value) ? value : [];
        return namesCache;
      });
    }
    return namesPromise;
  }

  function render() {
    palette.hidden = false;
    palette.replaceChildren(
      ...items.map((name, itemIndex) => {
        const button = makeElement(
          "button",
          {
            type: "button",
            class: `noteSlashItem${itemIndex === index ? " active" : ""}`,
            role: "option",
            "aria-selected": itemIndex === index ? "true" : "false",
          },
          makeElement("span", { class: "noteSlashName", text: name }),
          makeElement("span", { class: "noteSlashLabel", text: "Link to note" }),
          makeElement("span", { class: "noteSlashHint", text: `[[${name}]]` }),
        );
        button.addEventListener("mousedown", (event) => {
          event.preventDefault();
          pick(itemIndex);
        });
        return button;
      }),
    );
    schedulePosition();
  }

  async function update(nextView = view) {
    const selection = nextView.state.selection.main;
    const next =
      nextView.hasFocus && !nextView.state.readOnly && nextView.state.selection.ranges.length === 1 && selection.empty
        ? wikilinkQueryAt(nextView.state.doc.toString(), selection.head)
        : null;
    const withTo = next ? { ...next, to: selection.head } : null;
    const nextSignature = signature(withTo);
    if (!withTo || nextSignature === dismissed) return hide();
    if (nextSignature !== signature(token)) dismissed = "";
    const names = await loadNames();
    const matches = filterNoteSuggestions(withTo.query, names);
    if (!matches.length) return hide();
    token = withTo;
    items = matches;
    index = Math.min(index, items.length - 1);
    render();
  }

  function pick(itemIndex = index) {
    const name = items[itemIndex];
    const picked = token;
    if (!name || !picked) return false;
    hide();
    dismissed = "";
    view.dispatch({
      changes: { from: picked.from, to: picked.to, insert: name },
      selection: { anchor: picked.from + name.length },
      scrollIntoView: true,
      userEvent: "input.wikilink",
    });
    return true;
  }

  function onKeyDown(event) {
    if (palette.hidden || !items.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowDown" ? 1 : -1;
      index = (index + step + items.length) % items.length;
      render();
      palette.children[index]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      pick();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      hide({ dismiss: true });
    }
  }

  function onDocumentMouseDown(event) {
    if (!palette.hidden && !palette.contains(event.target)) hide({ dismiss: true });
  }

  view.dom.addEventListener("keydown", onKeyDown, true);
  view.scrollDOM.addEventListener("scroll", schedulePosition, { passive: true });
  window.addEventListener("resize", schedulePosition);
  document.addEventListener("mousedown", onDocumentMouseDown, true);

  return {
    update,
    close: () => hide({ dismiss: true }),
    invalidateNames() {
      namesCache = null;
      namesPromise = null;
    },
    destroy() {
      hide();
      view.dom.removeEventListener("keydown", onKeyDown, true);
      view.scrollDOM.removeEventListener("scroll", schedulePosition);
      window.removeEventListener("resize", schedulePosition);
      document.removeEventListener("mousedown", onDocumentMouseDown, true);
      palette.remove();
    },
  };
}