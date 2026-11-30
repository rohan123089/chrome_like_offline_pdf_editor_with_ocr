/**
 * Renames and moves made outside Kula, found by comparing scans (js/home/renameDetect.js).
 * Run: node tests/rename-detect-tests.mjs
 */

import { createNodeHarness } from "./node-harness.mjs";
import { detectRenames, identityKey } from "../js/home/renameDetect.js";

const { test, finish, assert, assertEq } = createNodeHarness("rename-detect");
const f = (rel, size, mtime, extra = {}) => ({ rel, size, mtime, ...extra });

try {
  await test("a renamed or moved file is matched by size and modified time", () => {
    const before = [f("A.md", 10, 1000), f("B.md", 20, 2000), f("Topics/C.md", 30, 3000)];
    const after = [f("A2.md", 10, 1000), f("B.md", 20, 2000), f("Archive/C.md", 30, 3000)];
    assertEq(JSON.stringify(detectRenames(before, after)), JSON.stringify([{ fromRel: "A.md", toRel: "A2.md" }, { fromRel: "Topics/C.md", toRel: "Archive/C.md" }]));
  });

  await test("edits, deletes, new files, empty files and ambiguous matches are not renames", () => {
    assertEq(detectRenames([f("A.md", 10, 1)], [f("A.md", 12, 2)]).length, 0, "edited in place");
    assertEq(detectRenames([f("A.md", 10, 1)], []).length, 0, "deleted");
    assertEq(detectRenames([], [f("N.md", 10, 1)]).length, 0, "new");
    assertEq(detectRenames([f("E.md", 0, 1)], [f("E2.md", 0, 1)]).length, 0, "empty files");
    assertEq(detectRenames([f("A.md", 5, 9), f("B.md", 5, 9)], [f("C.md", 5, 9)]).length, 0, "two candidates");
    assertEq(detectRenames([f("A.md", 5, 9)], [f("X.md", 5, 9), f("Y.md", 5, 9)]).length, 0, "two targets");
  });

  await test("moves Kula made itself are ignored; a case-only rename is not a move", () => {
    assertEq(detectRenames([f("A.md", 10, 1)], [f("Z/A.md", 10, 1)], { ignore: new Set(["z/a.md"]) }).length, 0);
    assertEq(detectRenames([f("a.md", 10, 1)], [f("A.md", 10, 1)]).length, 0);
  });

  await test("content hash matches across size/mtime drift; different hash is not a move", () => {
    assert(identityKey(f("A.md", 10, 1, { hash: "abc" })).startsWith("h:"));
    const moved = detectRenames(
      [f("A.md", 10, 1, { hash: "deadbeef" })],
      [f("B/A.md", 99, 999, { hash: "deadbeef" })],
    );
    assertEq(JSON.stringify(moved), JSON.stringify([{ fromRel: "A.md", toRel: "B/A.md" }]));
    assertEq(
      detectRenames(
        [f("Old.md", 10, 1, { hash: "aaa" })],
        [f("New.md", 10, 1, { hash: "bbb" })],
      ).length,
      0,
      "same size|mtime but different hash",
    );
  });

  await test("inode/dev identity pairs a move when hash is absent", () => {
    const pairs = detectRenames(
      [f("A.md", 10, 1, { ino: 42, dev: 1 })],
      [f("Z/A.md", 10, 1, { ino: 42, dev: 1 })],
    );
    assertEq(JSON.stringify(pairs), JSON.stringify([{ fromRel: "A.md", toRel: "Z/A.md" }]));
  });
} finally {
  finish();
}
