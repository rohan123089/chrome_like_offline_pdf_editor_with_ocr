/**
 * Right-click "Look up" on a word or short selection in a PDF page or a note:
 * an offline dictionary definition plus the top notes/PDFs in your vault that mention it.
 */
import { appDictionary, normalizeTerm } from "./dictionary.js";

/** Where right-click lookup applies: PDF pages, rendered notes, the Markdown editor. */
const SCOPE = ".pageShell, .noteBody, .noteCmHost .cm-content";
/** Inside a scope but not plain text: annotations, their toolbars, and form fields keep their own right-click. */
const SKIP = ".ann, .annMini, input, textarea, [contenteditable='true']";
const MAX_TERM_CHARS = 60;
const MAX_TERM_WORDS = 5;
const MAX_NOTES = 5;

const baseName = (p) =>
  String(p || "")
    .split(/[\\/]/)
    .pop()
    .replace(/\.(md|markdown|txt|pdf)$/i, "");
const samePath = (a, b) => Boolean(a && b) && String(a).replace(/\\/g, "/").toLowerCase() === String(b).replace(/\\/g, "/").toLowerCase();

/**
 * One row per document, best-matching passage first; a document whose title is the word
 * ranks above ones that only mention it. The open document is left out.
 * @param {{ path: string, title?: string, heading?: string, page?: number, kind?: string, snippet?: string, score?: number }[]} hits
 */
export function rankNoteHits(hits, term, { exclude = "", limit = MAX_NOTES } = {}) {
  const t = normalizeTerm(term);
  const byPath = new Map();
  for (const h of hits || []) {
    if (!h?.path || samePath(h.path, exclude)) continue;
    const title = h.title || baseName(h.path);
    const tl = normalizeTerm(title);
    const titleBoost = tl === t ? 1000 : tl.includes(t) ? 100 : 0;
    const headingBoost = normalizeTerm(h.heading || "").includes(t) ? 10 : 0;
    // The index labels passages; one that defines the word is the best place to land.
    const defBoost = h.kind === "definition" ? 50 : 0;
    const score = (h.score || 0) + titleBoost + headingBoost + defBoost;
    const prev = byPath.get(h.path);
    if (prev) {
      prev.mentions++;
      if (score <= prev.score) continue;
    }
    byPath.set(h.path, {
      path: h.path,
      title,
      heading: h.heading || "",
      page: Number(h.page) || 0,
      kind: /\.pdf$/i.test(h.path) ? "pdf" : "md",
      snippet: h.snippet || "",
      score,
      mentions: prev ? prev.mentions : 1,
    });
  }
  return [...byPath.values()].sort((a, b) => b.score - a.score || b.mentions - a.mentions).slice(0, limit);
}

/** The selected text if the click landed on the selection, else the word under the pointer. */
export function termAt(event) {
  const sel = window.getSelection?.();
  if (sel && !sel.isCollapsed && sel.rangeCount) {
    const range = sel.getRangeAt(0);
    const onSelection = [...range.getClientRects()].some(
      (r) => event.clientX >= r.left - 2 && event.clientX <= r.right + 2 && event.clientY >= r.top - 2 && event.clientY <= r.bottom + 2,
    );
    if (onSelection) return { text: sel.toString(), fromSelection: true };
  }
  const target = event.target instanceof Element ? event.target : event.target?.parentElement;
  const shell = target?.closest?.(".pageShell");
  const at = shell ? textLayerCaret(shell, event.clientX, event.clientY) : caretAt(event.clientX, event.clientY);
  if (!at) return null;
  const text = at.node.textContent || "";
  let start = at.offset;
  let end = at.offset;
  const isWord = (ch) => /[\p{L}\p{N}'’-]/u.test(ch || "");
  while (start > 0 && isWord(text[start - 1])) start--;
  while (end < text.length && isWord(text[end])) end++;
  const word = text.slice(start, end);
  return word.trim() ? { text: word, fromSelection: false } : null;
}

function caretAt(x, y) {
  const caret = document.caretRangeFromPoint?.(x, y);
  const node = caret?.startContainer;
  return node?.nodeType === Node.TEXT_NODE ? { node, offset: caret.startOffset } : null;
}

const inRect = (r, x, y) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/**
 * On a PDF page the text layer sits under the annotation overlay with pointer-events off,
 * so hit-testing never reaches it: find the text span and character under the point by geometry.
 */
function textLayerCaret(shell, x, y) {
  const layer = shell.querySelector(".textLayer");
  if (!layer) return null;
  for (const span of layer.querySelectorAll("span")) {
    if (!inRect(span.getBoundingClientRect(), x, y)) continue;
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        if ([...range.getClientRects()].some((r) => inRect(r, x, y))) return { node, offset: i };
      }
    }
  }
  return null;
}

function usableTerm(raw) {
  const term = normalizeTerm(raw);
  if (!term || term.length > MAX_TERM_CHARS || term.split(" ").length > MAX_TERM_WORDS) return "";
  return /\p{L}/u.test(term) ? term : "";
}

function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
}

/** Snippet text with each word of the term wrapped in <mark>. */
function marked(text, term) {
  const words = normalizeTerm(term)
    .split(" ")
    .filter((w) => w.length > 1)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return [document.createTextNode(text)];
  const re = new RegExp(`(${words.join("|")})`, "gi");
  return String(text)
    .split(re)
    .map((part, i) => (i % 2 ? h("mark", { text: part }) : document.createTextNode(part)));
}

/**
 * @param {{
 *   search: (term: string) => Promise<any[]>,      // vault hits (path, title, heading, page, kind, snippet, score)
 *   openHit: (hit: { path: string, page: number, heading: string, kind: string, term: string }) => void,
 *   showMenu: (point: { x: number, y: number }, items: any[]) => void,   // home/homeView.js showMenu
 *   currentPath?: () => string,
 *   dictionary?: { define: (term: string) => Promise<any> },
 *   root?: Document,
 * }} deps
 */
export function createWordLookup(deps) {
  const dictionary = deps.dictionary || appDictionary();
  let pop = null;
  let token = 0;

  function close() {
    pop?.cleanup?.();
    pop?.remove();
    pop = null;
    token++;
  }

  function place(node, point) {
    const r = node.getBoundingClientRect();
    const pad = 8;
    let left = point.x + 4;
    let top = point.y + 8;
    if (left + r.width > window.innerWidth - pad) left = Math.max(pad, window.innerWidth - r.width - pad);
    if (top + r.height > window.innerHeight - pad) top = Math.max(pad, point.y - r.height - 8);
    node.style.left = `${left}px`;
    node.style.top = `${top}px`;
  }

  function definitionView(def, term) {
    if (!def) {
      return h("p", { class: "lookupEmpty", text: `No dictionary entry for “${term}”.` });
    }
    const SHOWN = 3;
    const list = h("ol", { class: "lookupSenses" });
    def.senses.forEach((s, i) => {
      list.append(
        h(
          "li",
          { class: "lookupSense", hidden: i >= SHOWN },
          h("span", { class: "lookupPos", text: s.pos }),
          " ",
          h("span", { class: "lookupDef", text: s.def }),
          s.example ? h("span", { class: "lookupEx", text: ` “${s.example}”` }) : null,
          s.synonyms?.length ? h("span", { class: "lookupSyn", text: ` · ${s.synonyms.join(", ")}` }) : null,
        ),
      );
    });
    const more =
      def.senses.length > SHOWN
        ? h("button", {
            type: "button",
            class: "lookupMore",
            text: `${def.senses.length - SHOWN} more meaning${def.senses.length - SHOWN === 1 ? "" : "s"}`,
            onclick: (e) => {
              list.querySelectorAll("li[hidden]").forEach((li) => (li.hidden = false));
              e.currentTarget.remove();
            },
          })
        : null;
    const base = def.word !== def.asked ? h("p", { class: "lookupBase", text: `Showing “${def.word}”` }) : null;
    return h("div", {}, base, list, more);
  }

  function notesView(notes, term) {
    if (!notes.length) return h("p", { class: "lookupEmpty", text: `None of your notes mention “${term}”.` });
    return h(
      "ul",
      { class: "lookupNotes" },
      notes.map((n) =>
        h(
          "li",
          {},
          h(
            "button",
            {
              type: "button",
              class: "lookupNote",
              title: n.path,
              onclick: () => {
                close();
                deps.openHit({ path: n.path, page: n.page, heading: n.heading, kind: n.kind, term });
              },
            },
            h(
              "span",
              { class: "lookupNoteHead" },
              h("span", { class: `lookupKind lookupKind-${n.kind === "pdf" ? "pdf" : "md"}`, text: n.kind === "pdf" ? "PDF" : "Note" }),
              h("span", { class: "lookupNoteTitle", text: n.title }),
              n.kind === "pdf" && n.page ? h("span", { class: "lookupNoteWhere", text: `p. ${n.page}` }) : null,
              n.kind !== "pdf" && n.heading && normalizeTerm(n.heading) !== normalizeTerm(n.title)
                ? h("span", { class: "lookupNoteWhere", text: `› ${n.heading}` })
                : null,
            ),
            n.snippet ? h("span", { class: "lookupSnippet" }, marked(n.snippet, term)) : null,
          ),
        ),
      ),
    );
  }

  async function findNotes(term, def) {
    const exclude = deps.currentPath?.() || "";
    let hits = await deps.search(term);
    // "mitochondria" won't prefix-match "mitochondrion": also search the dictionary's base form.
    if (def?.word && def.word !== term && rankNoteHits(hits, term, { exclude }).length < MAX_NOTES) {
      hits = [...hits, ...(await deps.search(def.word).catch(() => []))];
    }
    return rankNoteHits(hits, term, { exclude });
  }

  /** Show the lookup card for `raw` near `point`. */
  async function open(raw, point) {
    const term = usableTerm(raw);
    if (!term) return;
    close();
    const my = ++token;
    const defBox = h("div", { class: "lookupBody" }, h("p", { class: "lookupLoading", text: "Looking up…" }));
    const notesBox = h("div", { class: "lookupBody" }, h("p", { class: "lookupLoading", text: "Searching your notes…" }));
    const card = h(
      "div",
      { class: "lookupCard", role: "dialog", "aria-label": `Look up ${term}` },
      h(
        "header",
        { class: "lookupHead" },
        h("b", { class: "lookupTerm", text: term }),
        h("button", { type: "button", class: "lookupClose", "aria-label": "Close", title: "Close (Esc)", text: "×", onclick: close }),
      ),
      h("section", { class: "lookupSection" }, h("h4", { text: "Dictionary" }), defBox),
      h("section", { class: "lookupSection" }, h("h4", { text: "In your notes" }), notesBox),
    );
    document.body.append(card);
    place(card, point);
    const onDown = (e) => {
      if (!card.contains(e.target)) close();
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("mousedown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    card.cleanup = () => {
      document.removeEventListener("mousedown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
    pop = card;

    const def = await dictionary.define(term).catch(() => null);
    if (my !== token) return;
    defBox.replaceChildren(definitionView(def, term));
    place(card, point);
    try {
      const notes = await findNotes(term, def);
      if (my !== token) return;
      notesBox.replaceChildren(notesView(notes, term));
    } catch {
      if (my !== token) return;
      notesBox.replaceChildren(h("p", { class: "lookupEmpty", text: "Notes search isn't ready yet — try again in a moment." }));
    }
    place(card, point);
  }

  function onContextMenu(event) {
    if (event.defaultPrevented || event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : event.target?.parentElement;
    if (!target?.closest?.(SCOPE)) return;
    // CodeMirror's content element is contenteditable itself, so only skip editable bits outside it.
    const skip = target.closest(SKIP);
    if (skip && !skip.matches(".cm-content") && !skip.closest(".cm-content")) return;
    const found = termAt(event);
    const term = usableTerm(found?.text);
    if (!term) return;
    event.preventDefault();
    const point = { x: event.clientX, y: event.clientY };
    const shown = term.length > 28 ? `${term.slice(0, 27)}…` : term;
    deps.showMenu(point, [
      { label: `Look up “${shown}”`, icon: "search", onClick: () => open(term, point) },
      found.fromSelection
        ? {
            label: "Copy",
            icon: "note",
            hint: "Ctrl+C",
            onClick: () => navigator.clipboard?.writeText(found.text).catch(() => {}),
          }
        : null,
    ].filter(Boolean));
  }

  function install(root = deps.root || document) {
    root.addEventListener("contextmenu", onContextMenu);
    return () => root.removeEventListener("contextmenu", onContextMenu);
  }

  return { install, open, close };
}
