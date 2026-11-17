/**
 * Spelling, autocorrect and grammar-suggestion checks.
 * Run: node tests/proof-tests.mjs
 */

import { EditorState } from "../libs/codemirror/codemirror.mjs";
import { proofExtensions, undoAutocorrectOnBackspace } from "../js/editor/proofEditor.js";
import {
  autoFixCandidates,
  chooseAutocorrect,
  spellingSuggestions,
  paragraphAt,
  parseGrammarFixes,
  placeGrammarFixes,
  proofWords,
  trustworthyGrammarFix,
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
  // A close, unambiguous fix is applied even for medical words (the old checker refused these).
  assertEq(chooseAutocorrect("phagocytosi", { knownWords: () => [false], suggestions: () => ["phagocytosis"] }), "phagocytosis");
});

const VOCAB = new Map(
  "glomerular glomerulus anemia anemic nephron tachycardia klebsiella aldosterone renin resin thrombocytopenia acetylcholine"
    .split(" ")
    .map((w) => [w, { pdf: 3, md: 1 }]),
);
VOCAB.set("glomerlar", { pdf: 1, md: 0 }); // a one-off OCR misread: not trusted
const vapi = (system = []) => ({ knownWords: () => [false], suggestions: () => system, vocabulary: VOCAB });

test("autocorrect uses your vocabulary for subject words", () => {
  assertEq(chooseAutocorrect("glomerlar", vapi()), "glomerular");
  assertEq(chooseAutocorrect("anemai", vapi()), "anemia");
  assertEq(chooseAutocorrect("tachycarida", vapi()), "tachycardia");
  assertEq(chooseAutocorrect("Kelbsiella", vapi()), "Klebsiella");
  assertEq(chooseAutocorrect("thrombocytopnia", vapi()), "thrombocytopenia");
  assertEq(chooseAutocorrect("recieve", vapi(["receive", "relieve"])), "receive");
});

test("autocorrect leaves real words, your words and endings alone", () => {
  assertEq(chooseAutocorrect("renin", vapi()), "");
  assertEq(chooseAutocorrect("nephrons", vapi()), "");
  assertEq(chooseAutocorrect("renins", vapi()), "");
  assertEq(chooseAutocorrect("mnemonic", vapi()), "");
  assertEq(chooseAutocorrect("Kupffer", vapi()), "");
  assertEq(chooseAutocorrect("resin", { ...vapi(), knownWords: () => [true] }), "");
});

test("right-click suggestions rank your vocabulary with the system's", () => {
  const list = spellingSuggestions("glomerlar", vapi(["glimmer"]));
  assertEq(list[0], "glomerular");
  assert(list.includes("glimmer"), "system suggestions still listed");
  assertEq(spellingSuggestions("Anemai", vapi())[0], "Anemia");
});

test("Backspace right after an autocorrect puts the typed word back", () => {
  const api = { knownWords: () => null, suggestions: () => [] };
  let state = EditorState.create({ doc: "teh", extensions: proofExtensions(api) });
  state = state.update({ changes: { from: 3, insert: " " }, selection: { anchor: 4 }, userEvent: "input.type" }).state;
  assertEq(state.doc.toString(), "the ");
  const view = { state, dispatch(spec) { this.state = this.state.update(spec).state; } };
  assert(undoAutocorrectOnBackspace(view), "backspace handled");
  assertEq(view.state.doc.toString(), "teh");
  // Typed again: not corrected a second time.
  const again = view.state.update({ changes: { from: 3, insert: " " }, selection: { anchor: 4 }, userEvent: "input.type" }).state;
  assertEq(again.doc.toString(), "teh ");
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
  assertEq(parseGrammarFixes('sure {"fixes":[{"text":"is are","fix":"are","why":"Agreement","sure":"high"}]} trailing'), [
    { text: "is are", fix: "are", why: "Agreement", sure: "high" },
  ]);
  assertEq(parseGrammarFixes("no json"), []);
  const hi = (o) => ({ ...o, sure: "high" });
  const paragraph = "The capsule is are thick. The capsule is are thick.";
  assertEq(placeGrammarFixes(paragraph, [hi({ text: "is are", fix: "is", why: "Agreement" })]), []);
  const once = placeGrammarFixes("The capsule is are thick today.", [
    hi({ text: "is", fix: "was", why: "too short" }),
    hi({ text: "is are", fix: "is", why: "Agreement" }),
    hi({ text: "not present", fix: "gone", why: "no" }),
  ]);
  assertEq(once.map((i) => i.suggestions[0]), ["is"]);
  assertEq(placeGrammarFixes("Use `is are` here in code and more words.", [hi({ text: "is are", fix: "is", why: "Agreement" })]), []);
});

test("grammar suggestions: only sure, small, non-spelling fixes that keep subject words", () => {
  const vocab = new Map([["glomerular", { pdf: 3, md: 2 }]]);
  const t = (text, fix, sure = "high") => trustworthyGrammarFix(text, fix, sure, vocab);
  assertEq(t("the kidneys is small", "the kidneys are small"), true);
  assertEq(t("their is a gap", "there is a gap"), true);
  assertEq(t("the kidneys is small", "the kidneys are small", "medium"), false);
  assertEq(t("the kidneys is small", "the kidneys are small", ""), false);
  assertEq(t("heart pump blood fast", "the heart moves blood quickly around"), false);
  assertEq(t("the capsul is thick", "the capsule is thick"), false);
  assertEq(t("glomerular filtration drop", "kidney filtration drops"), false);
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

test("auto-fix applies only confident fixes in edited text away from the caret", () => {
  const api = { knownWords: (ws) => ws.map((w) => !["renin", "teh"].includes(w.toLowerCase()) || w === "renin"), suggestions: () => [] };
  const doc = "teh renin the the had had cat. next one";
  const lookup = (w) => ["teh", "renin"].includes(w.toLowerCase());
  const issues = writingIssues(doc, { isMisspelled: lookup });
  const all = [[0, doc.length]];
  const fixes = autoFixCandidates(issues, { doc, caret: doc.length, touched: all, api });
  const summary = fixes.map((f) => `${f.original}>${f.insert}`);
  assert(summary.includes("teh>the"), `typo list fix: ${summary}`);
  assert(summary.includes("the the>the"), `repeated word: ${summary}`);
  assert(summary.includes("next>Next"), `sentence capital: ${summary}`);
  assert(!summary.some((s) => s.startsWith("renin")), "unknown medical word is never replaced");
  assert(!summary.some((s) => s.startsWith("had had")), "\"had had\" is left alone");
});

test("auto-fix skips the word at the caret, untouched text and reverted pairs", () => {
  const doc = "teh cat";
  const issues = writingIssues(doc, { isMisspelled: () => false });
  assertEq(autoFixCandidates(issues, { doc, caret: 3, touched: [[0, 7]] }).length, 0);
  assertEq(autoFixCandidates(issues, { doc, caret: 7, touched: [[5, 7]] }).length, 0);
  assertEq(autoFixCandidates(issues, { doc, caret: 7, touched: [[0, 7]], reverted: new Set(["teh→the"]) }).length, 0);
  assertEq(autoFixCandidates(issues, { doc, caret: 7, touched: [[0, 7]] }).map((f) => f.insert), ["the"]);
});

test("auto-fix takes small grammar fixes and leaves rewrites underlined", () => {
  const doc = "the kidneys is small and the heart pump blood around very fast";
  const small = { from: 4, to: 14, kind: "grammar", suggestions: ["kidneys are"], why: "Agreement" };
  const big = { from: 29, to: doc.length, kind: "grammar", suggestions: ["heart moves blood quickly through the body"], why: "Wording" };
  const fixes = autoFixCandidates([small, big], { doc, caret: 0, touched: [[0, doc.length]] });
  assertEq(fixes.map((f) => f.insert), ["kidneys are"]);
});

console.log("proof tests done");
