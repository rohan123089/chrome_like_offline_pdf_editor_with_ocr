/**
 * Capture inbox filename + frontmatter helpers.
 * Run: node tests/capture-format-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  captureNoteText,
  captureRelPath,
  captureSlug,
  localDate,
  pickCaptureRoot,
  classifyAdd,
  extractUrl,
  fileAddMode,
  fileStem,
  addNoteParts,
  parseCaptureItem,
  inboxItemsFrom,
  sourceGroup,
} from "../js/capture/captureFormat.js";
import { readFrontmatter } from "../js/capture/frontmatter.js";

const { test, finish, assert, assertEq } = createNodeHarness("capture-format");

test("captureSlug from first line", () => {
  assertEq(captureSlug("Buy milk\nand eggs"), "buy-milk");
  assertEq(captureSlug(""), "capture");
  assertEq(captureSlug("!!!"), "capture");
});

test("captureRelPath is Inbox/YYYY-MM-DD-HHmm-slug.md", () => {
  const now = new Date(2026, 10, 30, 19, 5, 0); // local Nov 30 2026 19:05
  const rel = captureRelPath("Meeting notes about GI", now);
  assertEq(rel, `Inbox/${localDate(now)}-1905-meeting-notes-about-gi.md`);
});

test("captureNoteText has capture frontmatter and body", () => {
  const now = new Date(2026, 10, 30, 19, 5, 1);
  const text = captureNoteText("Hello world", { now, source: "quick-panel", kind: "thought" });
  assert(text.includes("type: capture"), "type");
  assert(text.includes("tags: [type/capture]"), "tags");
  assert(text.includes("status: new"), "status");
  assert(text.includes("source: quick-panel"), "source");
  assert(text.includes("kind: thought"), "kind");
  assert(text.includes("\nHello world\n"), "body");
  assert(text.startsWith("---\n"), "fm start");
});

test("add-panel is a Capture contract source the Add box writes", () => {
  const text = captureNoteText("from the Add box", { source: "add-panel", kind: "note" });
  assertEq(readFrontmatter(text).fm.source, "add-panel");
  assertEq(sourceGroup("add-panel"), "box");
  assertEq(sourceGroup("quick-panel"), "box", "older synonym still filters as Add box");
});

test("extractUrl / classifyAdd: only a lone http(s) link is a link", () => {
  assertEq(extractUrl("  https://example.com/a?b=1  "), "https://example.com/a?b=1");
  assertEq(extractUrl("see https://example.com"), "");
  assertEq(extractUrl("ftp://example.com"), "");
  assertEq(extractUrl("https://"), "");
  assertEq(classifyAdd("https://example.com").kind, "link");
  assertEq(classifyAdd("buy milk").kind, "note");
});

test("link notes get a url slug and url frontmatter", () => {
  const now = new Date(2026, 11, 3, 8, 30, 0);
  assertEq(captureRelPath("https://www.example.com/post", now), `Inbox/${localDate(now)}-0830-examplecom-post.md`);
  const parts = addNoteParts({ text: "https://example.com/x?a=1" });
  assertEq(parts.kind, "link");
  const text = captureNoteText(parts.body, { kind: parts.kind, url: parts.url, source: "add-panel" });
  assert(text.includes('url: "https://example.com/x?a=1"'), "url fm");
  assert(text.includes("kind: link"), "kind");
});

test("fileAddMode: PDFs and small text files only", () => {
  assertEq(fileAddMode("a.PDF", 5_000_000), "pdf");
  assertEq(fileAddMode("n.txt", 100), "text");
  assertEq(fileAddMode("n.txt", 10_000_000), "");
  assertEq(fileAddMode("pic.png", 10), "");
  assertEq(fileStem("C:/x/My Scan (1).pdf"), "my-scan-1");
});

test("file notes: PDF links its companion, text is inlined", () => {
  const pdf = addNoteParts({ text: "from class", fileName: "Lecture 3.pdf", hasPdf: true }, "2026-12-03-0830-lecture-3");
  assertEq(pdf.kind, "file");
  assertEq(pdf.file, "2026-12-03-0830-lecture-3.pdf");
  assert(pdf.body.includes("[[Inbox/2026-12-03-0830-lecture-3.pdf]]"), "wikilink");
  const txt = addNoteParts({ fileName: "n.txt", fileText: "line1\r\nline2\r\n" });
  assert(txt.body.includes("line1\nline2"), "inlined");
  assertEq(txt.file, "");
});

test("parseCaptureItem reads kind, url and title back", () => {
  const text = captureNoteText("https://example.com/p", { kind: "link", url: "https://example.com/p", now: new Date(2026, 11, 3, 8, 30, 0) });
  const info = parseCaptureItem(text, "Inbox/x.md");
  assertEq(info.kind, "link");
  assertEq(info.url, "https://example.com/p");
  assertEq(info.title, "https://example.com/p");
  const note = parseCaptureItem(captureNoteText("Title line\nsecond\nthird"), "Inbox/y.md");
  assertEq(note.title, "Title line");
  assertEq(note.preview, "second third");
  assertEq(parseCaptureItem("", "Inbox/2026-z.md").title, "2026-z");
});

test("inboxItemsFrom: notes newest first, PDFs ride along, subfolders ignored", () => {
  const files = [
    { rel: "Inbox/a.md", name: "a.md", mtime: 1 },
    { rel: "Inbox/b.md", name: "b.md", mtime: 3 },
    { rel: "Inbox/b.pdf", name: "b.pdf", mtime: 3 },
    { rel: "Inbox/old/c.md", name: "c.md", mtime: 9 },
    { rel: "Notes/d.md", name: "d.md", mtime: 9 },
  ];
  const items = inboxItemsFrom(files);
  assertEq(items.map((i) => i.rel).join(","), "Inbox/b.md,Inbox/a.md");
  assertEq(items[0].companions.join(","), "Inbox/b.pdf");
  assertEq(items[1].companions.length, 0);
});

test("pickCaptureRoot prefers Organized", () => {
  const roots = [
    { id: "a", kind: "electron", name: "Lectures", path: "D:\\Lectures" },
    { id: "b", kind: "electron", name: "Organized", path: "C:\\Users\\x\\Organized" },
  ];
  assertEq(pickCaptureRoot(roots)?.id, "b");
  assertEq(pickCaptureRoot([{ id: "a", kind: "electron", name: "X", path: "C:\\Organized" }])?.id, "a");
  assertEq(pickCaptureRoot([]), null);
});

finish();
