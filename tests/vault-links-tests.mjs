/**
 * Obsidian vault linking for study files (js/core/vaultLinks.js, electron/studyFiles.cjs vault scan,
 * homeModel.resolveWikilink fallbacks, AI `related` validation). Uses a temp fixture vault.
 * Run: node tests/vault-links-tests.mjs
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  buildVaultIndex,
  findCourseHub,
  lectureLinks,
  lectureShortlist,
  noteLabel,
  questionShortlist,
  quickRelated,
  resolveInIndex,
  resolveRelatedTitles,
} from "../js/core/vaultLinks.js";
import { parseQuestionsReply, PROMPTS } from "../js/core/aiPrompts.js";
import { resolveWikilink } from "../js/home/homeModel.js";
import { addQuestions, createDeck, parseDeck, serializeDeck } from "../js/core/studyDeck.js";

const requireCjs = createRequire(import.meta.url);
const sf = requireCjs("../electron/studyFiles.cjs");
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vault-links-"));
const vault = path.join(tmp, "Organized");
function write(rel, text) {
  const abs = path.join(vault, ...rel.split("/"));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
  return abs;
}
fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
const PDF_REL = "Medical School/Course Materials/CSI/Exam 1/19-26 Adrenal Diseases Dr Taormina.pdf";
const pdfPath = write(PDF_REL, "%PDF-1.4");
write("Medical School/Course Materials/CSI/README.md", "---\ntype: class-readme\ncourse: CSI\nstatus: active\n---\n# CSI hub\n");
write("Medical School/Course Materials/Immuno/README.md", "---\ntype: class-readme\ncourse: Immuno\n---\n# Immuno\n");
write(
  "Medical School/Topics/Endocrine/Adrenal Insufficiency — Primary vs Secondary, ACTH, Hyperpigmentation.md",
  "---\ntype: topic-note\ntags: [endocrine, source/CSI]\naliases: [Addison disease]\n---\n# Adrenal Insufficiency — Primary vs Secondary, ACTH, Hyperpigmentation\nPrimary adrenal insufficiency (Addison) raises ACTH; POMC cleavage yields MSH causing hyperpigmentation. Aldosterone loss causes hyperkalemia. See [[Medical School/Course Materials/CSI/README|CSI]].\n",
);
write(
  "Medical School/Topics/Pharmacology/Corticosteroids — Glucocorticoid Potency and Taper.md",
  "---\ntype: topic-note\ntags: [pharm]\n---\n# Corticosteroids — Glucocorticoid Potency and Taper\nPrednisone, dexamethasone potency; taper to avoid adrenal crisis from HPA suppression.\n",
);
write(
  "Medical School/Topics/Immunology/Complement Cascade.md",
  "---\ntype: topic-note\ncourse: Immuno\n---\n# Complement Cascade\nClassical, lectin and alternative pathways; C3 convertase; MAC.\n```\n[[Not A Real Link]]\n```\n",
);
write("Medical School/Course Materials/CSI/Exam 1/19-26 Adrenal Diseases summary.md", "---\ntype: class-note\ncourse: CSI\n---\n# Adrenal Diseases summary\nClaude summary of the lecture.\n");
write("Medical School/Course Materials/CSI/Exam 2/Pituitary notes.md", "---\ntype: class-note\n---\nSee [[19-26 Adrenal Diseases Dr Taormina.pdf#page=3]] for the ACTH figure.\n");
write("Personal Documents/journal.md", "---\ntype: daily\n---\nAdrenal insufficiency ACTH hyperpigmentation diary\n");
write("Medical School/Course Materials/CSI/Exam 1/19-26 Adrenal Diseases Dr Taormina - Study.md", "---\ntype: study-log\n---\n# old\n");

let index;

await test("vault scan: root found, candidates filtered by type/folder/mentions, study logs excluded", async () => {
  const info = await sf.vaultInfo(pdfPath);
  assert.equal(info.vaultRoot, vault);
  assert.equal(info.pdfRel, PDF_REL);
  const raw = await sf.vaultNotes(pdfPath);
  index = buildVaultIndex(raw);
  const paths = index.notes.map((n) => n.path);
  assert.ok(!paths.some((p) => p.startsWith("Personal Documents/")), "personal notes never become links");
  assert.ok(!paths.some((p) => / - Study\.md$/.test(p)), "study logs are not link targets");
  assert.ok(paths.includes("Medical School/Course Materials/CSI/Exam 2/Pituitary notes.md"));
  const again = await sf.vaultNotes(pdfPath);
  assert.deepEqual(again.notes.map((n) => n.rel).sort(), raw.notes.map((n) => n.rel).sort(), "cached second scan sees the same notes");
});

await test("vault scan cache: edits, deletes and new notes show up on the next open", async () => {
  const pitRel = "Medical School/Course Materials/CSI/Exam 2/Pituitary notes.md";
  const pitAbs = write(pitRel, "---\ntype: class-note\n---\nEdited: GH and IGF-1.\n");
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(pitAbs, later, later);
  const gone = write("Medical School/Topics/Renal/Gone.md", "---\ntype: topic-note\n---\n# Gone\n");
  const fake = write("Medical School/Misc/Fake type.md", "---\ntitle: x\n---\ntype: topic-note\n");
  await sf.vaultNotes(pdfPath);
  fs.rmSync(gone);
  write("Medical School/Topics/Renal/New.md", "---\ntype: topic-note\n---\n# New\n");
  const scan = await sf.vaultNotes(pdfPath);
  const byRel = new Map(scan.notes.map((n) => [n.rel, n]));
  assert.match(byRel.get(pitRel).head, /Edited: GH/, "a changed note is re-read, not served from cache");
  assert.ok(!byRel.has("Medical School/Topics/Renal/Gone.md"), "a deleted note drops out");
  assert.ok(byRel.has("Medical School/Topics/Renal/New.md"), "a new note is picked up");
  assert.ok(!byRel.has("Medical School/Misc/Fake type.md"), "a type: line in the body is not frontmatter");
  fs.rmSync(fake);
  fs.rmSync(path.join(vault, "Medical School/Topics/Renal"), { recursive: true });
});

await test("course hub and lecture-level links", () => {
  const hub = findCourseHub(index);
  assert.equal(hub.path, "Medical School/Course Materials/CSI/README.md");
  const links = lectureLinks(index);
  assert.equal(links.course, "CSI");
  assert.deepEqual(links.hub, { path: "Medical School/Course Materials/CSI/README.md", label: "CSI" });
  assert.equal(links.lecture.path, PDF_REL);
  assert.equal(links.lecture.label, "19-26 Adrenal Diseases Dr Taormina");
  const notePaths = links.notes.map((n) => n.path).sort();
  assert.deepEqual(notePaths, [
    "Medical School/Course Materials/CSI/Exam 1/19-26 Adrenal Diseases summary.md",
    "Medical School/Course Materials/CSI/Exam 2/Pituitary notes.md",
  ]);
});

await test("labels shorten long topic titles; links inside code are ignored", () => {
  const ai = index.notes.find((n) => n.name.startsWith("Adrenal Insufficiency"));
  assert.equal(noteLabel(ai), "Adrenal Insufficiency");
  assert.deepEqual(ai.aliases, ["Addison disease"]);
  const comp = index.notes.find((n) => n.name === "Complement Cascade");
  assert.ok(!comp.links.includes("not a real link"));
});

await test("BM25 shortlist picks the right topic; Quick links only strong matches", () => {
  const q = {
    prompt: "Why does primary adrenal insufficiency cause hyperpigmentation?",
    answer: "High ACTH from POMC also yields MSH",
    sourceText: "elevated ACTH in primary disease stimulates melanocytes",
  };
  const top = questionShortlist(index, q);
  assert.match(top[0].note.name, /^Adrenal Insufficiency/);
  assert.deepEqual(quickRelated(index, q).map((l) => l.label), ["Adrenal Insufficiency"]);
  assert.deepEqual(quickRelated(index, { prompt: "What colour is the sky?", answer: "blue" }), []);
  const lecture = lectureShortlist(index, "adrenal insufficiency ACTH cortisol aldosterone hyperkalemia glucocorticoid taper prednisone");
  assert.ok(lecture.length >= 2);
  assert.ok(lecture.every((n) => n.type !== "class-readme"));
});

await test("AI related titles: only shortlisted titles survive, max 2", () => {
  const shortlist = lectureShortlist(index, "adrenal insufficiency corticosteroids complement");
  const titles = shortlist.map((n) => n.title);
  const reply = JSON.stringify({
    questions: [
      {
        type: "short",
        prompt: "Why hyperpigmentation?",
        answer: "MSH",
        sourcePage: 1,
        sourceText: "ACTH rises",
        related: [titles[0].toUpperCase(), "Invented Note", titles[1], titles[2] || titles[0]],
      },
    ],
  });
  const { questions } = parseQuestionsReply(reply, { order: 1, count: 1, pages: [{ page: 1, text: "ACTH rises in primary disease" }], relatedNotes: titles });
  assert.deepEqual(questions[0].related, titles.slice(0, 2));
  const links = resolveRelatedTitles([...questions[0].related, "Invented Note"], shortlist);
  assert.equal(links.length, 2);
  assert.ok(links.every((l) => l.path.endsWith(".md")));
  assert.deepEqual(resolveRelatedTitles(["addison disease"], shortlist).map((l) => l.label), ["Adrenal Insufficiency"]);
  assert.match(PROMPTS.questions(5, 2, ["A", "B"]), /"related"/);
  assert.doesNotMatch(PROMPTS.questions(5, 2), /related/);
});

await test("See: lines and vault paths survive the study file round trip", () => {
  const links = lectureLinks(index);
  const deck = createDeck({ pdfName: "19-26 Adrenal Diseases Dr Taormina.pdf", pageCount: 30, links, course: links.course });
  const shortlist = lectureShortlist(index, "adrenal insufficiency corticosteroids");
  addQuestions(deck, [{ prompt: "Why hyperpigmentation?", answer: "MSH", sourcePage: 4, sourceText: "ACTH", related: resolveRelatedTitles([shortlist[0].title], shortlist) }]);
  const md = serializeDeck(deck);
  assert.match(md, /\*\*See:\*\* \[\[Medical School\/Topics\/Endocrine\/Adrenal Insufficiency — Primary vs Secondary, ACTH, Hyperpigmentation\|Adrenal Insufficiency\]\]/);
  assert.match(md, /\[\[Medical School\/Course Materials\/CSI\/Exam 1\/19-26 Adrenal Diseases Dr Taormina\.pdf#page=4\|p\. 4\]\]/);
  assert.match(md, /tags:\n  - type\/study-log\n  - source\/CSI\n/);
  const back = parseDeck(md);
  assert.equal(back.questions[0].related[0].label, "Adrenal Insufficiency");
  assert.equal(back.links.notes.length, 2);
});

await test("vault-root links resolve with the vault pinned, a subfolder pinned, aliases and #page", () => {
  const vaultFiles = index.notes.map((n) => ({ name: n.path.split("/").pop(), rel: n.path }));
  vaultFiles.push({ name: PDF_REL.split("/").pop(), rel: PDF_REL });
  const target = "Medical School/Topics/Endocrine/Adrenal Insufficiency — Primary vs Secondary, ACTH, Hyperpigmentation";
  assert.equal(resolveWikilink(target, vaultFiles, "x.md"), `${target}.md`);
  const sub = vaultFiles
    .filter((f) => f.rel.startsWith("Medical School/"))
    .map((f) => ({ name: f.name, rel: f.rel.slice("Medical School/".length) }));
  assert.equal(resolveWikilink(target, sub, "x.md"), "Topics/Endocrine/Adrenal Insufficiency — Primary vs Secondary, ACTH, Hyperpigmentation.md");
  const topicsOnly = sub.filter((f) => f.rel.startsWith("Topics/")).map((f) => ({ name: f.name, rel: f.rel.slice("Topics/".length) }));
  assert.equal(resolveWikilink(target, topicsOnly, ""), "Endocrine/Adrenal Insufficiency — Primary vs Secondary, ACTH, Hyperpigmentation.md");
  assert.equal(resolveWikilink(PDF_REL, sub, ""), PDF_REL.slice("Medical School/".length), "the #page part is stripped by the caller");
  const aliases = new Map([["addison disease", "Topics/Endocrine/x.md"]]);
  assert.equal(resolveWikilink("Addison disease", sub, "", { aliases }), "Topics/Endocrine/x.md");
  assert.equal(resolveWikilink("Nope", sub, ""), null);
  assert.match(resolveInIndex(index, "Addison disease").name, /^Adrenal Insufficiency/);
  assert.equal(resolveInIndex(index, target).path, `${target}.md`);
  assert.equal(resolveInIndex(index, "README", "Medical School/Course Materials/Immuno").path, "Medical School/Course Materials/Immuno/README.md");
});

await test("a PDF outside any vault links by name only", async () => {
  const loose = path.join(tmp, "Downloads", "Loose.pdf");
  fs.mkdirSync(path.dirname(loose), { recursive: true });
  fs.writeFileSync(loose, "%PDF");
  assert.equal(await sf.vaultNotes(loose), null);
  const md = serializeDeck(createDeck({ pdfName: "Loose.pdf" }));
  assert.match(md, /lecture: "\[\[Loose\.pdf\|Loose\]\]"/);
  assert.doesNotMatch(md, /hub:|source\//);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nvault-links: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
