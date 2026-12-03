/**
 * Capture Inbox “new since last look” helpers.
 * Run: node tests/inbox-seen-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  countNewInboxCaptures,
  inboxCaptureFiles,
  isInboxCaptureRel,
} from "../js/capture/inboxSeen.js";

const { test, finish, assert, assertEq } = createNodeHarness("inbox-seen");

test("isInboxCaptureRel only direct Inbox/*.md", () => {
  assert(isInboxCaptureRel("Inbox/2026-11-30-1905-hello.md"));
  assert(!isInboxCaptureRel("Inbox/nested/x.md"));
  assert(!isInboxCaptureRel("Notes/Inbox/x.md"));
  assert(!isInboxCaptureRel("Inbox/photo.png"));
});

test("countNewInboxCaptures uses mtime vs lookAt", () => {
  const files = [
    { rel: "Inbox/a.md", mtime: 100 },
    { rel: "Inbox/b.md", mtime: 200 },
    { rel: "Other/c.md", mtime: 300 },
  ];
  assertEq(inboxCaptureFiles(files).length, 2);
  assertEq(countNewInboxCaptures(files, 150), 1);
  assertEq(countNewInboxCaptures(files, 0), 2);
  assertEq(countNewInboxCaptures(files, 250), 0);
});

finish();
