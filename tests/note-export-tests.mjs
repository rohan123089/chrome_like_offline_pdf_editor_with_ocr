/**
 * Note export + docx import/export (Node). Run: node tests/note-export-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  NOTE_EXPORT_FORMATS,
  buildNoteExport,
  exportStem,
  getExportFormat,
  markdownToPlainText,
  markdownToSimpleHtml,
  normalizeExportFormatId,
  suggestExportName,
} from "../js/core/noteExport.js";
import {
  NOTE_EXPORT_PALETTE_COMMANDS,
  EXPORT_NOTE_PDF_COMMAND_ID,
} from "../js/core/noteExportCommands.js";
import {
  docxToMarkdown,
  isDocxName,
  markdownToDocx,
  markdownToDocxBlocks,
  suggestMarkdownNameFromDocx,
} from "../js/core/docxImport.js";

const { test, finish, assert, assertEq } = createNodeHarness("note-export");

await test("format table and filenames", () => {
  assert(NOTE_EXPORT_FORMATS.length >= 5);
  assertEq(getExportFormat("pdf")?.ext, "pdf");
  assertEq(exportStem("Course/Week 1/Lecture.md"), "Lecture");
  assertEq(suggestExportName("Lecture.md", "pdf"), "Lecture.pdf");
  assertEq(suggestExportName("Lecture.md", "docx"), "Lecture.docx");
  assertEq(normalizeExportFormatId("nope", "md"), "md");
  assert(NOTE_EXPORT_PALETTE_COMMANDS.some((c) => c.id === EXPORT_NOTE_PDF_COMMAND_ID));
});

await test("plain text and simple HTML strip markers", () => {
  const md = "# Title\n\nHello **world** and a [link](https://x.test).\n";
  const txt = markdownToPlainText(md);
  assert(txt.includes("Title"));
  assert(txt.includes("Hello world"));
  assert(!txt.includes("**"));
  const html = markdownToSimpleHtml(md, { title: "T" });
  assert(html.includes("<!DOCTYPE html>"));
  assert(html.includes("<title>T</title>"));
  assert(html.includes("Hello"));
});

await test("buildNoteExport md/txt/html", async () => {
  const md = "# Hi\n\nBody";
  const asMd = await buildNoteExport({ text: md, name: "n.md", format: "md" });
  assertEq(new TextDecoder().decode(asMd.bytes), md);
  assertEq(asMd.filename, "n.md");

  const asTxt = await buildNoteExport({ text: md, name: "n.md", format: "txt" });
  assert(new TextDecoder().decode(asTxt.bytes).includes("Hi"));
  assertEq(asTxt.filename, "n.txt");

  const asHtml = await buildNoteExport({ text: md, name: "n.md", format: "html", title: "Hi" });
  assert(new TextDecoder().decode(asHtml.bytes).includes("<html"));
  assertEq(asHtml.filename, "n.html");
});

await test("buildNoteExport pdf uses injected markdownToPdf", async () => {
  const fake = async (text) => new TextEncoder().encode(`PDF:${text.slice(0, 8)}`);
  const out = await buildNoteExport({
    text: "# Hello PDF",
    name: "a.md",
    format: "pdf",
    markdownToPdf: fake,
  });
  assertEq(out.filename, "a.pdf");
  assert(new TextDecoder().decode(out.bytes).startsWith("PDF:"));
});

await test("docx name helpers and markdown blocks", () => {
  assert(isDocxName("Lecture.docx"));
  assert(!isDocxName("Lecture.md"));
  assertEq(suggestMarkdownNameFromDocx("Folder/Lecture.docx"), "Lecture.md");
  const blocks = markdownToDocxBlocks("# A\n\nPara one.\n\n## B\n\nMore");
  assertEq(blocks[0].type, "h1");
  assertEq(blocks[0].text, "A");
  assertEq(blocks[1].type, "p");
  assertEq(blocks[2].type, "h2");
});

await test("markdownToDocx zip + mammoth round-trip", async () => {
  const bytes = markdownToDocx("# Heading\n\nHello **world** from Word.", { title: "" });
  assert(bytes instanceof Uint8Array);
  assert(bytes.length > 40);
  // ZIP local header signature PK\x03\x04
  assertEq(bytes[0], 0x50);
  assertEq(bytes[1], 0x4b);

  const { markdown, messages } = await docxToMarkdown(bytes);
  assert(typeof markdown === "string");
  assert(Array.isArray(messages));
  assert(/Heading/i.test(markdown), `expected Heading in: ${markdown.slice(0, 120)}`);
  assert(/Hello/i.test(markdown), `expected Hello in: ${markdown.slice(0, 120)}`);
});

await test("buildNoteExport docx uses markdownToDocx", async () => {
  const out = await buildNoteExport({
    text: "# X\n\nY",
    name: "note.md",
    format: "docx",
    markdownToDocx,
  });
  assertEq(out.filename, "note.docx");
  assert(out.bytes[0] === 0x50 && out.bytes[1] === 0x4b);
});

finish();
