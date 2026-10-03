/**
 * Unit checks for the study deck (js/core/studyDeck.js): Leitner scheduling, card picking,
 * and the "<lecture> - Study.md" round trip including edits made by hand in Obsidian.
 * Run: node tests/study-deck-tests.mjs
 */

import assert from "node:assert/strict";
import {
  addQuestions,
  createDeck,
  endSession,
  formatPageRanges,
  grade,
  mergeDecks,
  parseDeck,
  parsePageRanges,
  pickNext,
  relatedSummary,
  removeQuestion,
  serializeDeck,
  startSession,
  stats,
  studyFileName,
  uncoveredPages,
} from "../js/core/studyDeck.js";

import { createStudyStore, quickStudyCounts } from "../js/studyStore.js";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const requireCjs = createRequire(import.meta.url);
let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL ${name}\n       ${err?.stack || err}`);
  }
}

const DAY1 = new Date(2026, 8, 28, 18, 2);
const at = (days, h = 12) => new Date(2026, 8, 28 + days, h, 0);

const LECTURE = { path: "Medical School/Course Materials/CSI/Exam 2/L05 Adrenal.pdf", label: "L05 Adrenal" };
const HUB = { path: "Medical School/Course Materials/CSI/README.md", label: "CSI" };
const TOPIC = { path: "Medical School/Topics/Endocrine/Adrenal insufficiency — causes and workup.md", label: "Adrenal insufficiency" };

function sampleDeck() {
  const deck = createDeck({
    pdfName: "L05 Adrenal.pdf",
    pageCount: 30,
    now: DAY1,
    course: "CSI",
    links: { lecture: LECTURE, hub: HUB, notes: [{ path: "Medical School/Course Materials/CSI/Exam 2/L05 notes.md", label: "L05 notes" }] },
  });
  addQuestions(
    deck,
    [
      {
        type: "short",
        order: 2,
        prompt: "Why does primary adrenal insufficiency cause hyperkalemia?",
        answer: "Loss of aldosterone → less K+ secretion in the collecting duct",
        sourcePage: 4,
        sourceText: 'Aldosterone | "mineralocorticoid" [K+] * excretion $x^2$ #tag',
        related: [TOPIC],
      },
      {
        type: "mcq",
        order: 1,
        prompt: "Which zone makes aldosterone?",
        answer: "Zona glomerulosa",
        choices: ["Zona fasciculata", "Zona glomerulosa", "Zona reticularis", "Medulla"],
        sourcePage: 2,
        sourceText: "The zona glomerulosa secretes aldosterone.",
        related: [TOPIC, HUB],
      },
      { type: "truefalse", order: 1, prompt: "Cortisol is a mineralocorticoid.", answer: "False", sourcePage: 3, sourceText: "Cortisol is a glucocorticoid." },
    ],
    { engineLabel: "Ollama", pages: [1, 2, 3, 4, 5], now: DAY1 },
  );
  return deck;
}

await test("studyFileName and page ranges", () => {
  assert.equal(studyFileName("C:\\x\\L05 Adrenal.pdf"), "L05 Adrenal - Study.md");
  assert.equal(formatPageRanges([5, 1, 2, 3, 7, 8, 8]), "1-3, 5, 7-8");
  assert.equal(formatPageRanges([]), "");
  assert.deepEqual(parsePageRanges("1-3, 5, 7–8"), [1, 2, 3, 5, 7, 8]);
});

await test("addQuestions assigns ids, MCQ letters, true/false choices, coverage", () => {
  const deck = sampleDeck();
  assert.deepEqual(deck.questions.map((q) => q.id), ["q1", "q2", "q3"]);
  assert.equal(deck.questions[1].correct, "B");
  assert.deepEqual(deck.questions[2].choices, ["True", "False"]);
  assert.equal(deck.questions[2].correct, "B");
  assert.deepEqual(deck.covered, [1, 2, 3, 4, 5]);
  assert.equal(uncoveredPages(deck).length, 25);
  assert.equal(uncoveredPages(deck)[0], 6);
});

await test("addQuestions drops duplicates and bad MCQs fall back to short", () => {
  const deck = sampleDeck();
  const added = addQuestions(deck, [
    { prompt: "why does primary adrenal insufficiency cause hyperkalemia", answer: "x" },
    { type: "mcq", prompt: "Unmatched answer MCQ?", answer: "nothing like the choices", choices: ["a", "b"] },
    { prompt: "   " },
  ]);
  assert.equal(added.length, 1);
  assert.equal(added[0].type, "short");
  assert.equal(added[0].id, "q4");
});

await test("MCQ answer letters: decimals, arrows and signs are told apart", () => {
  const deck = createDeck({ pdfName: "Pharm.pdf", now: DAY1 });
  const [dose, arrow, sign, exact] = addQuestions(deck, [
    { type: "mcq", prompt: "Dose of drug X?", answer: "15 mg", choices: ["1.5 mg", "15 mg", "150 mg", "0.15 mg"] },
    { type: "mcq", prompt: "Hyperkalemia effect on resting potential?", answer: "↓ K+", choices: ["↑ K+", "↓ K+", "No change"] },
    { type: "mcq", prompt: "Which ion is elevated in this case?", answer: "K-", choices: ["K+", "K-"] },
    { type: "mcq", prompt: "Pick the zone that secretes it", answer: "zona glomerulosa.", choices: ["Zona fasciculata", "Zona glomerulosa"] },
  ], { now: DAY1 });
  assert.equal(dose.correct, "B");
  assert.equal(arrow.correct, "B");
  assert.equal(sign.correct, "B");
  assert.equal(exact.correct, "B", "trailing punctuation still matches");
  const [ambiguous] = addQuestions(deck, [
    { type: "mcq", prompt: "Two choices only differ by punctuation?", answer: "x y", choices: ["x.y", "x,y"] },
  ], { now: DAY1 });
  assert.equal(ambiguous.type, "short", "no unique match → not guessed, falls back to short");
});

await test("duplicate check keeps symbol-only differences and non-Latin prompts", () => {
  const deck = createDeck({ pdfName: "Renal.pdf", now: DAY1 });
  const added = addQuestions(deck, [
    { prompt: "Effect of ↑ K+ on the resting membrane potential?", answer: "depolarizes" },
    { prompt: "Effect of ↓ K+ on the resting membrane potential?", answer: "hyperpolarizes" },
    { prompt: "副腎皮質はどのホルモンを分泌しますか？", answer: "コルチゾール" },
    { prompt: "副腎皮質はどのホルモンを分泌しますか？", answer: "dup" },
    { prompt: "Τι εκκρίνει η σπειραματική ζώνη;", answer: "αλδοστερόνη" },
  ], { now: DAY1 });
  assert.deepEqual(added.map((q) => q.answer), ["depolarizes", "hyperpolarizes", "コルチゾール", "αλδοστερόνη"]);
});

await test("a question added by hand above Q2 gets a new id; Q2 keeps its id and history", () => {
  const deck = sampleDeck();
  grade(deck, "q2", true, DAY1);
  grade(deck, "q2", true, at(1));
  const md = serializeDeck(deck, DAY1);
  const q2Head = md.indexOf("\n### ", md.indexOf("^q1"));
  assert(q2Head > 0, "found the block after q1");
  const handAdded = "\n### Mine\n**Q:** What did I add by hand?\n**A:** this\n";
  const edited = md.slice(0, q2Head) + handAdded + md.slice(q2Head);
  const back = parseDeck(edited, { pdfName: "L05 Adrenal.pdf" });
  const byPrompt = (p) => back.questions.find((q) => q.prompt.startsWith(p));
  assert.equal(byPrompt("Which zone").id, "q2", "real Q2 keeps q2");
  assert.equal(byPrompt("Which zone").box, 3, "and its box");
  assert.equal(byPrompt("What did I add").id, "q4", "hand-added gets the next free id");
  assert.deepEqual(back.questions.map((q) => q.id), ["q1", "q4", "q2", "q3"], "file order kept");
});

await test("a PDF name with # survives the study file round trip", () => {
  const deck = createDeck({ pdfName: "Lecture #3 [draft].pdf", now: DAY1 });
  addQuestions(deck, [{ prompt: "What is on page 4?", answer: "x", sourcePage: 4 }], { pages: [4], now: DAY1 });
  const md = serializeDeck(deck, DAY1);
  assert(!md.includes("[[Lecture #3"), "no wikilink that Obsidian would cut at #");
  assert(md.includes("(Lecture%20%233%20%5Bdraft%5D.pdf#page=4)"), "page link is an encoded Markdown link");
  const back = parseDeck(md, { pdfName: "Lecture #3 [draft].pdf" });
  assert.equal(back.links.lecture?.path ?? back.pdfName, "Lecture #3 [draft].pdf");
  const plain = serializeDeck(createDeck({ pdfName: "Plain.pdf", now: DAY1 }), DAY1);
  assert(plain.includes("[[Plain.pdf"), "ordinary names keep wikilinks");
});

await test("empty frontmatter block is recognized", async () => {
  const { splitFrontmatter } = await import("../js/home/homeModel.js");
  assert.deepEqual(splitFrontmatter("---\n---\nBody"), { fm: "", body: "Body" });
  assert.deepEqual(splitFrontmatter("\uFEFF---\r\n---\r\n# T"), { fm: "", body: "# T" });
  assert.deepEqual(splitFrontmatter("---\nno close\nBody"), { fm: "", body: "---\nno close\nBody" });
  const sf = requireCjs("../electron/studyFiles.cjs");
  assert.equal(sf.frontmatterType("---\n---\ntype: moc\n"), "", "type below an empty block isn't frontmatter");
  assert.equal(sf.frontmatterType("---\ntype: moc\n---\n"), "moc");
});

await test("Leitner schedule: wrong → box 1 today, right climbs 1/3/7/21 days, box 5 mastered", () => {
  const deck = sampleDeck();
  let q = grade(deck, "q1", false, DAY1);
  assert.equal(q.box, 1);
  assert.equal(q.due, "2026-09-28");
  q = grade(deck, "q1", true, DAY1);
  assert.equal(q.box, 2);
  assert.equal(q.due, "2026-09-29");
  q = grade(deck, "q1", true, at(1));
  assert.equal(q.box, 3);
  assert.equal(q.due, "2026-10-02");
  q = grade(deck, "q1", true, at(4));
  assert.equal(q.box, 4);
  assert.equal(q.due, "2026-10-09");
  q = grade(deck, "q1", true, at(11));
  assert.equal(q.box, 5);
  assert.equal(q.due, "2026-10-30");
  q = grade(deck, "q1", true, at(32));
  assert.equal(q.box, 5);
  assert.equal(q.right, 5);
  assert.equal(q.wrong, 1);
  const newRight = grade(deck, "q2", true, DAY1);
  assert.equal(newRight.box, 2);
  assert.equal(stats(deck, at(32)).mastered, 1);
});

await test("pickNext orders due cards by box then due date; modes filter", () => {
  const deck = sampleDeck();
  assert.equal(pickNext(deck, "due", DAY1), null);
  assert.equal(pickNext(deck, "new", DAY1).id, "q1");
  grade(deck, "q1", true, DAY1); // box 2, due tomorrow
  grade(deck, "q2", false, DAY1); // box 1, due today
  grade(deck, "q3", true, DAY1);
  grade(deck, "q3", true, DAY1); // box 3
  assert.equal(pickNext(deck, "due", DAY1).id, "q2");
  assert.equal(pickNext(deck, "due", DAY1, new Set(["q2"])), null);
  assert.equal(pickNext(deck, "due", at(1)).id, "q2");
  assert.equal(pickNext(deck, "due", at(1), new Set(["q2"])).id, "q1");
  assert.equal(pickNext(deck, "missed", DAY1).id, "q2");
  assert.equal(pickNext(deck, "all", DAY1).id, "q2");
  assert.equal(pickNext(deck, "new", DAY1), null);
  const s = stats(deck, at(1));
  assert.deepEqual([s.new, s.missed, s.learning, s.mastered, s.due, s.total], [0, 1, 2, 0, 2, 3]);
});

await test("serialize → parse round trip keeps questions, links, state and special characters", () => {
  const deck = sampleDeck();
  grade(deck, "q1", false, DAY1);
  grade(deck, "q2", true, DAY1);
  endSession(deck);
  const md = serializeDeck(deck, DAY1);
  const back = parseDeck(md, { pdfName: "L05 Adrenal.pdf", pageCount: 30 });
  assert.equal(back.questions.length, 3);
  for (const [a, b] of back.questions.map((q, i) => [q, deck.questions[i]])) {
    assert.equal(a.id, b.id);
    assert.equal(a.prompt, b.prompt);
    assert.equal(a.answer, b.answer);
    assert.equal(a.type, b.type);
    assert.equal(a.order, b.order);
    assert.equal(a.sourcePage, b.sourcePage);
    assert.deepEqual(a.choices, b.choices);
    assert.equal(a.correct, b.correct);
    assert.equal(a.box, b.box);
    assert.equal(a.right, b.right);
    assert.equal(a.wrong, b.wrong);
    assert.equal(a.due, b.due);
    assert.deepEqual(a.related.map((r) => r.path.replace(/\.md$/, "")), b.related.map((r) => r.path.replace(/\.md$/, "")));
  }
  assert.equal(back.questions[0].sourceText, "Aldosterone | 'mineralocorticoid' [K+] * excretion $x^2$ #tag");
  assert.equal(back.course, "CSI");
  assert.equal(back.links.lecture.path, LECTURE.path);
  assert.equal(back.links.hub.path, "Medical School/Course Materials/CSI/README");
  assert.equal(back.links.notes.length, 1);
  assert.deepEqual(back.covered, [1, 2, 3, 4, 5]);
  assert.equal(back.sessions.length, 1);
  assert.match(back.sessions[0], /^2026-09-28 18:02 · 2 answered · 1 right · 1 wrong \(Q1\) · generated 3 with Ollama from p\. 1-5$/);
  assert.equal(serializeDeck(back, DAY1), md, "second round trip is byte-identical");
});

await test("study file uses Obsidian features: properties, callouts, block ids, page links, See lines", () => {
  const deck = sampleDeck();
  grade(deck, "q1", false, DAY1);
  const md = serializeDeck(deck, DAY1);
  assert.match(md, /^---\ntype: study-log\ndate: 2026-09-28\ncourse: "CSI"\n/);
  assert.match(md, /\ntags:\n  - type\/study-log\n  - source\/CSI\n/);
  assert.match(md, /\nlecture: "\[\[Medical School\/Course Materials\/CSI\/Exam 2\/L05 Adrenal\.pdf\|L05 Adrenal\]\]"\n/);
  assert.match(md, /\nhub: "\[\[Medical School\/Course Materials\/CSI\/README\|CSI\]\]"\n/);
  assert.match(md, /\n> \[!info\] Progress\n> Pages covered 1-5 of 30 · Mastered 0 · Learning 0 · Missed 1 · New 2 · Due today 1\n/);
  assert.match(md, /\n> \[!warning\] Weak spots\n> - \[\[Medical School\/Topics\/Endocrine\/Adrenal insufficiency — causes and workup\|Adrenal insufficiency\]\] - 1 missed of 2\n/);
  assert.match(md, /\n### Q1 · 2nd order · p\. 4 · missed\n\n\*\*Q:\*\* Why does primary adrenal insufficiency cause hyperkalemia\? \^q1\n\n\*\*A:\*\* /);
  assert.match(md, /\n> \[\[Medical School\/Course Materials\/CSI\/Exam 2\/L05 Adrenal\.pdf#page=4\|p\. 4\]\]: "/);
  assert.match(md, /\n\*\*See:\*\* \[\[Medical School\/Topics\/Endocrine\/Adrenal insufficiency — causes and workup\|Adrenal insufficiency\]\], \[\[Medical School\/Course Materials\/CSI\/README\|CSI\]\]\n/);
  assert.match(md, /\n- A\) Zona fasciculata\n- B\) Zona glomerulosa\n/);
  assert.match(md, /<!-- study id=q2 order=1 type=mcq page=2 correct=B box=0 right=0 wrong=0 added=2026-09-28 -->/);
  assert.match(md, /\n## Related notes\n\n- \[\[Medical School\/Topics\/Endocrine\/Adrenal insufficiency — causes and workup\|Adrenal insufficiency\]\] - Q1, Q2\n/);
  assert.match(md, /\n## Sessions\n\n- 2026-09-28 18:02 · 1 answered/, "live session is written so a crash loses nothing");
  const rel = relatedSummary(deck);
  assert.equal(rel[0].missed, 1);
});

await test("hand edits in Obsidian: changed text, deleted question, question with no state comment", () => {
  const deck = sampleDeck();
  grade(deck, "q2", false, DAY1);
  let md = serializeDeck(deck, DAY1);
  md = md.replace("Which zone makes aldosterone?", "Which adrenal zone makes aldosterone?");
  const q3Start = md.indexOf("### Q3");
  const q3End = md.indexOf("## Related notes");
  md = md.slice(0, q3Start) + md.slice(q3End);
  md = md.replace(
    "## Related notes",
    "### My own question\n\n**Q:** What does ACTH stimulate?\nIt spans two lines.\n\n**A:** Cortisol release\n\n## Related notes",
  );
  md = md.replace("---\n# L05", "reviewed: yes\nextra:\n  - kept\n---\n# L05");
  md = md.replace("  - source/CSI\n", "  - source/CSI\n  - exam2\n");
  const back = parseDeck(md, { pdfName: "L05 Adrenal.pdf" });
  assert.deepEqual(back.questions.map((q) => q.id), ["q1", "q2", "q3"]);
  assert.equal(back.questions[1].prompt, "Which adrenal zone makes aldosterone?");
  assert.equal(back.questions[1].box, 1, "state survives a text edit");
  const own = back.questions[2];
  assert.equal(own.prompt, "What does ACTH stimulate? It spans two lines.");
  assert.equal(own.answer, "Cortisol release");
  assert.equal(own.box, 0);
  assert.equal(own.type, "short");
  const again = serializeDeck(back, DAY1);
  assert.match(again, /\nreviewed: yes\nextra:\n  - kept\n---\n/, "unknown properties are kept");
  assert.match(again, /\n  - exam2\n/, "user tags are kept");
  assert.equal(pickNext(back, "new", DAY1).id, "q1");
});

await test("removeQuestion and merge after an Obsidian edit on disk", () => {
  const base = sampleDeck();
  const baseMd = serializeDeck(base, DAY1);
  const mine = parseDeck(baseMd, { pdfName: "L05 Adrenal.pdf" });
  startSession(mine, DAY1);
  grade(mine, "q1", true, at(0, 19));
  addQuestions(mine, [{ prompt: "Brand new question from the panel?", answer: "yes" }], { now: DAY1 });
  const theirs = parseDeck(
    baseMd.replace("Which zone makes aldosterone?", "Edited in Obsidian?").replace(/### Q3[\s\S]*?(?=## Related notes)/, ""),
    { pdfName: "L05 Adrenal.pdf" },
  );
  const merged = mergeDecks(parseDeck(baseMd), mine, theirs);
  assert.deepEqual(merged.questions.map((q) => q.id), ["q1", "q2", "q4"]);
  assert.equal(merged.questions[0].box, 2);
  assert.equal(merged.questions[1].prompt, "Edited in Obsidian?");
  assert.ok(removeQuestion(merged, "q2"));
  assert.ok(!removeQuestion(merged, "q2"));
  assert.equal(merged.questions.length, 2);
});

await test("empty deck serializes and parses", () => {
  const deck = createDeck({ pdfName: "Blank.pdf", pageCount: 3, now: DAY1 });
  const md = serializeDeck(deck, DAY1);
  assert.match(md, /No pages covered yet/);
  assert.match(md, /- \(none yet\)/);
  assert.doesNotMatch(md, /Weak spots|Related notes/);
  const back = parseDeck(md, { pdfName: "Blank.pdf" });
  assert.equal(back.questions.length, 0);
  assert.equal(back.sessions.length, 0);
  assert.equal(back.pageCount, 3);
  assert.equal(back.links.lecture.path, "Blank.pdf");
});

function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), map };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await test("study store: local fallback saves after the debounce and reloads", async () => {
  const storage = memoryStorage();
  const statuses = [];
  const store = createStudyStore({ storage, onStatus: (s) => statuses.push(s.state), now: () => DAY1 });
  const deck = await store.load({ pdfName: "Dropped.pdf", pageCount: 4, target: { kind: "local", pdfName: "Dropped.pdf" } });
  assert.equal(store.nextToPdf, false);
  assert.equal(statuses.at(-1), "local");
  addQuestions(deck, [{ prompt: "What is local storage?", answer: "browser" }], { pages: [1], now: DAY1 });
  store.markDirty();
  assert.equal(storage.map.size, 0, "nothing written before the debounce");
  await sleep(300);
  assert.equal(storage.map.size, 0, "still inside the debounce window");
  const t0 = Date.now();
  while (storage.map.size === 0 && Date.now() - t0 < 5000) await sleep(25);
  assert.equal(storage.map.size, 1, "written once the debounce elapses");
  const store2 = createStudyStore({ storage, now: () => DAY1 });
  const again = await store2.load({ pdfName: "Dropped.pdf", pageCount: 4 });
  assert.equal(again.questions[0].prompt, "What is local storage?");
  assert.equal(store2.fileName, "Dropped - Study.md");
  assert.deepEqual(quickStudyCounts(store2.markdown()), { total: 1, mastered: 0 });
});

await test("electron study files: sibling path, atomic write, conflict, vault index", async () => {
  const sf = requireCjs("../electron/studyFiles.cjs");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "study-vault-"));
  try {
    const vault = path.join(tmp, "Vault");
    const exam = path.join(vault, "Medical School", "Course Materials", "CSI", "Exam 2");
    const topics = path.join(vault, "Medical School", "Topics", "Endocrine");
    fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
    fs.mkdirSync(exam, { recursive: true });
    fs.mkdirSync(topics, { recursive: true });
    fs.mkdirSync(path.join(vault, "Personal Documents"), { recursive: true });
    fs.mkdirSync(path.join(vault, "Projects", "app", "node_modules", "x"), { recursive: true });
    const pdf = path.join(exam, "L05 Adrenal.pdf");
    fs.writeFileSync(pdf, "%PDF-1.4");
    fs.writeFileSync(path.join(vault, "Medical School", "Course Materials", "CSI", "README.md"), "---\ntype: class-readme\ncourse: CSI\n---\n# CSI\n");
    fs.writeFileSync(path.join(topics, "Adrenal insufficiency.md"), "---\ntype: topic-note\ntags: [endocrine]\n---\n# Adrenal insufficiency\nCortisol and aldosterone loss.");
    fs.writeFileSync(path.join(vault, "Personal Documents", "diary.md"), "---\ntype: daily\n---\nprivate");
    fs.writeFileSync(path.join(vault, "Projects", "app", "node_modules", "x", "README.md"), "---\ntype: topic-note\n---\n");
    fs.writeFileSync(path.join(vault, "Medical School", "summary.md"), "Summary of [[L05 Adrenal.pdf]]");

    assert.equal(sf.studyPathFor(pdf), path.join(exam, "L05 Adrenal - Study.md"));
    assert.throws(() => sf.studyPathFor(path.join(exam, "notes.md")), /next to a PDF/);

    // Only a PDF the user opened this session gets a study file (the renderer supplies the path).
    const stranger = path.join(exam, "never opened.pdf");
    await assert.rejects(sf.writeStudyNote(stranger, "# x", 0), /PDF you opened/);
    await assert.rejects(sf.readStudyNote(stranger), /PDF you opened/);
    assert.equal(fs.existsSync(sf.studyPathFor(stranger)), false, "nothing written beside an unopened PDF");
    requireCjs("../electron/fileSave.cjs").allowPath(pdf);

    let read = await sf.readStudyNote(pdf);
    assert.equal(read.exists, false);
    const w1 = await sf.writeStudyNote(pdf, "# one", 0);
    assert.equal(w1.conflict, false);
    read = await sf.readStudyNote(pdf);
    assert.equal(read.text, "# one");
    assert.equal(read.mtimeMs, w1.mtimeMs);
    assert.equal((await sf.writeStudyNote(pdf, "# again", 0)).conflict, true, "file appeared since we last looked");
    await sleep(20);
    fs.writeFileSync(sf.studyPathFor(pdf), "# edited in Obsidian");
    assert.equal((await sf.writeStudyNote(pdf, "# two", w1.mtimeMs)).conflict, true);
    assert.equal(fs.readFileSync(sf.studyPathFor(pdf), "utf8"), "# edited in Obsidian");
    assert.deepEqual(fs.readdirSync(exam).filter((n) => n.endsWith(".tmp")), []);

    const info = await sf.vaultInfo(pdf);
    assert.equal(info.vaultRoot, vault);
    assert.equal(info.pdfRel, "Medical School/Course Materials/CSI/Exam 2/L05 Adrenal.pdf");
    const idx = await sf.vaultNotes(pdf);
    const rels = idx.notes.map((n) => n.rel).sort();
    assert.deepEqual(rels, [
      "Medical School/Course Materials/CSI/Exam 2/L05 Adrenal - Study.md",
      "Medical School/Course Materials/CSI/README.md",
      "Medical School/Topics/Endocrine/Adrenal insufficiency.md",
      "Medical School/summary.md",
    ]);
    const outside = path.join(tmp, "Loose", "x.pdf");
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    assert.equal(await sf.vaultInfo(outside), null);
    assert.equal(sf.frontmatterType('---\ntype: "topic-note"\n---\n'), "topic-note");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

await test("study store: conflict re-reads, merges, and writes again", async () => {
  let disk = { text: "", mtimeMs: 0 };
  let clock = 1000;
  const writes = [];
  globalThis.window = {
    electronAPI: {
      studyNoteRead: async () => ({ exists: Boolean(disk.text), text: disk.text, mtimeMs: disk.mtimeMs }),
      studyNoteWrite: async (_p, text, expect) => {
        if (expect !== disk.mtimeMs) return { conflict: true, mtimeMs: disk.mtimeMs };
        clock += 1;
        disk = { text, mtimeMs: clock };
        writes.push(text);
        return { conflict: false, mtimeMs: clock };
      },
    },
  };
  try {
    const seed = sampleDeck();
    disk = { text: serializeDeck(seed, DAY1), mtimeMs: 500 };
    const store = createStudyStore({ storage: memoryStorage(), now: () => DAY1 });
    const deck = await store.load({ pdfName: "L05 Adrenal.pdf", pageCount: 30, target: { kind: "electron", pdfPath: "C:\\x\\L05 Adrenal.pdf" } });
    assert.equal(store.nextToPdf, true);
    grade(deck, "q1", true, DAY1);
    store.markDirty();
    disk = { text: disk.text.replace("Which zone makes aldosterone?", "Obsidian edit?"), mtimeMs: 777 };
    assert.equal(await store.flush(), true);
    assert.equal(writes.length, 1);
    const saved = parseDeck(disk.text);
    assert.equal(saved.questions[0].box, 2, "our answer kept");
    assert.equal(saved.questions[1].prompt, "Obsidian edit?", "their edit kept");
    assert.equal(store.deck.questions[1].prompt, "Obsidian edit?", "live deck updated in place");
    assert.equal(await store.flush(), false, "nothing left to save");
  } finally {
    delete globalThis.window;
  }
});

await test("flashcards: Obsidian spaced-repetition line, tag, and round trip", () => {
  const deck = createDeck({ pdfName: "L05 Adrenal.pdf", pageCount: 30, now: DAY1 });
  addQuestions(
    deck,
    [
      { type: "flashcard", prompt: "Zona glomerulosa", answer: "Aldosterone: salt" },
      { type: "flashcard", prompt: "No back yet" },
      { type: "mcq", prompt: "Which zone makes cortisol?", answer: "Fasciculata", choices: ["Glomerulosa", "Fasciculata", "Reticularis", "Medulla"] },
    ],
    { pages: [3], now: DAY1 },
  );
  assert.equal(deck.questions[0].type, "flashcard");
  assert.equal(deck.questions[1].type, "short", "a card with no back becomes short answer");
  const md = serializeDeck(deck, DAY1);
  assert.ok(/^ {2}- flashcards$/m.test(md), "flashcards tag for the Spaced Repetition plugin");
  assert.ok(md.includes("Zona glomerulosa::Aldosterone: salt"), "front::back line");
  const back = parseDeck(md);
  assert.equal(back.questions.length, 3);
  assert.equal(back.questions[0].type, "flashcard");
  assert.equal(back.questions[0].answer, "Aldosterone: salt");
  assert.equal(back.questions[2].choices.length, 4);
  assert.equal(serializeDeck(back, DAY1), md, "re-saving changes nothing (tag not duplicated)");
});

function fakeDisk(initial = { text: "", mtimeMs: 0 }) {
  const state = { disk: { ...initial }, clock: 1000, writes: [] };
  globalThis.window = {
    electronAPI: {
      studyNoteRead: async () => ({ exists: Boolean(state.disk.text), text: state.disk.text, mtimeMs: state.disk.mtimeMs }),
      studyNoteWrite: async (_p, text, expect) => {
        if (expect !== state.disk.mtimeMs) return { conflict: true, mtimeMs: state.disk.mtimeMs };
        state.clock += 1;
        state.disk = { text, mtimeMs: state.clock };
        state.writes.push(text);
        return { conflict: false, mtimeMs: state.clock };
      },
    },
  };
  return state;
}
const PDF_TARGET = { kind: "electron", pdfPath: "C:\\x\\L05 Adrenal.pdf" };

await test("study store: deck embedded in the PDF recreates a missing study file", async () => {
  const fs0 = fakeDisk();
  try {
    const embedded = { format: "ope-study", version: 1, markdown: serializeDeck(sampleDeck(), DAY1) };
    const store = createStudyStore({ storage: memoryStorage(), now: () => DAY1 });
    const deck = await store.load({ pdfName: "L05 Adrenal.pdf", pageCount: 30, target: PDF_TARGET, docId: "doc-1", embedded });
    assert.equal(deck.questions.length, sampleDeck().questions.length);
    assert.equal(store.dirty, true, "queued to write the sidecar");
    assert.equal(await store.flush(), true);
    assert.equal(parseDeck(fs0.disk.text).questions.length, deck.questions.length);
  } finally {
    delete globalThis.window;
  }
});

await test("study store: unsynced local questions merge with the study file on reopen", async () => {
  const seed = sampleDeck();
  const synced = serializeDeck(seed, DAY1);
  const fs0 = fakeDisk({ text: synced, mtimeMs: 500 });
  try {
    const storage = memoryStorage();
    const local = parseDeck(synced);
    addQuestions(local, [{ prompt: "What does the zona reticularis make?", answer: "Androgens" }], { pages: [4], now: DAY1 });
    storage.setItem("pdfEditor.study.base:doc-1", synced);
    storage.setItem("pdfEditor.study.doc:doc-1", serializeDeck(local, DAY1));
    const store = createStudyStore({ storage, now: () => DAY1 });
    const deck = await store.load({ pdfName: "L05 Adrenal.pdf", pageCount: 30, target: PDF_TARGET, docId: "doc-1" });
    assert.equal(deck.questions.length, seed.questions.length + 1);
    assert.equal(await store.flush(), true);
    assert.ok(fs0.disk.text.includes("zona reticularis"));
    assert.equal(storage.getItem("pdfEditor.study.base:doc-1"), fs0.disk.text, "new sync point recorded");
  } finally {
    delete globalThis.window;
  }
});

await test("study store: a question deleted in Obsidian stays deleted on reopen", async () => {
  const seed = sampleDeck();
  const synced = serializeDeck(seed, DAY1);
  const edited = parseDeck(synced);
  removeQuestion(edited, edited.questions[0].id);
  fakeDisk({ text: serializeDeck(edited, DAY1), mtimeMs: 600 });
  try {
    const storage = memoryStorage();
    storage.setItem("pdfEditor.study.base:doc-1", synced);
    storage.setItem("pdfEditor.study.doc:doc-1", synced);
    const store = createStudyStore({ storage, now: () => DAY1 });
    const deck = await store.load({ pdfName: "L05 Adrenal.pdf", pageCount: 30, target: PDF_TARGET, docId: "doc-1" });
    assert.equal(deck.questions.length, seed.questions.length - 1, "the stale cache doesn't resurrect it");
  } finally {
    delete globalThis.window;
  }
});

await test("study store: closing mid-debounce keeps the answer (flushSync), reopen restores it", async () => {
  const seed = sampleDeck();
  const synced = serializeDeck(seed, DAY1);
  const fs0 = fakeDisk({ text: synced, mtimeMs: 500 });
  try {
    const storage = memoryStorage();
    const store = createStudyStore({ storage, now: () => DAY1 });
    const deck = await store.load({ pdfName: "L05 Adrenal.pdf", pageCount: 30, target: PDF_TARGET, docId: "doc-1" });
    grade(deck, "q1", true, DAY1);
    store.markDirty();
    assert.equal(store.flushSync(), true);
    assert.equal(fs0.writes.length, 0, "window closed before the file write");
    const reopened = createStudyStore({ storage, now: () => DAY1 });
    const again = await reopened.load({ pdfName: "L05 Adrenal.pdf", pageCount: 30, target: PDF_TARGET, docId: "doc-1" });
    assert.equal(again.questions.find((q) => q.id === "q1").box, 2);
    assert.equal(await reopened.flush(), true, "and catches the study file up");
    assert.equal(parseDeck(fs0.disk.text).questions.find((q) => q.id === "q1").box, 2);
  } finally {
    delete globalThis.window;
  }
});

console.log(`\nstudy-deck: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
