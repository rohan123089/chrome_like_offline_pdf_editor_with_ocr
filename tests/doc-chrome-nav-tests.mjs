/**
 * Bottom doc-chrome nav model / chapters / drag (Node).
 * Run: node tests/doc-chrome-nav-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  chapterPaneFromNoteLinks,
  chapterPaneFromOutline,
  chapterPaneFromPages,
  outlineParentFocusId,
} from "../js/core/docChromeNavChapters.js";
import {
  DOC_CHROME_DRAG_MIME,
  parseDocChromeDrag,
  serializeDocChromeDrag,
} from "../js/core/docChromeNavDrag.js";
import { buildDocChromeNavModel } from "../js/core/docChromeNavModel.js";
import { filterRecentsForSheet } from "../js/core/docChromeNavRecents.js";
import { buildBrowseModel, buildStructure, collapseTrail, pathId } from "../js/core/docChromeNavBrowse.js";
import { tabKey } from "../js/docTabs.js";

const { test, finish, assert, assertEq } = createNodeHarness("doc-chrome-nav");

await test("filterRecentsForSheet skips open keys and paths", () => {
  const open = [
    { key: tabKey({ sourcePath: "C:\\a\\one.pdf" }), sourcePath: "C:\\a\\one.pdf" },
    { key: tabKey({ sourcePath: "notes/week.md" }), sourcePath: "notes/week.md" },
  ];
  const recent = [
    { sourcePath: "C:/a/one.pdf", pdfName: "one.pdf" },
    { sourcePath: "C:\\a\\two.pdf", pdfName: "two.pdf" },
    { sourcePath: "notes\\week.md", pdfName: "week.md" },
    { sourcePath: "notes/other.md", pdfName: "other.md" },
    { fingerprint: "x", pdfName: "" },
  ];
  const out = filterRecentsForSheet(recent, open, { limit: 12 });
  assertEq(out.map((r) => r.pdfName).join("|"), "two.pdf|other.md");
});

await test("chapterPaneFromOutline drills parents and children", () => {
  const tree = [
    {
      id: "a",
      title: "Ch 1",
      page: 1,
      items: [
        { id: "a1", title: "1.1", page: 2, items: [] },
        { id: "a2", title: "1.2", page: 5, items: [{ id: "a2a", title: "deep", page: 6, items: [] }] },
      ],
    },
    { id: "b", title: "Ch 2", page: 10, items: [] },
  ];
  const top = chapterPaneFromOutline(tree, null);
  assertEq(top.mode, "pdf-outline");
  assertEq(top.children.map((c) => c.id).join("|"), "a|b");
  assert(top.children[0].hasChildren);

  const mid = chapterPaneFromOutline(tree, "a");
  assertEq(mid.breadcrumb.map((c) => c.id).join("|"), "a");
  assertEq(mid.children.map((c) => c.id).join("|"), "a1|a2");
  assertEq(outlineParentFocusId(tree, "a2"), "a");
  assertEq(outlineParentFocusId(tree, "a"), null);
});

await test("chapterPaneFromPages builds a page rail", () => {
  const pane = chapterPaneFromPages(3, 2);
  assertEq(pane.mode, "pages");
  assertEq(pane.children.length, 3);
  assertEq(pane.currentId, "page:2");
});

await test("chapterPaneFromNoteLinks lists parent then kids", () => {
  const pane = chapterPaneFromNoteLinks({
    parent: { path: "Course/Index.md", name: "Index" },
    kids: [
      { path: "Course/L1.md", name: "L1" },
      { path: "Course/L2.md", name: "L2" },
    ],
    currentPath: "Course/L1.md",
  });
  assertEq(pane.mode, "note-links");
  assertEq(pane.children[0].kind, "parent");
  assertEq(pane.currentId, "note:Course/L1.md");
  assertEq(pane.children.length, 3);
});

await test("buildDocChromeNavModel picks chapter mode from surface", () => {
  const pdf = buildDocChromeNavModel({
    surface: "pdf",
    openTabs: [{ id: "t1", name: "a.pdf", kind: "pdf", key: "path:a.pdf", active: true }],
    outlineItems: [{ id: "x", title: "Intro", page: 1, items: [] }],
    recents: [{ sourcePath: "b.pdf", pdfName: "b.pdf" }],
  });
  assertEq(pdf.chapter.mode, "pdf-outline");
  assertEq(pdf.recents[0].pdfName, "b.pdf");

  const pages = buildDocChromeNavModel({
    surface: "pdf",
    pageCount: 2,
    currentPage: 1,
    outlineItems: [],
  });
  assertEq(pages.chapter.mode, "pages");

  const note = buildDocChromeNavModel({
    surface: "note",
    noteKids: [{ path: "a.md", name: "A" }],
    noteCurrentPath: "a.md",
  });
  assertEq(note.chapter.mode, "note-links");
});

await test("drag payload round-trip", () => {
  const raw = serializeDocChromeDrag({
    kind: "tab",
    tabId: "t9",
    name: "Lecture.pdf",
    sourcePath: "C:\\L.pdf",
    page: 4,
  });
  const back = parseDocChromeDrag(raw);
  assertEq(back.kind, "tab");
  assertEq(back.tabId, "t9");
  assertEq(back.page, 4);
  assert(DOC_CHROME_DRAG_MIME.includes("kula"));
  assertEq(parseDocChromeDrag("{nope"), null);
  assertEq(parseDocChromeDrag(JSON.stringify({ kind: "nope" })), null);
});

const BASE = "C:\\v\\Exam 4\\";
const chap = (n) => ({ path: `${BASE}${n}.md`, name: `${n}.md` });
const browseSnap = () => ({
  surface: "note",
  openTabs: [
    { id: "t1", name: "A.md", kind: "note", sourcePath: `${BASE}A.md`, active: true },
    { id: "t2", name: "B.pdf", kind: "pdf", sourcePath: `${BASE}B.pdf`, pinned: true },
  ],
  recents: [
    { pdfName: "old.md", sourcePath: "C:\\o\\old.md", lastOpenedAt: "2026-01-01T00:00:00Z" },
    { pdfName: "new.md", sourcePath: "C:\\o\\new.md", lastOpenedAt: "2026-02-01T00:00:00Z" },
  ],
  noteCurrentPath: `${BASE}Mumps.md`,
  binder: { indexPath: `${BASE}Journey.md`, indexName: "Journey", chapters: [chap("Flora"), chap("Mumps"), chap("Eye")] },
  browse: {
    trail: [{ name: "Organized", rel: "" }, { name: "Micro", rel: "Micro" }, { name: "Exam 4", rel: "Micro/Exam 4" }],
    files: [
      { name: "Journey.md", path: `${BASE}Journey.md`, mtime: 5, tags: ["micro"] },
      { name: "Flora.md", path: `${BASE}Flora.md`, mtime: 9, tags: ["oral", "micro"] },
      { name: "Extra.md", path: `${BASE}Extra.md`, mtime: 1, tags: [] },
    ],
    dirs: [{ name: "Old", rel: "Micro/Exam 4/Old" }],
    current: { name: "Mumps.md", path: `${BASE}Mumps.md`, tags: ["oral"], headings: [{ level: 1, text: "Mumps" }] },
    tagsByPath: {},
  },
});

await test("buildBrowseModel: Show lists, counts and pinned subset", () => {
  const m = buildBrowseModel(browseSnap(), { show: "open" });
  assertEq(m.items.length, 2);
  assertEq(m.counts.pinned, 1);
  assertEq(buildBrowseModel(browseSnap(), { show: "pinned" }).items[0].name, "B");
  const r = buildBrowseModel(browseSnap(), { show: "recent" });
  assertEq(r.items.map((i) => i.name).join("|"), "new|old"); // auto sort: newest first
});

await test("buildBrowseModel: folder show lists dirs first, tag filter and search narrow it", () => {
  const all = buildBrowseModel(browseSnap(), { show: "folder" });
  assertEq(all.items[0].kind, "dir");
  assertEq(all.tagChips[0].tag.toLowerCase(), "micro");
  const tagged = buildBrowseModel(browseSnap(), { show: "folder", tag: "oral" });
  assertEq(tagged.items.map((i) => i.name).join("|"), "Flora");
  const searched = buildBrowseModel(browseSnap(), { show: "folder", query: "extra" });
  assertEq(searched.items.map((i) => i.name).join("|"), "Extra");
  const byTime = buildBrowseModel(browseSnap(), { show: "folder", sort: "time" });
  assertEq(byTime.items.filter((i) => i.kind === "file").map((i) => i.name).join("|"), "Flora|Journey|Extra");
});

await test("buildStructure: binder position, neighbours and siblings", () => {
  const st = buildStructure(browseSnap());
  assertEq(st.mode, "binder");
  assertEq(st.index.name, "Journey");
  assertEq(st.chapters.length, 3);
  assertEq(st.position.n, 2);
  assertEq(st.position.prev.name, "Flora");
  assertEq(st.position.next.name, "Eye");
  assertEq(st.siblings.map((s) => s.name).join("|"), "Extra");
  assertEq(st.current.headings.length, 1);
});

await test("buildStructure: index note itself, solo note and no document", () => {
  const onIndex = buildStructure({ ...browseSnap(), noteCurrentPath: `${BASE}Journey.md` });
  assert(onIndex.index.isCurrent);
  assertEq(onIndex.position.n, 0);
  assertEq(onIndex.position.next.name, "Flora");
  const solo = buildStructure({ ...browseSnap(), binder: null, noteKids: [], noteParent: null });
  assertEq(solo.mode, "solo");
  assertEq(buildStructure({ surface: "none" }).mode, "none");
});

await test("collapseTrail folds the middle and pathId normalises", () => {
  const t = ["a", "b", "c", "d", "e", "f"].map((name) => ({ name, rel: name }));
  const c = collapseTrail(t, 4);
  assertEq(c.map((s) => s.type).join(","), "seg,ellipsis,seg,seg");
  assertEq(c[1].hidden.length, 3);
  assertEq(collapseTrail(t.slice(0, 3), 4).length, 3);
  assertEq(pathId("C:\\A\\b.MD"), "c:/a/b.md");
});

finish();
