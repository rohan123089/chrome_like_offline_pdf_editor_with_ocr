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
} from "../js/capture/captureFormat.js";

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
