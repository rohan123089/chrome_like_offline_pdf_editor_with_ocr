/**
 * Binder index / chapter navigation (Node).
 * Run: node tests/binder-nav-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  BINDER_NAV_PALETTE_COMMANDS,
  NEXT_CHAPTER_COMMAND_ID,
  PREV_CHAPTER_COMMAND_ID,
} from "../js/core/binderNavCommands.js";
import {
  chapterPaneFromBinder,
  listBinderChaptersFromIndexText,
  parseBinderFrontmatter,
  stepBinderChapter,
} from "../js/core/binderNav.js";
import { buildDocChromeNavModel } from "../js/core/docChromeNavModel.js";
import { pathKey } from "../js/core/linkListNav.js";

const { test, finish, assert, assertEq } = createNodeHarness("binder-nav");

await test("parseBinderFrontmatter reads binder wikilink, plain name, and type: binder", () => {
  const chapter = parseBinderFrontmatter(`---
type: class-note
binder: "[[Renal Block Binder]]"
---\n# Ch 1`);
  assertEq(chapter.binderTarget, "Renal Block Binder");
  assert(!chapter.isBinderType);

  const plain = parseBinderFrontmatter(`---
binder: Week 3 Index
---\n`);
  assertEq(plain.binderTarget, "Week 3 Index");

  const index = parseBinderFrontmatter(`---
type: binder
title: Block index
---
[[Alpha]] [[Beta]]`);
  assert(index.isBinderType);
  assertEq(index.binderTarget, null);
});

await test("listBinderChaptersFromIndexText ignores frontmatter links", () => {
  const text = `---
related: "[[Skip Me]]"
type: binder
---

# Chapters

[[First]] then [[Second]] and ![[Embed]] and [[First]] again.
`;
  const targets = listBinderChaptersFromIndexText(text).map((t) => t.target);
  assertEq(targets.join("|"), "First|Second");
});

await test("chapterPaneFromBinder mirrors note-links shape with mode binder", () => {
  const pane = chapterPaneFromBinder({
    indexPath: "Course/Binder.md",
    indexName: "Binder",
    chapters: [
      { path: "Course/Ch1.md", name: "Ch1.md" },
      { path: "Course/Ch2.md", name: "Ch2.md" },
    ],
    currentPath: "Course/Ch1.md",
  });
  assertEq(pane.mode, "binder");
  assertEq(pane.children[0].kind, "parent");
  assertEq(pane.currentId, "note:Course/Ch1.md");
  assertEq(pane.children.length, 3);
  assertEq(pane.breadcrumb[0].title, "Binder");
});

await test("stepBinderChapter next/prev through index and chapters", () => {
  const chapters = [
    { path: "C:/vault/Ch1.md", name: "Ch1.md" },
    { path: "C:/vault/Ch2.md", name: "Ch2.md" },
  ];
  const index = "C:/vault/Binder.md";

  const fromIndex = stepBinderChapter(chapters, index, "next", { indexPath: index });
  assert(fromIndex.ok, "next from index");
  assertEq(fromIndex.file.name, "Ch1.md");

  const mid = stepBinderChapter(chapters, chapters[0].path, "next", { indexPath: index });
  assert(mid.ok && mid.file.name === "Ch2.md");

  const back = stepBinderChapter(chapters, chapters[0].path, "prev", { indexPath: index });
  assert(back.ok && pathKey(back.file.path) === pathKey(index));

  const end = stepBinderChapter(chapters, chapters[1].path, "next", { indexPath: index });
  assert(!end.ok && end.reason === "at-end");
});

await test("buildDocChromeNavModel uses binder pane when snap.binder set", () => {
  const model = buildDocChromeNavModel({
    surface: "note",
    noteCurrentPath: "Course/Ch1.md",
    binder: {
      indexPath: "Course/Binder.md",
      indexName: "Binder",
      chapters: [{ path: "Course/Ch1.md", name: "Ch1.md" }],
    },
  });
  assertEq(model.chapter.mode, "binder");
});

await test("palette command ids", () => {
  assertEq(BINDER_NAV_PALETTE_COMMANDS.length, 2);
  assertEq(NEXT_CHAPTER_COMMAND_ID, "nav.next-chapter");
  assertEq(PREV_CHAPTER_COMMAND_ID, "nav.prev-chapter");
  assertEq(BINDER_NAV_PALETTE_COMMANDS[0].action, "next");
});

finish();