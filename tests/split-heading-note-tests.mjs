import { createNodeHarness } from "./node-harness.mjs";
import { splitHeadingNote } from "../js/core/splitHeadingNote.js";

const { test, finish, assert, assertEq } = createNodeHarness("split-heading-note");

const DOC = [
  "# Parent",
  "",
  "## Split me",
  "line one",
  "### Child",
  "nested",
  "## After",
  "tail",
].join("\n");

try {
  await test("replaces a section with a wikilink and returns child body", () => {
    const at = DOC.indexOf("## Split me");
    const out = splitHeadingNote(DOC, at);
    assert(out, "split ok");
    assertEq(out.title, "Split me");
    assertEq(out.linkLine, "[[Split me]]");
    assertEq(out.suggestedStem, "Split me");
    assertEq(
      out.sectionBody,
      `${["## Split me", "line one", "### Child", "nested"].join("\n")}\n`,
    );
    assertEq(
      out.before,
      ["# Parent", "", "[[Split me]]", "## After", "tail"].join("\n"),
    );
  });

  await test("stops at the next same-or-higher heading outside fences", () => {
    const md = ["# A", "## B", "body", "```", "## not a heading", "```", "## C", "end"].join("\n");
    const at = md.indexOf("## B");
    const out = splitHeadingNote(md, at);
    assert(out);
    assertEq(out.sectionBody, `${["## B", "body", "```", "## not a heading", "```"].join("\n")}\n`);
    assertEq(out.before, ["# A", "[[B]]", "## C", "end"].join("\n"));
  });

  await test("returns null off a non-heading line", () => {
    assertEq(splitHeadingNote(DOC, DOC.indexOf("line one")), null);
  });
} finally {
  finish();
}