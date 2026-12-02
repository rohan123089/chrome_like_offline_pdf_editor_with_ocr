/**
 * Caret autocomplete for notes: `[[note` links and `#tags` (inline, or in the `tags:`
 * property). DOM-free matching helpers plus a caret palette styled like the slash command list.
 * Matching is typo tolerant: prefix, then word start / substring, then letters in order
 * ("crdio"), then small misspellings ("cardoi", "pharmocology").
 * `[[` also offers “New page” when the typed name does not already exist.
 */

import { fuzzyScore } from "../home/homeModel.js";
import { noteFilenameStem } from "../home/newNote.js";
import { filterTypeSuggestions, setNoteType, typeHint, typeQueryAt } from "./noteTypes.js";

const LIMIT = 12;

/**
 * Rank `names` for `query`: prefix matches first, then substring, then fuzzy (missing letters
 * or a small typo). Case-insensitive, deduped, max 12. `weight(name)` (e.g. use count) breaks
 * ties inside a tier.
 */
function rankNames(query, names, weight = () => 0) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return names.slice(0, LIMIT);
  const prefix = [];
  const related = [];
  const fuzzy = [];
  for (const name of names) {
    const lower = name.toLowerCase();
    if (lower.startsWith(q)) prefix.push(name);
    else if (lower.includes(q)) related.push(name);
    else {
      const s = fuzzyScore(q, name);
      if (s > 0) fuzzy.push({ name, s });
    }
  }
  const byWeight = (a, b) => weight(b) - weight(a);
  if (names.some((n) => weight(n))) {
    prefix.sort(byWeight);
    related.sort(byWeight);
  }
  fuzzy.sort((a, b) => b.s - a.s || weight(b.name) - weight(a.name));
  return [...prefix, ...related, ...fuzzy.map((f) => f.name)].slice(0, LIMIT);
}

/** Basenames without `.md`; prefix matches first, then substring, then fuzzy; case-insensitive; max 12. */
export function filterNoteSuggestions(query, names) {
  const seen = new Set();
  const list = [];
  for (const raw of names || []) {
    const name = String(raw).replace(/\.md$/i, "");
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push(name);
  }
  return rankNames(query, list);
}

/** Note-name half of a wikilink query (`Note#heading` → `Note`). */
export function wikilinkNameQuery(query) {
  return String(query || "").split(/[#^|]/, 1)[0];
}

/** Safe filename stem for a “New page” row, or "" when the query is empty/invalid. */
export function wikilinkCreateStem(query) {
  return noteFilenameStem(wikilinkNameQuery(query));
}

/**
 * Existing note matches plus an optional trailing `{ name, create: true }` row.
 * “New page” appears when the typed stem is non-empty and no vault note already has that name
 * (case-insensitive). Caps link rows so the create row still fits in the palette.
 * @returns {{ name: string, create: boolean }[]}
 */
export function noteLinkSuggestions(query, names) {
  const nameQuery = wikilinkNameQuery(query);
  const stem = wikilinkCreateStem(query);
  const seen = new Set();
  const list = [];
  for (const raw of names || []) {
    const name = String(raw).replace(/\.md$/i, "");
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    list.push(name);
  }
  const exact = Boolean(stem && seen.has(stem.toLowerCase()));
  const linkLimit = stem && !exact ? LIMIT - 1 : LIMIT;
  const links = rankNames(nameQuery.trim(), list)
    .slice(0, linkLimit)
    .map((name) => ({ name, create: false }));
  if (stem && !exact) links.push({ name: stem, create: true });
  return links;
}

/**
 * Tags for a `#` query. `tags` is `{ tag, count }[]` (or plain strings). Most-used first within
 * each tier; the exact tag already typed is left out (nothing to complete).
 */
export function filterTagSuggestions(query, tags) {
  const q = String(query || "").replace(/^#/, "");
  const counts = new Map();
  const list = [];
  for (const raw of tags || []) {
    const tag = String(typeof raw === "string" ? raw : raw?.tag || "").replace(/^#/, "").trim();
    const key = tag.toLowerCase();
    if (!tag || counts.has(key)) continue;
    counts.set(key, typeof raw === "string" ? 0 : Number(raw?.count) || 0);
    list.push(tag);
  }
  const weight = (t) => counts.get(t.toLowerCase()) || 0;
  const sorted = q ? list : [...list].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b));
  return rankNames(q, sorted, weight).filter((t) => t.toLowerCase() !== q.toLowerCase());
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
  if (inner.includes("|") || inner.includes("\n")) return null;
  return { from: open + 2, query: inner };
}

const TAG_CHAR = /[\p{L}\p{N}_/-]/u;
const TAG_START = /[\p{L}_]/u;

/** End of a leading `---` frontmatter block (index of its closing line start), or -1. */
function frontmatterEnd(source) {
  if (!/^---[ \t]*\n/.test(source)) return -1;
  const m = /\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(source.slice(3));
  return m ? m.index + 3 : -1;
}

/** Inside a ``` / ~~~ fence, or inside `inline code` on this line. */
function inCode(source, pos, lineStart) {
  let fenced = false;
  const re = /^[ \t]*(```|~~~)/gm;
  let m;
  while ((m = re.exec(source)) && m.index < lineStart) fenced = !fenced;
  if (fenced) return true;
  const before = source.slice(lineStart, pos);
  return (before.match(/`/g) || []).length % 2 === 1;
}

/**
 * When the caret ends a tag being typed, where it starts and what's typed so far.
 * - Inline: `#tag` after start-of-line, a space or `( , ;` (not in code, links, or a heading's `# `).
 * - Frontmatter: an item in `tags: [a, b` / `tags: a, b` / a `- item` under `tags:`.
 * @returns {{ from: number, query: string, where: "inline"|"frontmatter" } | null}
 */
export function tagQueryAt(text, pos) {
  const source = String(text || "");
  if (!Number.isInteger(pos) || pos < 0 || pos > source.length) return null;
  let start = pos;
  while (start > 0 && TAG_CHAR.test(source[start - 1])) start -= 1;
  const query = source.slice(start, pos);
  if (query && !TAG_START.test(query[0])) return null;
  if (pos < source.length && TAG_CHAR.test(source[pos])) return null; // caret mid-word
  const lineStart = source.lastIndexOf("\n", pos - 1) + 1;
  const fmEnd = frontmatterEnd(source);

  if (fmEnd >= 0 && pos <= fmEnd && pos > 3) {
    const hashed = source[start - 1] === "#";
    const from = start;
    const tokenStart = hashed ? start - 1 : start;
    const line = source.slice(lineStart, pos);
    const lineHead = source.slice(lineStart, tokenStart);
    // `tags: a, b` / `tags: [a, b`: the token must come after the colon.
    if (/^tags?\s*:/i.test(line) && lineHead.includes(":")) return { from, query, where: "frontmatter" };
    if (/^\s*-\s+$/.test(lineHead)) {
      // A list item: the closest key above it must be `tags:`.
      const above = source.slice(0, lineStart).split("\n").reverse();
      for (const l of above) {
        if (/^\s*-\s/.test(l) || !l.trim()) continue;
        return /^tags?\s*:\s*$/i.test(l) ? { from, query, where: "frontmatter" } : null;
      }
    }
    return null;
  }

  if (source[start - 1] !== "#") return null;
  const hash = start - 1;
  const prev = hash > 0 ? source[hash - 1] : "\n";
  if (!/[\s(,;]/.test(prev)) return null;
  if (hash === lineStart && !query) return null; // probably starting a heading
  if (wikilinkQueryAt(source, pos)) return null;
  if (inCode(source, pos, lineStart)) return null;
  return { from: start, query, where: "inline" };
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
 * Generic caret palette: finds a token at the caret (`queryAt`), matches items (`filter`), and
 * replaces the token with the pick. Arrow keys move, Enter/Tab pick, Escape dismisses.
 * @param {{
 *   parent: HTMLElement,
 *   view: import("../../libs/codemirror/codemirror.mjs").EditorView,
 *   className: string,
 *   ariaLabel: string,
 *   queryAt: (text: string, pos: number) => ({ from: number, query: string } | null),
 *   load: () => any[] | Promise<any[]>,
 *   filter: (query: string, data: any[]) => any[],
 *   describe: (item: any) => { name?: string, label: string, hint: string },
 *   userEvent: string,
 *   cacheMs?: number,
 *   onPick?: (view, token, item) => void,
 * }} opts
 */
/** How far before the caret token detection may look. Far cheaper than doc.toString() on big notes. */
const CARET_LOOKBACK = 16000;

/** Run a pos-based queryAt on a caret window and map `from` back to document coordinates. */
function queryAtCaret(queryAt, state, head) {
  const from = Math.max(0, head - CARET_LOOKBACK);
  const text = state.sliceDoc(from, head);
  const hit = queryAt(text, text.length);
  if (!hit) return null;
  return { ...hit, from: hit.from + from };
}

function createCaretPalette({ parent, view, className, ariaLabel, queryAt, load, filter, describe, userEvent, cacheMs = 0, onPick = null }) {
  const palette = makeElement("div", { class: `noteSlashPalette ${className}`, role: "listbox", "aria-label": ariaLabel, hidden: "" });
  parent.append(palette);

  let token = null;
  let items = [];
  let index = 0;
  let dismissed = "";
  let positionFrame = 0;
  let cache = null;
  let cacheAt = 0;
  let pending = null;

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

  async function loadData() {
    if (cache && (!cacheMs || Date.now() - cacheAt < cacheMs)) return cache;
    if (!pending) {
      pending = Promise.resolve()
        .then(() => load?.() ?? [])
        .catch(() => [])
        .then((value) => {
          cache = Array.isArray(value) ? value : [];
          cacheAt = Date.now();
          pending = null;
          return cache;
        });
    }
    return cache || pending;
  }

  function render() {
    palette.hidden = false;
    palette.replaceChildren(
      ...items.map((item, itemIndex) => {
        const { name, label, hint } = describe(item);
        const displayName = name ?? (typeof item === "string" ? item : item?.name != null ? String(item.name) : String(item));
        const button = makeElement(
          "button",
          {
            type: "button",
            class: `noteSlashItem${itemIndex === index ? " active" : ""}${item?.create ? " is-create" : ""}`,
            role: "option",
            "aria-selected": itemIndex === index ? "true" : "false",
          },
          makeElement("span", { class: "noteSlashName", text: displayName }),
          makeElement("span", { class: "noteSlashLabel", text: label }),
          makeElement("span", { class: "noteSlashHint", text: hint }),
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
        ? queryAtCaret(queryAt, nextView.state, selection.head)
        : null;
    const withTo = next ? { ...next, to: selection.head } : null;
    const nextSignature = signature(withTo);
    if (!withTo || nextSignature === dismissed) return hide();
    if (nextSignature !== signature(token)) dismissed = "";
    const data = await loadData();
    // The caret may have moved while loading.
    const now = nextView.state.selection.main;
    if (!now.empty || now.head !== withTo.to) return;
    const matches = filter(withTo.query, data);
    if (!matches.length) return hide();
    token = withTo;
    items = matches;
    index = Math.min(index, items.length - 1);
    render();
  }

  function pick(itemIndex = index) {
    const item = items[itemIndex];
    const picked = token;
    if (item == null || !picked) return false;
    hide();
    dismissed = "";
    if (onPick) {
      onPick(view, picked, item);
      return true;
    }
    const insert = typeof item === "string" ? item : String(item?.name ?? "");
    view.dispatch({
      changes: { from: picked.from, to: picked.to, insert },
      selection: { anchor: picked.from + insert.length },
      scrollIntoView: true,
      userEvent,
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
    isOpen: () => !palette.hidden,
    close: () => hide({ dismiss: true }),
    invalidate() {
      cache = null;
      pending = null;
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

/**
 * @param {{
 *   parent: HTMLElement,
 *   view: import("../../libs/codemirror/codemirror.mjs").EditorView,
 *   listNoteNames: () => string[] | Promise<string[]>,
 *   onCreateNote?: (name: string) => void | Promise<void>,
 * }} opts
 */
export function createNoteWikilinkPalette({ parent, view, listNoteNames, onCreateNote = null }) {
  const palette = createCaretPalette({
    parent,
    view,
    className: "noteWikilinkPalette",
    ariaLabel: "Note links",
    queryAt: wikilinkQueryAt,
    load: () => listNoteNames?.() ?? [],
    filter: noteLinkSuggestions,
    describe: (item) =>
      item?.create
        ? { name: item.name, label: "New page", hint: `Create [[${item.name}]]` }
        : { name: item?.name ?? item, label: "Link to note", hint: `[[${item?.name ?? item}]]` },
    userEvent: "input.wikilink",
    onPick: (v, picked, item) => {
      const name = String(item?.name ?? item ?? "");
      if (!name) return;
      v.dispatch({
        changes: { from: picked.from, to: picked.to, insert: name },
        selection: { anchor: picked.from + name.length },
        scrollIntoView: true,
        userEvent: "input.wikilink",
      });
      if (item?.create && onCreateNote) {
        void Promise.resolve(onCreateNote(name)).catch(() => {});
      }
    },
  });
  return { ...palette, invalidateNames: palette.invalidate };
}

/**
 * `#tag` and `tags:` property autocomplete from tags already used in the vault.
 * @param {{
 *   parent: HTMLElement,
 *   view: import("../../libs/codemirror/codemirror.mjs").EditorView,
 *   listTags: () => ({ tag: string, count: number }[] | string[] | Promise<any>),
 * }} opts
 */
export function createNoteTagPalette({ parent, view, listTags }) {
  return createCaretPalette({
    parent,
    view,
    className: "noteTagPalette",
    ariaLabel: "Tags",
    queryAt: tagQueryAt,
    load: () => listTags?.() ?? [],
    filter: filterTagSuggestions,
    describe: (tag) => ({ label: "Tag", hint: `#${tag}` }),
    userEvent: "input.tag",
    cacheMs: 60_000, // new tags from other notes show up within a minute
  });
}

/** The smallest single change turning `a` into `b` (common start and end kept). */
function minimalChange(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}

/**
 * `type:` autocomplete in the properties block: built-in note types plus the ones your notes use.
 * Picking one also keeps the `type/<value>` tag in step.
 * @param {{
 *   parent: HTMLElement,
 *   view: import("../../libs/codemirror/codemirror.mjs").EditorView,
 *   listTypes?: () => ({ type: string, count: number }[] | Promise<{ type: string, count: number }[]>),
 * }} opts
 */
export function createNoteTypePalette({ parent, view, listTypes }) {
  return createCaretPalette({
    parent,
    view,
    className: "noteTypePalette",
    ariaLabel: "Note types",
    queryAt: typeQueryAt,
    load: () => listTypes?.() ?? [],
    filter: filterTypeSuggestions,
    describe: (type) => ({ label: typeHint(type), hint: `type: ${type}` }),
    userEvent: "input.type-property",
    cacheMs: 60_000,
    onPick: (v, _picked, type) => {
      const doc = v.state.doc.toString();
      const next = setNoteType(doc, type);
      v.dispatch({
        changes: minimalChange(doc, next.text),
        selection: { anchor: next.caret },
        scrollIntoView: true,
        userEvent: "input.type-property",
      });
    },
  });
}
