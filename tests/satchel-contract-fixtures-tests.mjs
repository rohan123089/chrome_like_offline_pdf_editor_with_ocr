/**
 * Shared contract fixtures: desktop parsers must accept the same files Satchel tests use.
 * Run: node tests/satchel-contract-fixtures-tests.mjs
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createNodeHarness } from "./node-harness.mjs";
import { parseCaptureItem } from "../js/capture/captureFormat.js";
import { parseCard } from "../js/keep/cardModel.js";
import { tickEdit, parseTaskText } from "../js/todo/todoModel.js";

const { test, finish, assert, assertEq } = createNodeHarness("satchel-contract-fixtures");
const root = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "contracts");
const read = (name) => readFileSync(join(root, name), "utf8");

await test("inbox-note.md matches capture contract", () => {
  const item = parseCaptureItem(read("inbox-note.md"), "Inbox/x.md");
  assertEq(item.kind, "note");
  assertEq(item.status, "new");
  assertEq(item.source, "phone");
  assertEq(item.title, "Buy milk before rounds");
  assert(item.labels.includes("Ideas"), "labels");
});

await test("inbox-link.md matches capture contract", () => {
  const item = parseCaptureItem(read("inbox-link.md"));
  assertEq(item.kind, "link");
  assertEq(item.url, "https://example.org/post");
  assertEq(item.site, "example.org");
});

await test("keep-card.md matches Keep contract", () => {
  const card = parseCard(read("keep-card.md"));
  assertEq(card.kind, "note");
  assertEq(card.color, "sky");
  assertEq(card.rank, "a0");
  assertEq(card.title, "First line is the title.");
  assert(card.labels.includes("Ideas"), "labels");
});

await test("todo-note.md tick round-trip fields", () => {
  const line = "Email Dr. Sackett 📅 2026-12-05 ⏫ #research [list:: st] [at:: 09:00]";
  const parsed = parseTaskText(line);
  assertEq(parsed.due, "2026-12-05");
  assertEq(parsed.list, "st");
  assertEq(parsed.at, "09:00");
  const edit = tickEdit(line, new Date(2026, 11, 5));
  assert(edit.replace.startsWith("[x] "), "ticked");
});

await test("saved-page.md has saved-page frontmatter", () => {
  const raw = read("saved-page.md");
  assert(raw.includes("type: saved-page"), "type");
  assert(raw.includes("status: new"), "status");
  assert(raw.includes("url:"), "url");
  assert(raw.includes("How podocytes keep protein out of the urine"), "title body");
});

finish();
