/**
 * Folder next/prev sibling navigation (Node).
 * Run: node tests/folder-nav-tests.mjs
 */
import { createNodeHarness } from "./node-harness.mjs";
import {
  FOLDER_NAV_PALETTE_COMMANDS,
  NEXT_FILE_COMMAND_ID,
  PREV_FILE_COMMAND_ID,
} from "../js/core/folderNavCommands.js";
import {
  coerceEntry,
  isIgnoredSiblingName,
  isNavigableSiblingName,
  listFolderSiblings,
  naturalCompare,
  nextFile,
  normalizePath,
  prevFile,
  sameFolderAs,
  siblingKind,
} from "../js/core/folderNav.js";

const { test, finish, assert, assertEq } = createNodeHarness("folder-nav");

await test("naturalCompare puts Lecture 2 before Lecture 10", () => {
  assert(naturalCompare("Lecture 2.md", "Lecture 10.md") < 0, "2 before 10");
  assert(naturalCompare("Lecture 10.md", "Lecture 2.md") > 0, "10 after 2");
  const names = ["Lecture 10.md", "Lecture 1.md", "Lecture 2.md"];
  names.sort(naturalCompare);
  assertEq(names.join("|"), "Lecture 1.md|Lecture 2.md|Lecture 10.md");
});

await test("normalizePath and sameFolderAs handle slash and backslash", () => {
  assertEq(normalizePath("Course\\Week 1\\a.md"), "Course/Week 1/a.md");
  assertEq(normalizePath("Course/Week 1/"), "Course/Week 1");
  assert(sameFolderAs("Course/Week 1/a.md", "Course/Week 1/b.pdf"));
  assert(!sameFolderAs("Course/Week 1/a.md", "Course/Week 2/a.md"));
});

await test("ignored/temp and non-doc names are skipped", () => {
  assert(isIgnoredSiblingName(".hidden.md"));
  assert(isIgnoredSiblingName("~syncthing~Lecture.md.tmp"));
  assert(isIgnoredSiblingName(".syncthing.Lecture.md.tmp"));
  assert(isIgnoredSiblingName("~$Lecture.md"));
  assert(isIgnoredSiblingName("draft.tmp"));
  assert(isIgnoredSiblingName("note.bak"));
  assert(isNavigableSiblingName("notes.json"), "JSON notes are navigable with other Studio file types");
  assert(isNavigableSiblingName("Lecture 2.md"));
  assert(isNavigableSiblingName("Slides.pdf"));
  assert(isNavigableSiblingName("readme.txt"));
  assert(isNavigableSiblingName("preview.html"));
  assertEq(siblingKind("x.PDF"), "pdf");
  assertEq(siblingKind("x.md"), "md");
  assertEq(siblingKind("notes.json"), "txt");
});

await test("listFolderSiblings sorts mixed md/pdf and drops other folders' files", () => {
  const entries = [
    "Course/Lecture 10.md",
    "Course/Lecture 2.pdf",
    "Course/readme.txt",
    "Course/~$lock.md",
    "Course/notes.json",
    "Other/Lecture 3.md",
    { name: "Lecture 1.md", rel: "Course/Lecture 1.md" },
    { name: "~syncthing~x.md.tmp", path: "Course/~syncthing~x.md.tmp" },
  ];
  const listed = listFolderSiblings(entries, "Course/Lecture 2.pdf");
  assertEq(listed.total, 5);
  assertEq(listed.siblings.map((s) => s.name).join("|"), "Lecture 1.md|Lecture 2.pdf|Lecture 10.md|notes.json|readme.txt");
  assertEq(listed.index, 1);
  assertEq(listed.current?.name, "Lecture 2.pdf");
  assertEq(listed.parent, "Course");
});

await test("nextFile / prevFile stop at ends with status messages", () => {
  const entries = [
    "Course/Lecture 1.md",
    "Course/Lecture 2.md",
    "Course/Lecture 10.md",
  ];
  const midNext = nextFile(entries, "Course/Lecture 2.md");
  assert(midNext.ok, "next from middle");
  if (midNext.ok) assertEq(midNext.file.name, "Lecture 10.md");

  const midPrev = prevFile(entries, "Course/Lecture 2.md");
  assert(midPrev.ok, "prev from middle");
  if (midPrev.ok) assertEq(midPrev.file.name, "Lecture 1.md");

  const atEnd = nextFile(entries, "Course/Lecture 10.md");
  assert(!atEnd.ok && atEnd.reason === "at-end", "stop at end");
  assert(/last file/i.test(atEnd.message), atEnd.message);

  const atStart = prevFile(entries, "Course/Lecture 1.md");
  assert(!atStart.ok && atStart.reason === "at-start", "stop at start");
  assert(/first file/i.test(atStart.message), atStart.message);
});

await test("nextFile accepts a precomputed SiblingList", () => {
  const listed = listFolderSiblings(
    ["A/1.md", "A/2.md", "A/3.md"],
    "A/1.md",
  );
  const n = nextFile(listed);
  assert(n.ok && n.file.name === "2.md");
  const again = nextFile(listed);
  assert(again.ok && again.file.name === "2.md", "list is not mutated; still from index 0");
});

await test("not-found / empty / single-file reasons", () => {
  const missing = nextFile(["A/1.md", "A/2.md"], "A/missing.md");
  assert(!missing.ok && missing.reason === "not-found");

  const empty = prevFile(["A/notes.bak", "A/.hidden.md"], "A/notes.bak");
  assert(!empty.ok && empty.reason === "empty");

  const only = nextFile(["Solo/only.md"], "Solo/only.md");
  assert(!only.ok && only.reason === "no-siblings");
});

await test("kinds filter can restrict to pdf or notes only", () => {
  const entries = ["F/a.md", "F/b.pdf", "F/c.txt"];
  const pdfs = listFolderSiblings(entries, "F/b.pdf", { kinds: ["pdf"] });
  assertEq(pdfs.total, 1);
  assertEq(pdfs.siblings[0].name, "b.pdf");

  const notes = listFolderSiblings(entries, "F/a.md", { kinds: ["note"] });
  assertEq(notes.total, 2);
  assertEq(notes.siblings.map((s) => s.name).join("|"), "a.md|c.txt");
});

await test("coerceEntry accepts Home scan objects", () => {
  const a = coerceEntry({ name: "L2.md", rel: "Pharm/L2.md" });
  assertEq(a?.path, "Pharm/L2.md");
  const b = coerceEntry({ name: "L3.md" }, "Pharm");
  assertEq(b?.path, "Pharm/L3.md");
});

await test("palette command descriptors exist without app wiring", () => {
  assertEq(FOLDER_NAV_PALETTE_COMMANDS.length, 2);
  assertEq(NEXT_FILE_COMMAND_ID, "nav.next-file");
  assertEq(PREV_FILE_COMMAND_ID, "nav.prev-file");
  assertEq(FOLDER_NAV_PALETTE_COMMANDS[0].action, "next");
  assertEq(FOLDER_NAV_PALETTE_COMMANDS[1].action, "prev");
  assert(FOLDER_NAV_PALETTE_COMMANDS[0].title.includes("Next"));
});

finish();
