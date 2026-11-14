/**
 * Spelling, autocorrect and grammar-suggestion checks.
 * Run: node tests/proof-tests.mjs
 */

import { EditorState } from "../libs/codemirror/codemirror.mjs";
import { proofExtensions } from "../js/editor/proofEditor.js";
import {
  chooseAutocorrect,
  paragraphAt,
  parseGrammarFixes,
  placeGrammarFixes,
  proofWords,
  writingIssues,
} from "../js/editor/proof.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assert failed");
}

function assertEq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || "eq"}:\n${JSON.stringify(a)}\n!==\n${JSON.stringify(b)}`);
}

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`FAIL - ${name}\n${error.stack || error}`);
    process.exitCode = 1;
  }
}

const kinds = (text, opts) => writingIssues(text, opts).map((issue) => ({ ...issue, word: text.slice(issue.from, issue.to) }));

test("autocorrect fixes a common typo and keeps a real word", () => {
  assertEq(chooseAutocorrect("teh"), "the");
  assertEq(chooseAutocorrect("Teh"), "The");
  assertEq(chooseAutocorrect("alot"), "a lot");
  assertEq(chooseAutocorrect("im"), "I'm");
  assertEq(chooseAutocorrect("Klebsiella"), "");
  assertEq(chooseAutocorrect("form", { knownWords: () => [true], suggestions: () => ["from"] }), "");
  assertEq(chooseAutocorrect("becaus", { knownWords: () => [false], suggestions: () => ["because"] }), "because");
  assertEq(chooseAutocorrect("tht", { knownWords: () => [false], suggestions: () => ["that", "the"] }), "");
  assertEq(chooseAutocorrect("phagocytosi", { knownWords: () => [false], suggestions: () => ["phagocytosis"] }), "");
});

test("spelling, repeated words and capitals skip code and links", () => {
  const text = [
    "teh capsule blocks uptake. the the cell survives.",
    "",
    "Done. the next sentence starts here.",
    "",
    "See [[teh note]] and `teh` in code.",
    "",
    "```",
    "teh inside",
    "```",
    "",
    "vs. the comparison stays.",
  ].join("\n");
  const issues = kinds(text, { isMisspelled: (word) => word === "uptakee" });
  const spell = issues.filter((i) => i.kind === "spell").map((i) => i.word);
  assertEq(spell.filter((w) => w === "teh"), ["teh"]);
  const repeated = issues.find((i) => i.why === "Repeated word");
  assertEq(repeated?.word, "the the");
  assertEq(repeated?.suggestions, ["the"]);
  const cap = issues.find((i) => i.why === "Capitalize the new sentence");
  assertEq(cap?.word, "the");
  assertEq(cap?.suggestions, ["The"]);
  assert(!issues.some((i) => i.word === "comparison" || i.from > text.indexOf("vs. the") && i.word === "the"));
});

test("grammar fixes apply only to one exact phrase", () => {
  assertEq(parseGrammarFixes('sure {"fixes":[{"text":"is are","fix":"are","why":"Agreement"}]} trailing'), [
    { text: "is are", fix: "are", why: "Agreement" },
  ]);
  assertEq(parseGrammarFixes("no json"), []);
  const paragraph = "The capsule is are thick. The capsule is are thick.";
  assertEq(placeGrammarFixes(paragraph, [{ text: "is are", fix: "is", why: "Agreement" }]), []);
  const once = placeGrammarFixes("The capsule is are thick today.", [
    { text: "is", fix: "was", why: "too short" },
    { text: "is are", fix: "is", why: "Agreement" },
    { text: "not present", fix: "gone", why: "no" },
  ]);
  assertEq(once.map((i) => i.suggestions[0]), ["is"]);
  assertEq(placeGrammarFixes("Use `is are` here in code and more words.", [{ text: "is are", fix: "is", why: "Agreement" }]), []);
});

test("paragraph lookup skips a code fence", () => {
  const text = "Alpha has enough words to check.\n\n```\ncode here\n```\n\nBeta has enough words too.";
  const codeAt = text.indexOf("code here");
  assertEq(paragraphAt(text, codeAt), null);
  const beta = paragraphAt(text, text.indexOf("Beta"));
  assert(beta.text.startsWith("Beta"), beta.text);
});

test("typing a space autocorrects inside the editor", () => {
  const state = EditorState.create({
    doc: "teh",
    extensions: proofExtensions({ knownWords: () => null, suggestions: () => [] }),
  });
  const next = state.update({ changes: { from: 3, insert: " " }, selection: { anchor: 4 }, userEvent: "input.type" }).state;
  assertEq(next.doc.toString(), "the ");
  assertEq(next.selection.main.head, 4);
  const longer = EditorState.create({
    doc: "alot",
    extensions: proofExtensions({ knownWords: () => null, suggestions: () => [] }),
  });
  const fixed = longer.update({ changes: { from: 4, insert: " " }, selection: { anchor: 5 }, userEvent: "input.type" }).state;
  assertEq(fixed.doc.toString(), "a lot ");
  assertEq(fixed.selection.main.head, 6);
});

test("words inside a link are not proof words", () => {
  const words = proofWords("[[Klebsiella]] and teh").map((w) => w.word);
  assertEq(words, ["and", "teh"]);
});

console.log("proof tests done");
