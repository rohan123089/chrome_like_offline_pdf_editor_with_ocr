/**
 * HTML note detection for the note viewer.
 * Run: node tests/html-preview-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { isHtmlName, isNoteName } from "../js/home/homeModel.js";
import { isPlainTextName } from "../js/noteView.js";

const { test, finish, assert } = createNodeHarness("html-preview");

await test("isHtmlName matches .html and .htm", () => {
  assert(isHtmlName("index.html"));
  assert(isHtmlName("Page.HTM"));
  assert(!isHtmlName("notes.md"));
  assert(!isHtmlName("page.html.tmp"));
});

await test("isNoteName includes HTML", () => {
  assert(isNoteName("draft.html"));
  assert(isNoteName("legacy.htm"));
  assert(!isNoteName("style.css"));
});

await test("isNoteName includes YAML and TOML", () => {
  assert(isNoteName("values.yaml"));
  assert(isNoteName("config.YML"));
  assert(isNoteName("pyproject.toml"));
  assert(!isNoteName("archive.tar"));
});

await test("isPlainTextName treats YAML and TOML like txt/json", () => {
  assert(isPlainTextName("app.yaml"));
  assert(isPlainTextName("config.yml"));
  assert(isPlainTextName("Cargo.toml"));
  assert(!isPlainTextName("readme.md"));
});

finish();