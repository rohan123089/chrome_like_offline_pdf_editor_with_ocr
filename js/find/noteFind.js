/**
 * Ctrl+F inside notes.
 * - createDomFind: a rendered note. Hits are CSS Custom Highlights (::highlight(find-hit) /
 *   ::highlight(find-current)), so the note's DOM is never touched.
 * - createTextareaFind: the note editor. A backdrop with the same font and wrapping sits behind
 *   the (transparent) textarea and carries the <mark>s.
 */

import { buildSearchText, findMatches, foldQuery, matchBounds } from "./findText.js";

const BLOCKS = "p,li,h1,h2,h3,h4,h5,h6,td,th,pre,blockquote,dt,dd,summary,figcaption,div,section,article,tr";
const HIT = "find-hit";
const CURRENT = "find-current";

function highlights() {
  return typeof CSS !== "undefined" && CSS.highlights && typeof Highlight === "function" ? CSS.highlights : null;
}

function scrollIntoBand(scroller, rect) {
  const sr = scroller.getBoundingClientRect();
  const margin = 40;
  if (rect.top >= sr.top + margin && rect.bottom <= sr.bottom - margin) return;
  scroller.scrollTop += rect.top - (sr.top + sr.height * 0.35);
}

/** @param {{ getRoot: () => HTMLElement | null, getScroller: () => HTMLElement | null }} opts */
export function createDomFind({ getRoot, getScroller }) {
  let ranges = [];
  let current = -1;

  function paint() {
    const hl = highlights();
    if (!hl) return;
    hl.set(HIT, new Highlight(...ranges));
    if (ranges[current]) hl.set(CURRENT, new Highlight(ranges[current]));
    else hl.delete(CURRENT);
  }

  function reveal() {
    const range = ranges[current];
    const scroller = getScroller();
    if (!range || !scroller) return;
    let el = range.startContainer.parentElement;
    while (el) {
      const closed = el.closest("details:not([open])");
      if (!closed) break;
      closed.open = true;
      el = closed.parentElement;
    }
    scrollIntoBand(scroller, range.getBoundingClientRect());
  }

  function run(query, report) {
    clear();
    const root = getRoot();
    const q = foldQuery(query);
    if (!root || !q) {
      report({ current: -1, total: 0 });
      return;
    }
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest("script,style,.katex-mathml,[hidden]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
    const blocks = nodes.map((n) => n.parentElement?.closest(BLOCKS));
    const search = buildSearchText(
      nodes.map((n) => n.data),
      (i) => blocks[i] !== blocks[i + 1],
    );
    for (const [s, e] of findMatches(search, q)) {
      const b = matchBounds(search, s, e);
      if (!b) continue;
      const range = document.createRange();
      range.setStart(nodes[b.startPiece], b.startOffset);
      range.setEnd(nodes[b.endPiece], Math.min(b.endOffset, nodes[b.endPiece].length));
      ranges.push(range);
    }
    const scroller = getScroller();
    const top = scroller ? scroller.getBoundingClientRect().top : 0;
    current = ranges.length ? Math.max(0, ranges.findIndex((r) => r.getBoundingClientRect().bottom >= top)) : -1;
    paint();
    reveal();
    report({ current, total: ranges.length });
  }

  function step(dir, report) {
    if (!ranges.length) return;
    current = (current + dir + ranges.length) % ranges.length;
    paint();
    reveal();
    report({ current, total: ranges.length });
  }

  function clear() {
    ranges = [];
    current = -1;
    const hl = highlights();
    hl?.delete(HIT);
    hl?.delete(CURRENT);
  }

  return { run, step, clear };
}

/** @param {{ textarea: HTMLTextAreaElement, backdrop: HTMLElement }} opts */
export function createTextareaFind({ textarea, backdrop }) {
  let hits = [];
  let current = -1;
  let query = "";
  let report = null;
  let rerunTimer = 0;

  function paint() {
    const text = textarea.value;
    const frag = document.createDocumentFragment();
    let at = 0;
    hits.forEach(([s, e], i) => {
      if (s > at) frag.append(text.slice(at, s));
      const mark = document.createElement("mark");
      if (i === current) mark.className = "current";
      mark.textContent = text.slice(s, e);
      frag.append(mark);
      at = e;
    });
    // A trailing newline needs a character after it to take up its line, as it does in the textarea.
    frag.append(`${text.slice(at)}\u200b`);
    backdrop.replaceChildren(frag);
    backdrop.hidden = !hits.length;
    backdrop.scrollTop = textarea.scrollTop;
  }

  function reveal() {
    const mark = backdrop.querySelector("mark.current");
    if (!mark) return;
    const top = mark.offsetTop;
    const view = textarea.clientHeight;
    if (top < textarea.scrollTop + 24 || top + mark.offsetHeight > textarea.scrollTop + view - 24) {
      textarea.scrollTop = Math.max(0, top - view * 0.35);
    }
    backdrop.scrollTop = textarea.scrollTop;
  }

  function search(keepNear) {
    const text = textarea.value;
    const s = buildSearchText([text]);
    const anchor = keepNear && hits[current] ? hits[current][0] : textarea.selectionStart;
    hits = findMatches(s, query)
      .map(([a, b]) => matchBounds(s, a, b))
      .filter(Boolean)
      .map((b) => [b.startOffset, b.endOffset]);
    current = hits.length ? Math.max(0, hits.findIndex(([a]) => a >= anchor)) : -1;
  }

  function run(q, rep) {
    report = rep;
    query = foldQuery(q);
    if (!query) {
      clear();
      rep({ current: -1, total: 0 });
      return;
    }
    search(false);
    paint();
    reveal();
    rep({ current, total: hits.length });
  }

  function step(dir, rep) {
    if (!hits.length) return;
    current = (current + dir + hits.length) % hits.length;
    paint();
    reveal();
    rep({ current, total: hits.length });
  }

  function clear() {
    clearTimeout(rerunTimer);
    hits = [];
    current = -1;
    query = "";
    backdrop.replaceChildren();
    backdrop.hidden = true;
  }

  /** The bar closed: leave the caret on the match, as Chrome does. */
  function close() {
    const hit = hits[current];
    report = null;
    if (!hit) return;
    textarea.focus({ preventScroll: true });
    textarea.setSelectionRange(hit[0], hit[1]);
  }

  textarea.addEventListener("scroll", () => {
    if (!backdrop.hidden) backdrop.scrollTop = textarea.scrollTop;
  });
  textarea.addEventListener("input", () => {
    if (!query || !report) return;
    clearTimeout(rerunTimer);
    rerunTimer = setTimeout(() => {
      search(true);
      paint();
      report?.({ current, total: hits.length });
    }, 150);
  });

  return { run, step, clear, close };
}

/**
 * The Markdown editor (CodeMirror). `editor` is noteEditor's `find` adapter: hits are drawn as
 * editor decorations and the caret follows the current one, so Live Preview reveals it.
 * @param {{ getEditor: () => { text: () => string, anchor: () => number, show: Function, select: Function, onChange: Function } | null }} opts
 */
export function createCodeMirrorFind({ getEditor }) {
  let hits = [];
  let current = -1;
  let query = "";
  let report = null;
  let rerunTimer = 0;
  const wired = new WeakSet();

  function search(editor, keepNear) {
    const s = buildSearchText([editor.text()]);
    const anchor = keepNear && hits[current] ? hits[current][0] : editor.anchor();
    hits = findMatches(s, query)
      .map(([a, b]) => matchBounds(s, a, b))
      .filter(Boolean)
      .map((b) => [b.startOffset, b.endOffset]);
    current = hits.length ? Math.max(0, hits.findIndex(([a]) => a >= anchor)) : -1;
  }

  function wire(editor) {
    if (wired.has(editor)) return;
    wired.add(editor);
    editor.onChange(() => {
      if (!query || !report) return;
      clearTimeout(rerunTimer);
      rerunTimer = setTimeout(() => {
        const ed = getEditor();
        if (!ed || !query) return;
        search(ed, true);
        ed.show(hits, current, { move: false });
        report?.({ current, total: hits.length });
      }, 150);
    });
  }

  function run(q, rep) {
    report = rep;
    query = foldQuery(q);
    const editor = getEditor();
    if (!query || !editor) {
      clear();
      rep({ current: -1, total: 0 });
      return;
    }
    wire(editor);
    search(editor, false);
    editor.show(hits, current);
    rep({ current, total: hits.length });
  }

  function step(dir, rep) {
    const editor = getEditor();
    if (!hits.length || !editor) return;
    current = (current + dir + hits.length) % hits.length;
    editor.show(hits, current);
    rep({ current, total: hits.length });
  }

  function clear() {
    clearTimeout(rerunTimer);
    hits = [];
    current = -1;
    query = "";
    getEditor()?.show([], -1);
  }

  /** The bar closed: leave the caret on the match, as Chrome does. */
  function close() {
    const hit = hits[current];
    const editor = getEditor();
    report = null;
    editor?.show([], -1);
    if (hit && editor) editor.select(hit[0], hit[1]);
  }

  return { run, step, clear, close };
}
