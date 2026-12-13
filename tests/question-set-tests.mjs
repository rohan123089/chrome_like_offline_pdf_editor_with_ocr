/**
 * Unit checks for questions made from several files (js/core/questionSet.js): note chunking,
 * numbering pages across files and tracing answers back, and the "<title> - Questions.md" file.
 * Run: node tests/question-set-tests.mjs
 */

import assert from "node:assert/strict";
import {
  queuedStems,
  combineSources,
  defaultTitle,
  notePages,
  questionSetFileName,
  serializeQuestionSet,
  traceQuestions,
} from "../js/core/questionSet.js";
import { PROMPTS } from "../js/core/aiPrompts.js";

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL ${name}\n       ${error?.stack || error}`);
  }
}

const SOURCES = [
  { name: "Adrenal Lecture.pdf", kind: "pdf", pages: [{ page: 1, text: "Cortisol rises in the morning." }, { page: 2, text: "" }, { page: 3, text: "Aldosterone keeps sodium." }] },
  { name: "Pharm notes.md", kind: "md", pages: [{ page: 1, text: "Spironolactone blocks aldosterone.", heading: "Diuretics" }] },
];

const QUESTIONS = [
  { type: "mcq", prompt: "Which hormone keeps sodium?", answer: "Aldosterone", choices: ["Cortisol", "Aldosterone", "Insulin"], sourcePage: 2, sourceText: "Aldosterone keeps sodium" },
  { type: "flashcard", prompt: "Spironolactone", answer: "Aldosterone blocker", choices: [], sourcePage: 3, sourceText: "Spironolactone blocks aldosterone" },
  { type: "truefalse", prompt: "Cortisol peaks at night.", answer: "False", choices: [], sourcePage: 1, sourceText: "" },
];

await test("notePages: drops frontmatter and keeps the heading of each piece", () => {
  const text = "---\ntags: [x]\n---\n# Kidney\nFilters blood.\n\n## Loop of Henle\nConcentrates urine.";
  const pages = notePages(text, 30);
  assert.ok(!pages.some((p) => p.text.includes("tags")), "no frontmatter");
  assert.equal(pages[0].page, 1);
  assert.equal(pages[0].heading, "Kidney");
  assert.equal(pages.at(-1).heading, "Loop of Henle");
  assert.ok(pages.every((p) => p.text.length <= 30));
});

await test("notePages: long text is split into pieces under the limit", () => {
  const pages = notePages("word ".repeat(2000), 2400);
  assert.ok(pages.length >= 4);
  assert.ok(pages.every((p) => p.text.length <= 2400));
});

await test("combineSources: numbers pages across files and skips empty ones", () => {
  const { pages, where } = combineSources(SOURCES);
  assert.deepEqual(pages.map((p) => p.page), [1, 2, 3]);
  assert.deepEqual(where.get(2), { source: 0, page: 3, heading: "" });
  assert.deepEqual(where.get(3), { source: 1, page: 1, heading: "Diuretics" });
});

await test("traceQuestions: maps the combined page back to its file", () => {
  const { where } = combineSources(SOURCES);
  const traced = traceQuestions([...QUESTIONS, { type: "short", prompt: "x", answer: "y", sourcePage: null }], where);
  assert.deepEqual(traced[0].source, { index: 0, page: 3, heading: "" });
  assert.deepEqual(traced[1].source, { index: 1, page: 1, heading: "Diuretics" });
  assert.equal(traced[3].source, null);
});

await test("names: default title and a safe file name", () => {
  assert.equal(defaultTitle([{ name: "A.pdf" }]), "A");
  assert.equal(defaultTitle([{ name: "A.pdf" }, { name: "B.md" }, { name: "C.pdf" }]), "A + 2 more");
  assert.equal(defaultTitle([]), "Questions");
  assert.equal(questionSetFileName('Renal: "week 3" #1'), "Renal week 3 1 - Questions.md");
  assert.equal(questionSetFileName(""), "Questions - Questions.md");
});

function made(answers, extra = {}) {
  const { where } = combineSources(SOURCES);
  return serializeQuestionSet({
    title: "Adrenal + 1 more",
    sources: [{ ...SOURCES[0], pages: [1, 3] }, { ...SOURCES[1], pages: [] }],
    questions: traceQuestions(QUESTIONS, where),
    order: 2,
    types: "mixed",
    instructions: "Step 1 style",
    engineLabel: "Claude Code",
    answers,
    now: new Date(2026, 9, 9),
    ...extra,
  });
}

await test("serialize: frontmatter, sources, instructions and links to each page", () => {
  const md = made("folded");
  assert.ok(md.startsWith("---\ntype: question-set\ndate: 2026-10-09\n"));
  assert.ok(md.includes("  - type/question-set"));
  assert.ok(md.includes('instructions: "Step 1 style"'));
  assert.ok(md.includes("# Adrenal + 1 more"));
  assert.ok(md.includes("3 questions · 2nd order · Mixed · made with Claude Code"));
  assert.ok(md.includes("(p. 1, 3)"), "PDF page list in Sources");
  assert.ok(md.includes("> [!note] Instructions\n> Step 1 style"));
  assert.ok(md.includes("### 1. Multiple choice · [[Adrenal Lecture.pdf#page=3|Adrenal Lecture, p. 3]]"), md);
  assert.ok(md.includes("### 2. Flashcard · [[Pharm notes#Diuretics|Pharm notes › Diuretics]]"), md);
  assert.ok(md.includes("- B) Aldosterone"));
  assert.ok(md.includes("- True\n- False"));
});

await test("serialize: folded answers sit in collapsed callouts", () => {
  const md = made("folded");
  assert.ok(md.includes("> [!success]- Answer\n> B) Aldosterone"));
  assert.ok(md.includes("> [!success]- Back\n> Aldosterone blocker"));
  assert.ok(!md.includes("## Answer key"));
  assert.ok(!md.includes("::"), "no spaced-repetition line when answers are hidden");
  assert.ok(!md.includes("  - flashcards"));
});

await test("serialize: inline answers and spaced-repetition cards", () => {
  const md = made("inline");
  assert.ok(md.includes("**A:** B) Aldosterone"));
  assert.ok(md.includes("**Back:** Aldosterone blocker"));
  assert.ok(md.includes("Spironolactone::Aldosterone blocker"));
  assert.ok(md.includes("  - flashcards"));
});

await test("serialize: answer key at the end", () => {
  const md = made("key");
  const keyAt = md.indexOf("## Answer key");
  assert.ok(keyAt > md.indexOf("### 3."));
  assert.ok(md.slice(keyAt).includes("1. B) Aldosterone ("));
  assert.ok(md.slice(keyAt).includes("3. False"));
  assert.ok(!md.includes("[!success]"));
});

await test("serialize: no instructions means no callout or field", () => {
  const md = made("folded", { instructions: "  " });
  assert.ok(!md.includes("[!note] Instructions"));
  assert.ok(!md.includes("instructions:"));
});

await test("prompt: instructions are quoted and kept short", () => {
  const long = "x".repeat(2000);
  const p = PROMPTS.questions(5, 2, [], { instructions: `Use "vignettes" ${long}` });
  assert.ok(p.includes("The student's instructions for these questions: \"Use 'vignettes'"));
  assert.ok(p.length < 2000 + PROMPTS.questions(5, 2).length);
  assert.ok(!PROMPTS.questions(5, 2).includes("student's instructions"));
});

test("queuedStems: the notes a study queue links to (aliases, headings, .md and case ignored)", () => {
  const queue = "# Study questions\n\n- 2026-12-13 Krebs cycle ([[Sorted/k]])\n- 2026-12-14 Pathway ([[Sorted/Path Way.md|the note]])\n- no link here\n- [[Sorted/k#top]]";
  const stems = queuedStems(queue);
  assert.deepEqual([...stems].sort(), ["sorted/k", "sorted/path way"]);
  assert.equal(queuedStems("").size, 0);
});

console.log(`\nquestion-set: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
