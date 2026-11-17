/**
 * The Markdown note editor: Obsidian syntax in the CodeMirror parser (js/editor/obsidianSyntax.js),
 * formatting commands (js/editor/mdCommands.js), Live / Word / Source decorations leaving the text
 * untouched (js/editor/livePreview.js), Find over the editor, and links to headings/blocks.
 * Run: node tests/md-editor-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { EditorState, ensureSyntaxTree } from "../libs/codemirror/codemirror.mjs";
import { obsidianLanguage, obsidianNodes, parseCalloutHead } from "../js/editor/obsidianSyntax.js";
import { livePreview, previewLevel, setPreviewLevel } from "../js/editor/livePreview.js";
import {
  applyChanges,
  continueMarkup,
  insertCallout,
  insertLink,
  insertWikilink,
  demoteHeading,
  promoteHeading,
  setHeading,
  toggleCode,
  toggleList,
  toggleTask,
  toggleWrap,
} from "../js/editor/mdCommands.js";
import { createCodeMirrorFind } from "../js/find/noteFind.js";
import { headingSubpathForLine, lineOfSubpath, subpathOffset } from "../js/noteView.js";

const { test, finish, assert, assertEq } = createNodeHarness("md-editor");

const nodes = (text, name) => obsidianNodes(text).filter((n) => n.name === name).map((n) => n.text);

/** Runs a command on text with the selection marked by | (caret) or [ ] (range). */
function run(cmd, marked, ...args) {
  let text = marked;
  let from;
  let to;
  if (text.includes("|")) {
    from = to = text.indexOf("|");
    text = text.replace("|", "");
  } else {
    from = text.indexOf("[[[");
    text = text.replace("[[[", "");
    to = text.indexOf("]]]");
    text = text.replace("]]]", "");
  }
  const res = cmd(text, { from, to }, ...args);
  if (!res) return null;
  const out = applyChanges(text, res.changes);
  const { anchor, head } = res.selection;
  if (anchor === head) return out.slice(0, anchor) + "|" + out.slice(anchor);
  const [a, b] = anchor < head ? [anchor, head] : [head, anchor];
  return `${out.slice(0, a)}[[[${out.slice(a, b)}]]]${out.slice(b)}`;
}

const KITCHEN_SINK = [
  "---",
  "title: Adrenal cortex",
  "tags: [csi, endo]",
  "---",
  "# Adrenal **cortex**",
  "",
  "Zona ==glomerulosa== makes *aldosterone*; see [[Renin|RAAS]] and [Addison](https://example.org). #endo/adrenal",
  "",
  "> [!warning] Crisis",
  "> Give **hydrocortisone** first.",
  "",
  "- [ ] review [[Cushing#Causes]]",
  "- [x] done ^block-1",
  "1. first",
  "2. second",
  "",
  "| Zone | Hormone |",
  "| --- | --- |",
  "| G | Aldo |",
  "",
  "```js",
  "const x = `**not bold**`;",
  "```",
  "",
  "$$",
  "E = mc^2",
  "$$",
  "",
  "Inline $a+b$ and %%hidden%% and a note[^1] and ~~gone~~.",
  "![[Pasted image.png]]",
  "",
  "---",
  "",
  "[^1]: The footnote.",
  "",
].join("\n");

try {
  // ---------- syntax ----------

  await test("highlight, wikilinks (with alias and heading), embeds", () => {
    assertEq(JSON.stringify(nodes("a ==hi there== b", "Highlight")), JSON.stringify(["==hi there=="]));
    assertEq(JSON.stringify(nodes("see [[Note|shown]] and [[Other#Head]]", "WikiLink")), JSON.stringify(["[[Note|shown]]", "[[Other#Head]]"]));
    assertEq(JSON.stringify(nodes("![[img.png]] then [[x]]", "Embed")), JSON.stringify(["![[img.png]]"]));
    assertEq(nodes("![[img.png]]", "WikiLink").length, 0);
  });

  await test("tags only where Obsidian sees them", () => {
    assertEq(JSON.stringify(nodes("#start and mid #tag/sub, (#paren)", "ObsTag")), JSON.stringify(["#start", "#tag/sub", "#paren"]));
    assertEq(nodes("# Heading", "ObsTag").length, 0);
    assertEq(nodes("url a#b and #123", "ObsTag").length, 0);
    assertEq(nodes("`#code`", "ObsTag").length, 0);
  });

  await test("comments, math (Pandoc rule), footnote refs, block ids", () => {
    assertEq(JSON.stringify(nodes("x %%secret%% y", "ObsComment")), JSON.stringify(["%%secret%%"]));
    assertEq(JSON.stringify(nodes("%%\nblock\n%%\n", "ObsCommentBlock")), JSON.stringify(["%%\nblock\n%%"]));
    assertEq(JSON.stringify(nodes("so $x^2$ here", "ObsMath")), JSON.stringify(["$x^2$"]));
    assertEq(nodes("costs $5 and $10", "ObsMath").length, 0);
    assertEq(JSON.stringify(nodes("$$\na=b\n$$\n", "ObsMathBlock")), JSON.stringify(["$$\na=b\n$$"]));
    assertEq(JSON.stringify(nodes("claim[^1] here\n\n[^1]: def", "ObsFootnoteRef")), JSON.stringify(["[^1]"]));
    assertEq(JSON.stringify(nodes("a paragraph ^abc-1", "ObsBlockId")), JSON.stringify(["^abc-1"]));
    assertEq(nodes("x^2 is not an id", "ObsBlockId").length, 0);
  });

  await test("frontmatter only at the very start", () => {
    assertEq(nodes("---\na: 1\n---\nbody", "Frontmatter").length, 1);
    assertEq(nodes("intro\n\n---\na: 1\n---\n", "Frontmatter").length, 0);
    assertEq(nodes("---\nnot closed", "Frontmatter").length, 0);
  });

  await test("callout heads", () => {
    assertEq(JSON.stringify(parseCalloutHead("> [!Warning]- Careful")), JSON.stringify({ kind: "warning", fold: "-", title: "Careful" }));
    assertEq(parseCalloutHead("> plain quote"), null);
  });

  // ---------- commands ----------

  await test("bold / italic / highlight wrap, unwrap, and tell * from **", () => {
    assertEq(run(toggleWrap, "say [[[hello]]] now", "**"), "say **[[[hello]]]** now");
    assertEq(run(toggleWrap, "say **[[[hello]]]** now", "**"), "say [[[hello]]] now");
    assertEq(run(toggleWrap, "say [[[**hello**]]] now", "**"), "say [[[hello]]] now");
    assertEq(run(toggleWrap, "say **[[[hello]]]** now", "*"), "say ***[[[hello]]]*** now");
    assertEq(run(toggleWrap, "say hel|lo now", "**"), "say **hel|lo** now");
    assertEq(run(toggleWrap, "say **hel|lo** now", "**"), "say hel|lo now");
    assertEq(run(toggleWrap, "a | b", "=="), "a ==|== b");
    assertEq(run(toggleWrap, "x[[[ two words ]]]y", "~~"), "x ~~[[[two words]]]~~ y");
  });

  await test("headings toggle and replace", () => {
    assertEq(run(setHeading, "Ti|tle", 2), "## Ti|tle");
    assertEq(run(setHeading, "## Ti|tle", 2), "Ti|tle");
    assertEq(run(setHeading, "### Ti|tle", 1), "# Ti|tle");
    assertEq(run(setHeading, "# Ti|tle", 0), "Ti|tle");
  });

  await test("promote and demote headings by one ATX level", () => {
    assertEq(run(promoteHeading, "Ti|tle"), "# Ti|tle");
    assertEq(run(promoteHeading, "## Ti|tle"), "### Ti|tle");
    assertEq(run(promoteHeading, "###### Ti|tle"), null);
    assertEq(run(demoteHeading, "#### Ti|tle"), "### Ti|tle");
    assertEq(run(demoteHeading, "# Ti|tle"), null);
    assertEq(run(demoteHeading, "Ti|tle"), null);
    assertEq(run(promoteHeading, "[[[## one\n### two]]]"), "[[[### one\n#### two]]]");
  });

  await test("lists, tasks and quotes on several lines", () => {
    assertEq(run(toggleList, "[[[one\ntwo]]]", "bullet"), "- [[[one\n- two]]]");
    assertEq(run(toggleList, "[[[- one\n- two]]]", "bullet"), "[[[one\ntwo]]]");
    assertEq(run(toggleList, "[[[a\n\nb]]]", "numbered"), "1. [[[a\n\n2. b]]]");
    assertEq(run(toggleList, "- it|em", "task"), "- [ ] it|em");
    assertEq(run(toggleList, "- [ ] it|em", "numbered"), "1. it|em");
    assertEq(run(toggleList, "[[[a\nb]]]", "quote"), "> [[[a\n> b]]]");
    assertEq(run(toggleList, "[[[> a\n> b]]]", "quote"), "[[[a\nb]]]");
    assertEq(run(toggleTask, "- [ ] do| it"), "- [x] do| it");
    assertEq(run(toggleTask, "- [x] do| it"), "- [ ] do| it");
    assertEq(run(toggleTask, "plain|"), "- [ ] plain|");
  });

  await test("links, wikilinks, callouts, code", () => {
    assertEq(run(insertLink, "see [[[docs]]]"), "see [docs](|)");
    assertEq(run(insertLink, "[[[https://x.org]]]"), "[|](https://x.org)");
    assertEq(run(insertWikilink, "see [[[Renin]]]"), "see [[[[[Renin]]]]]");
    assertEq(run(insertCallout, "|"), "> [!note] [[[Title]]]\n> ");
    assertEq(run(insertCallout, "[[[a\nb]]]", "tip"), "> [!tip]\n> [[[a\n> b]]]");
    assertEq(run(toggleCode, "x [[[y]]] z"), "x `[[[y]]]` z");
    assertEq(run(toggleCode, "[[[a\nb]]]"), "```\n[[[a\nb]]]\n```");
  });

  await test("Enter continues lists and quotes; an empty item ends the list", () => {
    const enter = (marked) => run((t, s) => continueMarkup(t, s.from), marked);
    assertEq(enter("- one|"), "- one\n- |");
    assertEq(enter("3. three|"), "3. three\n4. |");
    assertEq(enter("- [x] done|"), "- [x] done\n- [ ] |");
    assertEq(enter("> quoted|"), "> quoted\n> |");
    assertEq(enter("  - nested|"), "  - nested\n  - |");
    assertEq(enter("- |"), "|");
    assertEq(enter("> - |"), "> |");
    assertEq(enter("plain|"), null);
  });

  // ---------- the editor state: decorations never change the text ----------

  function stateFor(text, level) {
    const lp = livePreview({});
    const state = EditorState.create({ doc: text, extensions: [obsidianLanguage(), lp.extension(level)] });
    ensureSyntaxTree(state, state.doc.length, 5000);
    return { state, lp };
  }

  await test("every level keeps the note byte for byte, CRLF included", () => {
    const raw = KITCHEN_SINK.replace(/\n/g, "\r\n");
    const text = raw.replace(/\r\n?/g, "\n");
    for (const level of ["source", "live", "word"]) {
      let { state } = stateFor(text, level);
      assertEq(previewLevel(state), level);
      for (const pos of [0, 30, text.indexOf("==glo"), text.indexOf("| G"), text.indexOf("E = mc"), text.length]) {
        state = state.update({ selection: { anchor: pos } }).state;
      }
      for (const next of ["live", "word", "source"]) state = state.update({ effects: setPreviewLevel.of(next) }).state;
      assertEq(state.doc.toString(), text);
      assertEq(state.doc.toString().replace(/\n/g, "\r\n"), raw);
    }
  });

  await test("Word hides markup atomically; Live and Source hide nothing for Backspace to skip", () => {
    const text = "Some **bold** and [[Note|alias]] here.\n";
    const count = (level, pos = text.length) => {
      const { state, lp } = stateFor(text, level);
      const s = state.update({ selection: { anchor: pos } }).state;
      let n = 0;
      lp.hiddenRanges(s).between(0, s.doc.length, () => {
        n += 1;
      });
      return n;
    };
    assert(count("word") >= 4, "Word hides ** ** [[Note| ]]");
    assertEq(count("word", text.indexOf("bold")), count("word"));
    assertEq(count("live"), 0);
    assertEq(count("source"), 0);
  });

  await test("numbered list markers are styled in place, fresh ones included, caret on the line or not", () => {
    const classesAt = (text, pos, at) => {
      const { state, lp } = stateFor(text, "live");
      const s = state.update({ selection: { anchor: pos } }).state;
      const found = [];
      lp.decorations(s).between(at, at + 1, (from, to, deco) => {
        if (deco.spec.class) found.push(`${deco.spec.class}@${from}-${to}`);
      });
      return found;
    };
    const list = "1. first\n2. second\n";
    assert(classesAt(list, list.length, 0).includes("cm-list-num@0-2"), "away from the line");
    assert(classesAt(list, 4, 0).includes("cm-list-num@0-2"), "caret on the line: still styled, text unchanged");
    assert(classesAt("Intro\n\n1. ", 10, 7).includes("cm-list-num@7-9"), "a fresh '1. ' right away");
    const { state } = stateFor(list, "live");
    assertEq(state.doc.toString(), list);
  });

  await test("an edit through a command changes only its own bytes", () => {
    const raw = "# Title\r\n\r\nsome word here\r\n";
    const text = raw.replace(/\r\n?/g, "\n");
    const { state } = stateFor(text, "live");
    const from = text.indexOf("word");
    const res = toggleWrap(text, { from, to: from + 4 }, "**");
    const next = state.update({ changes: res.changes }).state.doc.toString();
    assertEq(next.replace(/\n/g, "\r\n"), "# Title\r\n\r\nsome **word** here\r\n");
  });

  // ---------- find and links ----------

  await test("Find over the editor: hits, wrap-around stepping, caret left on the match", () => {
    let text = "Alpha beta ALPHA gamma alpha";
    const shown = [];
    let selected = null;
    let change = null;
    const editor = {
      text: () => text,
      anchor: () => 0,
      show: (hits, current) => shown.push({ hits: hits.length, current }),
      select: (a, b) => (selected = [a, b]),
      onChange: (fn) => (change = fn),
    };
    const find = createCodeMirrorFind({ getEditor: () => editor });
    let last = null;
    find.run("alpha", (r) => (last = r));
    assertEq(JSON.stringify(last), JSON.stringify({ current: 0, total: 3 }));
    find.step(-1, (r) => (last = r));
    assertEq(last.current, 2);
    find.close();
    assertEq(JSON.stringify(selected), JSON.stringify([23, 28]));
    assert(typeof change === "function", "re-runs when the text changes");
    text = "alpha";
    find.run("alpha", (r) => (last = r));
    assertEq(last.total, 1);
    find.clear();
    assertEq(shown[shown.length - 1].hits, 0);
  });

  await test("links to #headings and #^blocks land on the right line", () => {
    const text = "# Top\n\n```\n## Not a heading\n```\n\n## Causes of **Cushing**\ntext\n\npara ^b1\n";
    assertEq(subpathOffset(text, "Causes of Cushing"), text.indexOf("## Causes"));
    assertEq(subpathOffset(text, "Top#Causes of Cushing"), text.indexOf("## Causes"));
    assertEq(subpathOffset(text, "Not a heading"), -1);
    assertEq(subpathOffset(text, "^b1"), text.indexOf("para ^b1"));
    assertEq(subpathOffset(text, "^missing"), -1);
  });

  await test("a search hit's line (#L8) opens on that line; Reading uses the heading above it", () => {
    const text = "# Top\n\n```\n## Not a heading\n```\n\n## Causes of **Cushing**\ntext\n\npara ^b1\n";
    assertEq(lineOfSubpath("L8"), 8);
    assertEq(lineOfSubpath("Causes"), 0);
    assertEq(subpathOffset(text, "L8"), text.indexOf("text\n"));
    assertEq(subpathOffset(text, "L1"), 0);
    assertEq(subpathOffset(text, "L99"), -1);
    assertEq(headingSubpathForLine(text, 8), "Causes of **Cushing**");
    assertEq(headingSubpathForLine(text, 4), "Top");
    assertEq(headingSubpathForLine("plain\ntext", 2), "");
  });
} finally {
  finish();
}
