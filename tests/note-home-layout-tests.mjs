/**
 * Home + an open .md must keep a one-column workspace. The pages sidebar is
 * display:none on Home, so a two-column grid collapses the viewer to 0 width
 * (tab shows, note is blank). Run: node tests/note-home-layout-tests.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";

const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "chrome_like_offline_pdf_editor.html"), "utf8");
const { test, finish } = createNodeHarness("note-home-layout");

await test("opening a note from Home does not drop the one-column layout", ({ assert }) => {
  assert(!/libraryHome:not\(\.note-doc-open\)[^{]*#workspace/.test(html), "do not exclude .note-doc-open from Home's 1fr grid — that blanks the note");
  assert(/body\.libraryHome:not\(\.side-open\) #workspace\{grid-template-columns:1fr\}/.test(html), "Home stays one column unless a side/split pane is open");
});

await test("the note fills the viewer while Home is still underneath", ({ assert }) => {
  assert(/body\.note-doc-open #viewer\{[^}]*display:flex/.test(html), "viewer is a column so #noteDoc can flex-fill");
  assert(/#noteDoc\{[^}]*flex:1/.test(html), "#noteDoc grows to fill the viewer");
});

finish();
