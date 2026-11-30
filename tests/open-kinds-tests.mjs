/**
 * P5 open-kind table. Run: node tests/open-kinds-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  openKindForName,
  isViewerFileName,
  isViewerKind,
  UNSAFE_EXT,
  mimeForMediaName,
} from "../js/home/openKinds.js";

const { test, finish, assert, assertEq } = createNodeHarness("open-kinds");

await test("maps common extensions", () => {
  assertEq(openKindForName("a.pdf"), "pdf");
  assertEq(openKindForName("n.md"), "note");
  assertEq(openKindForName("w.docx"), "docx");
  assertEq(openKindForName("s.pptx"), "pptx");
  assertEq(openKindForName("t.xlsx"), "sheet");
  assertEq(openKindForName("song.mp3"), "media");
  assertEq(openKindForName("clip.mp4"), "media");
  assertEq(openKindForName("pic.png"), "image");
  assertEq(openKindForName("weird.xyz"), "other");
  assertEq(openKindForName("run.exe"), "unsafe");
});

await test("viewer kinds", () => {
  assert(isViewerKind("pptx") && isViewerKind("sheet") && isViewerKind("media") && isViewerKind("image"));
  assert(!isViewerKind("pdf") && !isViewerKind("note") && !isViewerKind("docx"));
  assert(isViewerFileName("deck.pptx") && isViewerFileName("sheet.xlsx") && isViewerFileName("a.mp3"));
  assert(!isViewerFileName("a.pdf") && !isViewerFileName("a.docx"));
});

await test("unsafe and media mime", () => {
  assert(UNSAFE_EXT.test("x.bat") && UNSAFE_EXT.test("y.lnk"));
  assertEq(mimeForMediaName("a.mp3"), "audio/mpeg");
  assertEq(mimeForMediaName("a.mp4"), "video/mp4");
});

finish();
