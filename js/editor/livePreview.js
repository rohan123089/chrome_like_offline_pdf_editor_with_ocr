/**
 * How much Markdown the note editor hides. The document is always the note's exact text; these
 * decorations only change what's drawn:
 *   source  everything visible, syntax colored
 *   live    Obsidian's Live Preview: markup hidden, revealed on the line / element being edited
 *   word    markup always hidden (and skipped by the cursor); blocks such as tables, math and
 *           properties still open their source when clicked
 */

import {
  Decoration,
  EditorView,
  HighlightStyle,
  StateEffect,
  StateField,
  WidgetType,
  ensureSyntaxTree,
  syntaxHighlighting,
  syntaxTree,
  tags,
} from "../../libs/codemirror/codemirror.mjs";
import { obsTags, parseCalloutHead } from "./obsidianSyntax.js";
import { calloutGroup, enhanceObsidian, renderObsidianHtml, splitLinkInner } from "../core/obsidianMarkdown.js";
import { parseFrontmatter } from "../home/homeModel.js";

export const LEVELS = ["source", "live", "word"];
export const setPreviewLevel = StateEffect.define();

const levelField = StateField.define({
  create: () => "live",
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPreviewLevel)) value = e.value;
    return value;
  },
});

export function previewLevel(state) {
  return state.field(levelField, false) || "source";
}

/* ---------- widgets ---------- */

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-bullet";
    s.textContent = "•";
    return s;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(checked) {
    super();
    this.checked = checked;
  }
  eq(other) {
    return other.checked === this.checked;
  }
  toDOM(view) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "cm-task-box";
    box.checked = this.checked;
    box.setAttribute("aria-label", this.checked ? "Done" : "To do");
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();
      if (view.state.readOnly) return;
      const pos = view.posAtDOM(box);
      const inner = view.state.doc.sliceString(pos + 1, pos + 2);
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: inner === " " ? "x" : " " }, userEvent: "input.toggle" });
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class HrWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const hr = document.createElement("span");
    hr.className = "cm-hr";
    return hr;
  }
}

class FenceLabelWidget extends WidgetType {
  constructor(lang) {
    super();
    this.lang = lang;
  }
  eq(other) {
    return other.lang === this.lang;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-fence-label";
    s.textContent = this.lang;
    return s;
  }
}

class CalloutTitleWidget extends WidgetType {
  constructor(label) {
    super();
    this.label = label;
  }
  eq(other) {
    return other.label === this.label;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-callout-kind";
    s.textContent = this.label;
    return s;
  }
}

/** The `#` in [[Note#Heading]], shown as Reading view shows it. */
class SubpathSepWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-wikilink";
    s.textContent = " › ";
    return s;
  }
}

/** Rendered Obsidian Markdown (tables, images, embeds, math) drawn in place of its source. */
class RenderedWidget extends WidgetType {
  constructor(source, kind, hooks, block) {
    super();
    this.source = source;
    this.kind = kind;
    this.hooks = hooks;
    this.block = block;
  }
  eq(other) {
    return other.source === this.source && other.kind === this.kind;
  }
  get estimatedHeight() {
    if (this.kind === "mermaid") return 260;
    return this.block ? 40 : -1;
  }
  toDOM(view) {
    const el = document.createElement(this.block ? "div" : "span");
    el.className = `cm-rendered cm-rendered-${this.kind} homeQLNoteBody obsMd`;
    el.title = this.kind === "math" ? "Click to edit the formula" : this.kind === "mermaid" ? "Click to edit the diagram" : "Click to edit";
    if (this.kind === "math") {
      const display = this.source.startsWith("$$");
      const tex = this.source.replace(/^\$\$?|\$\$?$/g, "").trim();
      const span = document.createElement(display ? "div" : "span");
      span.className = `obsMath${display ? " obsMathBlock" : ""}`;
      span.dataset.tex = tex;
      span.textContent = tex;
      el.append(span);
      enhanceObsidian(el).then(() => view.requestMeasure()).catch(() => {});
      return el;
    }
    if (this.kind === "mermaid") el.addEventListener("mmdresize", () => view.requestMeasure());
    el.textContent = this.source;
    renderObsidianHtml(this.source, { breaks: true })
      .then(async ({ html }) => {
        el.innerHTML = html;
        if (!this.block && el.firstElementChild?.tagName === "P") el.replaceChildren(...el.firstElementChild.childNodes);
        await enhanceObsidian(el, { loadImage: this.hooks.loadImage || null, loadNote: this.hooks.loadNote || null });
        view.requestMeasure();
      })
      .catch(() => {});
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class PropertiesWidget extends WidgetType {
  constructor(source) {
    super();
    this.source = source;
  }
  eq(other) {
    return other.source === this.source;
  }
  toDOM() {
    const box = document.createElement("div");
    box.className = "cm-properties";
    box.title = "Click to edit the properties";
    const head = document.createElement("div");
    head.className = "cm-properties-head";
    head.textContent = "Properties";
    box.append(head);
    const yaml = this.source.replace(/^\uFEFF?---[ \t]*\n?/, "").replace(/\n?(?:---|\.\.\.)[ \t]*$/, "");
    const props = parseFrontmatter(yaml);
    const keys = Object.keys(props);
    if (!keys.length) {
      const empty = document.createElement("div");
      empty.className = "cm-properties-empty";
      empty.textContent = yaml.trim() ? yaml.trim().split("\n")[0] : "No properties";
      box.append(empty);
    }
    for (const key of keys) {
      const row = document.createElement("div");
      row.className = "cm-properties-row";
      const k = document.createElement("span");
      k.className = "cm-properties-key";
      k.textContent = key;
      const v = document.createElement("span");
      v.className = "cm-properties-value";
      const value = props[key];
      if (Array.isArray(value)) {
        for (const item of value) {
          const chip = document.createElement("span");
          chip.className = key === "tags" || key === "tag" ? "homeNoteTag" : "cm-properties-chip";
          chip.textContent = key === "tags" || key === "tag" ? `#${String(item).replace(/^#/, "")}` : item;
          v.append(chip);
        }
      } else {
        v.textContent = value;
      }
      row.append(k, v);
      box.append(row);
    }
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

/* ---------- building the decorations ---------- */

const INLINE_MARKS = new Set(["EmphasisMark", "StrikethroughMark", "HighlightMark"]);

function build(state, hooks) {
  const level = previewLevel(state);
  if (level === "source") return { decorations: Decoration.none, hidden: Decoration.none };
  const word = level === "word";
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, doc.length, 150) || syntaxTree(state);
  const ranges = [];
  const hiddenRanges = [];
  const sel = state.selection.ranges;
  const touches = (from, to) => sel.some((r) => r.from <= to && r.to >= from);
  const lineTouched = (pos) => {
    const line = doc.lineAt(pos);
    return touches(line.from, line.to);
  };
  const blockTouched = (from, to) => touches(doc.lineAt(from).from, doc.lineAt(to).to);
  const revealInline = (from, to) => !word && touches(from, to);
  const revealLine = (pos) => !word && lineTouched(pos);

  const hideDeco = Decoration.replace({});
  const hide = (from, to) => {
    if (to <= from) return;
    ranges.push(hideDeco.range(from, to));
    hiddenRanges.push(hideDeco.range(from, to));
  };
  const mark = (from, to, spec) => {
    if (to > from) ranges.push(Decoration.mark(spec).range(from, to));
  };
  const lineClass = (pos, cls, attributes) => {
    ranges.push(Decoration.line(attributes ? { class: cls, attributes } : { class: cls }).range(doc.lineAt(pos).from));
  };
  const eachLine = (from, to, fn) => {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      fn(line);
      pos = line.to + 1;
    }
  };
  /** A rendered stand-in for [from, to): a block widget when it spans whole lines. */
  const replaceWith = (from, to, widget) => {
    const block = doc.lineAt(from).from === from && doc.lineAt(to).to === to && widget.block !== false;
    ranges.push(Decoration.replace({ widget, block }).range(from, to));
  };
  /** Hide a line-start marker and the space after it. */
  const hideMarker = (from, to) => {
    const line = doc.lineAt(from);
    const end = to < line.to && doc.sliceString(to, to + 1) === " " ? to + 1 : to;
    hide(from, end);
  };

  tree.iterate({
    enter(ref) {
      const { name, from, to } = ref;
      switch (name) {
        case "Frontmatter":
          if (!blockTouched(from, to)) {
            replaceWith(from, to, Object.assign(new PropertiesWidget(doc.sliceString(from, to)), { block: true }));
          } else {
            eachLine(from, to, (line) => lineClass(line.from, "cm-frontmatter"));
          }
          return false;
        case "ATXHeading1":
        case "ATXHeading2":
        case "ATXHeading3":
        case "ATXHeading4":
        case "ATXHeading5":
        case "ATXHeading6":
        case "SetextHeading1":
        case "SetextHeading2": {
          const n = name.slice(-1);
          lineClass(from, `cm-heading cm-h${n}`);
          return undefined;
        }
        case "HeaderMark": {
          if (revealLine(from)) return false;
          const parent = ref.node.parent?.name || "";
          if (parent.startsWith("Setext")) {
            hide(doc.lineAt(from).from, doc.lineAt(from).to);
          } else if (from === doc.lineAt(from).from || /^\s*$/.test(doc.sliceString(doc.lineAt(from).from, from))) {
            hideMarker(from, to);
          } else {
            hide(/\s/.test(doc.sliceString(from - 1, from)) ? from - 1 : from, to);
          }
          return false;
        }
        case "EmphasisMark":
        case "StrikethroughMark":
        case "HighlightMark": {
          const parent = ref.node.parent;
          if (parent && !revealInline(parent.from, parent.to)) hide(from, to);
          return false;
        }
        case "InlineCode": {
          if (!revealInline(from, to)) {
            for (let c = ref.node.firstChild; c; c = c.nextSibling) if (c.name === "CodeMark") hide(c.from, c.to);
          }
          return false;
        }
        case "FencedCode": {
          const first = doc.lineAt(from);
          const last = doc.lineAt(to);
          const info = ref.node.getChild("CodeInfo");
          const lang = info ? doc.sliceString(info.from, info.to) : "";
          if (lang.trim().toLowerCase() === "mermaid" && first.from === from && last.to === to && last.number > first.number && !blockTouched(from, to)) {
            replaceWith(from, to, new RenderedWidget(doc.sliceString(from, to), "mermaid", hooks, true));
            return false;
          }
          eachLine(from, to, (line) => lineClass(line.from, "cm-codeblock"));
          if (!blockTouched(from, to)) {
            ranges.push(Decoration.replace({ widget: new FenceLabelWidget(lang) }).range(from, first.to));
            const fence = /(```|~~~)\S*\s*$/.exec(last.text);
            if (last.number > first.number && fence) hide(last.from + fence.index, last.to);
          }
          return false;
        }
        case "Link": {
          const marks = [];
          let url = null;
          for (let c = ref.node.firstChild; c; c = c.nextSibling) {
            if (c.name === "LinkMark") marks.push(c);
            else if (c.name === "URL") url = c;
          }
          if (!url || marks.length < 2) return undefined;
          const href = doc.sliceString(url.from, url.to);
          mark(marks[0].to, marks[1].from, { class: "cm-link-text", attributes: { "data-href": href, title: `${href}\nCtrl+click to open` } });
          if (!revealInline(from, to)) {
            hide(from, marks[0].to);
            hide(marks[1].from, to);
          }
          return undefined;
        }
        case "Image": {
          if (!revealInline(from, to)) replaceWith(from, to, new RenderedWidget(doc.sliceString(from, to), "image", hooks, false));
          return false;
        }
        case "URL": {
          if (ref.node.parent?.name !== "Link") mark(from, to, { class: "cm-url", attributes: { "data-href": doc.sliceString(from, to) } });
          return false;
        }
        case "WikiLink": {
          const raw = doc.sliceString(from + 2, to - 2);
          const { target, subpath } = splitLinkInner(raw);
          const alias = ref.node.getChild("WikiAlias");
          const shownFrom = alias ? alias.from : from + 2;
          const shownTo = alias ? alias.to : to - 2;
          const attributes = { "data-wikilink": target, "data-subpath": subpath, title: "Ctrl+click to open" };
          if (revealInline(from, to)) {
            mark(from, to, { class: "cm-wikilink cm-wikilink-raw", attributes });
          } else {
            hide(from, shownFrom);
            mark(shownFrom, shownTo, { class: "cm-wikilink", attributes });
            const hash = alias ? -1 : raw.indexOf("#");
            if (hash > 0) ranges.push(Decoration.replace({ widget: new SubpathSepWidget() }).range(from + 2 + hash, from + 3 + hash));
            hide(shownTo, to);
          }
          return false;
        }
        case "Embed": {
          if (!revealInline(from, to)) {
            const raw = doc.sliceString(from, to);
            const { target } = splitLinkInner(raw.slice(3, -2));
            const kind = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(target) ? "image" : "embed";
            replaceWith(from, to, new RenderedWidget(raw, kind, hooks, false));
          }
          return false;
        }
        case "ObsMath":
          if (!revealInline(from, to)) replaceWith(from, to, new RenderedWidget(doc.sliceString(from, to), "math", hooks, false));
          return false;
        case "ObsMathBlock":
          if (!blockTouched(from, to)) {
            replaceWith(from, to, new RenderedWidget(doc.sliceString(from, to), "math", hooks, true));
          }
          return false;
        case "ObsFootnoteRef":
          if (!revealInline(from, to)) {
            hide(from, from + 2);
            mark(from + 2, to - 1, { class: "cm-fnref" });
            hide(to - 1, to);
          }
          return false;
        case "ObsBlockId":
          if (word) hide(from, to);
          else mark(from, to, { class: "cm-blockid" });
          return false;
        case "HorizontalRule":
          if (!revealLine(from)) replaceWith(from, to, Object.assign(new HrWidget(), { block: false }));
          return false;
        case "Table":
          if (!blockTouched(from, to)) {
            replaceWith(from, to, new RenderedWidget(doc.sliceString(from, to), "table", hooks, true));
            return false;
          }
          eachLine(from, to, (line) => lineClass(line.from, "cm-table-src"));
          return false;
        case "Blockquote": {
          if (ref.node.parent?.name === "Blockquote") return undefined;
          const firstLine = doc.lineAt(from);
          const head = parseCalloutHead(firstLine.text);
          if (!head) {
            eachLine(from, to, (line) => lineClass(line.from, "cm-quote"));
            return undefined;
          }
          const group = calloutGroup(head.kind);
          eachLine(from, to, (line) =>
            lineClass(line.from, line.from === firstLine.from ? "cm-callout cm-callout-title" : "cm-callout", { "data-callout-group": group }),
          );
          if (!revealLine(from)) {
            const m = /^( {0,3}>[ \t]*)(\[![\w-]+\][+-]?[ \t]*)/.exec(firstLine.text);
            if (m) {
              const start = firstLine.from + m[1].length;
              const end = start + m[2].length;
              if (head.title) hide(start, end);
              else {
                const label = head.kind.charAt(0).toUpperCase() + head.kind.slice(1);
                ranges.push(Decoration.replace({ widget: new CalloutTitleWidget(label) }).range(start, end));
              }
            }
          }
          return undefined;
        }
        case "QuoteMark":
          if (!revealLine(from)) hideMarker(from, to);
          return false;
        case "ListMark": {
          const item = ref.node.parent;
          const list = item?.parent?.name;
          if (revealLine(from)) return false;
          if (item?.getChild("Task")) hideMarker(from, to);
          else if (list === "BulletList") replaceWith(from, to, Object.assign(new BulletWidget(), { block: false }));
          return false;
        }
        case "TaskMarker": {
          const checked = /x/i.test(doc.sliceString(from + 1, from + 2));
          if (checked) lineClass(from, "cm-task-done");
          if (!revealLine(from)) ranges.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(from, to));
          return false;
        }
        default:
          if (INLINE_MARKS.has(name)) return false;
          return undefined;
      }
    },
  });

  return {
    decorations: Decoration.set(ranges, true),
    hidden: word ? Decoration.set(hiddenRanges, true) : Decoration.none,
  };
}

/** Class-based colors and styles for the parsed syntax (shared by all levels). */
const highlightStyle = HighlightStyle.define([
  { tag: tags.heading1, class: "cmt-heading cmt-h1" },
  { tag: tags.heading2, class: "cmt-heading cmt-h2" },
  { tag: tags.heading3, class: "cmt-heading cmt-h3" },
  { tag: [tags.heading4, tags.heading5, tags.heading6], class: "cmt-heading" },
  { tag: tags.emphasis, class: "cmt-em" },
  { tag: tags.strong, class: "cmt-strong" },
  { tag: tags.strikethrough, class: "cmt-strike" },
  { tag: tags.monospace, class: "cmt-code" },
  { tag: [tags.link, tags.url], class: "cmt-link" },
  { tag: tags.quote, class: "cmt-quote" },
  { tag: tags.processingInstruction, class: "cmt-mark" },
  { tag: tags.contentSeparator, class: "cmt-mark" },
  { tag: tags.comment, class: "cmt-comment" },
  { tag: obsTags.highlight, class: "cmt-hl" },
  { tag: obsTags.wikilink, class: "cmt-link" },
  { tag: obsTags.embed, class: "cmt-link" },
  { tag: obsTags.tag, class: "cmt-tag" },
  { tag: obsTags.math, class: "cmt-math" },
  { tag: obsTags.footnote, class: "cmt-footnote" },
  { tag: obsTags.blockId, class: "cmt-comment" },
  { tag: obsTags.frontmatter, class: "cmt-frontmatter" },
]);

/**
 * @param {{ loadImage?: (src: string) => Promise<string|null>, loadNote?: (target: string) => Promise<object|null> }} hooks
 */
export function livePreview(hooks) {
  const field = StateField.define({
    create: (state) => build(state, hooks),
    update(value, tr) {
      const levelChanged = tr.effects.some((e) => e.is(setPreviewLevel));
      if (!tr.docChanged && !tr.selection && !levelChanged && syntaxTree(tr.startState) === syntaxTree(tr.state)) return value;
      return build(tr.state, hooks);
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(f).hidden),
    ],
  });
  return {
    /** @param {"source"|"live"|"word"} level */
    extension: (level) => [
      levelField.init(() => level),
      field,
      syntaxHighlighting(highlightStyle),
      EditorView.editorAttributes.compute([levelField], (state) => ({ "data-level": state.field(levelField) })),
    ],
    /** Markup hidden in Word mode, which Backspace/Delete step over. */
    hiddenRanges: (state) => state.field(field).hidden,
  };
}
