/**
 * Ctrl+F matching (js/find/findText.js) and the note editor's file access (electron/textFiles.cjs).
 * Run: node tests/find-text-tests.mjs
 */

import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNodeHarness } from "./node-harness.mjs";
import { buildSearchText, findMatches, foldQuery, matchBounds, matchSegments } from "../js/find/findText.js";

const requireCjs = createRequire(import.meta.url);
const tf = requireCjs("../electron/textFiles.cjs");
const { test, finish, assert, assertEq } = createNodeHarness("find-text");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "find-text-"));

try {
  await test("case, accents and runs of whitespace don't matter", () => {
    const search = buildSearchText(["The  Café\tRÉSUMÉ"]);
    assertEq(findMatches(search, foldQuery("cafe resume")).length, 1);
    assertEq(findMatches(search, foldQuery("  CAFÉ ")).length, 1);
  });

  await test("matches map back to source offsets", () => {
    const search = buildSearchText(["say hello world"]);
    const [[s, e]] = findMatches(search, foldQuery("hello"));
    assertEq(JSON.stringify(matchBounds(search, s, e)), JSON.stringify({ startPiece: 0, startOffset: 4, endPiece: 0, endOffset: 9 }));
  });

  await test("a phrase spans pieces, split per piece without the joining space", () => {
    const pieces = ["adrenal", "cortex"];
    const search = buildSearchText(pieces, (i) => i === 0);
    const [[s, e]] = findMatches(search, foldQuery("adrenal cortex"));
    const segs = matchSegments(search, s, e);
    assertEq(segs.length, 2);
    assertEq(JSON.stringify(segs[0]), JSON.stringify({ piece: 0, start: 0, end: 7 }));
    assertEq(JSON.stringify(segs[1]), JSON.stringify({ piece: 1, start: 0, end: 6 }));
  });

  await test("without a break, adjacent pieces join (PDF items split mid-word)", () => {
    const search = buildSearchText(["corti", "sol"]);
    assertEq(findMatches(search, "cortisol").length, 1);
  });

  await test("an empty query finds nothing and every match is counted", () => {
    const search = buildSearchText(["aa aa aa"]);
    assertEq(findMatches(search, foldQuery("   ")).length, 0);
    assertEq(findMatches(search, "aa").length, 3);
    assertEq(findMatches(search, "aa", 2).length, 2);
  });

  await test("Greek final sigma and Turkish İ match however they're typed", () => {
    const upper = buildSearchText(["ΟΔΟΣ"]);
    assertEq(findMatches(upper, foldQuery("οδος")).length, 1, "typed with final ς");
    assertEq(findMatches(upper, foldQuery("ΟΔΟΣ")).length, 1, "typed in capitals");
    const lower = buildSearchText(["οδος"]);
    assertEq(findMatches(lower, foldQuery("ΟΔΟΣ")).length, 1, "capitals find lowercase text");
    assertEq(findMatches(buildSearchText(["İstanbul"]), foldQuery("istanbul")).length, 1);
  });

  await test("ligatures, full-width letters, soft hyphens and zero-width spaces don't block a match", () => {
    assertEq(findMatches(buildSearchText(["the \uFB01nal o\uFB03ce"]), foldQuery("final office")).length, 1, "ﬁ / ﬃ ligatures");
    assertEq(findMatches(buildSearchText(["ＡＢＣ"]), foldQuery("abc")).length, 1, "full-width");
    const soft = buildSearchText(["hyper\u00ADtension and pheo\u200Bchromocytoma"]);
    assertEq(findMatches(soft, foldQuery("hypertension")).length, 1, "soft hyphen");
    assertEq(findMatches(soft, foldQuery("pheochromocytoma")).length, 1, "zero-width space");
    assertEq(findMatches(soft, foldQuery("hyper\u00ADtension")).length, 1, "pasted query with a soft hyphen");
    const [[s, e]] = findMatches(soft, foldQuery("tension"));
    assertEq(JSON.stringify(matchBounds(soft, s, e)), JSON.stringify({ startPiece: 0, startOffset: 6, endPiece: 0, endOffset: 13 }), "offsets skip the soft hyphen");
  });

  await test("a word hyphenated across a line break matches whole, highlighted on both lines", () => {
    const pieces = ["glomerulo-", "nephritis is"];
    const search = buildSearchText(pieces, (i) => i === 0);
    const [[s, e]] = findMatches(search, foldQuery("glomerulonephritis"));
    const segs = matchSegments(search, s, e);
    assertEq(JSON.stringify(segs), JSON.stringify([{ piece: 0, start: 0, end: 9 }, { piece: 1, start: 0, end: 9 }]), "hyphen itself not highlighted");
    assertEq(findMatches(search, foldQuery("glomerulonephritis is")).length, 1, "rest of the line still spaced");
    const blankLine = buildSearchText(["adreno-", "", " cortical"], (i) => i === 1);
    assertEq(findMatches(blankLine, foldQuery("adrenocortical")).length, 1, "pdf.js's empty end-of-line item in between");
    const proper = buildSearchText(["Smith-", "Jones"], (i) => i === 0);
    assertEq(findMatches(proper, foldQuery("smith- jones")).length, 1, "capital on the next line: a real hyphen, kept");
    const midLine = buildSearchText(["well-known"]);
    assertEq(findMatches(midLine, foldQuery("well-known")).length, 1, "hyphens inside a line are untouched");
    const noBreak = buildSearchText(["pre-", "op"]);
    assertEq(findMatches(noBreak, foldQuery("pre-op")).length, 1, "no line break: nothing joined");
  });

  await test("text files: read, save, and refuse an overwrite after an outside change", async () => {
    const file = path.join(tmp, "note.txt");
    fs.writeFileSync(file, "one\r\ntwo");
    const read = await tf.readTextFile(file);
    assertEq(read.text, "one\r\ntwo");
    assert(!read.truncated);
    const saved = await tf.writeTextFile(file, "one\r\ntwo\r\nthree", read.mtimeMs);
    assertEq(saved.conflict, false);
    assertEq(fs.readFileSync(file, "utf8"), "one\r\ntwo\r\nthree");
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    const clash = await tf.writeTextFile(file, "mine", saved.mtimeMs);
    assertEq(clash.conflict, true);
    assertEq(fs.readFileSync(file, "utf8"), "one\r\ntwo\r\nthree");
    const forced = await tf.writeTextFile(file, "mine", null);
    assertEq(forced.conflict, false);
    assertEq(fs.readFileSync(file, "utf8"), "mine");
  });

  await test("text files: unread, capped or non-text paths can't be written", async () => {
    const unread = path.join(tmp, "unread.md");
    fs.writeFileSync(unread, "# hi");
    let threw = false;
    await tf.writeTextFile(unread, "x", null).catch(() => (threw = true));
    assert(threw, "an unread file was writable");
    const big = path.join(tmp, "big.md");
    fs.writeFileSync(big, "x".repeat(64));
    const partial = await tf.readTextFile(big, 16);
    assert(partial.truncated);
    threw = false;
    await tf.writeTextFile(big, "x", null).catch(() => (threw = true));
    assert(threw, "a capped read was writable");
    threw = false;
    await tf.readTextFile(path.join(tmp, "a.exe")).catch(() => (threw = true));
    assert(threw, "a non-text path was readable");
  });
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

finish();
