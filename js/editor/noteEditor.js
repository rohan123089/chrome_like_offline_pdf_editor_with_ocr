/**
 * The Markdown note editor: CodeMirror over the note's exact text, with Obsidian syntax, the
 * Live / Word / Source display levels, a formatting toolbar and Obsidian's hotkeys.
 * noteView.js owns loading, saving and conflicts; this only edits text.
 */

import {
  Annotation,
  Compartment,
  Decoration,
  EditorSelection,
  EditorState,
  EditorView,
  Prec,
  StateEffect,
  StateField,
  Transaction,
  defaultKeymap,
  drawSelection,
  history,
  historyKeymap,
  indentLess,
  indentMore,
  indentUnit,
  keymap,
  yCollab,
  yUndoManagerKeymap,
} from "../../libs/codemirror/codemirror.mjs";
import { proofExtensions } from "./proofEditor.js";
import { obsidianLanguage } from "./obsidianSyntax.js";
import { livePreview, previewLevel, setPreviewLevel } from "./livePreview.js";
import { createNoteSlashPalette } from "./noteSlash.js";
import { createNoteTagPalette, createNoteTypePalette, createNoteWikilinkPalette } from "./wikilinkComplete.js";
import { currentNoteType, setNoteType } from "./noteTypes.js";
import { replaceYText } from "../syncKit/yTextReplace.js";
import {
  continueMarkup,
  demoteHeading,
  insertCallout,
  insertLink,
  insertWikilink,
  parsePrefix,
  promoteHeading,
  setHeading,
  toggleCode,
  toggleList,
  toggleTask,
  toggleWrap,
} from "./mdCommands.js";

/** Marks changes that came from outside (the file changed on disk), so they aren't edits to save. */
const external = Annotation.define();

const setFindHits = StateEffect.define();
const findField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    for (const e of tr.effects) if (e.is(setFindHits)) value = e.value;
    return value;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const hitMark = Decoration.mark({ class: "cm-find-hit" });
const currentMark = Decoration.mark({ class: "cm-find-hit cm-find-current" });

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") node.textContent = v;
    else if (v != null) node.setAttribute(k, v);
  }
  node.append(...children.filter(Boolean));
  return node;
}

const TOOLBAR = [
  { id: "bold", label: "B", title: "Bold (Ctrl+B)", run: (t, s) => toggleWrap(t, s, "**") },
  { id: "italic", label: "I", title: "Italic (Ctrl+I)", run: (t, s) => toggleWrap(t, s, "*") },
  { id: "strike", label: "S", title: "Strikethrough", run: (t, s) => toggleWrap(t, s, "~~") },
  { id: "highlight", label: "H", title: "Highlight, ==text== (Ctrl+Shift+H)", run: (t, s) => toggleWrap(t, s, "==") },
  { id: "heading" },
  { sep: true },
  { id: "bullets", label: "•", title: "Bulleted list", run: (t, s) => toggleList(t, s, "bullet") },
  { id: "numbered", label: "1.", title: "Numbered list", run: (t, s) => toggleList(t, s, "numbered") },
  { id: "task", label: "☐", title: "Task list (Ctrl+L ticks a task)", run: (t, s) => toggleList(t, s, "task") },
  { id: "quote", label: "❝", title: "Quote", run: (t, s) => toggleList(t, s, "quote") },
  { id: "callout", label: "ⓘ", title: "Callout, > [!note]", run: (t, s) => insertCallout(t, s) },
  { sep: true },
  { id: "link", label: "Link", title: "Link (Ctrl+K)", run: insertLink },
  { id: "wikilink", label: "[[ ]]", title: "Link to a note, [[Note]]", run: insertWikilink },
  { id: "code", label: "</>", title: "Code", run: toggleCode },
];

/**
 * @param {{
 *   parent: HTMLElement,
 *   text?: string,
 *   level?: "source"|"live"|"word",
 *   readOnly?: boolean,
 *   hooks?: { loadImage?: Function, loadNote?: Function },
 *   onChange?: (text: string) => void,
 *   onDirty?: () => void,
 *   onFollow?: (link: { wikilink?: string, subpath?: string, href?: string }, newWindow: boolean) => void,
 *   listNoteNames?: () => string[] | Promise<string[]>,
 *   listTags?: () => ({ tag: string, count: number }[] | Promise<{ tag: string, count: number }[]>),
 *   listTypes?: () => ({ type: string, count: number }[] | Promise<{ type: string, count: number }[]>),
 *   onCreateWikilinkNote?: (name: string) => void | Promise<void>,
 *   onSplitHeading?: (headingOffset: number) => void | Promise<void>,
 *   collab?: { ytext: import("yjs").Text, awareness: object, undoManager: object } | null,
 * }} opts
 */
export function createNoteEditor(opts) {
  const listNoteNames = opts.listNoteNames ?? (() => []);
  const listTags = opts.listTags ?? (() => []);
  const listTypes = opts.listTypes ?? (() => []);
  const onCreateWikilinkNote = opts.onCreateWikilinkNote || null;
  const onSplitHeading = opts.onSplitHeading || null;
  let collab = opts.collab || null;
  const lp = livePreview(opts.hooks || {});
  const readOnlyConf = new Compartment();
  const spellConf = new Compartment();
  const collabConf = new Compartment();
  const docListeners = new Set();
  let view = null;
  let slashPalette = null;
  let wikilinkPalette = null;
  let tagPalette = null;
  let typePalette = null;
  let selectionToolbarFrame = 0;
  let changeRaf = 0;
  let pendingChangeView = null;

  function flushPendingChange() {
    if (changeRaf) {
      cancelAnimationFrame(changeRaf);
      changeRaf = 0;
    }
    const v = pendingChangeView || view;
    pendingChangeView = null;
    if (v) opts.onChange?.(v.state.doc.toString());
  }

  function apply(fn, ...args) {
    if (!view || view.state.readOnly) return true;
    const { from, to } = view.state.selection.main;
    const res = fn(view.state.doc.toString(), { from, to }, ...args);
    if (res) {
      view.dispatch({
        changes: res.changes,
        selection: EditorSelection.single(res.selection.anchor, res.selection.head),
        scrollIntoView: true,
        userEvent: "input.format",
      });
    }
    view.focus();
    return true;
  }

  function runSlash(command, token) {
    if (!view || view.state.readOnly) return;
    view.dispatch({
      changes: { from: token.from, to: token.to, insert: "" },
      selection: { anchor: token.from },
      scrollIntoView: true,
      userEvent: "input.slash",
    });
    if (command.action === "heading") apply(setHeading, command.value);
    else if (command.action === "list") apply(toggleList, command.value);
    else if (command.action === "link") apply(insertLink);
    else if (command.action === "wikilink") apply(insertWikilink);
    else if (command.action === "callout") apply(insertCallout);
    else if (command.action === "code") apply(toggleCode);
    else if (command.action === "promote") apply(promoteHeading);
    else if (command.action === "demote") apply(demoteHeading);
    else if (command.action === "note-type") {
      // Put the caret on `type:` (adding the properties block if needed); the type list opens there.
      const doc = view.state.doc.toString();
      const current = currentNoteType(doc);
      const next = setNoteType(doc, current);
      view.dispatch({ changes: { from: 0, to: doc.length, insert: next.text }, selection: { anchor: next.caret }, scrollIntoView: true, userEvent: "input.type-property" });
      view.focus();
    }
    else if (command.action === "split-heading") {
      const offset = view.state.doc.lineAt(view.state.selection.main.head).from;
      void Promise.resolve(onSplitHeading?.(offset));
    }
  }

  function requestSplitHeading() {
    if (!view || view.state.readOnly || !onSplitHeading) return;
    const offset = view.state.doc.lineAt(view.state.selection.main.head).from;
    void Promise.resolve(onSplitHeading(offset));
  }

  function enter(v) {
    if (v.state.readOnly || v.state.selection.ranges.length > 1 || !v.state.selection.main.empty) return false;
    const res = continueMarkup(v.state.doc.toString(), v.state.selection.main.head);
    if (!res) return false;
    v.dispatch({ changes: res.changes, selection: { anchor: res.selection.anchor }, scrollIntoView: true, userEvent: "input" });
    return true;
  }

  function tab(v) {
    if (v.state.readOnly) return false;
    const line = v.state.doc.lineAt(v.state.selection.main.head);
    const p = parsePrefix(line.text);
    if (!v.state.selection.main.empty || p.bullet || p.num != null) return indentMore(v);
    v.dispatch(v.state.replaceSelection("\t"), { userEvent: "input" });
    return true;
  }

  /** Word mode: Backspace/Delete next to hidden markup removes the next visible character instead. */
  function deleteVisible(v, forward) {
    if (previewLevel(v.state) !== "word" || v.state.readOnly) return false;
    const r = v.state.selection.main;
    if (!r.empty || v.state.selection.ranges.length > 1) return false;
    const hidden = lp.hiddenRanges(v.state);
    let pos = r.head;
    for (let moved = true; moved; ) {
      moved = false;
      hidden.between(Math.max(0, pos - 1), Math.min(v.state.doc.length, pos + 1), (from, to) => {
        if (forward ? from === pos && to > pos : to === pos && from < pos) {
          pos = forward ? to : from;
          moved = true;
          return false;
        }
        return undefined;
      });
    }
    if (pos === r.head) return false;
    const doc = v.state.doc;
    if (forward ? pos >= doc.length : pos <= 0) return true;
    let a = forward ? pos : pos - 1;
    let b = forward ? pos + 1 : pos;
    const code = doc.sliceString(a, a + 1).charCodeAt(0);
    if (!forward && code >= 0xdc00 && code < 0xe000 && a > 0) a -= 1;
    if (forward && code >= 0xd800 && code < 0xdc00) b += 1;
    v.dispatch({ changes: { from: a, to: b }, selection: { anchor: a }, scrollIntoView: true, userEvent: forward ? "delete.forward" : "delete.backward" });
    return true;
  }

  const hotkeys = Prec.high(
    keymap.of([
      { key: "Mod-b", run: () => apply(toggleWrap, "**") },
      { key: "Mod-i", run: () => apply(toggleWrap, "*") },
      { key: "Mod-k", run: () => apply(insertLink) },
      { key: "Mod-l", run: () => apply(toggleTask) },
      { key: "Mod-Shift-h", run: () => apply(toggleWrap, "==") },
      { key: "Enter", run: enter },
      { key: "Tab", run: tab, shift: indentLess },
      { key: "Backspace", run: (v) => deleteVisible(v, false) },
      { key: "Delete", run: (v) => deleteVisible(v, true) },
    ]),
  );

  const followLinks = EditorView.domEventHandlers({
    mousedown(event) {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0) return false;
      const link = event.target.closest?.("[data-wikilink], [data-href], a.qlWikilink, a[href]");
      if (!link) return false;
      event.preventDefault();
      const wikilink = link.dataset.wikilink;
      if (wikilink != null) opts.onFollow?.({ wikilink, subpath: link.dataset.subpath || "" }, event.shiftKey);
      else opts.onFollow?.({ href: link.dataset.href || link.getAttribute("href") || "" }, event.shiftKey);
      return true;
    },
  });

  // Our own underlines replace the browser's spellcheck, so grammar and spelling share one menu.
  const spellFor = () => EditorView.contentAttributes.of({ spellcheck: "false" });
  const readOnlyFor = (readOnly) => [EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)];
  const selectionFocus = EditorView.domEventHandlers({
    focus() {
      scheduleSelectionToolbar();
      return false;
    },
    blur() {
      scheduleSelectionToolbar();
      return false;
    },
  });

  function collabExtensions(c) {
    if (!c?.ytext || !c?.awareness) return [];
    return [
      yCollab(c.ytext, c.awareness, { undoManager: c.undoManager || false }),
      keymap.of(yUndoManagerKeymap),
    ];
  }

  function makeState(text, level, readOnly, collabOpts = collab) {
    const shared = Boolean(collabOpts?.ytext);
    const docText = shared ? collabOpts.ytext.toString() : text;
    return EditorState.create({
      doc: docText,
      extensions: [
        ...(shared ? [] : [history()]),
        drawSelection(),
        EditorView.lineWrapping,
        indentUnit.of("\t"),
        EditorState.tabSize.of(4),
        obsidianLanguage(),
        lp.extension(level),
        findField,
        proofExtensions(),
        hotkeys,
        keymap.of(shared ? [...defaultKeymap] : [...defaultKeymap, ...historyKeymap]),
        followLinks,
        selectionFocus,
        readOnlyConf.of(readOnlyFor(readOnly)),
        spellConf.of(spellFor(level)),
        collabConf.of(collabExtensions(collabOpts)),
        EditorView.contentAttributes.of({ "aria-label": "Note text" }),
        EditorView.updateListener.of((u) => {
          if (u.selectionSet || u.docChanged) {
            syncToolbar();
            scheduleSelectionToolbar();
          }
          slashPalette?.update(u.view);
          wikilinkPalette?.update(u.view);
          tagPalette?.update(u.view);
          typePalette?.update(u.view);
          if (!u.docChanged) return;
          for (const fn of docListeners) fn();
          if (u.transactions.some((t) => t.annotation(external))) {
            // The text was replaced from outside (reload / take disk version): a queued edit report is stale.
            if (changeRaf) cancelAnimationFrame(changeRaf);
            changeRaf = 0;
            pendingChangeView = null;
            return;
          }
          // Dirty is flagged now, not next frame: a background window gets no frames, and an
          // unflagged edit there would miss a conflict and overwrite another window's save.
          opts.onDirty?.();
          // Coalesce rapid keystrokes to one toString per frame — full-doc copy is the slow part.
          pendingChangeView = u.view;
          if (changeRaf) return;
          changeRaf = requestAnimationFrame(() => {
            changeRaf = 0;
            const v = pendingChangeView;
            pendingChangeView = null;
            if (v) opts.onChange?.(v.state.doc.toString());
          });
        }),
      ],
    });
  }

  // ---------- toolbar ----------
  const headingSelect = el(
    "select",
    { class: "noteToolHeading", title: "Heading", "aria-label": "Heading" },
    ...[
      ["0", "Normal text"],
      ["1", "Heading 1"],
      ["2", "Heading 2"],
      ["3", "Heading 3"],
      ["4", "Heading 4"],
    ].map(([value, text]) => el("option", { value, text })),
  );
  headingSelect.addEventListener("change", () => {
    const level = Number(headingSelect.value);
    apply((t, s) => setHeading(t, s, level));
    syncToolbar();
  });
  const toolbar = el("div", { class: "noteToolbar", role: "toolbar", "aria-label": "Formatting" });
  for (const item of TOOLBAR) {
    if (item.sep) {
      toolbar.append(el("span", { class: "noteToolSep", "aria-hidden": "true" }));
      continue;
    }
    if (item.id === "heading") {
      toolbar.append(headingSelect);
      continue;
    }
    const btn = el("button", { type: "button", class: `noteToolBtn noteTool-${item.id}`, title: item.title, "aria-label": item.title, text: item.label });
    btn.addEventListener("mousedown", (event) => event.preventDefault());
    btn.addEventListener("click", () => apply(item.run));
    toolbar.append(btn);
  }

  // A compact, selection-only companion to the fixed toolbar. Both use apply(), so formatting
  // behavior stays in mdCommands rather than being duplicated in this chrome.
  const selectionToolbar = el("div", {
    class: "noteSelectionToolbar",
    role: "toolbar",
    "aria-label": "Format selected text",
    hidden: "",
  });
  const selectionTools = [
    { id: "bold", label: "B", title: "Bold selected text", run: () => apply(toggleWrap, "**") },
    { id: "italic", label: "I", title: "Italicize selected text", run: () => apply(toggleWrap, "*") },
    { id: "highlight", label: "H", title: "Highlight selected text", run: () => apply(toggleWrap, "==") },
    { id: "link", label: "Link", title: "Link selected text", run: () => apply(insertLink) },
  ];
  for (const item of selectionTools) {
    const btn = el("button", {
      type: "button",
      class: `noteSelectionTool noteSelectionTool-${item.id}`,
      title: item.title,
      "aria-label": item.title,
      text: item.label,
    });
    btn.addEventListener("click", item.run);
    selectionToolbar.append(btn);
  }
  selectionToolbar.append(el("span", { class: "noteSelectionToolSep", "aria-hidden": "true" }));
  const selectionHeading = el("button", {
    type: "button",
    class: "noteSelectionTool noteSelectionTool-heading",
    title: "Cycle selected lines through Heading 1–3",
    "aria-label": "Cycle selected lines through Heading 1–3",
    text: "H1",
  });
  selectionHeading.addEventListener("click", () => {
    const level = currentHeadingLevel();
    apply((text, sel) => setHeading(text, sel, level >= 1 && level < 3 ? level + 1 : level === 3 ? 0 : 1));
  });
  selectionToolbar.append(selectionHeading);
  const selectionPromote = el("button", {
    type: "button",
    class: "noteSelectionTool noteSelectionTool-promote",
    title: "Promote heading (more #)",
    "aria-label": "Promote heading",
    text: "H↑",
  });
  selectionPromote.addEventListener("click", () => apply(promoteHeading));
  selectionToolbar.append(selectionPromote);
  const selectionDemote = el("button", {
    type: "button",
    class: "noteSelectionTool noteSelectionTool-demote",
    title: "Demote heading (fewer #)",
    "aria-label": "Demote heading",
    text: "H↓",
  });
  selectionDemote.addEventListener("click", () => apply(demoteHeading));
  selectionToolbar.append(selectionDemote);
  if (onSplitHeading) {
    const selectionSplit = el("button", {
      type: "button",
      class: "noteSelectionTool noteSelectionTool-split",
      title: "Split heading into a new note",
      "aria-label": "Split heading into a new note",
      text: "✂",
    });
    selectionSplit.addEventListener("click", () => requestSplitHeading());
    selectionToolbar.append(selectionSplit);
  }
  selectionToolbar.addEventListener("mousedown", (event) => event.preventDefault());

  function currentHeadingLevel() {
    if (!view) return 0;
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const match = /^ {0,3}(#{1,6})(?:[ \t]|$)/.exec(line.text);
    return match ? match[1].length : 0;
  }

  function scheduleSelectionToolbar() {
    cancelAnimationFrame(selectionToolbarFrame);
    selectionToolbarFrame = requestAnimationFrame(syncSelectionToolbar);
  }

  function syncSelectionToolbar() {
    selectionToolbarFrame = 0;
    const selection = view?.state.selection.main;
    const show = Boolean(view && view.hasFocus && !view.state.readOnly && selection && !selection.empty);
    selectionToolbar.hidden = !show;
    if (!show) return;

    const level = currentHeadingLevel();
    selectionHeading.textContent = level >= 1 && level <= 3 ? `H${level}` : "H1";

    const caret = view.coordsAtPos(selection.head, selection.head < selection.anchor ? 1 : -1);
    if (!caret) {
      selectionToolbar.hidden = true;
      return;
    }
    const hostRect = opts.parent.getBoundingClientRect();
    const scrollRect = view.scrollDOM.getBoundingClientRect();
    const width = selectionToolbar.offsetWidth;
    const height = selectionToolbar.offsetHeight;
    const gap = 8;
    const pad = 6;
    const leftEdge = Math.max(hostRect.left, scrollRect.left) + pad;
    const rightEdge = Math.min(hostRect.right, scrollRect.right) - pad;
    const topEdge = Math.max(hostRect.top, scrollRect.top) + pad;
    const bottomEdge = Math.min(hostRect.bottom, scrollRect.bottom) - pad;
    const desiredLeft = caret.left - width / 2;
    const left = Math.max(leftEdge, Math.min(desiredLeft, rightEdge - width));
    const above = caret.top - height - gap;
    const desiredTop = above >= topEdge ? above : caret.bottom + gap;
    const top = Math.max(topEdge, Math.min(desiredTop, bottomEdge - height));
    selectionToolbar.style.left = `${Math.round(left - hostRect.left)}px`;
    selectionToolbar.style.top = `${Math.round(top - hostRect.top)}px`;
  }

  /** The heading dropdown follows the line the caret is on. */
  function syncToolbar() {
    if (!view) return;
    const line = view.state.doc.lineAt(view.state.selection.main.head);
    const m = /^ {0,3}(#{1,6})(?:[ \t]|$)/.exec(line.text);
    const level = String(m ? Math.min(4, m[1].length) : 0);
    if (headingSelect.value !== level) headingSelect.value = level;
    toolbar.classList.toggle("readOnly", view.state.readOnly);
  }

  view = new EditorView({ state: makeState(opts.text || "", opts.level || "live", Boolean(opts.readOnly)), parent: opts.parent });
  opts.parent.append(selectionToolbar);
  slashPalette = createNoteSlashPalette({ parent: opts.parent, view, onPick: runSlash });
  wikilinkPalette = createNoteWikilinkPalette({
    parent: opts.parent,
    view,
    listNoteNames,
    onCreateNote: onCreateWikilinkNote
      ? (name) => {
          void Promise.resolve(onCreateWikilinkNote(name)).then(() => wikilinkPalette?.invalidateNames?.());
        }
      : null,
  });
  tagPalette = createNoteTagPalette({ parent: opts.parent, view, listTags });
  typePalette = createNoteTypePalette({ parent: opts.parent, view, listTypes });
  view.scrollDOM.addEventListener("scroll", scheduleSelectionToolbar, { passive: true });
  window.addEventListener("resize", scheduleSelectionToolbar);
  syncToolbar();

  // ---------- API ----------
  return {
    view,
    toolbar,
    getText: () => view.state.doc.toString(),
    /** Another file (or the same file reloaded from disk as a fresh start): new undo history. */
    load(text, readOnly) {
      view.setState(makeState(text, previewLevel(view.state), readOnly));
      syncToolbar();
      scheduleSelectionToolbar();
      slashPalette.update(view);
      wikilinkPalette.update(view);
      tagPalette.update(view);
      typePalette.update(view);
    },
    /** Attach / detach Yjs collab (rebuilds state so yCollab owns the doc). */
    setCollab(next) {
      collab = next || null;
      const text = collab?.ytext ? collab.ytext.toString() : view.state.doc.toString();
      view.setState(makeState(text, previewLevel(view.state), view.state.readOnly, collab));
      syncToolbar();
      scheduleSelectionToolbar();
    },
    /** The file changed on disk: not an edit, not undoable; the caret stays where it can. */
    setText(text) {
      if (collab?.ytext) {
        // Shared notes: disk bridge goes through Y.Text as a minimal diff.
        replaceYText(collab.ytext, text, "disk");
        return;
      }
      if (text === view.state.doc.toString()) return;
      const { anchor, head } = view.state.selection.main;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        selection: { anchor: Math.min(anchor, text.length), head: Math.min(head, text.length) },
        annotations: [external.of(true), Transaction.addToHistory.of(false)],
      });
    },
    /** A whole-note rewrite (Tidy, AI paragraphs) as one undoable edit. */
    replaceAll(text) {
      if (collab?.ytext) {
        replaceYText(collab.ytext, text);
        return;
      }
      if (text === view.state.doc.toString()) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, userEvent: "input.replace" });
    },
    setLevel(level) {
      if (previewLevel(view.state) === level) return;
      view.dispatch({ effects: [setPreviewLevel.of(level), spellConf.reconfigure(spellFor(level))] });
    },
    get level() {
      return previewLevel(view.state);
    },
    setReadOnly(readOnly) {
      view.dispatch({ effects: readOnlyConf.reconfigure(readOnlyFor(readOnly)) });
      syncToolbar();
      scheduleSelectionToolbar();
      slashPalette.update(view);
      wikilinkPalette.update(view);
      tagPalette.update(view);
      typePalette.update(view);
    },
    focus: () => view.focus(),
    get hasFocus() {
      return view.hasFocus;
    },
    selectedText() {
      const { from, to } = view.state.selection.main;
      return view.state.sliceDoc(from, to);
    },
    /** Caret to `pos`, scrolled to the top (a link to a heading). */
    revealPos(pos) {
      const at = Math.max(0, Math.min(pos, view.state.doc.length));
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }) });
    },
    scrollRatio() {
      const s = view.scrollDOM;
      const room = s.scrollHeight - s.clientHeight;
      return room > 0 ? s.scrollTop / room : 0;
    },
    applyScrollRatio(ratio) {
      view.requestMeasure();
      requestAnimationFrame(() => {
        const s = view.scrollDOM;
        s.scrollTop = Math.round(ratio * Math.max(0, s.scrollHeight - s.clientHeight));
      });
    },
    /** For the Find bar: show hits and move the caret onto the current one (so Live mode reveals it). */
    find: {
      text: () => view.state.doc.toString(),
      anchor: () => view.state.selection.main.from,
      show(hits, current, { move = true } = {}) {
        const ranges = hits.map(([a, b], i) => (i === current ? currentMark : hitMark).range(a, b));
        const effects = [setFindHits.of(Decoration.set(ranges, true))];
        const hit = hits[current];
        if (hit && move) {
          view.dispatch({ effects: [...effects, EditorView.scrollIntoView(hit[0], { y: "center" })], selection: { anchor: hit[0], head: hit[1] } });
        } else {
          view.dispatch({ effects });
        }
      },
      select(a, b) {
        view.focus();
        view.dispatch({ selection: { anchor: a, head: b }, scrollIntoView: true });
      },
      onChange(fn) {
        docListeners.add(fn);
      },
    },
    /** Drop cached Home note names so the next `[[` open reloads the list. */
    invalidateWikilinkNames() {
      wikilinkPalette?.invalidateNames();
      tagPalette?.invalidate();
      typePalette?.invalidate();
    },
    destroy() {
      docListeners.clear();
      cancelAnimationFrame(selectionToolbarFrame);
      if (changeRaf) {
        cancelAnimationFrame(changeRaf);
        changeRaf = 0;
      }
      if (pendingChangeView) flushPendingChange();
      view.scrollDOM.removeEventListener("scroll", scheduleSelectionToolbar);
      window.removeEventListener("resize", scheduleSelectionToolbar);
      slashPalette.destroy();
      wikilinkPalette.destroy();
      tagPalette.destroy();
      typePalette.destroy();
      view.destroy();
      toolbar.remove();
      selectionToolbar.remove();
    },
  };
}
