/**
 * Obsidian-flavored Markdown for the note editor: @lezer/markdown extensions for the syntax
 * Obsidian adds on top of GitHub Markdown. The rules match the renderer in
 * core/obsidianMarkdown.js, so what the editor shows formatted is what Reading view shows.
 */

import { GFM, Language, Tag, defineLanguageFacet, parser as baseParser, tags } from "../../libs/codemirror/codemirror.mjs";

export const obsTags = {
  highlight: Tag.define(),
  wikilink: Tag.define(),
  embed: Tag.define(),
  tag: Tag.define(),
  math: Tag.define(),
  footnote: Tag.define(),
  blockId: Tag.define(),
  frontmatter: Tag.define(),
};

const Punctuation = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~\xA1\u2010-\u2027]/;
const HighlightDelim = { resolve: "Highlight", mark: "HighlightMark" };
const SLICE_MAX = 2000;

/** Text after `pos` up to the end of the inline block, capped so a long paragraph stays cheap. */
function ahead(cx, pos) {
  return cx.slice(pos, Math.min(cx.end, pos + SLICE_MAX));
}

function prevChar(cx, pos) {
  return pos > cx.offset ? cx.slice(pos - 1, pos) : "";
}

const FRONTMATTER_RE = /^\uFEFF?---[ \t]*\n(?:[\s\S]*?\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/;

/** `> [!kind]+ Title` → { kind, fold, title }, or null when the line doesn't open a callout. */
export function parseCalloutHead(line) {
  const m = /^ {0,3}>[ \t]*\[!([\w-]+)\]([+-]?)[ \t]*(.*)$/.exec(String(line || ""));
  return m ? { kind: m[1].toLowerCase(), fold: m[2], title: m[3].trim() } : null;
}

/**
 * Consume a `$$ … $$` or `%% … %%` block that starts the line. One-line blocks only count when
 * nothing follows the closing fence, otherwise the inline parsers take it.
 */
function fencedBlock(fence, nodeName, markName) {
  return (cx, line) => {
    if (!line.text.startsWith(fence, line.pos) || line.indent - line.baseIndent >= 4) return false;
    const from = cx.lineStart + line.pos;
    const rest = line.text.slice(line.pos + 2);
    const marks = [cx.elt(markName, from, from + 2)];
    const sameLine = rest.indexOf(fence);
    let to;
    if (sameLine >= 0) {
      if (rest.slice(sameLine + 2).trim()) return false;
      const closeAt = from + 2 + sameLine;
      marks.push(cx.elt(markName, closeAt, closeAt + 2));
      to = cx.lineStart + line.text.length;
      cx.nextLine();
    } else {
      to = cx.lineStart + line.text.length;
      while (cx.nextLine()) {
        to = cx.lineStart + line.text.length;
        const at = line.text.indexOf(fence);
        if (at >= 0) {
          marks.push(cx.elt(markName, cx.lineStart + at, cx.lineStart + at + 2));
          cx.nextLine();
          break;
        }
      }
    }
    cx.addElement(cx.elt(nodeName, from, to, marks));
    return true;
  };
}

export const ObsidianMarkdown = {
  defineNodes: [
    { name: "Frontmatter", block: true, style: obsTags.frontmatter },
    { name: "FrontmatterMark", style: tags.processingInstruction },
    { name: "ObsMathBlock", block: true, style: obsTags.math },
    { name: "ObsCommentBlock", block: true, style: tags.comment },
    { name: "WikiLink", style: obsTags.wikilink },
    { name: "Embed", style: obsTags.embed },
    { name: "WikiMark", style: tags.processingInstruction },
    { name: "WikiTarget" },
    { name: "WikiAlias" },
    { name: "Highlight", style: { "Highlight/...": obsTags.highlight } },
    { name: "HighlightMark", style: tags.processingInstruction },
    { name: "ObsTag", style: obsTags.tag },
    { name: "ObsTagMark", style: tags.processingInstruction },
    { name: "ObsComment", style: tags.comment },
    { name: "ObsCommentMark", style: tags.processingInstruction },
    { name: "ObsMath", style: obsTags.math },
    { name: "ObsMathMark", style: tags.processingInstruction },
    { name: "ObsFootnoteRef", style: obsTags.footnote },
    { name: "ObsBlockId", style: obsTags.blockId },
  ],
  parseBlock: [
    {
      name: "Frontmatter",
      before: "IndentedCode",
      parse(cx, line) {
        if (cx.lineStart !== 0 || !/^\uFEFF?---[ \t]*$/.test(line.text)) return false;
        const m = FRONTMATTER_RE.exec(cx.input.read(0, Math.min(cx.input.length, 200000)));
        if (!m) return false;
        const end = m[0].endsWith("\n") ? m[0].length - 1 : m[0].length;
        const open = line.text.indexOf("-");
        const marks = [cx.elt("FrontmatterMark", open, open + 3)];
        let to = line.text.length;
        let more = true;
        while (to < end && (more = cx.nextLine())) {
          to = cx.lineStart + line.text.length;
          if (to >= end) marks.push(cx.elt("FrontmatterMark", cx.lineStart, cx.lineStart + 3));
        }
        if (more) cx.nextLine();
        cx.addElement(cx.elt("Frontmatter", 0, to, marks));
        return true;
      },
    },
    { name: "ObsMathBlock", before: "IndentedCode", parse: fencedBlock("$$", "ObsMathBlock", "ObsMathMark") },
    { name: "ObsCommentBlock", before: "IndentedCode", parse: fencedBlock("%%", "ObsCommentBlock", "ObsCommentMark") },
  ],
  parseInline: [
    {
      name: "WikiLink",
      before: "Link",
      parse(cx, next, pos) {
        const embed = next === 33; /* ! */
        if (embed ? cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91 : next !== 91 || cx.char(pos + 1) !== 91) return -1;
        const open = embed ? 3 : 2;
        const m = /^([^\]\n]+)\]\]/.exec(ahead(cx, pos + open));
        if (!m) return -1;
        const innerFrom = pos + open;
        const innerTo = innerFrom + m[1].length;
        const children = [cx.elt("WikiMark", pos, innerFrom)];
        const bar = m[1].search(/\\?\|/);
        if (bar >= 0) {
          const barLen = m[1][bar] === "\\" ? 2 : 1;
          children.push(
            cx.elt("WikiTarget", innerFrom, innerFrom + bar),
            cx.elt("WikiMark", innerFrom + bar, innerFrom + bar + barLen),
            cx.elt("WikiAlias", innerFrom + bar + barLen, innerTo),
          );
        } else {
          children.push(cx.elt("WikiTarget", innerFrom, innerTo));
        }
        children.push(cx.elt("WikiMark", innerTo, innerTo + 2));
        return cx.addElement(cx.elt(embed ? "Embed" : "WikiLink", pos, innerTo + 2, children));
      },
    },
    {
      name: "ObsFootnoteRef",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== 91 || cx.char(pos + 1) !== 94) return -1; /* [^ */
        const m = /^\[\^([^\]\s]+)\](?!:)/.exec(ahead(cx, pos));
        return m ? cx.addElement(cx.elt("ObsFootnoteRef", pos, pos + m[0].length)) : -1;
      },
    },
    {
      name: "Highlight",
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1; /* == */
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        const sBefore = /\s|^$/.test(before);
        const sAfter = /\s|^$/.test(after);
        const pBefore = Punctuation.test(before);
        const pAfter = Punctuation.test(after);
        return cx.addDelimiter(
          HighlightDelim,
          pos,
          pos + 2,
          !sAfter && (!pAfter || sBefore || pBefore),
          !sBefore && (!pBefore || sAfter || pAfter),
        );
      },
      after: "Emphasis",
    },
    {
      name: "ObsTag",
      parse(cx, next, pos) {
        if (next !== 35) return -1; /* # */
        const prev = prevChar(cx, pos);
        if (prev && !/[\s(,;]/.test(prev)) return -1;
        const m = /^#([\p{L}_][\p{L}\p{N}_/-]*)/u.exec(ahead(cx, pos));
        if (!m) return -1;
        return cx.addElement(cx.elt("ObsTag", pos, pos + m[0].length, [cx.elt("ObsTagMark", pos, pos + 1)]));
      },
    },
    {
      name: "ObsComment",
      parse(cx, next, pos) {
        if (next !== 37 || cx.char(pos + 1) !== 37) return -1; /* %% */
        const rest = cx.slice(pos + 2, cx.end);
        const close = rest.indexOf("%%");
        const end = close >= 0 ? pos + 2 + close + 2 : cx.end;
        const marks = [cx.elt("ObsCommentMark", pos, pos + 2)];
        if (close >= 0) marks.push(cx.elt("ObsCommentMark", end - 2, end));
        return cx.addElement(cx.elt("ObsComment", pos, end, marks));
      },
    },
    {
      name: "ObsMath",
      parse(cx, next, pos) {
        if (next !== 36) return -1; /* $ */
        const src = ahead(cx, pos);
        // Pandoc's rule, same as the renderer: "$5 and $10" stays text.
        const m = /^\$\$([^$]+?)\$\$/.exec(src) || /^\$(?=[^\s$])([^$\n]*?[^\s$\\])\$(?!\d)/.exec(src);
        if (!m) return -1;
        const size = m[0].startsWith("$$") ? 2 : 1;
        const end = pos + m[0].length;
        return cx.addElement(
          cx.elt("ObsMath", pos, end, [cx.elt("ObsMathMark", pos, pos + size), cx.elt("ObsMathMark", end - size, end)]),
        );
      },
    },
    {
      name: "ObsBlockId",
      parse(cx, next, pos) {
        if (next !== 94 || prevChar(cx, pos) !== " ") return -1; /* ^ */
        const m = /^\^([A-Za-z0-9-]+)[ \t]*(?=\n|$)/.exec(ahead(cx, pos));
        return m ? cx.addElement(cx.elt("ObsBlockId", pos, pos + m[0].length)) : -1;
      },
    },
  ],
};

export const obsidianParser = baseParser.configure([GFM, ObsidianMarkdown]);

export function obsidianLanguage() {
  return new Language(
    defineLanguageFacet({ commentTokens: { block: { open: "%%", close: "%%" } } }),
    obsidianParser,
    [],
    "markdown",
  );
}

const OBSIDIAN_NODES = new Set([
  "Frontmatter",
  "ObsMathBlock",
  "ObsCommentBlock",
  "WikiLink",
  "Embed",
  "Highlight",
  "ObsTag",
  "ObsComment",
  "ObsMath",
  "ObsFootnoteRef",
  "ObsBlockId",
]);

/** The Obsidian-only syntax found in `text`, in document order: [{ name, from, to, text }]. */
export function obsidianNodes(text) {
  const src = String(text || "");
  const out = [];
  obsidianParser.parse(src).iterate({
    enter(node) {
      if (OBSIDIAN_NODES.has(node.name)) out.push({ name: node.name, from: node.from, to: node.to, text: src.slice(node.from, node.to) });
    },
  });
  return out;
}
